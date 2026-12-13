#include "server.h"

#include <random>
#include <regex>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <arpa/inet.h>
#include <netdb.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

#define CPPHTTPLIB_THREAD_POOL_COUNT 32
#define CPPHTTPLIB_LISTEN_BACKLOG 128
#include "httplib.h"

#include "sevenzip.h"
#include "sim.h"
#include "weather.h"

#include "XPLMUtilities.h"

namespace gtn {

namespace {

std::string dumps(const json& j) { return j.dump(-1, ' ', true, json::error_handler_t::replace); }

// Laminar's avionics each have their own buttons for the same function. Press the candidates in turn
// until changed() sees the aircraft react; a command this X-Plane lacks is skipped.
bool press_any(std::initializer_list<const char*> commands, const std::function<bool()>& changed, int polls, int ms) {
    for (const char* name : commands) {
        try {
            cockpit::command(name);
        } catch (const Unavailable&) {
            continue;
        }
        for (int i = 0; i < polls; ++i) {
            std::this_thread::sleep_for(std::chrono::milliseconds(ms));
            if (changed()) return true;
        }
    }
    return false;
}

// OBS / SUSP: G1000 PFD softkey 5, then the GNS 430/530 OBS key (the default steam-gauge aircraft).
const std::initializer_list<const char*> OBS_KEYS = {"sim/GPS/g1000n1_softkey5", "sim/GPS/g430n1_obs"};

// The reason phrase goes on the HTTP status line; keep it printable ASCII.
std::string reason_text(const std::string& s) {
    std::string out;
    for (char c : s)
        if (c >= 32 && c < 127) out += c;
    return out.substr(0, 200);
}

void send_error(httplib::Response& res, int code, const std::string& reason = "") {
    res.status = code;
    res.reason = reason_text(reason);
    std::string body = res.reason.empty() ? std::string(httplib::status_message(code)) : res.reason;
    res.set_content(body + "\n", "text/plain; charset=utf-8");
}

void send(httplib::Response& res, const std::string& data, const std::string& mime) {
    res.status = 200;
    res.set_header("Cache-Control", "no-store");
    res.set_header("Referrer-Policy", "no-referrer");
    res.set_content(data, mime);
}

bool compare_digest(const std::string& a, const std::string& b) {
    unsigned char diff = a.size() == b.size() ? 0 : 1;
    for (size_t i = 0; i < a.size(); ++i) diff |= (unsigned char)(a[i] ^ b[i % (b.empty() ? 1 : b.size())]);
    return diff == 0 && !b.empty();
}

std::string random_token(size_t bytes) {
    std::random_device rd;
    std::string out;
    for (size_t i = 0; i < bytes; ++i) out += fmt("%02x", unsigned(rd() & 0xff));
    return out;
}

std::string num_text(const json& v) {
    if (v.is_number_integer()) return std::to_string(v.get<long long>());
    if (v.is_number()) return fmt("%.17g", v.get<double>());
    if (v.is_string()) return v.get<std::string>();
    if (v.is_null()) return "None";
    return v.dump();
}

bool json_equal_number(const json& a, const json& b) {
    if (a.is_number() && b.is_number()) return a.get<double>() == b.get<double>();
    return a == b;
}

double field_number(const json& j, const char* key) {
    if (!j.contains(key) || !j[key].is_number()) throw Unavailable(std::string("Missing ") + key);
    return j[key].get<double>();
}

std::string query(const httplib::Request& req, const std::string& key, const std::string& fallback = "") {
    // parse_qs drops blank values, so an empty parameter counts as missing.
    std::string v = req.has_param(key) ? req.get_param_value(key) : "";
    return v.empty() ? fallback : v;
}

std::string mime_for(const std::string& file) {
    if (ends_with(file, ".html")) return "text/html; charset=utf-8";
    if (ends_with(file, ".js")) return "text/javascript";
    if (ends_with(file, ".css")) return "text/css";
    if (ends_with(file, ".webp")) return "image/webp";
    if (ends_with(file, ".ttf")) return "font/ttf";
    if (ends_with(file, ".pdf")) return "application/pdf";
    if (file == "manifest.json") return "application/manifest+json";
    if (ends_with(file, ".json")) return "application/json";
    return "application/octet-stream";
}

// DNS rebinding: a web page elsewhere can point its own name at this PC and then read or press the panel.
// Answer only names that belong to this PC: an IP address, localhost or the PC's own network name.
bool trusted_host(const std::string& header, const std::string& pc_name) {
    std::string host = header;
    if (host.empty()) return true;  // HTTP/1.0 clients send no Host; browsers always do
    if (host[0] == '[') {
        auto end = host.find(']');
        if (end == std::string::npos) return false;
        unsigned char v6[16];
        return inet_pton(AF_INET6, host.substr(1, end - 1).c_str(), v6) == 1;
    }
    auto colon = host.rfind(':');
    if (colon != std::string::npos) host = host.substr(0, colon);
    if (!host.empty() && host.back() == '.') host.pop_back();
    for (auto& c : host) c = char(std::tolower((unsigned char)c));
    unsigned char v4[4];
    if (inet_pton(AF_INET, host.c_str(), v4) == 1 || host == "localhost") return true;
    std::string name = pc_name;
    for (auto& c : name) c = char(std::tolower((unsigned char)c));
    if (name.empty()) return false;
    // The bare name or the name in a home-network suffix only: "pc.evil.example" must not pass.
    for (const char* suffix : {"", ".local", ".lan", ".home"})
        if (host == name + suffix) return true;
    return false;
}

// Cross-site requests: another web page open on the tablet or the PC must not press panel keys. The panel
// always posts JSON from its own address; a form or a no-CORS fetch from another site cannot do both.
bool same_origin_json(const httplib::Request& req) {
    std::string type = req.get_header_value("Content-Type");
    for (auto& c : type) c = char(std::tolower((unsigned char)c));
    if (!starts_with(type, "application/json")) return false;
    if (!req.has_header("Origin")) return true;  // scripts and tools outside a browser send none
    std::string origin = req.get_header_value("Origin");
    std::string host = req.get_header_value("Host");
    for (auto* s : {&origin, &host})
        for (auto& c : *s) c = char(std::tolower((unsigned char)c));
    return origin == "http://" + host;
}

}  // namespace

// ------------------------------------------------------------------------------------------- addresses

bool is_private_address(const std::string& raw) {
    std::string a = raw.substr(0, raw.find('%'));
    if (starts_with(a, "::ffff:")) a = a.substr(7);
    unsigned char v4[4];
    if (inet_pton(AF_INET, a.c_str(), v4) == 1) {
        uint32_t ip = (uint32_t(v4[0]) << 24) | (uint32_t(v4[1]) << 16) | (uint32_t(v4[2]) << 8) | v4[3];
        auto in = [&](uint32_t net, int bits) { return bits == 0 || (ip >> (32 - bits)) == (net >> (32 - bits)); };
        return in(0x00000000, 8) || in(0x0A000000, 8) || in(0x7F000000, 8) || in(0xA9FE0000, 16) || in(0xAC100000, 12) ||
               in(0xC0000000, 29) || in(0xC00000AA, 31) || in(0xC0000200, 24) || in(0xC0A80000, 16) || in(0xC6120000, 15) ||
               in(0xC6336400, 24) || in(0xCB007100, 24) || in(0xF0000000, 4) || ip == 0xFFFFFFFF;
    }
    unsigned char v6[16];
    if (inet_pton(AF_INET6, a.c_str(), v6) == 1) {
        static const unsigned char loopback[16] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1};
        if (std::memcmp(v6, loopback, 16) == 0) return true;
        if ((v6[0] & 0xfe) == 0xfc) return true;                   // fc00::/7
        if (v6[0] == 0xfe && (v6[1] & 0xc0) == 0x80) return true;  // fe80::/10
    }
    return false;
}

std::vector<std::string> local_addresses() {
    std::vector<std::string> found;
    auto add = [&](const std::string& a) {
        if (std::find(found.begin(), found.end(), a) == found.end()) found.push_back(a);
    };
    // Sends nothing; picks the interface a LAN route would use.
    auto probe = socket(AF_INET, SOCK_DGRAM, 0);
#ifdef _WIN32
    if (probe != INVALID_SOCKET) {
#else
    if (probe >= 0) {
#endif
        sockaddr_in to{};
        to.sin_family = AF_INET;
        to.sin_port = htons(9);
        inet_pton(AF_INET, "192.0.2.1", &to.sin_addr);
        if (connect(probe, reinterpret_cast<sockaddr*>(&to), sizeof to) == 0) {
            sockaddr_in me{};
            socklen_t len = sizeof me;
            if (getsockname(probe, reinterpret_cast<sockaddr*>(&me), &len) == 0) {
                char buf[64];
                if (inet_ntop(AF_INET, &me.sin_addr, buf, sizeof buf)) add(buf);
            }
        }
#ifdef _WIN32
        closesocket(probe);
#else
        close(probe);
#endif
    }
    char host[256] = {0};
    if (gethostname(host, sizeof host - 1) == 0) {
        addrinfo hints{}, *res = nullptr;
        hints.ai_family = AF_INET;
        if (getaddrinfo(host, nullptr, &hints, &res) == 0) {
            for (auto* p = res; p; p = p->ai_next) {
                char buf[64];
                if (inet_ntop(AF_INET, &reinterpret_cast<sockaddr_in*>(p->ai_addr)->sin_addr, buf, sizeof buf)) add(buf);
            }
            freeaddrinfo(res);
        }
    }
    std::vector<std::string> out;
    for (auto& a : found)
        if (is_private_address(a) && !starts_with(a, "127.") && !starts_with(a, "0.")) out.push_back(a);
    if (out.empty()) out.push_back(host[0] ? host : "localhost");
    return out;
}

namespace {
std::mutex addresses_mutex;
std::vector<std::string> addresses_cache;
}  // namespace

std::vector<std::string> cached_local_addresses() {
    std::lock_guard<std::mutex> lock(addresses_mutex);
    return addresses_cache;
}

// ------------------------------------------------------------------------------------------- server

PanelServer::PanelServer(Config config)
    : config_(std::move(config)), nav_(config_.install), map_(nav_, config_.web / "map-context.zip"), airspaces_(config_.install) {}

PanelServer::~PanelServer() { stop(); }

bool PanelServer::start() {
    gtn_7z_init();  // before any web thread can open a DSF archive
    http_ = std::make_unique<httplib::Server>();
    http_->new_task_queue = [] { return new httplib::ThreadPool(CPPHTTPLIB_THREAD_POOL_COUNT); };
    // Each idle keep-alive connection holds a worker; keep them short so several displays never starve.
    http_->set_keep_alive_timeout(1);
    http_->set_keep_alive_max_count(20);
    char name[256] = {0};
    if (gethostname(name, sizeof name - 1) == 0) pc_name_ = name;
    http_->set_default_headers({{"X-Content-Type-Options", "nosniff"}, {"X-Frame-Options", "SAMEORIGIN"}});
    // Bodies are tiny (controls are under 2 KB): refuse anything bigger before it is buffered.
    http_->set_payload_max_length(4096);
    http_->set_pre_routing_handler([this](const httplib::Request& req, httplib::Response& res) {
        std::string encoding = req.get_header_value("Transfer-Encoding");
        for (auto& c : encoding) c = char(std::tolower((unsigned char)c));
        if (encoding.find("chunked") != std::string::npos) {  // the length limit does not cover chunked bodies
            send_error(res, 411, "Send a Content-Length");
            return httplib::Server::HandlerResponse::Handled;
        }
        if (trusted_host(req.get_header_value("Host"), pc_name_)) return httplib::Server::HandlerResponse::Unhandled;
        send_error(res, 403, "Open the panel by this PC's IP address");
        return httplib::Server::HandlerResponse::Handled;
    });
    routes();
    if (!http_->bind_to_port("0.0.0.0", config_.port)) {
        error_ = fmt("Port %d is busy. Close the program using it or set another port in settings.txt, then reload plugins.", config_.port);
        log(error_);
        http_.reset();
        return false;
    }
    listen_done_ = false;
    thread_ = std::thread([this] {
        http_->listen_after_bind();
        listen_done_ = true;
    });
    // Return only once the listener runs (or has failed), so stop() can always close it.
    while (!http_->is_running() && !listen_done_) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    // Name lookups (getaddrinfo) can stall on slow DNS or mDNS: do them here, never on X-Plane's thread.
    addresses_ = std::thread([port = config_.port] {
        auto found = local_addresses();
        {
            std::lock_guard<std::mutex> lock(addresses_mutex);
            addresses_cache = found;
        }
        for (auto& a : found)
            log(fmt("  GTN 750: http://%s:%d/   G5s: http://%s:%d/g5   Radios: http://%s:%d/avionics   1 engine: http://%s:%d/single-engine   2 engines: http://%s:%d/engines",
                    a.c_str(), port, a.c_str(), port, a.c_str(), port, a.c_str(), port, a.c_str(), port));
    });
    // Warm the airport index, as server.py did at start, without blocking X-Plane.
    preload_ = std::thread([this] {
        try {
            nav_.reload_if_changed();
            nav_.airports();
        } catch (const std::exception& e) {
            log(std::string("Navigation data not loaded yet: ") + e.what());
        }
    });
    error_.clear();
    return true;
}

void PanelServer::stop() {
    if (http_) http_->stop();
    if (thread_.joinable()) {
        while (!listen_done_) {  // stop() is a no-op until the listener is running
            http_->stop();
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        thread_.join();
    }
    if (preload_.joinable()) preload_.join();
    if (addresses_.joinable()) addresses_.join();
    http_.reset();
}

void PanelServer::routes() {
    auto& svr = *http_;
    const Config& cfg = config_;

    auto allowed = [&cfg](const httplib::Request& req) {
        // Devices on the local network may control the sim; require_key restores pairing.
        if (compare_digest(req.get_header_value("X-Panel-Key"), cfg.key)) return true;
        return !cfg.require_key && is_private_address(req.remote_addr);
    };

    auto flight_route = [this]() {
        auto snap = fms::snapshot();
        if (!snap.valid) throw Unavailable("GPS flight plan unavailable");
        json state = route_state(snap.route).state;
        // Recover the last accepted Direct-To even when the browser rejoins mid-flight.
        if (snap.direct) {
            auto value = split_ws(*snap.direct);
            if (value.size() == 3) state["direct"] = json{{"id", value[0]}, {"lat", to_float(value[1])}, {"lon", to_float(value[2])}};
        }
        // Field elevation (ft) of the airports in the plan, for VCALC's "Above WPT" target altitude.
        json elevations = json::object();
        for (auto& row : state["enroute"]) {
            if (row["kind"] != 1) continue;
            std::string id = row["id"].get<std::string>();
            if (auto airport = nav_.airport(id); airport && airport->elevation) elevations[id] = *airport->elevation;
        }
        state["elevations"] = elevations;
        return state;
    };

    auto transition_lines = []() -> std::optional<std::vector<std::string>> {
        auto snap = fms::snapshot();
        if (!snap.valid) return std::nullopt;
        return split_lines(snap.transition);
    };

    svr.Get(".*", [this, allowed, flight_route, transition_lines](const httplib::Request& req, httplib::Response& res) {
        const std::string& target = req.target;
        const std::string& path = req.path;
        const fs::path& web = config_.web;
        auto file = [&](const std::string& name) {
            fs::path p = web / u8path(name);
            std::error_code ec;
            if (!fs::is_regular_file(p, ec)) return send_error(res, 404);
            try {
                send(res, read_file(p), mime_for(name));
            } catch (const std::exception&) {
                send_error(res, 503);
            }
        };
        static const std::regex layout_re("/map/layout/([A-Za-z0-9_-]{1,12})");
        static const std::regex tile_re("/map/(terrain|relief|airports|water|context|fixes)/(-?\\d{1,2})/(-?\\d{1,3})");
        std::smatch m;
        if (target == "/") return file("index.html");
        if (target == "/in-sim") {  // the unit in the cockpit (bezel.js), also inside the Navigraph Charts site (charts.js)
            res.headers.erase("X-Frame-Options");
            res.set_header("Content-Security-Policy", "frame-ancestors https://charts.navigraph.com");
            return file("index.html");
        }
        if (target == "/g5" || target == "/avionics" || target == "/engines" || target == "/single-engine") return file(target.substr(1) + ".html");
        if (target == "/gtn-engine") return file("index.html");
        if (target == "/g5.js" || target == "/avionics.js" || target == "/engines.js" || target == "/single-engine.js" || target == "/units.js") return file(target.substr(1));
        if ((target == "/pair" || target == "/pair-g5") && req.remote_addr == "127.0.0.1" &&
            (req.get_header_value("Host") == fmt("localhost:%d", config_.port) || req.get_header_value("Host") == fmt("127.0.0.1:%d", config_.port))) {
            std::string base = fmt("http://%s:%d", local_addresses().front().c_str(), config_.port);
            if (target == "/pair-g5")
                send(res, base + "/g5#key=" + config_.key, "text/plain");
            else
                send(res,
                     "Open on the tablet: " + base + "/#key=" + config_.key +
                         "\n\nFor a full screen without browser tabs: in Chrome open the menu, choose Add to Home screen, then open it from the Home screen.",
                     "text/plain");
            return;
        }
        if (std::regex_match(target, m, layout_re)) {
            try {
                return send(res, dumps(map_.airport_layout(m[1].str())), "application/json");
            } catch (const NotFound&) {
                return send_error(res, 404);
            } catch (const std::exception&) {
                return send_error(res, 503);
            }
        }
        if (std::regex_match(target, m, tile_re)) {
            std::string layer = m[1].str();
            try {
                int lat = int(to_int(m[2].str())), lon = int(to_int(m[3].str()));
                if (layer == "terrain") return send(res, map_.imagery(lat, lon), "image/jpeg");
                if (layer == "relief") return send(res, map_.shaded_relief(lat, lon), "image/jpeg");
                if (layer == "context") return send(res, map_.map_context(lat, lon), "application/json");
                if (layer == "water") return send(res, dumps(map_.water(lat, lon)), "application/json");
                return send(res, dumps(nav_.tile(layer == "fixes", lat, lon)), "application/json");
            } catch (const BadRequest&) {
                return send_error(res, 404);
            } catch (const NotFound&) {
                return send_error(res, 404);
            } catch (const std::exception&) {
                return send_error(res, 503);
            }
        }
        static const std::vector<std::string> statics = {"/practice.js", "/navigation.js", "/waypoints.js", "/utilities.js", "/coast.json",
                                                         "/fonts/DejaVuSansCondensed.ttf", "/fonts/DejaVuSansCondensed-Bold.ttf", "/manifest.json",
                                                         "/panel.css", "/gtn.css", "/home-icons.webp", "/dto-icons.webp", "/gtn-softkeys.webp",
                                                         "/xpdr-face.webp", "/wpt-frames.webp", "/bezel.js", "/bezel.css", "/bezel-unit.webp", "/bezel-knobs.webp", "/cockpit.js", "/weather.js", "/traffic.js"};
        if (std::find(statics.begin(), statics.end(), target) != statics.end()) return file(target.substr(1));
        if (target == "/pairing.js") {
            try {
                std::string body = std::string("const panelOpen=") + (config_.require_key ? "false" : "true") + ";\n" + read_file(web / "pairing.js");
                return send(res, body, "text/javascript");
            } catch (const std::exception&) {
                return send_error(res, 404);
            }
        }
        static const std::vector<std::string> api = {"/airports", "/procedure", "/position", "/cockpit", "/route", "/points", "/terminal",
                                                     "/elevation", "/airways", "/g5-state", "/avionics-state", "/engine", "/engines-state", "/weather", "/traffic", "/airspaces"};
        if (std::find(api.begin(), api.end(), path) == api.end()) return send_error(res, 404);
        json payload;
        try {
            if (path == "/airports" || path == "/procedure" || path == "/points" || path == "/terminal" || path == "/airways") {
                if (nav_.reload_if_changed()) map_.clear();
            }
            if (path == "/g5-state") {
                payload = cockpit::g5_state();
                payload["paired"] = allowed(req);
            } else if (path == "/avionics-state") {
                payload = cockpit::radio_state();
                payload["paired"] = allowed(req);
            } else if (path == "/engine") {
                payload = cockpit::engine_monitor(config_.install);
            } else if (path == "/engines-state") {
                payload = cockpit::engines_state(config_.install);
            } else if (path == "/weather") {
                payload = weather::report(nav_);
            } else if (path == "/traffic") {
                payload = cockpit::traffic();
            } else if (path == "/airspaces") {
                // The page sends the aircraft it shows; the height above the ground is read here when it does not.
                std::optional<double> agl;
                if (std::string v = query(req, "agl"); !v.empty()) {
                    agl = to_float(v);
                } else {
                    try {
                        agl = main_thread().call([] {
                            const std::string ref = "sim/flightmodel/position/y_agl";
                            return xp::has(ref) ? std::optional<double>(xp::number(ref) / 0.3048) : std::nullopt;
                        }, 1.0);
                    } catch (const std::exception&) {
                    }
                }
                Aircraft a{to_float(query(req, "lat")), to_float(query(req, "lon")), to_float(query(req, "ft")), agl,
                           to_float(query(req, "trk", "0")), to_float(query(req, "gs", "0"))};
                payload = airspaces_.nearest(a);
            } else if (path == "/route") {
                payload = flight_route();
            } else if (path == "/elevation") {
                payload = map_.elevation_tile(int(to_int(query(req, "lat"))), int(to_int(query(req, "lon"))));
            } else if (path == "/airways") {
                auto snap = fms::snapshot();
                if (!snap.valid) throw Unavailable("GPS flight plan unavailable");
                json state = route_state(snap.route).state;
                long long i = to_int(query(req, "index"));
                const json& rows = state["enroute"];
                if (!(0 <= i && i < (long long)rows.size())) throw BadRequest("Invalid index");
                payload = nav_.airway_choices(rows[size_t(i)], query(req, "airway"));
            } else if (path == "/terminal") {
                payload = nav_.terminal(query(req, "airport"), query(req, "family"));
            } else if (path == "/points") {
                payload = nav_.lookup(query(req, "q"), int(to_int(query(req, "kind", "0"))), to_float(query(req, "lat")), to_float(query(req, "lon")),
                                      query(req, "nearest") == "1", query(req, "info") == "1");
            } else if (path == "/airports") {
                payload = nav_.airport_list(query(req, "q"));
            } else if (path == "/procedure") {
                std::string approach = query(req, "approach");
                try {
                    payload = nav_.procedure(query(req, "airport", "MPDA"), approach.empty() ? std::nullopt : std::optional<std::string>(approach));
                } catch (const NotFound&) {
                    return send_error(res, 404);
                }
            } else if (path == "/cockpit") {
                payload = cockpit::state();
                auto info = transition_lines().value_or(std::vector<std::string>{});
                payload["transition"] = info.size() > 4 ? info[0] : "";
                payload["airport"] = info.size() > 3 ? info[3] : "";
                payload["procedure"] = info.size() > 4 ? info[4] : "";
                payload["legIndex"] = info.size() >= 2 ? to_int(info[1]) : -1;
                try {
                    payload["destDistance"] = destination_distance(nav_, payload, info);
                } catch (const std::exception&) {
                    payload["destDistance"] = nullptr;
                }
                payload["hasEnroute"] = info.size() >= 3 && to_int(info[2]) > 0;
            } else {
                json live = cockpit::state();
                payload = json{{"lat", live["lat"]}, {"lon", live["lon"]}, {"heading", live["truePsi"]},
                               {"feet", (long long)py_round(field_number(live, "elevation") / 0.3048)}};
            }
        } catch (const std::exception&) {
            return send_error(res, 503);
        }
        send(res, dumps(payload), "application/json");
    });

    svr.Post(".*", [this, allowed](const httplib::Request& req, httplib::Response& res) {
        if (req.target != "/control") return send_error(res, 404);
        if (!same_origin_json(req)) return send_error(res, 403, "Use the panel page to send controls");
        if (!allowed(req)) return send_error(res, 403);
        std::string action;
        try {
            long long size = 0;
            try {
                size = to_int(req.get_header_value("Content-Length", "0"));
            } catch (const BadRequest&) {
                size = 0;
            }
            if (!(0 < size && size <= 2048) || req.body.size() != size_t(size)) throw BadRequest("size");
            json msg = json::parse(req.body, nullptr, false);
            if (msg.is_discarded() || !msg.is_object() || !msg.contains("action") || !msg["action"].is_string()) throw BadRequest("message");
            std::lock_guard<std::mutex> lock(control_lock_);
            action = msg["action"].get<std::string>();
            json value = msg.contains("value") ? msg["value"] : json();
            if (action == "load-approach" || action == "activate-approach" || action == "direct-to") {
                if (!msg.at("airport").is_string() || !msg.at("procedure").is_string()) throw Unavailable("type");
                json proc;
                try {
                    proc = nav_.procedure(msg["airport"].get<std::string>(), msg["procedure"].get<std::string>());
                } catch (const NotFound& e) {
                    throw Unavailable(e.what());
                }
                json transition_name = msg.contains("transition") ? msg["transition"] : json();
                std::string tname = transition_name.is_string() ? transition_name.get<std::string>() : "";
                json entry = transition_name.is_string() && proc["transitions"].contains(tname) ? proc["transitions"][tname] : json::array();
                std::string runway = proc["runway"].get<std::string>();
                if (runway.empty() || !(!entry.empty() || tname == "Vectors")) throw BadRequest("transition");
                if (action == "direct-to") {
                    bool found = false;
                    for (auto* list : {&entry, &proc["common"]})
                        for (auto& leg : *list)
                            if (!leg["fix"].get<std::string>().empty() && value.is_string() && leg["fix"] == value) found = true;
                    if (!found) throw BadRequest("fix");
                } else if (!(value.is_string() && value.get<std::string>() == tname) ||
                           (action == "activate-approach" && tname == "Vectors" && proc["faf"].get<std::string>().empty())) {
                    throw BadRequest("transition");
                }
                json datum_lat = proc.contains("datum_lat") ? proc["datum_lat"] : proc["coords"][runway][0];
                json datum_lon = proc.contains("datum_lon") ? proc["datum_lon"] : proc["coords"][runway][1];
                fms::request({action, proc["airport"].get<std::string>(), proc["procedure"].get<std::string>(), runway, tname,
                              proc["faf"].get<std::string>(), entry.empty() ? "" : entry[0]["fix"].get<std::string>(), num_text(value),
                              num_text(datum_lat), num_text(datum_lon)});
            } else if (action == "route") {
                auto snap = fms::snapshot();
                if (!snap.valid) throw Unavailable("GPS flight plan unavailable");
                auto parsed = route_state(snap.route);
                json& state = parsed.state;
                if (!msg.contains("revision") || msg["revision"] != state["revision"]) throw Conflict("Flight plan changed. Reopen Flight Plan");
                std::string op = msg.at("op").get<std::string>();
                std::vector<std::string> args = {"route", op, "0", "0", "", "0", "0"};
                if (op == "direct") {
                    const json& pt = msg.at("point");
                    double plat = field_number(pt, "lat"), plon = field_number(pt, "lon");
                    std::vector<const json*> matches;
                    for (auto& r : state["legs"])
                        if (r["id"] == pt.at("id") && std::fabs(r["lat"].get<double>() - plat) < .001 && std::fabs(r["lon"].get<double>() - plon) < .001)
                            matches.push_back(&r);
                    if (matches.size() == 1) {
                        op = "to-leg";
                        msg["segment"] = (*matches[0])["segment"];
                        msg["index"] = (*matches[0])["index"];
                        args[1] = op;
                    }
                }
                std::string next_plan;
                if (op == "leg" || op == "to-leg") {
                    const json* row = nullptr;
                    for (auto& r : state["legs"])
                        if (msg.contains("segment") && msg.contains("index") && json_equal_number(r["segment"], msg["segment"]) &&
                            json_equal_number(r["index"], msg["index"])) {
                            row = &r;
                            break;
                        }
                    if (!row || (*row)["id"].get<std::string>().empty()) throw BadRequest("Unknown leg");
                    args[2] = std::to_string((*row)["segment"].get<long long>());
                    args[3] = std::to_string((*row)["index"].get<long long>());
                    args[4] = (*row)["id"].get<std::string>();
                } else {
                    next_plan = nav_.make_edit(parsed.raw, msg);
                    if (op == "direct" || op == "hold") {
                        const json& p = msg.at("point");
                        args[4] = p.at("id").get<std::string>();
                        args[5] = num_text(p.at("lat"));
                        args[6] = num_text(p.at("lon"));
                        args[1] = "direct";
                    }
                }
                fms::request(args, snap.route, next_plan);
            } else if (action == "gps-obs") {
                json live = cockpit::state();
                if (field_number(live, "CDI") != 2 || live.value("gpsFix", "").empty() || !value.is_number() ||
                    value.get<double>() != field_number(live, "seq"))
                    throw Conflict("Check GPS source and active leg");
                double seq = value.get<double>();
                if (!press_any(OBS_KEYS, [seq] { return cockpit::read("seq") != seq; }, 10, 100))
                    throw Conflict("Check OBS or SUSP on the aircraft GPS");
            } else if (action == "missed-approach") {
                json live = cockpit::state();
                auto snap = fms::snapshot();
                if (!snap.valid) throw Unavailable("GPS flight plan unavailable");
                auto current = split_lines(snap.transition);
                std::string mapfix;
                if (current.size() > 4 && !current[4].empty()) mapfix = nav_.procedure(current[3], current[4])["mapFix"].get<std::string>();
                if (mapfix.empty() || live.value("gpsFix", "") != mapfix || field_number(live, "seq") != 2 || field_number(live, "CDI") != 2)
                    return send_error(res, 409, "GPS must be suspended at the missed approach point");
                if (!press_any(OBS_KEYS, [] { return field_number(cockpit::state(), "seq") != 2; }, 10, 150))
                    return send_error(res, 409, "Check SUSP on the aircraft GPS");
            } else if (action == "transfer_com1" || action == "transfer_nav1" || action == "transfer_com2" || action == "transfer_nav2" ||
                       action == "transfer_adf1") {
                std::string radio = action.substr(9);
                cockpit::control(radio + "_standby_khz", value);
                cockpit::control("swap_" + radio, nullptr);
            } else if (action == "VNAV") {
                double old = cockpit::read("VNAV");
                // G1000 MFD VNV key first, then the generic autopilot VNAV (GNS 530 / FMS aircraft).
                press_any({"sim/GPS/g1000n3_vnv", "sim/autopilot/vnav"}, [old] { return (old != 0) != (cockpit::read("VNAV") != 0); }, 10, 100);
                double now = cockpit::read("VNAV");
                log(fmt("VNAV: %g -> %g", old, now));
                if (old == 0 && now == 0) throw Conflict("VNAV did not arm. Check the aircraft's VNAV profile.");
            } else {
                cockpit::control(action, value);
            }
        } catch (const Conflict& e) {
            return send_error(res, 409, e.what());
        } catch (const BadRequest& e) {
            if (action == "route") {
                std::string clean;
                for (char c : std::string(e.what()))
                    if (std::isalnum((unsigned char)c) || c == ' ' || c == '.' || c == ',' || c == '-') clean += c;
                return send_error(res, 400, clean.substr(0, 100));
            }
            return send_error(res, 400, "Invalid control value");
        } catch (const json::parse_error&) {
            return send_error(res, 400, "Invalid control value");
        } catch (const std::exception& e) {
            log(std::string("Control ") + action + " failed: " + e.what());
            return send_error(res, 503, "Check aircraft state before retrying");
        }
        res.status = 204;
    });
}

}  // namespace gtn

// Datarefs, commands and telemetry feeds. Port of cockpit.py: the Python bridge reached the same
// datarefs through X-Plane's local web API and UDP; here the plugin reads them directly.
#include "sim.h"

#include <algorithm>
#include <cmath>
#include <fstream>
#include <thread>
#include <unordered_map>

#include "XPLMDataAccess.h"
#include "XPLMPlanes.h"
#include "XPLMUtilities.h"

namespace gtn {

// ------------------------------------------------------------------------------------------- MainThread

MainThread& main_thread() {
    static MainThread instance;
    return instance;
}

void MainThread::post(Task task) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (!running_) throw Unavailable("Plugin is stopping");
    tasks_.push_back(std::move(task));
}

void MainThread::pump() {
    std::deque<Task> work;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        work.swap(tasks_);
    }
    for (auto& task : work) task.run();
}

void MainThread::start() {
    std::lock_guard<std::mutex> lock(mutex_);
    running_ = true;
}

void MainThread::stop() {
    std::deque<Task> pending;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        running_ = false;
        pending.swap(tasks_);
    }
    // Fail every queued call now, so web threads waiting on X-Plane return at once instead of
    // sitting out their timeout while XPluginDisable joins them on the main thread.
    for (auto& task : pending)
        if (task.cancel) task.cancel();
}

namespace {
std::mutex log_mutex;
std::vector<std::string> log_lines;
}  // namespace

void log(const std::string& message) {
    std::lock_guard<std::mutex> lock(log_mutex);
    if (log_lines.size() < 200) log_lines.push_back("GTN750: " + message + "\n");
}

void flush_log() {
    std::vector<std::string> lines;
    {
        std::lock_guard<std::mutex> lock(log_mutex);
        lines.swap(log_lines);
    }
    for (auto& line : lines) XPLMDebugString(line.c_str());
}

// ------------------------------------------------------------------------------------------- dataref helpers

namespace xp {
namespace {
std::unordered_map<std::string, XPLMDataRef>& cache() {
    static std::unordered_map<std::string, XPLMDataRef> refs;
    return refs;
}
std::unordered_map<std::string, double>& misses() {  // missing dataref -> when to look again
    static std::unordered_map<std::string, double> names;
    return names;
}
XPLMDataRef find(const std::string& name) {
    auto& refs = cache();
    auto it = refs.find(name);
    if (it != refs.end()) return it->second;
    // A missing dataref is not looked up every frame, but again every few seconds: an aircraft plugin
    // may publish it a little after the aircraft loads.
    double now = now_seconds();
    auto miss = misses().find(name);
    if (miss != misses().end() && now < miss->second) return nullptr;
    XPLMDataRef ref = XPLMFindDataRef(name.c_str());
    if (ref) {
        refs[name] = ref;
        misses().erase(name);
    } else {
        misses()[name] = now + 5;
    }
    return ref;
}
XPLMDataRef need(const std::string& name) {
    XPLMDataRef ref = find(name);
    if (!ref) throw Unavailable("Unknown dataref " + name);
    return ref;
}
}  // namespace

void forget() {
    cache().clear();
    misses().clear();
}

bool has(const std::string& name) { return find(name) != nullptr; }

double number(const std::string& name) {
    XPLMDataRef ref = need(name);
    XPLMDataTypeID t = XPLMGetDataRefTypes(ref);
    if (t & xplmType_Double) return XPLMGetDatad(ref);
    if (t & xplmType_Float) return XPLMGetDataf(ref);
    if (t & xplmType_Int) return XPLMGetDatai(ref);
    if (t & xplmType_FloatArray) {
        float v = 0;
        XPLMGetDatavf(ref, &v, 0, 1);
        return v;
    }
    if (t & xplmType_IntArray) {
        int v = 0;
        XPLMGetDatavi(ref, &v, 0, 1);
        return v;
    }
    throw Unavailable("Dataref is not numeric: " + name);
}

json value(const std::string& name) {
    XPLMDataRef ref = need(name);
    XPLMDataTypeID t = XPLMGetDataRefTypes(ref);
    if ((t & xplmType_Int) && !(t & (xplmType_Float | xplmType_Double))) return (long long)XPLMGetDatai(ref);
    if (t & xplmType_Double) return XPLMGetDatad(ref);
    if (t & xplmType_Float) return double(XPLMGetDataf(ref));
    if (t & xplmType_FloatArray) {
        int n = XPLMGetDatavf(ref, nullptr, 0, 0);
        std::vector<float> v(size_t(std::max(n, 0)));
        if (n > 0) XPLMGetDatavf(ref, v.data(), 0, n);
        json out = json::array();
        for (float f : v) out.push_back(double(f));
        return out;
    }
    if (t & xplmType_IntArray) {
        int n = XPLMGetDatavi(ref, nullptr, 0, 0);
        std::vector<int> v(size_t(std::max(n, 0)));
        if (n > 0) XPLMGetDatavi(ref, v.data(), 0, n);
        json out = json::array();
        for (int i : v) out.push_back((long long)i);
        return out;
    }
    if (t & xplmType_Data) return text(name);
    throw Unavailable("Unsupported dataref type: " + name);
}

std::string text(const std::string& name) {
    XPLMDataRef ref = need(name);
    int n = XPLMGetDatab(ref, nullptr, 0, 0);
    if (n <= 0) return "";
    std::string buf(size_t(n), '\0');
    n = XPLMGetDatab(ref, &buf[0], 0, n);
    buf.resize(size_t(std::max(n, 0)));
    auto nul = buf.find('\0');
    if (nul != std::string::npos) buf.resize(nul);
    return buf;
}

void set_number(const std::string& name, double v) {
    XPLMDataRef ref = need(name);
    XPLMDataTypeID t = XPLMGetDataRefTypes(ref);
    if (!XPLMCanWriteDataRef(ref)) throw Unavailable("Dataref is read-only: " + name);
    if (t & xplmType_Double) XPLMSetDatad(ref, v);
    else if (t & xplmType_Float) XPLMSetDataf(ref, float(v));
    else if (t & xplmType_Int) XPLMSetDatai(ref, int(std::lround(v)));
    else if (t & xplmType_FloatArray) {
        float f = float(v);
        XPLMSetDatavf(ref, &f, 0, 1);
    } else if (t & xplmType_IntArray) {
        int i = int(std::lround(v));
        XPLMSetDatavi(ref, &i, 0, 1);
    } else
        throw Unavailable("Dataref is not numeric: " + name);
}

bool has_command(const std::string& name) { return XPLMFindCommand(name.c_str()) != nullptr; }

void command(const std::string& name) {
    XPLMCommandRef cmd = XPLMFindCommand(name.c_str());
    if (!cmd) throw Unavailable("Unknown command " + name);
    XPLMCommandOnce(cmd);
}

std::string aircraft_file() {
    char file[512] = {0}, path[1024] = {0};
    XPLMGetNthAircraftModel(0, file, path);
    return file;
}
}  // namespace xp

// ------------------------------------------------------------------------------------------- Feed

Feed::Feed(std::function<Names()> names, std::function<json()> extra, double extra_period, bool only_available)
    : names_fn_(std::move(names)), extra_fn_(std::move(extra)), extra_period_(extra_period), only_available_(only_available) {}

json Feed::read() {
    std::unique_lock<std::mutex> lock(mutex_);
    requested_ = now_seconds();
    auto fresh = [&] { return !snapshot_.is_null() && now_seconds() - received_ < .5; };
    if (!cv_.wait_for(lock, std::chrono::seconds(1), fresh)) throw Unavailable("X-Plane telemetry unavailable");
    return snapshot_;
}

void Feed::sample(double now) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (now - requested_ > 10) {  // nobody is watching: stop sampling
        active_ = false;
        snapshot_ = nullptr;
        return;
    }
    if (now < next_sample_) return;
    next_sample_ = now + 0.05;  // 20 Hz, as the RREF subscription
    if (!active_ || now >= extra_due_) {
        // Re-resolve the names with the extras, so datarefs an aircraft publishes later are picked up.
        names_.clear();
        for (auto& kv : names_fn_())
            if (!only_available_ || xp::has(kv.second)) names_.push_back(kv);
        active_ = true;
        try {
            extra_ = extra_fn_();
        } catch (const std::exception&) {
            extra_ = nullptr;
        }
        extra_due_ = now + extra_period_;
    }
    if (extra_.is_null()) return;
    json snap = json::object();
    for (auto& [key, ref] : names_) {
        double v = 0;
        try {
            v = xp::number(ref);
        } catch (const std::exception&) {
            v = 0;  // X-Plane answers RREF requests for unknown datarefs with zero
        }
        if (std::isfinite(v))
            snap[key] = v;
        else
            snap[key] = nullptr;
    }
    for (auto& kv : extra_.items()) snap[kv.key()] = kv.value();
    snap["sampleTime"] = now;
    snapshot_ = std::move(snap);
    received_ = now;
    cv_.notify_all();
}

// ------------------------------------------------------------------------------------------- cockpit.py

namespace cockpit {
namespace {
const std::string RADIO = "sim/cockpit2/radios/actuators/";
const std::string AP = "sim/cockpit2/autopilot/";
const std::string INDICATORS = "sim/cockpit2/radios/indicators/";

using Pairs = std::vector<std::pair<std::string, std::string>>;

const Pairs& refs() {
    static const Pairs r = [] {
        Pairs p = {{"AP", AP + "servos_on"}, {"HDG", AP + "heading_status"}, {"NAV", AP + "nav_status"}, {"APR", AP + "approach_status"},
                   {"ALT", AP + "altitude_hold_status"}, {"VS", AP + "vvi_status"},
                   {"verticalPath", AP + "glideslope_status"}, {"bug", AP + "heading_dial_deg_mag_pilot"},
                   {"altitude", AP + "altitude_dial_ft"}, {"vs", AP + "vvi_dial_fpm"}, {"MIC", RADIO + "audio_com_selection"},
                   {"CDI", RADIO + "HSI_source_select_pilot"}, {"gpsFix", "sim/cockpit2/radios/indicators/gps_nav_id"},
                   {"nav1HasDme", "sim/cockpit2/radios/indicators/nav1_has_dme"},
                   {"nav1DmeNm", "sim/cockpit2/radios/indicators/nav1_dme_distance_nm"},
                   {"nav1DmeId", "sim/cockpit2/radios/indicators/nav1_dme_id"}, {"nav1Id", "sim/cockpit2/radios/indicators/nav1_nav_id"},
                   {"distance", "sim/cockpit2/radios/indicators/gps_dme_distance_nm"}, {"seq", "sim/cockpit/radios/gps_sequencing"},
                   {"senseAlt", "sim/cockpit2/gauges/indicators/altitude_ft_pilot"},
                   {"senseHdg", "sim/cockpit2/gauges/indicators/heading_AHARS_deg_mag_pilot"},
                   {"senseTrk", "sim/cockpit2/gauges/indicators/ground_track_mag_pilot"},
                   {"senseGs", "sim/flightmodel/position/groundspeed"}, {"FD", AP + "flight_director_command_bars_pilot"},
                   {"utc", "sim/time/zulu_time_sec"}, {"flightTime", "sim/time/total_flight_time_sec"},
                   {"onGround", "sim/flightmodel/failures/onground_any"}, {"xpdrCode", RADIO + "transponder_code"}, {"xpdrMode", RADIO + "transponder_mode"},
                   {"xpdrIdent", "sim/cockpit2/radios/indicators/transponder_id"}, {"trueTrack", "sim/flightmodel/position/hpath"},
                   {"desiredTrack", "sim/cockpit/radios/gps_course_degtm"}, {"gpsDots", "sim/cockpit2/radios/indicators/gps_hdef_dots_pilot"},
                   {"bearing", "sim/cockpit2/radios/indicators/gps_bearing_deg_mag"}, {"ias", AP + "airspeed_dial_kts"},
                   {"verticalMode", AP + "altitude_mode"}, {"lat", "sim/flightmodel/position/latitude"},
                   {"lon", "sim/flightmodel/position/longitude"}, {"elevation", "sim/flightmodel/position/elevation"},
                   {"truePsi", "sim/flightmodel/position/true_psi"}, {"magVar", "sim/flightmodel/position/magnetic_variation"},
                   {"cdiScale", "sim/cockpit/radios/gps_cdi_sensitivity"}, {"nmPerDot", "sim/cockpit/radios/gps_hdef_nm_per_dot"}};
        for (std::string radio : {"com1", "nav1"}) {
            std::string suffix = radio == "com1" ? "_833" : "";
            p.push_back({radio + "_active_khz", RADIO + radio + "_frequency_hz" + suffix});
            p.push_back({radio + "_standby_khz", RADIO + radio + "_standby_frequency_hz" + suffix});
            p.push_back({radio + "_volume", RADIO + "audio_volume_" + radio});
        }
        for (std::string rx : {"com1", "com2", "nav1", "nav2"}) p.push_back({"listen_" + rx, RADIO + "audio_selection_" + rx});
        p.push_back({"VNAV", AP + "vnav_status"});
        p.push_back({"TRK", AP + "trk_fpa"});
        p.push_back({"YD", "sim/cockpit2/switches/yaw_damper_on"});
        p.push_back({"lateralMode", AP + "heading_mode"});
        return p;
    }();
    return r;
}

const std::string* lookup(const Pairs& p, const std::string& key) {
    for (auto& kv : p)
        if (kv.first == key) return &kv.second;
    return nullptr;
}

const Pairs& commands() {
    static const Pairs c = [] {
        Pairs p = {{"AP", "sim/autopilot/servos_toggle"}, {"HDG", "sim/autopilot/heading"}, {"NAV", "sim/autopilot/NAV"},
                   {"APR", "sim/autopilot/approach"}, {"ALT", "sim/autopilot/altitude_hold"}, {"VS", "sim/autopilot/vertical_speed"}};
        for (std::string radio : {"com1", "nav1"}) p.push_back({"swap_" + radio, "sim/radios/" + radio + "_standy_flip"});
        for (std::string key : {"heading_up", "heading_down", "altitude_up", "altitude_down", "vertical_speed_up", "vertical_speed_down"})
            p.push_back({key, "sim/autopilot/" + key});
        p.push_back({"VNAV", "sim/GPS/g1000n3_vnv"});
        p.push_back({"ident", "sim/transponder/transponder_ident"});
        p.push_back({"TOGA", "sim/autopilot/take_off_go_around"});
        p.push_back({"FD", "sim/autopilot/fdir_command_bars_toggle"});
        p.push_back({"IAS", "sim/autopilot/level_change"});
        p.push_back({"LVL", "sim/autopilot/return_to_level"});
        p.push_back({"TRK", "sim/autopilot/trkfpa"});
        p.push_back({"YD", "sim/systems/yaw_damper_toggle"});
        for (std::string mic : {"com1", "com2"}) p.push_back({"mic_" + mic, "sim/audio_panel/transmit_audio_" + mic});
        for (std::string radio : {"com2", "nav2", "adf1"}) p.push_back({"swap_" + radio, "sim/radios/" + radio + "_standy_flip"});
        return p;
    }();
    return c;
}

// Radio stack page (/avionics). Kept out of refs() so a dataref an aircraft lacks can't stall the GTN feed.
const Pairs& radio_refs() {
    static const Pairs r = {{"com2_standby_khz", RADIO + "com2_standby_frequency_hz_833"},
                            {"nav2_standby_khz", RADIO + "nav2_standby_frequency_hz"},
                            {"adf1_standby_khz", RADIO + "adf1_standby_frequency_hz"},
                            {"adfMode", RADIO + "adf1_power"},
                            {"listen_adf1", RADIO + "audio_selection_adf1"},
                            {"listen_dme", RADIO + "audio_dme_enabled"},
                            {"listen_mkr", RADIO + "audio_marker_enabled"}};
    return r;
}

const char* STRINGS[] = {"gpsFix", "nav1DmeId", "nav1Id"};

Pairs g5_names() {
    const std::string gauges = "sim/cockpit2/gauges/indicators/", hsi = "sim/cockpit2/radios/indicators/hsi_";
    Pairs names;
    for (std::string key : {"senseAlt", "senseHdg", "bug", "altitude", "CDI", "FD", "AP", "verticalMode", "senseGs", "distance", "seq",
                            "nav1HasDme", "nav1DmeNm"})
        names.push_back({key, *lookup(refs(), key)});
    Pairs more = {{"track", *lookup(refs(), "senseTrk")},
                  {"gpsBearing", *lookup(refs(), "bearing")},
                  {"nav1Bearing", "sim/cockpit2/radios/indicators/nav1_bearing_deg_mag"},
                  {"nav2HasDme", "sim/cockpit2/radios/indicators/nav2_has_dme"},
                  {"nav2DmeNm", "sim/cockpit2/radios/indicators/nav2_dme_distance_nm"},
                  {"pitch", "sim/cockpit/gyros/the_ind_ahars_pilot_deg"},
                  {"roll", "sim/cockpit/gyros/phi_ind_ahars_pilot_deg"},
                  {"speed", gauges + "airspeed_kts_pilot"},
                  {"vsi", gauges + "vvi_fpm_pilot"},
                  {"slip", gauges + "slip_deg"},
                  {"baro", "sim/cockpit2/gauges/actuators/barometer_setting_in_hg_pilot"},
                  {"gpsObs", "sim/cockpit/radios/gps_obs_degm"},
                  {"obs", RADIO + "hsi_obs_deg_mag_pilot"},
                  {"gpsCourse", "sim/cockpit/radios/gps_course_degtm"},
                  {"deviation", hsi + "hdef_dots_pilot"},
                  {"hasCourse", hsi + "display_horizontal_pilot"},
                  {"toFrom", hsi + "flag_from_to_pilot"},
                  {"glide", hsi + "vdef_dots_pilot"},
                  {"hasGlide", hsi + "display_vertical_pilot"},
                  {"fdPitch", "sim/cockpit/autopilot/flight_director_pitch"},
                  {"fdRoll", "sim/cockpit/autopilot/flight_director_roll"},
                  {"lateralMode", AP + "heading_mode"},
                  {"yawDamper", "sim/cockpit2/switches/yaw_damper_on"},
                  {"tas", gauges + "true_airspeed_kts_pilot"},
                  {"oat", "sim/weather/aircraft/temperature_ambient_deg_c"},
                  {"windSpeed", gauges + "wind_speed_kts"},
                  {"windHeading", gauges + "wind_heading_deg_mag"}};
    names.insert(names.end(), more.begin(), more.end());
    return names;
}

json g5_speeds() {
    std::string path = xp::text("sim/aircraft/view/acf_relative_path");
    std::replace(path.begin(), path.end(), '\\', '/');
    // Laminar C172 Pilot Operating Manual, Operational Speeds, p. 50.
    if (path == "Aircraft/Laminar Research/Cessna 172 SP/Cessna_172SP_G1000.acf" || path == "Aircraft/Laminar Research/Cessna 172 SP/Cessna_172SP.acf")
        return json{{"Vr", 55}, {"Vx", 62}, {"Vg", 68}, {"Vy", 74}, {"Vso", 40}, {"Vs1", 48}, {"Vfe", 85}, {"Vno", 129}, {"Vne", 163}};
    // Cessna T210 (T210L build, Carenado / REP T210M), matched by file name so any install folder works.
    std::string file = path.substr(path.rfind('/') + 1);
    if (file == "Car_Centurion.acf")
        return json{{"Vx", 80}, {"Vg", 85}, {"Vy", 97}, {"Vso", 55}, {"Vs1", 68}, {"Vfe", 115}, {"Vno", 165}, {"Vne", 195}};
    if (file == "T210L.acf")
        return json{{"Vx", 80}, {"Vg", 85}, {"Vy", 98}, {"Vso", 55}, {"Vs1", 68}, {"Vfe", 105}, {"Vno", 168}, {"Vne", 199}};
    // Any other aircraft: the speed arcs from its Plane Maker limits (KIAS). No takeoff/climb bugs.
    json speeds = json::object();
    for (auto [key, name] : {std::pair{"Vso", "acf_Vso"}, {"Vs1", "acf_Vs"}, {"Vfe", "acf_Vfe"}, {"Vno", "acf_Vno"}, {"Vne", "acf_Vne"}}) {
        std::string ref = std::string("sim/aircraft/view/") + name;
        if (!xp::has(ref)) continue;
        double v = xp::number(ref);
        if (v > 0) speeds[key] = (long long)std::lround(v);
    }
    return speeds.contains("Vne") ? speeds : json(nullptr);
}

Pairs radio_names() {
    Pairs names = {{"mic", *lookup(refs(), "MIC")},
                   {"xpdrCode", *lookup(refs(), "xpdrCode")},
                   {"xpdrMode", *lookup(refs(), "xpdrMode")},
                   {"xpdrIdent", *lookup(refs(), "xpdrIdent")},
                   {"pressureAlt", "sim/flightmodel2/position/pressure_altitude"},
                   {"adfActive", RADIO + "adf1_frequency_hz"},
                   {"adfStandby", RADIO + "adf1_standby_frequency_hz"},
                   {"adfMode", RADIO + "adf1_power"}};
    for (std::string radio : {"com1", "com2"}) {
        names.push_back({radio + "Active", RADIO + radio + "_frequency_hz_833"});
        names.push_back({radio + "Standby", RADIO + radio + "_standby_frequency_hz_833"});
    }
    for (std::string radio : {"nav1", "nav2"}) {
        names.push_back({radio + "Active", RADIO + radio + "_frequency_hz"});
        names.push_back({radio + "Standby", RADIO + radio + "_standby_frequency_hz"});
        for (auto& [key, ref] : Pairs{{"HasDme", "has_dme"}, {"DmeNm", "dme_distance_nm"}, {"DmeKt", "dme_speed_kts"}, {"DmeMin", "dme_time_min"}})
            names.push_back({radio + key, INDICATORS + radio + "_" + ref});
    }
    for (std::string rx : {"com1", "com2", "nav1", "nav2"}) names.push_back({"listen_" + rx, *lookup(refs(), "listen_" + rx)});
    for (std::string key : {"listen_adf1", "listen_dme", "listen_mkr"}) names.push_back({key, *lookup(radio_refs(), key)});
    for (std::string marker : {"outer", "middle", "inner"}) names.push_back({marker + "Marker", INDICATORS + marker + "_marker_lit"});
    return names;
}

Feed& cockpit_feed() {
    static Feed feed(
        [] {
            Pairs names;
            for (auto& kv : refs())
                if (std::none_of(std::begin(STRINGS), std::end(STRINGS), [&](const char* s) { return kv.first == s; })) names.push_back(kv);
            return names;
        },
        [] {
            json extra = json::object();
            for (const char* key : STRINGS) {
                try {
                    extra[key] = xp::text(*lookup(refs(), key));
                } catch (const std::exception&) {
                    extra[key] = "";  // not resolvable while X-Plane is at the main menu
                }
            }
            return extra;
        },
        .5, false);
    return feed;
}

Feed& g5_feed() {
    static Feed feed(g5_names,
                     [] {
                         try {
                             return json{{"speeds", g5_speeds()}};
                         } catch (const std::exception&) {
                             return json{{"speeds", nullptr}};
                         }
                     },
                     3, false);
    return feed;
}

Feed& radio_feed() {
    static Feed feed(radio_names,
                     [] {
                         json result = json::object();
                         for (std::string radio : {"nav1", "nav2"}) {
                             try {
                                 result[radio + "Id"] = xp::text(INDICATORS + radio + "_nav_id");
                             } catch (const std::exception&) {
                                 result[radio + "Id"] = "";
                             }
                         }
                         return result;
                     },
                     1, true);
    return feed;
}

double num(const json& j, const std::string& key) {
    return j.contains(key) && j[key].is_number() ? j[key].get<double>() : 0;
}
}  // namespace

std::string ref(const std::string& key) {
    auto* r = lookup(refs(), key);
    if (!r) throw Unavailable("Unknown key " + key);
    return *r;
}

void sample(double now) {
    cockpit_feed().sample(now);
    g5_feed().sample(now);
    radio_feed().sample(now);
}

json state() {
    json result = cockpit_feed().read();
    double vertical = num(result, "verticalMode"), lateral = num(result, "lateralMode");
    result["IAS"] = vertical == 5 ? 2 : 0;
    result["LVL"] = (lateral == 0 && (vertical == 3 || vertical == 4)) ? 2 : 0;
    for (const char* key : {"nav1_active_khz", "nav1_standby_khz"})
        if (result.contains(key) && result[key].is_number()) result[key] = result[key].get<double>() * 10;
    return result;
}

json g5_state() { return g5_feed().read(); }

json radio_state() {
    json result = radio_feed().read();
    for (const char* key : {"nav1Active", "nav1Standby", "nav2Active", "nav2Standby"})
        if (result.contains(key) && result[key].is_number()) result[key] = (long long)py_round(result[key].get<double>()) * 10;
    for (auto& kv : result.items()) {
        const std::string& k = kv.key();
        if ((ends_with(k, "Active") || ends_with(k, "Standby") || k == "mic" || k == "xpdrCode" || k == "xpdrMode" || k == "adfMode") &&
            kv.value().is_number())
            kv.value() = (long long)py_round(kv.value().get<double>());
    }
    return result;
}

double read(const std::string& key) {
    std::string name = ref(key);
    return main_thread().call([name] { return xp::number(name); });
}

void command(const std::string& name) {
    main_thread().call([name] { xp::command(name); });
}

namespace {
// Aircraft with their own ADF panel (CIS Navajo Chieftain, ...) put adf1_power back every frame from their knob, so a
// written value doesn't stick. They do follow X-Plane's ADF commands, which turn that knob: try the command for the
// mode, then step the knob towards it.
template <typename Check>
bool adf_mode_by_command(long long mode, Check check) {
    const std::string power = RADIO + "adf1_power";
    auto settled = [&] {
        for (int frame = 0; frame < 10; ++frame)
            if (main_thread().call(check)) return true;
        return false;
    };
    std::string direct = "sim/radios/adf1_power_mode_" + std::to_string(mode);
    if (main_thread().call([direct] { return xp::has_command(direct); })) {
        main_thread().call([direct] { xp::command(direct); });
        if (settled()) return true;
    }
    for (int step = 0; step < 4; ++step) {
        double now = main_thread().call([power] { return xp::number(power); });
        if (std::fabs(now - double(mode)) <= 0.05) return true;
        std::string cmd = std::string("sim/radios/adf1_power_mode_") + (now < double(mode) ? "up" : "down");
        if (!main_thread().call([cmd] { return xp::has_command(cmd); })) return false;
        main_thread().call([cmd] { xp::command(cmd); });
        if (settled()) return true;
        double after = main_thread().call([power] { return xp::number(power); });
        if (std::fabs(after - now) <= 0.05) return false;  // the knob didn't move: give up
    }
    return false;
}
}  // namespace

// A GFC 500 arms altitude capture by itself in VS and IAS. KFC-style autopilots (the Carenado T210M's KFC 225)
// wait for an ARM press this panel doesn't have, and fly through the selected altitude. Runs a frame after the change.
void arm_altitude_capture() {
    main_thread().call([] {
        try {
            bool vs = xp::number(AP + "vvi_status") > 0, ias = xp::number(AP + "speed_status") > 0;
            if ((!vs && !ias) || xp::number(AP + "altitude_hold_status") != 0 || xp::number(AP + "altitude_hold_armed") != 0) return;
            double ahead = xp::number(AP + "altitude_dial_ft") - xp::number("sim/cockpit2/gauges/indicators/altitude_ft_pilot");
            double rate = vs ? xp::number(AP + "vvi_dial_fpm") : xp::number("sim/cockpit2/gauges/indicators/vvi_fpm_pilot");
            if (std::fabs(ahead) > 50 && ahead * rate > 0) xp::command("sim/autopilot/altitude_arm");
        } catch (const Unavailable&) {
        }
    });
}

void control(const std::string& action, const json& jvalue) {
    if (auto* cmd = lookup(commands(), action)) {
        command(*cmd);
        if (action == "VS" || action == "IAS") arm_altitude_capture();
        return;
    }
    if (!jvalue.is_number_integer()) throw BadRequest("Expected integer");
    long long value = jvalue.get<long long>();
    double target = double(value);
    bool valid = false;
    if (action == "com1_standby_khz" || action == "com2_standby_khz") {
        valid = 118000 <= value && value <= 136990 && value % 5 == 0 && value % 25 != 20;
    } else if (action == "nav1_standby_khz" || action == "nav2_standby_khz") {
        valid = 108000 <= value && value <= 117950 && value % 50 == 0;
        target = double(py_floor_div(value, 10));
    } else if (action == "adf1_standby_khz") {
        valid = 100 <= value && value <= 1799;
    } else if (action == "com1_volume" || action == "nav1_volume") {
        valid = 0 <= value && value <= 100;
        target = double(value) / 100;
    } else if (action == "adfMode") {
        valid = value >= 0 && value <= 3;  // off, antenna, ADF, tone (BFO)
    } else if (action == "baro_hundredths") {
        valid = 2200 <= value && value <= 3299;
        target = double(value) / 100;
    } else if (action == "xpdrCode") {
        std::string digits = std::to_string(value);
        valid = 0 <= value && value <= 7777 && digits.find_first_not_of("01234567") == std::string::npos;
    } else if (action == "xpdrMode") {
        valid = value >= 0 && value <= 3;  // off, standby, on, altitude
    } else if (action == "CDI") {
        valid = value == 0 || value == 2;
    } else if (action == "course" || action == "gps_obs") {
        valid = 0 <= value && value < 360;
    } else if (action == "bug" || action == "altitude" || action == "vs" || action == "ias") {
        long long low = action == "bug" ? 0 : action == "altitude" ? -1000 : action == "vs" ? -9999 : 1;
        long long high = action == "bug" ? 360 : action == "altitude" ? 99999 : action == "vs" ? 9999 : 999;
        valid = low <= value && value <= high;
        if (action == "bug") target = double(((value % 360) + 360) % 360);
    } else if (starts_with(action, "listen_") && (lookup(refs(), action) || lookup(radio_refs(), action))) {
        valid = value == 0 || value == 1;
    } else {
        throw BadRequest("Unknown control");
    }
    if (!valid) throw BadRequest("Invalid frequency or switch value");
    std::string act = action;
    auto write = [act, target]() {
        std::string name;
        if (act == "baro_hundredths") {
            name = "sim/cockpit2/gauges/actuators/barometer_setting_in_hg_pilot";
        } else if (act == "gps_obs") {
            if (xp::number(ref("CDI")) != 2 || xp::number(ref("seq")) != 1) throw BadRequest("Select GPS OBS on navigator");
            name = "sim/cockpit/radios/gps_obs_degm";
        } else if (act == "course") {
            double receiver = xp::number(ref("CDI"));
            if (receiver != 0 && receiver != 1) throw BadRequest("Select a VLOC source to adjust course");
            name = RADIO + "nav" + std::to_string(int(receiver) + 1) + "_obs_deg_mag_pilot";
        } else {
            auto* r = lookup(refs(), act);
            if (!r) r = lookup(radio_refs(), act);
            name = *r;
        }
        xp::set_number(name, target);
        return name;
    };
    std::string name = main_thread().call(write);
    auto check = [act, target, name]() {
        double actual = xp::number(name);
        if (act == "bug") actual = std::fmod(std::fmod(actual, 360) + 360, 360);
        return std::fabs(actual - target) <= (act == "baro_hundredths" ? 0.001 : 0.05);
    };
    // Read back on the next frame too, in case the aircraft applies the value in its own flight loop.
    if (main_thread().call(check) || main_thread().call(check)) {
        if (act == "altitude" || act == "vs") arm_altitude_capture();
        return;
    }
    if (act == "adfMode" && adf_mode_by_command(value, check)) return;
    double held = main_thread().call([name] { return xp::number(name); });
    throw Unavailable("Aircraft did not accept the selected value (" + name + " stayed at " + std::to_string((long long)py_round(held)) + ")");
}

// --- engine monitor

namespace {
struct Profile {
    long long count = 0;
    json limits = json::object();
    std::optional<bool> itt_is_c;  // Plane Maker's ITT unit; ITT_deg_C follows it despite its name
};

// TIT in °F from the ITT_deg_C dataref, which X-Plane reports in the aircraft's own unit (acf/_ITT_is_C).
double tit_fahrenheit(const Profile& profile, double value) {
    return profile.itt_is_c == std::optional<bool>(false) ? value : value * 1.8 + 32;
}

Profile engine_profile(const fs::path& path) {
    static std::mutex m;
    static std::map<std::string, std::pair<long long, Profile>> cache;
    std::error_code ec;
    long long stamp = (long long)fs::last_write_time(path, ec).time_since_epoch().count();
    std::string key = u8string(path);
    {
        std::lock_guard<std::mutex> lock(m);
        auto it = cache.find(key);
        if (it != cache.end() && it->second.first == stamp) return it->second.second;
    }
    // Plane Maker > Systems > Limits: numeric redlines and separately enabled yellow arcs.
    std::map<std::string, double> fields;
    const char* prefixes[] = {"P acf/_red_", "P acf/_green_", "P acf/_yel_", "P acf/_RSC_redline_ENGN ", "P _engn/0/_RSC_redline_ENGN ",
                              "P acf/_num_cylinders ", "P acf/_FF_is_lbsph ", "P acf/_CHT_is_C ", "P acf/_EGT_is_C ", "P acf/_ITT_is_C ",
                              "P acf/_oilT_is_C ", "P acf/_pwr_is_pcnt "};
    std::ifstream in(path, std::ios::binary);
    if (!in) throw Unavailable("Cannot read aircraft");
    std::string line;
    while (std::getline(in, line)) {
        if (std::none_of(std::begin(prefixes), std::end(prefixes), [&](const char* p) { return starts_with(line, p); })) continue;
        auto parts = split_ws(line);
        if (parts.size() < 3) continue;
        try {
            double number = to_float(join(parts, " ", 2));
            if (std::isfinite(number)) fields[parts[1]] = number;
        } catch (const BadRequest&) {
        }
    }
    auto get = [&](const std::string& k) -> std::optional<double> {
        auto it = fields.find(k);
        return it == fields.end() ? std::nullopt : std::optional<double>(it->second);
    };
    Profile profile;
    long long count = (long long)get("acf/_num_cylinders").value_or(0);
    profile.count = (1 <= count && count <= 12) ? count : 0;
    if (auto itt_c = get("acf/_ITT_is_C"); itt_c && (*itt_c == 0 || *itt_c == 1)) profile.itt_is_c = *itt_c == 1;
    auto rpm = get("_engn/0/_RSC_redline_ENGN");
    if (!rpm || *rpm == 0) rpm = get("acf/_RSC_redline_ENGN");
    if (rpm && *rpm > 0) profile.limits["rpm"] = json{{"redHigh", *rpm}};
    const std::pair<const char*, const char*> sources[] = {{"egt", "EGT"}, {"cht", "CHT"}, {"tit", "ITT"}, {"oilT", "oilT"}, {"oilP", "oilP"},
                                                           {"map", "MP"},   {"flow", "FF"},  {"amps", "bat_amp"}, {"power", "pwr"}, {"fuelP", "fuelP"}};
    for (auto& [key, source] : sources) {
        double scale = 1, offset = 0;
        std::string k = key, src = source;
        if (k == "egt" || k == "cht" || k == "tit" || k == "oilT") {
            auto is_c = get("acf/_" + src + "_is_C");
            if (!is_c || (*is_c != 0 && *is_c != 1)) continue;
            if (*is_c) scale = 1.8, offset = 32;
        }
        if (k == "power" && get("acf/_pwr_is_pcnt") != std::optional<double>(1)) continue;
        if (k == "flow") {
            auto mass = get("acf/_FF_is_lbsph");
            if (!mass || (*mass != 0 && *mass != 1)) continue;
            if (*mass) scale = 1.0 / 6;
        }
        json band = json::object();
        for (auto& [side, name] : {std::make_pair("lo", "Low"), std::make_pair("hi", "High")}) {
            auto red = get(std::string("acf/_red_") + side + "_" + src);
            if (!red || *red == 0) continue;
            band[std::string("red") + name] = py_round(*red * scale + offset, 4);
            auto green = get(std::string("acf/_green_") + side + "_" + src);
            if (get(std::string("acf/_yel_") + side + "_" + src) == std::optional<double>(1) && green) {
                if ((std::string(side) == "lo" && *red < *green) || (std::string(side) == "hi" && *red > *green))
                    band[std::string("yellow") + name] = py_round(*green * scale + offset, 4);
            }
        }
        if (!band.empty()) profile.limits[k] = band;
    }
    std::lock_guard<std::mutex> lock(m);
    if (cache.size() > 16) cache.clear();
    cache[key] = {stamp, profile};
    return profile;
}
}  // namespace

// SimCoders REP replaces the engine model; its own gauges are what the cockpit shows. Detected by its
// datarefs, so it works for any REP aircraft folder. Readings are already °F / psi / rpm.
void rep_engine(json& result, const json& gallons) {
    const std::string rep = "simcoders/rep/";
    const Pairs names = {{"egt", rep + "engine_0/egt/egt_f"},
                         {"cht", rep + "engine_0/CHTs_f"},
                         {"tit", rep + "engine/turbo_0/tit_f"},
                         {"oilT", rep + "cockpit2/gauges/indicators/oil_temp_f_0"},
                         {"oilP", rep + "cockpit2/gauges/indicators/oil_press_psi_0"},
                         {"rpm", rep + "cockpit2/gauges/indicators/engine_0_rpm"},
                         {"flow", rep + "indicators/fuel/fuel_flow_0"}};
    json v = main_thread().call([names] {
        json out = json::object();
        for (auto& [k, n] : names) {
            try {
                if (xp::has(n)) out[k] = xp::value(n);
            } catch (const std::exception&) {
            }
        }
        return out;
    });
    if (v.empty()) return;  // not a REP aircraft
    auto num = [](const json& j) { return j.is_number() && std::isfinite(j.get<double>()) ? j : json(); };
    for (auto key : {"egt", "cht"}) {
        if (!v.contains(key) || !v[key].is_array()) continue;
        json temps = json::array();
        for (size_t i = 0; i < 6; ++i) temps.push_back(i < v[key].size() ? num(v[key][i]) : json());
        result[key] = temps;
    }
    for (auto key : {"oilT", "oilP", "rpm"})
        if (v.contains(key)) result[key] = num(v[key]);
    if (v.contains("tit") && num(v["tit"]).is_number()) result["tit"] = json::array({v["tit"]});
    // ponytail: assumes REP fuel_flow_0 is kg/s like X-Plane's; check against the REP gauge in the sim.
    if (v.contains("flow") && num(v["flow"]).is_number() && v["flow"].get<double>() >= 0) {
        double gph = v["flow"].get<double>() * 3600 / (6 * .45359237);
        if (gph < 0.05) gph = 0;  // same zero floor as X-Plane's own flow, so a stopped engine has no endurance
        result["flow"] = gph;
        result["minutes"] = gph > 0 && gallons.is_number() ? json(60 * gallons.get<double>() / gph) : json();
    }
    // REP replaces X-Plane's engine model, so X-Plane's power output is meaningless (34% at 29" / 2450 RPM).
    // ponytail: % power ~ MAP x RPM against the TSIO-520-R rating (36.5" at 2700 RPM); within a few % of the POH
    // cruise table ROP, reads high lean of peak. Swap for the POH table if that matters.
    if (result.contains("map") && result["map"].is_number() && result.contains("rpm") && result["rpm"].is_number())
        result["power"] = std::clamp(100 * result["map"].get<double>() / 36.5 * result["rpm"].get<double>() / 2700, 0.0, 120.0);
    // T210M POH figure 2-3, merged over the .acf markings so TIT and the rest are kept.
    json& limits = result["limits"];
    if (!limits.is_object()) limits = json::object();
    limits["oilP"] = {{"redLow", 10}, {"redHigh", 100}};
    limits["oilT"] = {{"redHigh", 240}};
    limits["cht"] = {{"redHigh", 460}};
    limits["map"] = {{"yellowHigh", 30}, {"redHigh", 36.5}};
    limits["rpm"] = {{"yellowHigh", 2500}, {"redHigh", 2700}};
    limits["flow"] = {{"redHigh", 31}};
}

json engine_monitor(const fs::path& install) {
    const std::string ind = "sim/cockpit2/engine/indicators/";
    Pairs names = {{"rpm", ind + "engine_speed_rpm"},
                   {"map", ind + "MPR_in_hg"},
                   {"watts", ind + "power_watts"},
                   {"rated", "sim/aircraft/engine/acf_pmax_per_engine"},
                   {"flow", ind + "fuel_flow_kg_sec"},
                   {"oilP", ind + "oil_pressure_psi"},
                   {"oilT", ind + "oil_temperature_deg_C"},
                   {"oilC", "sim/aircraft/engine/acf_oilT_is_C"},
                   {"egt", "sim/flightmodel2/engines/EGT_CYL_cel"},
                   {"cht", "sim/flightmodel2/engines/CHT_CYL_cel"},
                   {"bus", "sim/cockpit2/electrical/bus_volts"},
                   {"amps", "sim/cockpit2/electrical/battery_amps"},
                   {"oat", "sim/weather/aircraft/temperature_ambient_deg_c"},
                   {"path", "sim/aircraft/view/acf_relative_path"},
                   {"used", "sim/cockpit2/fuel/fuel_totalizer_sum_kg"},
                   {"remaining", "sim/flightmodel/weight/m_fuel_total"},
                   {"engines", "sim/aircraft/engine/acf_num_engines"},
                   {"itt", ind + "ITT_deg_C"},
                   {"critalt", "sim/aircraft/engine/acf_critalt"},
                   {"type", "sim/aircraft/prop/acf_en_type"}};
    json values = main_thread().call([names] {
        json v = json::object();
        for (auto& [k, n] : names) {
            try {
                v[k] = xp::has(n) ? xp::value(n) : json();
            } catch (const std::exception&) {
                v[k] = nullptr;
            }
        }
        return v;
    });
    auto first = [&](const std::string& k) -> json {
        const json& a = values[k];
        if (a.is_array() && !a.empty() && a[0].is_number() && std::isfinite(a[0].get<double>())) return a[0];
        return nullptr;
    };
    Profile profile;
    std::string relative = values["path"].is_string() ? values["path"].get<std::string>() : "";
    if (!relative.empty()) {
        std::error_code ec;
        fs::path root = fs::weakly_canonical(install, ec);
        fs::path acf = fs::weakly_canonical(install / u8path(relative), ec);
        std::string ext = upper(u8string(acf.extension()));
        auto rel = acf.lexically_relative(root);
        if (!ec && ext == ".ACF" && !rel.empty() && *rel.begin() != "..") {
            try {
                profile = engine_profile(acf);
            } catch (const std::exception&) {
            }
        }
    }
    // US gallons of aviation gasoline, using the nominal 6.0 lb/US gal.
    const double kg_per_gal = 6 * .45359237;
    json rated = first("rated"), watts = first("watts"), oil = first("oilT");
    json used = values["used"], remaining = values["remaining"], flows = values["flow"], n = values["engines"];
    json flow;
    if (n.is_number_integer() && flows.is_array() && n.get<long long>() > 0 && n.get<long long>() <= (long long)flows.size()) {
        bool ok = true;
        double sum = 0;
        for (long long i = 0; i < n.get<long long>(); ++i) {
            double f = flows[size_t(i)].get<double>();
            if (!std::isfinite(f) || f < 0) ok = false;
            sum += f;
        }
        if (ok) {
            double gph = sum * 3600 / kg_per_gal;
            // X-Plane can leave a tiny positive flow after shutdown. Match the 0.1 GPH display.
            flow = gph < 0.05 ? 0.0 : gph;
        }
    }
    json gallons;
    if (remaining.is_number() && std::isfinite(remaining.get<double>()) && remaining.get<double>() >= 0)
        gallons = remaining.get<double>() / kg_per_gal;
    auto cylinder_temps = [&](const std::string& k) {
        json out = json::array();
        if (values[k].is_array())
            for (size_t i = 0; i < values[k].size() && (long long)i < profile.count; ++i) {
                double t = values[k][i].get<double>();
                out.push_back(std::isfinite(t) ? json(t * 1.8 + 32) : json());
            }
        return out;
    };
    json limits = profile.limits;
    if (!(n.is_number() && n.get<double>() == 1) && limits.contains("flow")) limits.erase("flow");
    // Turbocharged piston: reciprocating engine (acf_en_type 0/1) with a turbo critical altitude.
    json kinds = values["type"], crit = values["critalt"];
    bool turbo = kinds.is_array() && !kinds.empty() && (kinds[0] == 0 || kinds[0] == 1) && crit.is_number() && crit.get<double>() > 0;
    json tit = json::array();
    if (turbo && values["itt"].is_array() && n.is_number_integer() && n.get<long long>() > 0)
        for (size_t i = 0; i < values["itt"].size() && (long long)i < n.get<long long>(); ++i) {
            double t = values["itt"][i].get<double>();
            if (std::isfinite(t)) tit.push_back(tit_fahrenheit(profile, t));
        }
    if (tit.empty() && limits.contains("tit")) limits.erase("tit");
    json result;
    result["limits"] = limits;
    result["rpm"] = first("rpm");
    result["map"] = first("map");
    result["power"] = (rated.is_number() && rated.get<double>() > 0 && watts.is_number()) ? json(100 * watts.get<double>() / rated.get<double>()) : json();
    result["egt"] = cylinder_temps("egt");
    result["cht"] = cylinder_temps("cht");
    result["oilP"] = first("oilP");
    json oilC = values["oilC"];
    if (oil.is_number() && oilC.is_number())
        result["oilT"] = oilC.get<double>() != 0 ? oil.get<double>() * 1.8 + 32 : oil.get<double>();
    else
        result["oilT"] = nullptr;
    result["bus"] = first("bus");
    result["amps"] = first("amps");
    result["oat"] = values["oat"];
    result["flow"] = flow;
    result["used"] = (used.is_number() && used.get<double>() >= 0) ? json(used.get<double>() / kg_per_gal) : json();
    result["remaining"] = gallons;
    result["minutes"] = (flow.is_number() && flow.get<double>() != 0 && gallons.is_number()) ? json(60 * gallons.get<double>() / flow.get<double>()) : json();
    if (!tit.empty()) result["tit"] = tit;
    rep_engine(result, gallons);
    return result;
}


// --- engine panel (/engines): every engine side by side, for twins as well as singles

json engines_state(const fs::path& install) {
    const std::string ind = "sim/cockpit2/engine/indicators/";
    const Pairs names = {{"rpm", ind + "engine_speed_rpm"},
                         {"map", ind + "MPR_in_hg"},
                         {"flow", ind + "fuel_flow_kg_sec"},
                         {"fuelP", ind + "fuel_pressure_psi"},
                         {"oilP", ind + "oil_pressure_psi"},
                         {"oilT", ind + "oil_temperature_deg_C"},
                         {"chtEngine", ind + "CHT_deg_cel"},
                         {"itt", ind + "ITT_deg_C"},
                         {"egt", "sim/flightmodel2/engines/EGT_CYL_cel"},
                         {"cht", "sim/flightmodel2/engines/CHT_CYL_cel"},
                         {"burning", "sim/flightmodel2/engines/engine_is_burning_fuel"},
                         {"genAmps", "sim/cockpit2/electrical/generator_amps"},
                         {"bus", "sim/cockpit2/electrical/bus_volts"},
                         {"oat", "sim/weather/aircraft/temperature_ambient_deg_c"},
                         {"oilC", "sim/aircraft/engine/acf_oilT_is_C"},
                         {"engines", "sim/aircraft/engine/acf_num_engines"},
                         {"critalt", "sim/aircraft/engine/acf_critalt"},
                         {"type", "sim/aircraft/prop/acf_en_type"},
                         {"path", "sim/aircraft/view/acf_relative_path"},
                         {"used", "sim/cockpit2/fuel/fuel_totalizer_sum_kg"},
                         {"remaining", "sim/flightmodel/weight/m_fuel_total"},
                         {"tankKg", "sim/cockpit2/fuel/fuel_quantity"},
                         {"tankRatio", "sim/aircraft/overflow/acf_tank_rat"},
                         {"tankX", "sim/aircraft/overflow/acf_tank_X"},
                         {"fuelMax", "sim/aircraft/weight/acf_m_fuel_tot"}};
    json v = main_thread().call([names] {
        json out = json::object();
        for (auto& [k, n] : names) {
            try {
                out[k] = xp::has(n) ? xp::value(n) : json();
            } catch (const std::exception&) {
                out[k] = nullptr;
            }
        }
        return out;
    });
    auto finite = [](const json& j) { return j.is_number() && std::isfinite(j.get<double>()); };
    // Element i of an array dataref, or null when the aircraft does not publish it.
    auto at = [&](const std::string& k, size_t i) -> json {
        const json& a = v[k];
        if (a.is_array() && i < a.size() && finite(a[i])) return a[i];
        return nullptr;
    };
    auto scalar = [&](const std::string& k) -> json {
        const json& a = v[k];
        if (finite(a)) return a;
        if (a.is_array() && !a.empty() && finite(a[0])) return a[0];
        return nullptr;
    };
    json n_ref = scalar("engines");
    size_t count = n_ref.is_number() ? size_t(std::clamp(n_ref.get<double>(), 0.0, 16.0)) : 0;
    if (count == 0 && v["rpm"].is_array() && !v["rpm"].empty()) count = 1;

    Profile profile;
    std::string relative = v["path"].is_string() ? v["path"].get<std::string>() : "";
    if (!relative.empty()) {
        std::error_code ec;
        fs::path root = fs::weakly_canonical(install, ec);
        fs::path acf = fs::weakly_canonical(install / u8path(relative), ec);
        auto rel = acf.lexically_relative(root);
        if (!ec && upper(u8string(acf.extension())) == ".ACF" && !rel.empty() && *rel.begin() != "..") {
            try {
                profile = engine_profile(acf);
            } catch (const std::exception&) {
            }
        }
    }
    // The per-cylinder arrays hold one block of cylinders per engine (16 engines x 12 cylinders in X-Plane 12).
    // Derive the block size from the per-engine array length, so another layout falls back to engine values.
    size_t slots = v["rpm"].is_array() ? v["rpm"].size() : 0;
    auto stride = [&](const std::string& k) -> size_t {
        size_t size = v[k].is_array() ? v[k].size() : 0;
        if (!slots || !size || size % slots) return count == 1 ? size : 0;
        return size / slots;
    };
    size_t cylinders = size_t(profile.count), egt_stride = stride("egt"), cht_stride = stride("cht");
    const double kg_per_gal = 6 * .45359237;  // US gallons of avgas at 6.0 lb/gal, as the engine monitor
    json crit = scalar("critalt"), type = scalar("type");
    bool turbo = type.is_number() && (type.get<double>() == 0 || type.get<double>() == 1) && crit.is_number() && crit.get<double>() > 0;
    json oilC = scalar("oilC");
    auto to_f = [](double c) { return c * 1.8 + 32; };

    json engines = json::array();
    double total_flow = 0;
    bool flow_ok = count > 0;
    for (size_t e = 0; e < count; ++e) {
        json engine = json::object();
        json burning = at("burning", e);
        engine["running"] = burning.is_number() ? json(burning.get<double>() != 0) : json();
        engine["rpm"] = at("rpm", e);
        engine["map"] = at("map", e);
        json flow = at("flow", e);
        if (flow.is_number() && flow.get<double>() >= 0) {
            double gph = flow.get<double>() * 3600 / kg_per_gal;
            total_flow += gph;
            engine["flow"] = gph < 0.05 ? 0.0 : gph;
        } else {
            engine["flow"] = nullptr;
            flow_ok = false;
        }
        engine["fuelP"] = at("fuelP", e);
        engine["oilP"] = at("oilP", e);
        json oil = at("oilT", e);
        engine["oilT"] = (oil.is_number() && oilC.is_number()) ? json(oilC.get<double>() != 0 ? to_f(oil.get<double>()) : oil.get<double>()) : json();
        auto cylinders_of = [&](const std::string& k, size_t step) {
            json out = json::array();
            if (!cylinders || step < cylinders) return out;
            for (size_t c = 0; c < cylinders; ++c) {
                json t = at(k, e * step + c);
                out.push_back(t.is_number() ? json(to_f(t.get<double>())) : json());
            }
            return out;
        };
        json egts = cylinders_of("egt", egt_stride), chts = cylinders_of("cht", cht_stride);
        auto hottest = [](const json& temps) -> json {
            json best;
            for (auto& t : temps)
                if (t.is_number() && (best.is_null() || t.get<double>() > best.get<double>())) best = t;
            return best;
        };
        engine["egt"] = hottest(egts);
        engine["cht"] = hottest(chts);
        if (engine["cht"].is_null()) {
            json c = at("chtEngine", e);  // always Celsius
            if (c.is_number()) engine["cht"] = to_f(c.get<double>());
        }
        engine["egtCyl"] = egts;
        engine["chtCyl"] = chts;
        json itt = at("itt", e);
        engine["tit"] = (turbo && itt.is_number()) ? json(tit_fahrenheit(profile, itt.get<double>())) : json();
        engine["amps"] = at("genAmps", e);
        engines.push_back(engine);
    }

    // Tanks: X-Plane's fuel_quantity per tank, named by side from the tank's lateral position.
    json tanks = json::array();
    json max_kg = scalar("fuelMax");
    if (v["tankKg"].is_array()) {
        struct Tank {
            size_t index;
            double kg, capacity, x;
        };
        std::vector<Tank> list;
        for (size_t i = 0; i < v["tankKg"].size(); ++i) {
            json kg = at("tankKg", i), ratio = at("tankRatio", i), x = at("tankX", i);
            bool configured = ratio.is_number() ? ratio.get<double>() > 0 : (kg.is_number() && kg.get<double>() > 0);
            if (!configured || !kg.is_number()) continue;
            double capacity = (ratio.is_number() && max_kg.is_number()) ? ratio.get<double>() * max_kg.get<double>() : 0;
            list.push_back({i, std::max(0.0, kg.get<double>()), capacity, x.is_number() ? x.get<double>() : 0});
        }
        auto side = [](double x) { return x < -0.3 ? "L" : x > 0.3 ? "R" : "C"; };
        for (auto& t : list) {
            std::string s = side(t.x);
            std::vector<const Tank*> same;
            for (auto& o : list)
                if (side(o.x) == s) same.push_back(&o);
            std::string name = s == "C" ? "CTR" : s;
            if (same.size() == 2) {
                const Tank* other = same[0] == &t ? same[1] : same[0];
                name += std::fabs(t.x) < std::fabs(other->x) ? " IN" : " OUT";
                if (std::fabs(t.x) == std::fabs(other->x)) name = s + std::to_string(t.index + 1);
            } else if (same.size() > 2) {
                name += std::to_string(std::find(same.begin(), same.end(), &t) - same.begin() + 1);
            }
            tanks.push_back({{"name", name},
                             {"gal", t.kg / kg_per_gal},
                             {"capacity", t.capacity > 0 ? json(t.capacity / kg_per_gal) : json()}});
        }
    }
    json remaining = scalar("remaining"), used = scalar("used");
    json gallons = (remaining.is_number() && remaining.get<double>() >= 0) ? json(remaining.get<double>() / kg_per_gal) : json();
    json fuel = json::object();
    fuel["remaining"] = gallons;
    fuel["capacity"] = (max_kg.is_number() && max_kg.get<double>() > 0) ? json(max_kg.get<double>() / kg_per_gal) : json();
    fuel["used"] = (used.is_number() && used.get<double>() >= 0) ? json(used.get<double>() / kg_per_gal) : json();
    json flow = flow_ok ? json(total_flow < 0.05 ? 0.0 : total_flow) : json();
    fuel["flow"] = flow;
    fuel["minutes"] = (flow.is_number() && flow.get<double>() > 0 && gallons.is_number()) ? json(60 * gallons.get<double>() / flow.get<double>()) : json();
    fuel["tanks"] = tanks;

    json limits = profile.limits;
    if (!turbo) limits.erase("tit");
    json result;
    result["count"] = count;
    result["cylinders"] = cylinders;
    result["turbo"] = turbo;
    result["limits"] = limits;
    result["engines"] = engines;
    result["fuel"] = fuel;
    result["bus"] = scalar("bus");
    result["oat"] = finite(v["oat"]) ? v["oat"] : json();
    return result;
}


// ------------------------------------------------------------------------------------------- traffic

// Nearby aircraft from X-Plane's TCAS target table: X-Plane's own AI traffic, and multiplayer or
// online traffic from plugins that feed TCAS (LiveTraffic, xPilot, swift...). Slot 0 is the user.
json traffic() {
    return main_thread().call([] {
        const std::string T = "sim/cockpit2/tcas/targets/", P = T + "position/";
        auto floats = [](const std::string& n) {
            std::vector<float> v;
            if (!xp::has(n)) return v;
            json a = xp::value(n);
            if (a.is_array())
                for (auto& x : a) v.push_back(x.is_number() ? x.get<float>() : NAN);
            return v;
        };
        auto bytes = [](const std::string& n) -> std::string {
            if (!xp::has(n)) return "";
            XPLMDataRef ref = XPLMFindDataRef(n.c_str());
            int len = ref ? XPLMGetDatab(ref, nullptr, 0, 0) : 0;
            std::string buf(size_t(std::max(len, 0)), '\0');
            if (len > 0) buf.resize(size_t(std::max(0, XPLMGetDatab(ref, &buf[0], 0, len))));
            return buf;
        };
        auto scalar = [](const std::string& n, double fallback = 0) {
            try {
                return xp::has(n) ? xp::number(n) : fallback;
            } catch (const std::exception&) {
                return fallback;
            }
        };
        const double lat0 = scalar("sim/flightmodel/position/latitude"), lon0 = scalar("sim/flightmodel/position/longitude");
        const double ele0 = scalar("sim/flightmodel/position/elevation");
        json out = {{"lat", lat0},
                    {"lon", lon0},
                    {"altitude", py_round(ele0 / 0.3048)},
                    {"heading", scalar("sim/flightmodel/position/true_psi")},
                    {"track", scalar("sim/flightmodel/position/hpath")},
                    {"gs", scalar("sim/flightmodel/position/groundspeed") * 1.943844},
                    {"onGround", scalar("sim/flightmodel/failures/onground_any") > .5}};
        json targets = json::array();
        const std::string count = "sim/cockpit2/tcas/indicators/tcas_num_acf";
        if (!xp::has(count) || !xp::has(P + "lat")) {
            out["available"] = false;
            out["targets"] = targets;
            return out;
        }
        out["available"] = true;
        auto lat = floats(P + "lat"), lon = floats(P + "lon"), ele = floats(P + "ele"), vs = floats(P + "vertical_speed");
        auto track = floats(P + "hpath"), speed = floats(P + "V_msc"), vy = floats(P + "vy"), ground = floats(P + "weight_on_wheels");
        std::string ids = bytes(T + "flight_id"), types = bytes(T + "icao_type");
        // tcas_num_acf counts every plane, the user's slot 0 included.
        size_t n = std::min({size_t(std::max(0.0, scalar(count))), lat.size(), lon.size(), ele.size()});
        auto at = [](const std::vector<float>& v, size_t i) { return i < v.size() && std::isfinite(v[i]) ? double(v[i]) : 0.0; };
        auto name = [](const std::string& all, size_t i) {
            if (all.size() < (i + 1) * 8) return std::string();
            std::string s = all.substr(i * 8, 8);
            s.resize(std::min(s.find('\0'), s.size()));
            while (!s.empty() && s.back() == ' ') s.pop_back();
            return s;
        };
        const double rad = 3.14159265358979323846 / 180;
        for (size_t i = 1; i < n; ++i) {
            double a = lat[i], b = lon[i];
            if (!std::isfinite(a) || !std::isfinite(b) || std::abs(a) > 90 || std::abs(b) > 180 || (a == 0 && b == 0)) continue;
            // Great-circle distance and true bearing from the user aircraft.
            double p1 = lat0 * rad, p2 = a * rad, dl = (b - lon0) * rad;
            double h = std::pow(std::sin((p2 - p1) / 2), 2) + std::cos(p1) * std::cos(p2) * std::pow(std::sin(dl / 2), 2);
            double nm = 2 * std::asin(std::min(1.0, std::sqrt(h))) * 3440.065;
            if (nm > 100) continue;
            double brg = std::fmod(std::atan2(std::sin(dl) * std::cos(p2), std::cos(p1) * std::sin(p2) - std::sin(p1) * std::cos(p2) * std::cos(dl)) / rad + 360, 360);
            double climb = i < vs.size() && std::isfinite(vs[i]) ? double(vs[i]) : at(vy, i) * 196.8504;
            double total = at(speed, i), up = climb / 196.8504;
            json t = {{"slot", (long long)i},
                      {"lat", py_round(a, 6)},
                      {"lon", py_round(b, 6)},
                      {"distance", py_round(nm, 2)},
                      {"bearing", py_round(brg, 1)},
                      {"relAlt", py_round((at(ele, i) - ele0) / 0.3048)},
                      {"altitude", py_round(at(ele, i) / 0.3048)},
                      {"vs", py_round(climb)},
                      {"track", py_round(at(track, i), 1)},
                      {"gs", py_round(std::sqrt(std::max(0.0, total * total - up * up)) * 1.943844)},
                      {"onGround", at(ground, i) > .5},
                      {"id", name(ids, i)},
                      {"type", name(types, i)}};
            targets.push_back(std::move(t));
        }
        out["targets"] = targets;
        return out;
    });
}
}  // namespace cockpit
}  // namespace gtn

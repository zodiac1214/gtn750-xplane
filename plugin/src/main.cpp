// X-Plane plugin entry points: starts the panel web server with X-Plane, runs the main-thread work in a
// flight loop, and adds Plugins > GTN 750 Panel to show the tablet addresses and an in-sim GTN CEF window.
#include <cstring>
#include <fstream>
#include <map>
#include <random>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#endif

#include "XPLMDisplay.h"
#include "XPLMGraphics.h"
#include "XPLMMenus.h"
#include "XPLMPlugin.h"
#include "XPLMProcessing.h"
#include "XPLMUtilities.h"

#include "server.h"
#include "sim.h"

using namespace gtn;

namespace {

constexpr int MENU_SHOW_ADDRESSES = 1;
constexpr int MENU_SHOW_IN_SIM_GTN = 2;
constexpr int MENU_RELOAD_IN_SIM_GTN = 3;
constexpr int MENU_HIDE_IN_SIM_GTN = 4;

std::unique_ptr<PanelServer> server;
XPLMFlightLoopID loop_id = nullptr;
XPLMMenuID menu_id = nullptr;
XPLMWindowID addresses_window = nullptr;
XPLMWindowID gtn_window = nullptr;
fs::path plugin_folder;
double next_sync = 0;
std::vector<std::string> window_lines;

std::string read_setting(const std::map<std::string, std::string>& s, const std::string& key, const std::string& fallback) {
    auto it = s.find(key);
    return it == s.end() ? fallback : it->second;
}

// Optional settings.txt next to the plugin: "port=8750" and "require_key=1" (the old --require-key).
std::map<std::string, std::string> load_settings() {
    std::map<std::string, std::string> s;
    std::ifstream in(plugin_folder / "settings.txt");
    std::string line;
    while (std::getline(in, line)) {
        line = strip(line);
        if (line.empty() || line[0] == '#') continue;
        auto eq = line.find('=');
        if (eq != std::string::npos) s[strip(line.substr(0, eq))] = strip(line.substr(eq + 1));
    }
    return s;
}

std::string panel_key() {
    fs::path file = plugin_folder / "panel-key.txt";
    try {
        std::string key = strip(read_file(file));
        if (!key.empty()) return key;
    } catch (const std::exception&) {
    }
    std::random_device rd;
    const char* alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    std::string key;
    for (int i = 0; i < 32; ++i) key += alphabet[rd() % 64];
    // Owner-only, as the Python bridge did (0600): the key lets a device press controls. Create the
    // file, restrict it, then write the key into it.
    std::error_code ec;
    bool saved = false;
    {
        std::ofstream create(file, std::ios::binary | std::ios::trunc);
        saved = bool(create);
    }
    if (saved) {
        fs::permissions(file, fs::perms::owner_read | fs::perms::owner_write, fs::perm_options::replace, ec);
        std::ofstream out(file, std::ios::binary | std::ios::trunc);
        out << key << "\n";
        saved = bool(out);
    }
    if (!saved) log("Could not save " + u8string(file) + ": paired devices will need pairing again after X-Plane restarts.");
    return key;
}

void build_window_lines() {
    window_lines.clear();
    if (!server || !server->error().empty()) {
        window_lines.push_back("The GTN 750 panel could not start.");
        if (server) window_lines.push_back(server->error());
        window_lines.push_back("Details are in X-Plane's Log.txt (lines starting with GTN750).");
        return;
    }
    int port = server->config().port;
    window_lines.push_back(std::string("GTN 750 panel ") + GTN750_VERSION + " is running. On a tablet or phone on the same Wi-Fi, open:");
    window_lines.push_back("");
    auto addresses = cached_local_addresses();
    if (addresses.empty()) window_lines.push_back("   Looking up this PC's addresses... open this window again in a moment.");
    for (auto& a : addresses) {
        window_lines.push_back(fmt("   GTN 750:   http://%s:%d/", a.c_str(), port));
        window_lines.push_back(fmt("   G5s:          http://%s:%d/g5", a.c_str(), port));
        window_lines.push_back(fmt("   Radios:     http://%s:%d/avionics", a.c_str(), port));
        window_lines.push_back(fmt("   1 engine:   http://%s:%d/single-engine", a.c_str(), port));
        window_lines.push_back(fmt("   2 engines:   http://%s:%d/engines", a.c_str(), port));
        window_lines.push_back("");
    }
    if (server->config().require_key) window_lines.push_back("Controls need pairing: open http://localhost:" + std::to_string(port) + "/pair on this PC.");
    window_lines.push_back("Nothing loads? Allow X-Plane through Windows Firewall on private networks.");
}

void draw_window(XPLMWindowID id, void*) {
    int l, t, r, b;
    XPLMGetWindowGeometry(id, &l, &t, &r, &b);
    float white[] = {1, 1, 1};
    int y = t - 24;
    for (auto& line : window_lines) {
        XPLMDrawString(white, l + 14, y, const_cast<char*>(line.c_str()), nullptr, xplmFont_Proportional);
        y -= 18;
    }
}
int window_click(XPLMWindowID, int, int, XPLMMouseStatus, void*) { return 1; }
void window_key(XPLMWindowID, char, XPLMKeyFlags, char, void*, int) {}
XPLMCursorStatus window_cursor(XPLMWindowID, int, int, void*) { return xplm_CursorDefault; }
int window_wheel(XPLMWindowID, int, int, int, int, void*) { return 1; }

void show_window() {
    build_window_lines();
    if (!addresses_window) {
        int sl, st, sr, sb;
        XPLMGetScreenBoundsGlobal(&sl, &st, &sr, &sb);
        int w = 560, h = 40 + int(window_lines.size()) * 18;
        int left = (sl + sr - w) / 2, top = (st + sb + h) / 2;
        XPLMCreateWindow_t params;
        std::memset(&params, 0, sizeof params);
        params.structSize = sizeof params;
        params.left = left;
        params.top = top;
        params.right = left + w;
        params.bottom = top - h;
        params.visible = 1;
        params.drawWindowFunc = draw_window;
        params.handleMouseClickFunc = window_click;
        params.handleRightClickFunc = window_click;
        params.handleKeyFunc = window_key;
        params.handleCursorFunc = window_cursor;
        params.handleMouseWheelFunc = window_wheel;
        params.decorateAsFloatingWindow = xplm_WindowDecorationRoundRectangle;
        params.layer = xplm_WindowLayerFloatingWindows;
        addresses_window = XPLMCreateWindowEx(&params);
        XPLMSetWindowPositioningMode(addresses_window, xplm_WindowPositionFree, -1);
        XPLMSetWindowTitle(addresses_window, "GTN 750 Panel");
    } else {
        XPLMSetWindowIsVisible(addresses_window, 1);
        XPLMBringWindowToFront(addresses_window);
    }
}

void browser_load_finished(XPLMWindowID, const char* url, void*) {
    log(std::string("In-sim GTN loaded: ") + (url ? url : ""));
}

void browser_load_error(XPLMWindowID, const char* url, const char* error, void*) {
    log(std::string("In-sim GTN load failed for ") + (url ? url : "(unknown)") + ": " + (error ? error : "unknown error"));
}

std::string local_gtn_url() {
    if (!server || !server->error().empty()) return "";
    std::string url = fmt("http://127.0.0.1:%d/", server->config().port);
    if (!server->config().key.empty()) url += "#key=" + server->config().key;
    return url;
}

void show_in_sim_gtn() {
    if (!server || !server->error().empty()) {
        show_window();
        return;
    }
    if (!gtn_window) {
        int sl, st, sr, sb;
        XPLMGetScreenBoundsGlobal(&sl, &st, &sr, &sb);
        int w = 1024, h = 768;
        int left = (sl + sr - w) / 2, top = (st + sb + h) / 2;
        XPLMCreateWindow_t params{};
        params.structSize = sizeof params;
        params.left = left;
        params.top = top;
        params.right = left + w;
        params.bottom = top - h;
        params.visible = 1;
        params.drawWindowFunc = nullptr;
        params.handleMouseClickFunc = nullptr;
        params.handleRightClickFunc = nullptr;
        params.handleKeyFunc = nullptr;
        params.handleCursorFunc = nullptr;
        params.handleMouseWheelFunc = nullptr;
        params.decorateAsFloatingWindow = xplm_WindowDecorationRoundRectangle;
        params.layer = xplm_WindowLayerFloatingWindows;
        params.contentType = xplm_WindowContentTypeBrowser;
        params.browserLoadFinishedFunc = browser_load_finished;
        params.browserLoadErrorFunc = browser_load_error;
        gtn_window = XPLMCreateWindowEx(&params);
        if (!gtn_window) {
            log("Could not create in-sim GTN window.");
            return;
        }
        XPLMSetWindowPositioningMode(gtn_window, xplm_WindowPositionFree, -1);
        XPLMSetWindowTitle(gtn_window, "GTN 750 (in-sim)");
    } else {
        XPLMSetWindowIsVisible(gtn_window, 1);
        XPLMBringWindowToFront(gtn_window);
    }
    std::string url = local_gtn_url();
    if (!url.empty()) XPLMWindowSetURL(gtn_window, url.c_str());
}

void reload_in_sim_gtn() {
    if (gtn_window) XPLMWindowRefresh(gtn_window, 1);
}

void hide_in_sim_gtn() {
    if (gtn_window) XPLMSetWindowIsVisible(gtn_window, 0);
}

void destroy_in_sim_gtn() {
    if (gtn_window) XPLMDestroyWindow(gtn_window);
    gtn_window = nullptr;
}

void menu_handler(void*, void* item) {
    if (item == reinterpret_cast<void*>(MENU_SHOW_ADDRESSES)) show_window();
    if (item == reinterpret_cast<void*>(MENU_SHOW_IN_SIM_GTN)) show_in_sim_gtn();
    if (item == reinterpret_cast<void*>(MENU_RELOAD_IN_SIM_GTN)) reload_in_sim_gtn();
    if (item == reinterpret_cast<void*>(MENU_HIDE_IN_SIM_GTN)) hide_in_sim_gtn();
}

float flight_loop(float, float, int, void*) {
    double now = now_seconds();
    main_thread().pump();
    cockpit::sample(now);
    flush_log();
    if (now >= next_sync) {
        fms::sync();
        next_sync = now + 1;
    }
    return -1.0f;  // every frame
}

}  // namespace

PLUGIN_API int XPluginStart(char* name, char* sig, char* desc) {
    std::strcpy(name, "GTN 750 Panel");
    std::strcpy(sig, "vespertulo.gtn750.panel");
    std::strcpy(desc, "Serves the GTN 750, G5, radio and engine panels to tablets and phones on the local network.");
    XPLMEnableFeature("XPLM_USE_NATIVE_PATHS", 1);
#ifdef _WIN32
    WSADATA wsa;
    WSAStartup(MAKEWORD(2, 2), &wsa);
#endif
    char path[2048] = {0};
    XPLMGetPluginInfo(XPLMGetMyID(), nullptr, path, nullptr, nullptr);
    plugin_folder = u8path(path).parent_path().parent_path();  // .../plugins/GTN750/win_x64/GTN750.xpl
    int item = XPLMAppendMenuItem(XPLMFindPluginsMenu(), "GTN 750 Panel", nullptr, 0);
    menu_id = XPLMCreateMenu("GTN 750 Panel", XPLMFindPluginsMenu(), item, menu_handler, nullptr);
    XPLMAppendMenuItem(menu_id, "Show tablet addresses", reinterpret_cast<void*>(MENU_SHOW_ADDRESSES), 0);
    XPLMAppendMenuItem(menu_id, "Show in-sim GTN 750 (CEF)", reinterpret_cast<void*>(MENU_SHOW_IN_SIM_GTN), 0);
    XPLMAppendMenuItem(menu_id, "Reload in-sim GTN 750", reinterpret_cast<void*>(MENU_RELOAD_IN_SIM_GTN), 0);
    XPLMAppendMenuItem(menu_id, "Hide in-sim GTN 750", reinterpret_cast<void*>(MENU_HIDE_IN_SIM_GTN), 0);
    return 1;
}

PLUGIN_API void XPluginStop() {
    if (addresses_window) XPLMDestroyWindow(addresses_window);
    addresses_window = nullptr;
    destroy_in_sim_gtn();
    if (menu_id) XPLMDestroyMenu(menu_id);
    menu_id = nullptr;
#ifdef _WIN32
    WSACleanup();
#endif
}

PLUGIN_API int XPluginEnable() {
    char system[2048] = {0};
    XPLMGetSystemPath(system);
    auto settings = load_settings();
    Config config;
    config.install = u8path(system);
    config.web = plugin_folder / "web";
    config.key = panel_key();
    config.require_key = read_setting(settings, "require_key", "0") == "1";
    try {
        config.port = int(to_int(read_setting(settings, "port", "8750")));
    } catch (const std::exception&) {
        config.port = 8750;
    }
    fs::path output = config.install / "Output" / "GTNTraining";
    fms::set_output_folder(output);
    main_thread().start();
    XPLMCreateFlightLoop_t loop{sizeof(XPLMCreateFlightLoop_t), xplm_FlightLoop_Phase_AfterFlightModel, flight_loop, nullptr};
    loop_id = XPLMCreateFlightLoop(&loop);
    XPLMScheduleFlightLoop(loop_id, -1.0f, 1);
    server = std::make_unique<PanelServer>(config);
    if (server->start()) {
        log(std::string("Version ") + GTN750_VERSION + ". Panel running on port " + std::to_string(config.port) + ". Web files: " + u8string(config.web));
    }
    flush_log();
    return 1;
}

PLUGIN_API void XPluginDisable() {
    destroy_in_sim_gtn();
    main_thread().stop();  // first, so web threads waiting on X-Plane are released
    if (server) server->stop();
    server.reset();
    if (loop_id) XPLMDestroyFlightLoop(loop_id);
    loop_id = nullptr;
    flush_log();
}

PLUGIN_API void XPluginReceiveMessage(XPLMPluginID, int message, void*) {
    if (message == XPLM_MSG_PLANE_LOADED || message == XPLM_MSG_PLANE_UNLOADED) {
        // Aircraft plugins publish their own datarefs; look them up again.
        xp::forget();  // messages arrive on the main thread
    }
}

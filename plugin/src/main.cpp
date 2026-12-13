// X-Plane plugin entry points: starts the panel web server with X-Plane, runs the main-thread work in a
// flight loop, adds Plugins > GTN 750 Panel to show the tablet addresses, and runs the GTN 750 in the cockpit (unit.h).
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
#include "unit.h"

using namespace gtn;

namespace {

std::unique_ptr<PanelServer> server;
XPLMFlightLoopID loop_id = nullptr;
XPLMMenuID menu_id = nullptr;
XPLMWindowID window = nullptr;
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
        window_lines.push_back(fmt("   GTN + engine: http://%s:%d/gtn-engine", a.c_str(), port));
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
    if (!window) {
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
        window = XPLMCreateWindowEx(&params);
        XPLMSetWindowPositioningMode(window, xplm_WindowPositionFree, -1);
        XPLMSetWindowTitle(window, "GTN 750 Panel");
    } else {
        XPLMSetWindowIsVisible(window, 1);
        XPLMBringWindowToFront(window);
    }
}

enum MenuItem : intptr_t { SHOW_ADDRESSES = 1, TOGGLE_POPUP, RELOAD_UNIT };

void menu_handler(void*, void* item) {
    switch (reinterpret_cast<intptr_t>(item)) {
        case SHOW_ADDRESSES: show_window(); break;
        case TOGGLE_POPUP: unit::toggle_popup(); break;
        case RELOAD_UNIT: unit::reload(); break;
    }
}
void add_menu_item(const char* text, MenuItem item) { XPLMAppendMenuItem(menu_id, text, reinterpret_cast<void*>(item), 0); }

float flight_loop(float, float, int, void*) {
    double now = now_seconds();
    main_thread().pump();
    cockpit::sample(now);
    unit::tick(now);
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
    add_menu_item("Show tablet addresses", SHOW_ADDRESSES);
    add_menu_item("Show or hide the GTN 750 pop-up", TOGGLE_POPUP);
    add_menu_item("Reload the GTN 750 page", RELOAD_UNIT);
    unit::register_controls();
    return 1;
}

PLUGIN_API void XPluginStop() {
    if (window) XPLMDestroyWindow(window);
    window = nullptr;
    unit::unregister_controls();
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
        // This page is served to X-Plane's own browser. The key goes after '#', which browsers never send or log.
        unit::create(fmt("http://127.0.0.1:%d/in-sim", config.port) + (config.require_key ? "#key=" + config.key : ""), config.web / "charts.js");
    }
    flush_log();
    return 1;
}

PLUGIN_API void XPluginDisable() {
    unit::destroy();  // before the server it reads from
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

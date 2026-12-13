// The GTN 750 in the cockpit (see unit.h). Everything here runs on X-Plane's main thread.
//
// Only this file is compiled with XPLM440. The SDK 4.4 functions are looked up at run time, so the plugin still loads
// on X-Plane 12.1, where they don't exist.
#include "unit.h"

#include <algorithm>
#include <cmath>
#include <map>

#include "XPLMDataAccess.h"
#include "XPLMDisplay.h"
#include "XPLMUtilities.h"

#include "common.h"
#include "sim.h"

namespace gtn::unit {
namespace {

// The page is drawn at twice the GTN's own 600 x 708, so it stays sharp when the pilot leans in.
constexpr int SCALE = 2;

struct Sdk44 {
    decltype(&XPLMAvionicsSetURL) set_url;
    decltype(&XPLMAvionicsRefresh) refresh;
    decltype(&XPLMAvionicsInjectScript) inject;
    decltype(&XPLMAvionicsAddBrowserFunction) add_function;
    decltype(&XPLMReturnString) return_string;
    bool ok;
};
const Sdk44& sdk() {
    static const Sdk44 s = [] {
        Sdk44 f{};
        f.set_url = reinterpret_cast<decltype(f.set_url)>(XPLMFindSymbol("XPLMAvionicsSetURL"));
        f.refresh = reinterpret_cast<decltype(f.refresh)>(XPLMFindSymbol("XPLMAvionicsRefresh"));
        f.inject = reinterpret_cast<decltype(f.inject)>(XPLMFindSymbol("XPLMAvionicsInjectScript"));
        f.add_function = reinterpret_cast<decltype(f.add_function)>(XPLMFindSymbol("XPLMAvionicsAddBrowserFunction"));
        f.return_string = reinterpret_cast<decltype(f.return_string)>(XPLMFindSymbol("XPLMReturnString"));
        f.ok = f.set_url && f.refresh && f.inject && f.add_function && f.return_string;
        return f;
    }();
    return s;
}

// --- The moving parts of the bezel, as the 3D unit shows them

struct Part {
    const char* name;  // as bezel.js names it
    const char* pressed_ref;
    const char* turn_ref;
    float press_to = 0, press = 0;  // 0 out .. 1 pushed in
    double turn_to = 0, turn = 0;   // detents, unwrapped
    XPLMDataRef refs[2] = {};
};
Part parts[] = {
    {"home", "gtn750/home_pressed", nullptr},
    {"dto", "gtn750/direct_to_pressed", nullptr},
    {"volume", "gtn750/volume_pressed", "gtn750/volume_turn"},
    {"outer", nullptr, "gtn750/outer_knob_turn"},
    {"inner", "gtn750/inner_knob_pressed", "gtn750/inner_knob_turn"},
};
constexpr int DETENTS = 24;  // a full turn of any knob

Part* part(const std::string& name) {
    for (Part& p : parts)
        if (name == p.name) return &p;
    return nullptr;
}

// --- Commands: the manipulators of the OBJ use them, and they can be bound to keys and hardware knobs

enum class Kind { Press, Turn, Popup };
struct Control {
    const char* command;
    const char* about;
    Kind kind;
    const char* part;
    int step;
    XPLMCommandRef ref = nullptr;
    double repeat_at = 0;
};
Control controls[] = {
    {"gtn750/home", "GTN 750: HOME key (hold for the map)", Kind::Press, "home", 0},
    {"gtn750/direct_to", "GTN 750: Direct-To key", Kind::Press, "dto", 0},
    {"gtn750/volume_up", "GTN 750: volume knob up", Kind::Turn, "volume", 1},
    {"gtn750/volume_down", "GTN 750: volume knob down", Kind::Turn, "volume", -1},
    {"gtn750/volume_push", "GTN 750: push the volume knob (squelch or ident)", Kind::Press, "volume", 0},
    {"gtn750/outer_knob_up", "GTN 750: large right knob up", Kind::Turn, "outer", 1},
    {"gtn750/outer_knob_down", "GTN 750: large right knob down", Kind::Turn, "outer", -1},
    {"gtn750/inner_knob_up", "GTN 750: small right knob up", Kind::Turn, "inner", 1},
    {"gtn750/inner_knob_down", "GTN 750: small right knob down", Kind::Turn, "inner", -1},
    {"gtn750/inner_knob_push", "GTN 750: push the small right knob (COM or NAV, hold to transfer)", Kind::Press, "inner", 0},
    {"gtn750/popup", "GTN 750: show or hide the pop-up", Kind::Popup, "", 0},
};

XPLMAvionicsID device = nullptr;
XPLMDataRef popup_ref = nullptr, backlight_ref = nullptr, screen_ref = nullptr;
std::string page_url;
enum class Page { Blank, Loading, Ready } page = Page::Blank;
double retry_at = 0, idle_since = 0, last_tick = 0;
bool powered = true, placed = false;

// A device no aircraft uses has no bus (-1): its pop-up then works as if it had power.
bool bus_alive() { return XPLMGetAvionicsBusVoltsRatio(device) != 0; }
bool popup_visible() { return device && XPLMIsAvionicsPopupVisible(device); }

void script(const std::string& js) {
    if (device && page == Page::Ready) sdk().inject(device, js.c_str());
}
void to_page(const char* part_name, const char* event, int step = 0) {
    script(fmt("window.gtnBezel&&gtnBezel('%s','%s',%d)", part_name, event, step));
}
void send_power() { script(powered ? "window.gtnPower&&gtnPower(true)" : "window.gtnPower&&gtnPower(false)"); }

void move(Part& p, const std::string& event, int step) {
    if (event == "down") p.press_to = 1;
    if (event == "up") p.press_to = 0;
    if (event == "turn") p.turn_to += std::clamp(step, -DETENTS, DETENTS);
}

int on_command(XPLMCommandRef, XPLMCommandPhase phase, void* refcon) {
    Control& c = *static_cast<Control*>(refcon);
    if (c.kind == Kind::Popup) {
        if (phase == xplm_CommandBegin) toggle_popup();
        return 0;
    }
    Part& p = *part(c.part);
    if (c.kind == Kind::Press) {
        if (phase == xplm_CommandContinue) return 0;
        const char* event = phase == xplm_CommandBegin ? "down" : "up";
        move(p, event, 0);
        to_page(c.part, event);
        return 0;
    }
    // A click turns one detent; holding the button keeps turning.
    double now = now_seconds();
    if (phase == xplm_CommandEnd || (phase == xplm_CommandContinue && now < c.repeat_at)) return 0;
    c.repeat_at = now + (phase == xplm_CommandBegin ? 0.45 : 0.07);
    move(p, "turn", c.step);
    to_page(c.part, "turn", c.step);
    return 0;
}

// The page tells the 3D unit what is pressed or turned on the pop-up: xplane.gtnBezel({part, event, step}).
const char* on_page_bezel(XPLMAvionicsID, const char* text, void*) {
    try {
        json j = json::parse(text ? text : "null");
        if (Part* p = part(j.at("part").get<std::string>())) move(*p, j.at("event").get<std::string>(), j.value("step", 0));
    } catch (const std::exception&) {  // not ours
    }
    return sdk().return_string("null");
}

void on_loaded(XPLMAvionicsID, const char* url, void*) {
    if (page != Page::Loading || !url || !starts_with(url, page_url.substr(0, page_url.find('#')))) return;
    if (retry_at) return;  // the substitute page of a failed load
    page = Page::Ready;
    for (Part& p : parts) p.press_to = 0;
    send_power();
    log("In-sim GTN 750 page loaded.");
}
void on_load_error(XPLMAvionicsID, const char*, const char* error, void*) {
    if (page != Page::Loading) return;
    log(std::string("In-sim GTN 750 page did not load: ") + (error ? error : "unknown error") + ". Trying again.");
    retry_at = now_seconds() + 3;
}
void load_page() {
    page = Page::Loading;
    retry_at = 0;
    sdk().set_url(device, page_url.c_str());
}

float read_press(void* p) { return static_cast<Part*>(p)->press; }
float read_turn(void* p) {
    double turns = static_cast<Part*>(p)->turn / DETENTS;
    return float(turns - std::floor(turns));
}
int read_popup(void*) { return popup_visible(); }
float read_backlight(void*) {
    if (!device || !bus_alive()) return 0;
    return std::clamp(XPLMGetAvionicsBrightnessRheo(device), 0.0f, 1.0f);
}
// The 3D unit shows its screen while this is 1, black glass otherwise.
float read_screen(void*) { return device && page == Page::Ready && bus_alive() ? 1.0f : 0.0f; }
XPLMDataRef publish_float(const char* name, XPLMGetDataf_f read, void* refcon = nullptr) {
    return XPLMRegisterDataAccessor(name, xplmType_Float, 0, nullptr, nullptr, read, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
                                    nullptr, nullptr, nullptr, refcon, nullptr);
}

}  // namespace

void register_controls() {
    for (Control& c : controls) {
        c.ref = XPLMCreateCommand(c.command, c.about);
        XPLMRegisterCommandHandler(c.ref, on_command, 1, &c);
    }
    for (Part& p : parts) {
        if (p.pressed_ref) p.refs[0] = publish_float(p.pressed_ref, read_press, &p);
        if (p.turn_ref) p.refs[1] = publish_float(p.turn_ref, read_turn, &p);
    }
    backlight_ref = publish_float("gtn750/backlight", read_backlight);
    screen_ref = publish_float("gtn750/screen_on", read_screen);
    popup_ref = XPLMRegisterDataAccessor("gtn750/popup_visible", xplmType_Int, 0, read_popup, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
                                         nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr);
}

void unregister_controls() {
    for (Control& c : controls)
        if (c.ref) XPLMUnregisterCommandHandler(c.ref, on_command, 1, &c);
    for (Part& p : parts)
        for (XPLMDataRef& r : p.refs) {
            if (r) XPLMUnregisterDataAccessor(r);
            r = nullptr;
        }
    for (XPLMDataRef* r : {&backlight_ref, &screen_ref, &popup_ref}) {
        if (*r) XPLMUnregisterDataAccessor(*r);
        *r = nullptr;
    }
}

void create(const std::string& url) {
    if (device) return;
    if (!sdk().ok) {
        log("The in-sim GTN 750 needs X-Plane 12.4.4 or later. Tablets and phones work as usual.");
        return;
    }
    XPLMCreateAvionics_t params{};
    params.structSize = sizeof params;
    params.screenWidth = SCREEN_W * SCALE;
    params.screenHeight = SCREEN_H * SCALE;
    params.bezelWidth = BEZEL_W * SCALE;
    params.bezelHeight = BEZEL_H * SCALE;
    params.screenOffsetX = SCREEN_X * SCALE;
    params.screenOffsetY = SCREEN_Y * SCALE;  // the same from the top and from the bottom
    params.deviceID = DEVICE_ID;
    params.deviceName = "GTN 750";
    params.contentType = xplm_WindowContentTypeBrowser;
    params.windowWithChrome = 1;
    params.browserLoadFinishedFunc = on_loaded;
    params.browserLoadErrorFunc = on_load_error;
    device = XPLMCreateAvionicsEx(&params);
    if (!device) {
        log("X-Plane could not create the in-sim GTN 750.");
        return;
    }
    page_url = url;
    page = Page::Blank;
    placed = false;
    sdk().add_function(device, "gtnBezel", on_page_bezel, nullptr);
}

void destroy() {
    if (device) XPLMDestroyAvionics(device);
    device = nullptr;
    page = Page::Blank;
}

bool available() { return device != nullptr; }

void tick(double now) {
    double dt = std::clamp(now - last_tick, 0.0, 0.1);
    last_tick = now;
    for (Part& p : parts) {
        p.press += std::clamp(p.press_to - p.press, -float(dt / 0.05), float(dt / 0.05));
        p.turn += (p.turn_to - p.turn) * (1 - std::exp(-dt / 0.04));
        if (std::fabs(p.turn_to - p.turn) < 0.002) p.turn = p.turn_to;
    }
    if (!device) return;

    // The page only runs while something shows it: an aircraft with the unit in its panel, or the pop-up.
    if (XPLMIsAvionicsBound(device) || popup_visible()) {
        idle_since = now;
        if (page == Page::Blank || (page == Page::Loading && retry_at && now >= retry_at)) load_page();
    } else if (page != Page::Blank && now - idle_since > 10) {
        page = Page::Blank;
        sdk().set_url(device, "about:blank");
    }
    if (bool alive = bus_alive(); alive != powered) {
        powered = alive;
        send_power();
    }
}

void toggle_popup() {
    if (!device) return;
    bool show = !popup_visible();
    XPLMSetAvionicsPopupVisible(device, show);
    if (!show || placed) return;
    // X-Plane opens it at the size of the page in pixels: make it fit the first time, then leave it where the pilot puts it.
    placed = true;
    int l, t, r, b;
    XPLMGetScreenBoundsGlobal(&l, &t, &r, &b);
    double h = std::min(double(BEZEL_H), 0.8 * (t - b)), w = h * BEZEL_W / BEZEL_H;
    int left = std::max(l, int(r - w - 60)), top = int((t + b + h) / 2);
    XPLMSetAvionicsGeometry(device, left, top, left + int(w), top - int(h));
}

void reload() {
    if (device && page != Page::Blank) load_page(), sdk().refresh(device, 1);
}

}  // namespace gtn::unit

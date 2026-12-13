// A tiny stand-in for X-Plane's XPLM library so the plugin can run as a desktop program in tests.
// Datarefs hold plain values, commands mostly only count, and the GPS keeps whatever flight plan text it is given.
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <map>
#include <mutex>
#include <string>
#include <utility>
#include <vector>

#include "XPLMDataAccess.h"
#include "XPLMDisplay.h"
#include "XPLMGraphics.h"
#include "XPLMMenus.h"
#include "XPLMNavigation.h"
#include "XPLMPlanes.h"
#include "XPLMPlugin.h"
#include "XPLMProcessing.h"
#include "XPLMUtilities.h"
#include "XPLMWeather.h"

#include "xplm_stub.h"

namespace {
struct Ref {
    std::string name;
    XPLMDataTypeID type = xplmType_Float | xplmType_Double;
    double value = 0;
    std::vector<double> array;
    std::string bytes;
};
std::map<std::string, Ref*>& refs() {
    static std::map<std::string, Ref*> r;
    return r;
}
Ref* get(const std::string& name) {
    auto& r = refs();
    auto it = r.find(name);
    if (it != r.end()) return it->second;
    Ref* ref = new Ref;
    ref->name = name;
    r[name] = ref;
    return ref;
}

struct Entry {
    int kind;
    std::string id;
    int alt;
    float lat, lon;
};
std::string plan_text = "I\n1100 Version\nCYCLE 2406\nNUMENR 0\n";
std::vector<Entry> plans[6];
int dest[6] = {-1, -1, -1, -1, -1, -1};
XPLMFlightLoop_f loop_fn = nullptr;
}  // namespace

std::map<std::string, int> stub_commands;

void stub_set_number(const char* name, double v, XPLMDataTypeID type) {
    Ref* r = get(name);
    r->type = type;
    r->value = v;
}
void stub_set_text(const char* name, const char* text) {
    Ref* r = get(name);
    r->type = xplmType_Data;
    r->bytes = text;
}
void stub_set_bytes(const char* name, const std::string& bytes) {  // a byte array that may hold NULs
    Ref* r = get(name);
    r->type = xplmType_Data;
    r->bytes = bytes;
}
void stub_set_array(const char* name, const std::vector<double>& values, XPLMDataTypeID type) {
    Ref* r = get(name);
    r->type = type;
    r->array = values;
}
int stub_adf_knob = -1;

float stub_run_flight_loop() {
    // An aircraft with its own ADF knob puts adf1_power back every frame, as the CIS Navajo Chieftain does.
    if (stub_adf_knob >= 0) get("sim/cockpit2/radios/actuators/adf1_power")->value = stub_adf_knob;
    return loop_fn ? loop_fn(0.02f, 0.02f, 0, nullptr) : 0;
}

static void parse_plan() {
    plans[0].clear();
    auto pos = plan_text.find("\nNUMENR ");
    if (pos == std::string::npos) return;
    pos = plan_text.find('\n', pos + 1);
    while (pos != std::string::npos && pos + 1 < plan_text.size()) {
        auto end = plan_text.find('\n', pos + 1);
        std::string line = plan_text.substr(pos + 1, end == std::string::npos ? std::string::npos : end - pos - 1);
        char id[64] = {0}, via[64] = {0};
        int kind = 0, alt = 0;
        float lat = 0, lon = 0;
        if (sscanf(line.c_str(), "%d %63s %63s %d %f %f", &kind, id, via, &alt, &lat, &lon) == 6) plans[0].push_back({kind, id, alt, lat, lon});
        pos = end;
    }
    dest[0] = plans[0].empty() ? -1 : 1 < (int)plans[0].size() ? 1 : 0;
}

extern "C" {
void XPLMDebugString(const char* s) { fputs(s, stderr); }
XPLMDataRef XPLMFindDataRef(const char* name) { return get(name); }
int XPLMCanWriteDataRef(XPLMDataRef) { return 1; }
int XPLMIsDataRefGood(XPLMDataRef) { return 1; }
XPLMDataTypeID XPLMGetDataRefTypes(XPLMDataRef r) { return static_cast<Ref*>(r)->type; }
int XPLMGetDatai(XPLMDataRef r) { return int(static_cast<Ref*>(r)->value); }
void XPLMSetDatai(XPLMDataRef r, int v) { static_cast<Ref*>(r)->value = v; }
float XPLMGetDataf(XPLMDataRef r) { return float(static_cast<Ref*>(r)->value); }
void XPLMSetDataf(XPLMDataRef r, float v) { static_cast<Ref*>(r)->value = v; }
double XPLMGetDatad(XPLMDataRef r) { return static_cast<Ref*>(r)->value; }
void XPLMSetDatad(XPLMDataRef r, double v) { static_cast<Ref*>(r)->value = v; }
int XPLMGetDatavi(XPLMDataRef r, int* out, int offset, int max) {
    auto& a = static_cast<Ref*>(r)->array;
    if (!out) return int(a.size());
    int n = 0;
    for (int i = offset; i < (int)a.size() && n < max; ++i) out[n++] = int(a[i]);
    return n;
}
void XPLMSetDatavi(XPLMDataRef r, int* in, int offset, int count) {
    auto& a = static_cast<Ref*>(r)->array;
    if ((int)a.size() < offset + count) a.resize(offset + count);
    for (int i = 0; i < count; ++i) a[offset + i] = in[i];
}
int XPLMGetDatavf(XPLMDataRef r, float* out, int offset, int max) {
    auto& a = static_cast<Ref*>(r)->array;
    if (!out) return int(a.size());
    int n = 0;
    for (int i = offset; i < (int)a.size() && n < max; ++i) out[n++] = float(a[i]);
    return n;
}
void XPLMSetDatavf(XPLMDataRef r, float* in, int offset, int count) {
    auto& a = static_cast<Ref*>(r)->array;
    if ((int)a.size() < offset + count) a.resize(offset + count);
    for (int i = 0; i < count; ++i) a[offset + i] = in[i];
}
int XPLMGetDatab(XPLMDataRef r, void* out, int offset, int max) {
    auto& b = static_cast<Ref*>(r)->bytes;
    if (!out) return int(b.size());
    int n = std::max(0, std::min(max, int(b.size()) - offset));
    std::memcpy(out, b.data() + offset, size_t(n));
    return n;
}

XPLMCommandRef XPLMFindCommand(const char* name) { return reinterpret_cast<XPLMCommandRef>(new std::string(name)); }
void XPLMCommandOnce(XPLMCommandRef c) {
    std::string* name = reinterpret_cast<std::string*>(c);
    stub_commands[*name]++;
    // The few commands the radio stack test needs act as in X-Plane.
    const std::string& n = *name;
    const std::string radios = "sim/radios/", flip = "_standy_flip", act = "sim/cockpit2/radios/actuators/";
    if (n.rfind(radios, 0) == 0 && n.size() > radios.size() + flip.size() && n.compare(n.size() - flip.size(), flip.size(), flip) == 0) {
        std::string radio = n.substr(radios.size(), n.size() - radios.size() - flip.size());
        std::string khz = radio.rfind("com", 0) == 0 ? "_833" : "";
        std::swap(get(act + radio + "_frequency_hz" + khz)->value, get(act + radio + "_standby_frequency_hz" + khz)->value);
    } else if (n == "sim/audio_panel/transmit_audio_com1" || n == "sim/audio_panel/transmit_audio_com2") {
        get(act + "audio_com_selection")->value = n.back() == '1' ? 6 : 7;
    } else if (n.rfind(radios + "adf1_power_mode_", 0) == 0) {
        Ref* power = get(act + "adf1_power");
        std::string mode = n.substr(radios.size() + 16);
        int knob = int(power->value);
        if (mode == "up") knob = std::min(knob + 1, 4);
        else if (mode == "down") knob = std::max(knob - 1, 0);
        else knob = std::atoi(mode.c_str());
        power->value = knob;
        if (stub_adf_knob >= 0) stub_adf_knob = knob;
    } else if (n == "sim/transponder/transponder_ident") {
        get("sim/cockpit2/radios/indicators/transponder_id")->value = 1;
    }
    delete name;
}

// The GTN 750 in the cockpit (unit.cpp): this stand-in is an X-Plane without the browser of SDK 4.4, so it stays off.
void* XPLMFindSymbol(const char*) { return nullptr; }
XPLMCommandRef XPLMCreateCommand(const char* name, const char*) { return XPLMFindCommand(name); }
void XPLMRegisterCommandHandler(XPLMCommandRef, XPLMCommandCallback_f, int, void*) {}
void XPLMUnregisterCommandHandler(XPLMCommandRef, XPLMCommandCallback_f, int, void*) {}
XPLMDataRef XPLMRegisterDataAccessor(const char* name, XPLMDataTypeID, int, XPLMGetDatai_f, XPLMSetDatai_f, XPLMGetDataf_f, XPLMSetDataf_f, XPLMGetDatad_f,
                                     XPLMSetDatad_f, XPLMGetDatavi_f, XPLMSetDatavi_f, XPLMGetDatavf_f, XPLMSetDatavf_f, XPLMGetDatab_f, XPLMSetDatab_f, void*,
                                     void*) {
    return get(name);
}
void XPLMUnregisterDataAccessor(XPLMDataRef) {}
XPLMAvionicsID XPLMCreateAvionicsEx(XPLMCreateAvionics_t*) { return nullptr; }
void XPLMDestroyAvionics(XPLMAvionicsID) {}
int XPLMIsAvionicsBound(XPLMAvionicsID) { return 0; }
int XPLMIsAvionicsPopupVisible(XPLMAvionicsID) { return 0; }
void XPLMSetAvionicsPopupVisible(XPLMAvionicsID, int) {}
void XPLMTakeAvionicsKeyboardFocus(XPLMAvionicsID) {}
int XPLMHasAvionicsKeyboardFocus(XPLMAvionicsID) { return 0; }
void XPLMSetAvionicsGeometry(XPLMAvionicsID, int, int, int, int) {}
float XPLMGetAvionicsBrightnessRheo(XPLMAvionicsID) { return 1; }
float XPLMGetAvionicsBusVoltsRatio(XPLMAvionicsID) { return 1; }

void XPLMGetNthAircraftModel(int, char* file, char* path) {
    if (file) std::strcpy(file, "Cessna_172SP_G1000.acf");
    if (path) std::strcpy(path, "");
}

void XPLMLoadFMSFlightPlan(int, const char* buf, unsigned int len) {
    plan_text.assign(buf, len);
    parse_plan();
}
unsigned int XPLMSaveFMSFlightPlan(int, char* buf, unsigned int len) {
    if (plan_text.size() + 1 > len) return (unsigned int)plan_text.size() + 1;
    std::memcpy(buf, plan_text.c_str(), plan_text.size() + 1);
    return (unsigned int)plan_text.size() + 1;
}
int XPLMCountFMSFlightPlanEntries(XPLMNavFlightPlan p) { return int(plans[p].size()); }
int XPLMGetDestinationFMSFlightPlanEntry(XPLMNavFlightPlan p) { return dest[p]; }
void XPLMSetDestinationFMSFlightPlanEntry(XPLMNavFlightPlan p, int i) { dest[p] = i; }
void XPLMSetDirectToFMSFlightPlanEntry(XPLMNavFlightPlan p, int i) { dest[p] = i; }
void XPLMClearFMSFlightPlanEntry(XPLMNavFlightPlan p, int i) {
    if (i >= 0 && i < (int)plans[p].size()) plans[p].erase(plans[p].begin() + i);
}
void XPLMGetFMSFlightPlanEntryInfo(XPLMNavFlightPlan p, int i, XPLMNavType* type, char* id, XPLMNavRef* ref, int* alt, float* lat, float* lon) {
    const Entry& e = plans[p].at(size_t(i));
    if (type) *type = e.kind;
    if (id) std::strcpy(id, e.id.c_str());
    if (ref) *ref = -1;
    if (alt) *alt = e.alt;
    if (lat) *lat = e.lat;
    if (lon) *lon = e.lon;
}

void XPLMEnableFeature(const char*, int) {}
XPLMPluginID XPLMGetMyID() { return 1; }
void XPLMGetPluginInfo(XPLMPluginID, char* name, char* path, char* sig, char* desc) {
    const char* p = getenv("GTN_PLUGIN_PATH");
    if (path) std::strcpy(path, p ? p : "./GTN750/lin_x64/GTN750.xpl");
    if (name) name[0] = 0;
    if (sig) sig[0] = 0;
    if (desc) desc[0] = 0;
}
void XPLMGetSystemPath(char* out) {
    const char* p = getenv("GTN_XPLANE");
    std::strcpy(out, p ? p : "./");
}
XPLMMenuID XPLMFindPluginsMenu() { return reinterpret_cast<XPLMMenuID>(1); }
int XPLMAppendMenuItem(XPLMMenuID, const char*, void*, int) { return 0; }
XPLMMenuID XPLMCreateMenu(const char*, XPLMMenuID, int, XPLMMenuHandler_f, void*) { return reinterpret_cast<XPLMMenuID>(2); }
void XPLMDestroyMenu(XPLMMenuID) {}
XPLMWindowID XPLMCreateWindowEx(XPLMCreateWindow_t*) { return reinterpret_cast<XPLMWindowID>(3); }
void XPLMDestroyWindow(XPLMWindowID) {}
void XPLMGetWindowGeometry(XPLMWindowID, int*, int*, int*, int*) {}
void XPLMSetWindowPositioningMode(XPLMWindowID, XPLMWindowPositioningMode, int) {}
void XPLMSetWindowTitle(XPLMWindowID, const char*) {}
void XPLMSetWindowIsVisible(XPLMWindowID, int) {}
void XPLMBringWindowToFront(XPLMWindowID) {}
void XPLMGetScreenBoundsGlobal(int* l, int* t, int* r, int* b) { *l = 0, *t = 1080, *r = 1920, *b = 0; }
void XPLMDrawString(float*, int, int, const char*, int*, XPLMFontID) {}
XPLMFlightLoopID XPLMCreateFlightLoop(XPLMCreateFlightLoop_t* p) {
    loop_fn = p->callbackFunc;
    return reinterpret_cast<XPLMFlightLoopID>(4);
}
void XPLMScheduleFlightLoop(XPLMFlightLoopID, float, int) {}
void XPLMDestroyFlightLoop(XPLMFlightLoopID) { loop_fn = nullptr; }

// Invented weather around David, Panama: a squall line 30-40 NM north-northeast with thunderstorm cores,
// a thunderstorm over Golfito, and light rain over David. Only David has a downloaded METAR; David,
// Bocas del Toro and Changuinola count as stations.
static double fake_precip(double lat, double lon) {
    auto blob = [&](double a, double b, double sigma, double peak) {
        double d2 = (lat - a) * (lat - a) + (lon - b) * (lon - b);
        return peak * std::exp(-d2 / (2 * sigma * sigma));
    };
    // Distance to the squall line segment, and how far along it the closest point is.
    const double a0 = 8.75, b0 = -82.95, a1 = 9.05, b1 = -82.05;
    double t = std::clamp(((lat - a0) * (a1 - a0) + (lon - b0) * (b1 - b0)) / ((a1 - a0) * (a1 - a0) + (b1 - b0) * (b1 - b0)), 0.0, 1.0);
    double da = lat - (a0 + t * (a1 - a0)), db = lon - (b0 + t * (b1 - b0));
    double line = (0.55 + 0.4 * std::sin(t * 3.14159265358979)) * std::exp(-(da * da + db * db) / (2 * 0.08 * 0.08));
    double p = std::max({line, blob(8.70, -83.15, 0.07, 0.72), blob(8.42, -82.40, 0.20, 0.15)});
    return p < 0.02 ? 0 : std::min(1.0, p);
}
void XPLMGetMETARForAirport(const char* id, XPLMFixedString150_t* out) {
    std::memset(out->buffer, 0, sizeof out->buffer);
    if (std::string(id) == "MPDA") std::strcpy(out->buffer, "MPDA 081300Z 24008KT 9999 -RA FEW012 BKN018 26/23 Q1010");
}
int XPLMGetWeatherAtLocation(double lat, double lon, double alt_m, XPLMWeatherInfo_t* w) {
    int size = w->structSize;
    std::memset(w, 0, size_t(size));
    w->structSize = size;
    double p = fake_precip(lat, lon);
    w->temperature_alt = float(26 - 6.5 * alt_m / 1000);
    w->dewpoint_alt = float(23 - 2 * alt_m / 1000 + 2 * p);
    w->pressure_alt = float(101000 * std::exp(-alt_m / 8400));
    w->pressure_sl = 101000;
    w->precip_rate = float(p);
    w->precip_rate_alt = float(p * 0.9);
    w->wind_dir_alt = 240;
    w->wind_spd_alt = float(4 + 6 * p);
    w->visibility = float(10000 * (1 - 0.85 * p));
    w->wind_layers[0] = {300, float(4 + 6 * p), 240, float(4 + 14 * p), 0, 0};
    w->cloud_layers[0] = {2, 0.35f, 1800, 600};
    if (p > 0.4)
        w->cloud_layers[1] = {3, 0.85f, float(9000 + 4000 * p), 700};
    else if (p > 0.05)
        w->cloud_layers[1] = {1, 0.9f, 3000, 450};
    w->cloud_layers[2] = {0, 0.2f, 10500, 9500};
    const double stations[][2] = {{8.391, -82.435}, {9.3409, -82.2508}, {9.459, -82.5168}};
    for (auto& s : stations)
        if (std::abs(lat - s[0]) < 0.05 && std::abs(lon - s[1]) < 0.05) return 1;
    return 0;
}
}


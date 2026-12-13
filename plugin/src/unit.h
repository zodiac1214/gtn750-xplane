// The GTN 750 in the cockpit: an X-Plane avionics device whose screen is this plugin's own web page.
//
// X-Plane 12.4.4 (SDK 4.4) can give a custom avionics device a web page (CEF) instead of a drawing callback. The
// page covers the whole unit, bezel and screen: X-Plane shows the whole page as the pop-up, and the part that the
// texture coordinates say on every polygon marked "ATTR_cockpit_device gtn750_panel" in the aircraft (3D/GTN750_screen.obj).
// For the Charts page the same browser opens the Navigraph Charts site (charts.js).
// Older versions of X-Plane 12 run the plugin without it; tablets and phones work the same either way.
#pragma once

#include <filesystem>
#include <string>

namespace gtn::unit {

constexpr const char* DEVICE_ID = "gtn750_panel";  // what 3D/GTN750_screen.obj names

// The unit as the page draws it, in page pixels (one screen pixel of the GTN is one page pixel), top-left origin:
// 6.25 x 6.00 in with a 600 x 708 screen at (104, 30). The same numbers are in art/3d/layout.py and bezel.css.
constexpr int BEZEL_W = 840, BEZEL_H = 808;

void register_controls();               // XPluginStart: before any aircraft loads, so its OBJ finds the commands and datarefs
void unregister_controls();             // XPluginStop
// XPluginEnable, once the panel server runs. `charts`: the script for the Navigraph pages.
void create(const std::string& url, const std::filesystem::path& charts);
void destroy();                         // XPluginDisable
void tick(double now);                  // every frame
bool available();                       // this X-Plane can run it and the device exists
void toggle_popup();
void reload();

}  // namespace gtn::unit

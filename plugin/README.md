# GTN750.xpl: the panel as a native X-Plane plugin

A C++ X-Plane 12 plugin that serves the panel. It reads and writes datarefs and commands directly, drives the GPS flight plan through the XPLM flight plan API (X-Plane 12.1+), reads the navigation, scenery and elevation data from the X-Plane folder, and serves the pages (`/`, `/g5`, `/avionics`, `/single-engine`, `/engines`) and their API on port 8750. It also exposes a native in-sim CEF GTN window from the plugin menu (`Show in-sim GTN 750 (CEF)`) through SDK 4.4 browser APIs. It replaced the original Python bridge (`server.py`, `cockpit.py`, `GTNTraining.lua`), which this fork no longer ships; the source comments still name the Python functions each part was ported from.

## Install (Windows)

Download `GTN750-plugin-windows-<version>.zip` from the repository's Releases page (or `GTN750-plugin-windows` from the latest run of the **X-Plane plugin** workflow, Actions tab), unzip it and copy the `GTN750` folder into `X-Plane 12\Resources\plugins\`. Then follow `GTN750\README.txt`. In short: start X-Plane in any aircraft with an X-Plane GPS and open **Plugins > GTN 750 Panel > Show tablet addresses**.

Optional `GTN750\settings.txt` (see `settings-example.txt`): `port=8750`, `require_key=1`.

## Layout

| Path | What |
|---|---|
| `src/navdata.cpp` | Airports, procedures, waypoints, airways, flight plan edits |
| `src/mapdata.cpp` | Imagery, elevation (DSF, 7z), relief, airport layouts, water, roads |
| `src/sim.cpp` | Datarefs, commands, G5/radio/engine state (`/engine` for the single-engine monitor, `/engines-state` for the engine panel, `/traffic` for nearby aircraft from the TCAS targets), controls; runs XPLM calls on X-Plane's main thread |
| `src/fms.cpp` | GPS flight plan sync, Direct-To, procedures |
| `src/server.cpp` | HTTP routes, pairing key |
| `src/main.cpp` | Plugin entry points, menu and address window |
| `third_party/` | X-Plane SDK headers + `XPLM_64.lib`, cpp-httplib, nlohmann/json, stb, 7-Zip LZMA SDK |

## Build

Windows (Visual Studio 2022): `cmake -S plugin -B build -A x64 && cmake --build build --config Release`, then `plugin/package.sh build/Release/GTN750.xpl` (Git Bash) assembles `dist/GTN750`.

Linux: `cmake -S plugin -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build --target GTN750`, then `plugin/package.sh build/GTN750.xpl dist lin_x64`. The C++ runtime is linked in and only the `XPlugin*` entry points are exported (`linux_exports.map`); CI builds on Ubuntu 22.04 so the plugin runs on that glibc or newer.

Tests (Linux/macOS): `cmake -S plugin -B build -DGTN750_TESTS=ON && cmake --build build --target gtn750_test_server`, then `python plugin/tests/check_plugin.py build/gtn750_test_server`. This runs the plugin against a stub XPLM on the sample database in `tests/fixture/xplane` and checks its navigation, map and flight plan answers against `tests/expected.json` (recorded from the original Python bridge). Python is only used to run this check.

The browser tests can run against the same test server, which plays a C172 near David (MPDA): give it the fixture folder and port 8750,

```sh
mkdir -p /tmp/gtn/plugins/GTN750/lin_x64 && cp -r plugin/tests/fixture/xplane "/tmp/gtn/X-Plane 12"
ln -s "$PWD" /tmp/gtn/plugins/GTN750/web && echo port=8750 > /tmp/gtn/plugins/GTN750/settings.txt
GTN_XPLANE="/tmp/gtn/X-Plane 12/" GTN_PLUGIN_PATH=/tmp/gtn/plugins/GTN750/lin_x64/GTN750.xpl build/gtn750_test_server &
GTN_TEST_SERVER=1 NODE_PATH=<folder with playwright-core> node automation/test_avionics.cjs
```

and likewise `automation/test_g5.cjs`, `automation/test_switcher.cjs`, `automation/test_engines.cjs`, `automation/test_single_engine.cjs`, `automation/test_unavailable.cjs` and `automation/test_traffic.cjs`. The engine test also checks a turbocharged twin with four tanks when a second test server plays it: start one more from its own plugin folder with `port=8751` in its `settings.txt` and `GTN_STUB_AIRCRAFT=twin` in its environment, then set `GTN_TWIN_PORT=8751` (the workflow does this).

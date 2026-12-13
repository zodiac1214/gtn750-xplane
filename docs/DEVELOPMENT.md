# Development

`plugin/` is the native plugin (C++): it serves the pages and API, reads and writes datarefs and commands directly, and drives the GPS flight plan through X-Plane's navigation API. Front-end code is plain JavaScript and CSS with no build step. The [X-Plane plugin workflow](../.github/workflows/plugin.yml) builds it on Windows, macOS and Linux and checks its answers on a small sample database with a stub X-Plane; build and test steps are in [plugin/README.md](../plugin/README.md).

Browser tests use [playwright-core](https://playwright.dev) and Chrome. The commands below are for Git Bash; in PowerShell, set `$env:NODE_PATH = "<folder with playwright-core>"` first and drop the `NODE_PATH=` prefix. With X-Plane running the plugin (read only, they never write to the simulator):

```sh
NODE_PATH=<folder with playwright-core> node test_panel.cjs
NODE_PATH=<folder with playwright-core> node automation/test_navigation_touch.cjs
NODE_PATH=<folder with playwright-core> node automation/test_g5.cjs
NODE_PATH=<folder with playwright-core> node automation/test_switcher.cjs
NODE_PATH=<folder with playwright-core> node automation/test_engines.cjs
NODE_PATH=<folder with playwright-core> node automation/test_single_engine.cjs
NODE_PATH=<folder with playwright-core> node automation/test_unavailable.cjs
NODE_PATH=<folder with playwright-core> node automation/test_traffic.cjs
```

`automation/test_weather.cjs`, `automation/test_airspace.cjs` and `automation/test_utilities.cjs` expect the test server's sample weather, airspaces and fuel, so run them against the test server.

`automation/test_avionics.cjs` and `automation/test_in_sim.cjs` change the radios, so they only run against the plugin's test server (`GTN_TEST_SERVER=1`, see plugin/README.md). `automation/test_approach_touch.cjs` is different: it loads an approach into the running simulator on purpose. To retake the README screenshots, run the [Screenshots workflow](../.github/workflows/screenshots.yml) from the Actions tab and copy the WebP files from its **screenshots** artifact into `docs/screenshots`.

`make install-gtn750 AIRCRAFT="<aircraft folder>"` (macOS, Linux) builds the plugin and puts it and the 3D unit in an aircraft to try them in X-Plane; `make uninstall-gtn750` takes them out.

To make a release, set the version in `project(GTN750Panel VERSION ...)` in `plugin/CMakeLists.txt`, merge it, then either push a matching tag (for example `git tag v0.2.0 && git push origin v0.2.0`) or run the Release workflow from the Actions tab and type the tag. The [Release workflow](../.github/workflows/release.yml) builds the plugin for Windows, macOS and Linux and attaches the three zips to a draft release; publish the draft on GitHub when it looks right. Publishing it runs the [SkunkCrafts Updater depot workflow](../.github/workflows/skunkcrafts.yml), which copies the zips to the `skunkcrafts` branch, where SkunkCrafts Updater downloads them (see [plugin/skunkcrafts_depot.py](../plugin/skunkcrafts_depot.py)). Third-party licenses are in [THIRD_PARTY_NOTICES.txt](../THIRD_PARTY_NOTICES.txt), which ships in the plugin zip.

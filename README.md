# GTN 750, GFC 500 and G5 style panels for X-Plane 12

Turn a tablet and a phone into a home IFR panel for X-Plane 12 on **Windows**, **macOS** or **Linux**: a GTN 750-style navigator with a GFC 500-style autopilot, two G5-style instruments, a radio stack and engine monitors. A native X-Plane plugin serves the pages over your Wi-Fi and reads and controls the airplane live. No other software is needed.

![GTN 750 map with the GFC 500 beside it on a landscape tablet](docs/screenshots/gtn-tablet-landscape.webp)

> **Unofficial training aid for home simulator use. Not for real-world navigation.** Not affiliated with or endorsed by Garmin or J.P. Instruments. GTN, GFC and G5 are Garmin trademarks; EDM is a J.P. Instruments trademark.

## What you get

| Page | What it is | Best on |
|---|---|---|
| **GTN 750** | Map, flight plan, procedures, Direct-To, Nearest, Traffic, Weather, Utilities, COM/NAV and transponder, with the **GFC 500** autopilot beside or under it | Tablet |
| **In-sim GTN 750** | Native CEF window inside X-Plane (`Plugins → GTN 750 Panel → Show in-sim GTN 750 (CEF)`) | X-Plane screen |
| **G5** | Attitude and HSI | Phone |
| **Radios** | Audio panel, two COM/NAV, DME, transponder and ADF | Tablet or phone |
| **1 engine** | Engine monitor for singles: MAP, RPM, EGT/CHT per cylinder, oil, fuel | Tablet or phone |
| **2 engines** | Side-by-side engine panel for twins such as the Baron 58 and Navajo Chieftain | Tablet |

| G5s | Radios | 1 engine | 2 engines |
|---|---|---|---|
| <img src="docs/screenshots/g5-phone.webp" alt="G5 attitude and HSI on a phone" width="120"> | <img src="docs/screenshots/radios-tablet-portrait.webp" alt="Radio stack on a portrait tablet: audio panel, COM 1 / NAV 1, COM 2 / NAV 2, DME, transponder in ALT and ADF" width="170"> | <img src="docs/screenshots/single-engine-tablet-landscape.webp" alt="Single-engine monitor: MAP and RPM dials, EGT and CHT bars for four cylinders, oil, fuel flow and fuel" width="250"> | <img src="docs/screenshots/engines-tablet-landscape.webp" alt="2 engines page for a turbocharged twin with a left and right bar for each reading" width="250"> |

GTN pages:

| Home | Traffic | Weather | METARs |
|---|---|---|---|
| <img src="docs/screenshots/gtn-home.webp" alt="GTN Home page with only Services grayed out" width="190"> | <img src="docs/screenshots/gtn-traffic.webp" alt="Traffic page with a traffic advisory 300 ft above inside the 2 NM ring" width="190"> | <img src="docs/screenshots/gtn-weather.webp" alt="Weather page: precipitation around David with METAR flags" width="190"> | <img src="docs/screenshots/gtn-metars.webp" alt="METAR list with flight categories and distances" width="190"> |

| Nearest Airspace | VCALC | Flight Timers | Fuel Planning |
|---|---|---|---|
| <img src="docs/screenshots/gtn-airspace.webp" alt="Nearest Airspace list with Inside and Above alerts" width="190"> | <img src="docs/screenshots/gtn-vcalc.webp" alt="VCALC: 1,000 ft above MPDA at -500 fpm, 1:40 to top of descent, -433 fpm required, 25 NM to target" width="190"> | <img src="docs/screenshots/gtn-flight-timers.webp" alt="Flight Timers: generic timer, flight timer and departure time" width="190"> | <img src="docs/screenshots/gtn-fuel-planning.webp" alt="Fuel Planning from sensor data: fuel on board, flow, range and endurance" width="190"> |

Screenshots come from the plugin's test server with sample data, not from a real flight.

## What you need

- **X-Plane 12.1 or later** on a Windows PC, a Mac (Apple silicon or Intel) or a 64-bit Linux PC.
- For the **in-sim GTN CEF window**, use an X-Plane build that exposes the SDK 4.4 browser-window API.
- An aircraft whose GPS X-Plane runs itself: the default G1000 aircraft, steam-gauge aircraft with a GNS 430/530, or FMS aircraft. The Laminar **Cessna 172 SP G1000** is the most tested; the Cessna T210 (Carenado, and SimCoders REP engine readings) is also supported. Add-ons with their own GTN or G1000 may not take the flight plan.
- A tablet (and optionally a phone) on the **same Wi-Fi** as the computer, with any modern browser (Chrome on Android, Safari on iPad and iPhone).

## Install

1. Close X-Plane.
2. Download **GTN750-plugin-windows-…zip**, **GTN750-plugin-macos-…zip** or **GTN750-plugin-linux-…zip** from the [Releases page](https://github.com/arturodz/gtn750-xplane/releases).
3. Unzip it and copy the **`GTN750`** folder into `X-Plane 12/Resources/plugins`.
4. **Mac only:** the plugin is not signed by Apple. If it does not load, open Terminal and run `xattr -dr com.apple.quarantine "<path to X-Plane 12>/Resources/plugins/GTN750"`.

**Updates:** from the release after v0.1.0, [SkunkCrafts Updater](https://updater.skunkcrafts.com/) finds the plugin in `Resources/plugins` and offers each new version. Your settings and paired devices are kept. If you have v0.1.0, install a newer zip by hand once.

## Fly

1. Start X-Plane and load a flight.
2. Open **Plugins → GTN 750 Panel → Show tablet addresses**.
3. Optional for in-sim use: open **Plugins → GTN 750 Panel → Show in-sim GTN 750 (CEF)**.
4. Type the address from step 2 (such as `http://192.168.1.20:8750/`) into the tablet's browser. If Windows asks whether X-Plane may use the network, allow **private networks**; on a Mac, allow incoming connections; on Linux, open TCP port 8750 if a firewall is on.
5. Tap the **panel key** (just above the full-screen key on the GTN bezel, bottom-left on the other pages) to switch between G5, GTN 750, Radios, 1 engine and 2 engines. Tap the full-screen key, or add the page to the Home screen, for a full-screen panel.

To place a GTN object in an aircraft with Plane Maker, use `xplane/gtn750/` in this repository (shipped in plugin zips as `GTN750/xplane/gtn750/`).

## Problems?

- **The tablet can't open the page:** check it is on the same Wi-Fi, type `http://` in front of the address, and in Windows Security allow **X-Plane** through the firewall on **Private** networks.
- **No "GTN 750 Panel" in the Plugins menu:** check that you have `Resources/plugins/GTN750/win_x64/GTN750.xpl` (Windows) `.../mac_x64/GTN750.xpl` (Mac) or `.../lin_x64/GTN750.xpl` (Linux), and look for `GTN750` lines in X-Plane's `Log.txt`.
- **Dashes everywhere / "X-Plane offline":** load a flight.

More fixes, how every page works, pairing a key for shared Wi-Fi, and what is not simulated are in the **[User guide](docs/USER_GUIDE.md)**. Building and testing the plugin is in [Development](docs/DEVELOPMENT.md).

## Credits and license

By [Arturo Díaz](https://github.com/arturodz), who created the panel, and [Vespertulo](https://github.com/Vespertulo), who added the native plugin for Windows, macOS and Linux, support for any aircraft, and the radio and engine pages. MIT License, see [LICENSE](LICENSE). All artwork is original (sources in [art/](art/)); third-party components are listed in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).

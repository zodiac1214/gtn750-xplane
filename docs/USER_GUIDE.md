# User guide

Everything the [README](../README.md) leaves out: how each page works, network and pairing options, troubleshooting and what is not simulated.

## Network and pairing

Any device on your local network can control the simulator, so use the default on a home network you trust; on shared or public Wi-Fi, require a key. The plugin only answers when it is opened by the PC's IP address or network name, and it ignores button presses sent by other websites. To require a key, copy `settings-example.txt` in the `GTN750` folder to `settings.txt` and set `require_key=1` (the port can be changed there too). Then open `http://localhost:8750/pair` in a browser on the PC and open the address it shows on each device. X-Plane's `Log.txt` has the plugin's messages, on lines starting with `GTN750`.

The bezel and screen keep the unit's native 600 × 708 pixels and scale as a whole. Landscape puts the autopilot beside the GTN; portrait puts it underneath. The engine monitor has its own page.

## Switching panels and full screen

 Each page has a small panel key: on the GTN it is at the bottom of the right bezel, just above the full-screen key; on the G5, Radios, 1 engine and 2 engines pages it is in the bottom-left corner. Tap it and pick **G5**, **GTN 750**, **Radios**, **1 engine** or **2 engines**; the page you are on is outlined in blue, and a tap outside the menu closes it.

<img src="screenshots/panel-switcher.webp" alt="Panel menu open over the 1 engine page: G5, GTN 750, Radios, 1 engine and 2 engines, with 1 engine outlined" width="480">

For a full screen, tap the full-screen key at the bottom of the GTN bezel (bottom right on the other pages); tap it again to leave. Or in Chrome open the ⋮ menu → **Add to Home screen** and open the panel from that icon, which starts it full screen every time. If the page was in full screen, the next page shows "Tap to return to full screen", because browsers leave full screen when the page changes; one tap turns it back on. From a Home Screen icon the panel stays full screen with no extra tap.

## The panels

### GTN 750

- **Home** opens the pages: Map, Traffic, Terrain, Weather, Charts, Flight Plan, PROC, Nearest, Waypoint Info, Utilities, System. Only Services is grayed out. The bezel **HOME** key returns here (hold it for the map) and **Direct-To** opens Direct-To from anywhere.
- **Map**: tap the north arrow for Track Up / North Up, **In/Out** to change range, the four corner fields to choose their data, and the leg strip to open the flight plan. **CDI** switches GPS / VLOC and **OBS** toggles OBS (or unsuspends).
- **Traffic** shows the aircraft around you that X-Plane puts in its TCAS table: X-Plane's own AI traffic, and online or multiplayer traffic from plugins that feed TCAS (for example LiveTraffic or xPilot). Heading up, with range rings (**In/Out**: 2, 6, 12, 24 or 40 NM). A hollow diamond is other traffic, a filled diamond is proximate traffic (within 6 NM and 1,200 ft), and a yellow circle is a traffic advisory (within 800 ft and closer than about half a mile, or closing on you within 30 seconds), with a yellow **TRAFFIC** box. The number is the height difference in hundreds of feet (+03 is 300 ft above you) and the arrow shows a climb or descent of 500 fpm or more. **Altitude Filter** switches between Normal (±2,700 ft), Above, Below and Unrestricted. The same symbols show on the Map; Map **Menu** turns them on or off. It is a display only: there are no aural alerts or resolution advisories.
- **Weather** draws the weather of X-Plane 12 around you, sampled up to 100 NM away (it refreshes every minute, or after 15 NM). **Menu** switches between Precipitation (rain intensity, green to magenta) and Cloud Tops, turns the METAR flags on or off and sets the orientation; **Legend** shows the colour key and **In/Out** the range (5 to 100 NM). The flags are coloured by flight category (VFR, MVFR, IFR, LIFR). **METARs** lists the nearest airports' METARs with their category; tap one for the decoded report. With real weather on in X-Plane they are X-Plane's downloaded METARs; otherwise the plugin writes a METAR-style report from the simulator's own weather at that airport. Map **Menu** > **Precipitation** puts the rain on the Map too (off by default). It is a picture of the simulator's weather, not a datalink: X-Plane's weather may look smoother than real radar.
- **Flight Plan**: tap a row for Waypoint Options (activate leg, insert before/after, move, along-track offset, load airway, hold at waypoint, Direct-To, remove). Origin, Destination and Add Waypoint are under the list.
- **PROC**: Departure, Arrival and Approach. Choose the airport, procedure, runway and transition from the list pages, check the sequence and the preview map, then **Load** (or **Load Approach & Activate**). Activate Vectors To Final and Activate Missed Approach are on the PROC page.
- **Direct-To**: pick the waypoint with the keypad, from the flight plan (FPL) or from the nearest airports (NRST APT), optionally set a **Course To**, then **Activate**. **Hold** opens Hold at Waypoint: course, inbound/outbound, turn direction and leg time, then **Load Hold**. A pilot-defined hold is flown as a racetrack of waypoints in the flight plan and shows as one "Hold at …" row; remove it from that row's options.
- **Nearest** lists airports, intersections, VORs and NDBs. Tapping one opens its **Waypoint Info** page (info, preview, procedures, runways, frequencies). Press Direct-To there to go to it.
- **Nearest > Airspace** lists the airspaces within 100 NM: name, class, ceiling over floor, and distance with an arrow to the nearest edge. The status column warns as the unit does, in yellow: **Inside**, **Ahead N min** (your track enters it within 10 minutes), **Within 2 NM** or **Near & Ahead**, plus **Above** / **Below** when only your altitude keeps you out (200 ft margin). Alerts come first, then the rest by distance. The airspaces come from the OpenAir files of your X-Plane: X-Plane 12 includes the US ones (`Resources/default data/airspaces/usa.txt`). For other countries, put OpenAir `.txt` files in `X-Plane 12/Custom Data/Airspaces` (a file with the same name there replaces X-Plane's); they are picked up within 10 seconds. Without such files, outside the US the list stays empty.
- **Utilities** has **VCALC**, **Flight Timers** and **Fuel Planning** (plus DALT / TAS / Winds). VCALC plans a descent to a target altitude (MSL, or above the field for an airport) at a waypoint of the X-Plane flight plan, or an offset before or after it, at the vertical speed you choose: it shows the time to the top of descent, the vertical speed required and the distance along the route, and gives the Approaching Top of Descent and Approaching Target Altitude messages. Flight Timers: a generic timer that counts up, or down from a time you type; the flight timer (from takeoff, **In Air**, or from when the flight was loaded, **Power On**); and the departure time in UTC. Fuel Planning: fuel on board, fuel flow and ground speed from X-Plane (**Use Sensor Data**; turn it off to type your own), and for the leg to the destination or the active waypoint the fuel required, fuel after the leg and reserve, plus range, efficiency and endurance. It uses the same US gallons or litres as the engine pages.
- **COM / NAV**: tap the active frequency to swap it with standby. Tap the standby frequency to tune: type digits only (2-1-5 gives 121.500), **Enter** sets standby, **XFER** sets it and makes it active, **Find** lists recent, nearest, flight plan and saved frequencies.
- **XPDR**: tap the code to enter a squawk or change mode. **Audio Panel** and **Intercom** open their pages from the top strip.
- **Grayed-out keys** are functions of the real unit that this panel does not have (Services, the other Utilities, some Nearest and Waypoint Info pages, some Audio Panel keys, MSG). They are dimmed with a dashed frame, and a tap says "… is not available in this panel." instead of doing nothing.

### The GTN 750 in the cockpit

Needs X-Plane 12.4.4 or later; on older versions only the tablet pages work. **Plugins → GTN 750 Panel** shows or hides the pop-up and reloads its page.

To put the 3D unit in an aircraft (work on a copy of the aircraft):

1. Put the whole `GTN750` plugin folder in the aircraft's `plugins` folder. The 3D unit and its textures stay inside it, in `3D`. Keep only one copy of the plugin: not here and in `Resources/plugins` too.
2. In Plane Maker, open the aircraft, add `GTN750.obj` (the unit) and `GTN750_screen.obj` (its screen) from `plugins/GTN750/3D` under **Standard → Objects**. Give both the same position and angles: the origin is on the surface of the instrument panel, in the middle of the unit, which is 6.25 × 6.00 in. Move or hide the radios it replaces.
3. Tick **clickable** for both, or the screen and knobs do not respond.

The screen takes touches. The middle of a knob pushes it, its rim or the mouse wheel turns it:

- **Right knobs**: standby frequency, large knob MHz and small knob kHz. Push the small knob to change between COM and NAV; hold it to swap active and standby. With a letter keypad open, the small knob changes the last letter and the large one adds or removes one.
- **Volume knob**: volume of COM 1, or of NAV 1 after pushing the small right knob. Pushing it turns the NAV ident on or off; X-Plane's COM radios have no squelch to open.
- **HOME**: Home page; hold for the map. **Direct-To**: Direct-To.

Every key and knob is also an X-Plane command (`gtn750/home`, `direct_to`, `volume_up`, `volume_down`, `volume_push`, `outer_knob_up`, `outer_knob_down`, `inner_knob_up`, `inner_knob_down`, `inner_knob_push`, `popup`) to bind to a keyboard or hardware. The screen is dark when the aircraft's first electrical bus has no power.

**Charts** opens [Navigraph Charts](https://charts.navigraph.com) inside the GTN's Charts page, with the radios, keys and knobs still working around it. It is Navigraph's own website and needs your own Navigraph account. The first time, tap **Sign in**: the pop-up opens with Navigraph's sign-in page, where you can type. The GTN comes back when you are signed in; **HOME** leaves without signing in. The panel does not see your password or keep any chart. Tablets and phones do not show charts.

### GFC 500

Tap a mode key to engage it. Each mode key has a lamp like the radio stack: green when the mode is active, white (with ARM under the name) when it is armed, dark when off. TO/GA, the knobs and the pitch wheel are momentary and have no lamp. Drag the **HDG** and **ALT SEL** knobs to turn them (the airplane follows while you drag), tap a knob for a keypad, hold it to sync to the current heading or altitude. Drag the wheel toward UP or DN to change the VS or IAS reference; in VS or IAS mode the target shows in cyan under the wheel, like the heading and altitude under their knobs.

### 1 engine (`/single-engine`)

The engine monitor for a single, on a page of its own (it used to sit beside the GTN), at `http://<PC address>:8750/single-engine` or from the panel key. It shows one engine: manifold pressure (MAP) and RPM dials, EGT and CHT bars per cylinder with the CHT limit, oil and fuel flow gauges, and fuel used, remaining and endurance. Tap a cylinder to select it. The units key at the bottom right switches between °F and °C, and between US gallons and litres. Limits come from the aircraft loaded in X-Plane. With SimCoders REP installed, the readings come from REP's own engine model, the same as its cockpit gauges. A TIT column appears on turbocharged engines. For a twin, use the [2 engines page](#2-engines-engines), which shows both engines side by side. The page fills a phone or tablet in either orientation without scrolling.

### G5s (phone)

Attitude on one, HSI on the other; each bezel is labelled ATTITUDE or HSI. Turn a knob by dragging on it; tap it for the menu (heading, course, altitude, baro). On the HSI, **CTR** centres the needle, and holding the knob syncs the heading bug. When the HSI shows a VOR or OBS course, the knob turns the course instead of the heading, and you can also drag sideways on the HSI card to turn it.

### Radio stack (`/avionics`)

An original, generic radio stack for X-Plane's standard radios, whichever aircraft is loaded. On a landscape tablet the audio panel and the two COM/NAV radios are on the left, each with its COM knob on the left and NAV knob on the right; the DME, transponder and ADF are on the right, in that order. A green lamp on a key shows that it is on or selected.

- **Audio panel**: COM 1 MIC / COM 2 MIC choose the transmitter; COM 1, COM 2, NAV 1, NAV 2, ADF, DME and MKR toggle what you hear. The O, M and I lamps light over marker beacons.
- **COM / NAV**: tap a knob (or the standby frequency) to open a keypad. Type the digits without the dot (1 2 1 5 for 121.500, 1 1 3 9 for 113.90), then **Set STBY** for the standby or **Set ACTIVE** to tune it straight in. The keypad refuses frequencies outside the band (COM 118.000–136.990 in 25 or 8.33 kHz steps, NAV 108.00–117.95). With a mouse, the wheel over a knob steps kHz, Shift+wheel MHz. **⇄** swaps active and standby. Under NAV active is the station identifier when one is received.
- **Transponder**: OFF / SBY / ON / ALT (SBY, ON and ALT light green when selected), four digit keys for the code (CLR deletes a digit), VFR for 1200 and IDENT. In ALT the window shows the pressure altitude being reported.
- **DME**: N1 / N2 picks the receiver and FREQ / GS/T picks what the window shows next to the distance (the NAV frequency, or ground speed and minutes to the station).
- **ADF**: ON/OFF, ADF (antenna or ADF mode; both light green when on), BFO, FRQ ⇄ to swap, FLT/ET for the flight and elapsed timers and SET/RST to restart the elapsed timer. Tap the knob or the standby for the keypad (100–1799 kHz), then **Set STBY** or **Set ACTIVE**.

Tap the status line at the bottom for these hints on the tablet.

### 2 engines (`/engines`)

An original, generic engine panel for piston singles and twins (it was made with the Baron 58 and the Navajo Chieftain in mind). It is read only, fits a phone or tablet in either orientation without scrolling, and opens at `http://<PC address>:8750/engines` or from the panel key.

- One card per reading: **MAP**, **RPM**, **FF** (GPH or L/H), **FUEL P** (when the aircraft has it), **OIL P**, **OIL T**, **CHT** (hottest cylinder), **EGT** (hottest cylinder) and **TIT** on turbocharged engines. Each card has one bar per engine: **L** and **R** on a twin, numbered on three or more, a single bar on a single.
- The coloured strip beside each bar shows the aircraft's limits from Plane Maker (green, yellow, red). A reading turns yellow in a caution range and red past a limit. Low limits (oil pressure) are ignored while that engine is stopped.
- **Cylinders**: one block per engine. The cyan column and upper number are each cylinder's EGT, the white mark and lower number its CHT; the hottest CHT is highlighted.
- **Fuel**: every tank by side (L/R, IN/OUT when a side has two), remaining, used, total flow and endurance at the current flow, in US gallons (6 lb/gal) or litres.
- **Elec**: bus volts, each generator's amps and the outside air temperature.

Temperatures show in °F or °C and fuel in US gallons or litres: tap the units key at the bottom right (left of full screen) to choose. The choice is saved on the tablet and applies to the 1 engine page too.

Tap the status line at the bottom for a summary of what was detected (for example "2 engines, 6 cylinders each, turbocharged"). Everything comes from X-Plane's standard engine datarefs, so add-ons that draw their own gauges from custom datarefs can differ from their cockpit.

## Navigation data

The panel reads the same data X-Plane uses: `Custom Data` in the X-Plane folder if you have installed a cycle there, otherwise X-Plane's default data. After installing a new cycle, restart X-Plane; the plugin picks it up on its own.

## Troubleshooting

- **The tablet cannot open the page**: check that the tablet and the PC are on the same Wi-Fi, and that you typed the PC's current IP address (it can change after a restart; the plugin's Show tablet addresses window always shows the current one). Type `http://` in front, since Chrome may otherwise search for it.
- **The page works on the PC but not on the tablet**: Windows Firewall is blocking the panel. Open Windows Security → Firewall & network protection → Allow an app through firewall, and tick **Private** for **X-Plane**. Also check that Windows treats your Wi-Fi as a **Private** network (Settings → Network & internet → Wi-Fi → your network).
- **No "GTN 750 Panel" in X-Plane's Plugins menu**: check the folder layout (`Resources\plugins\GTN750\win_x64\GTN750.xpl` on Windows, `Resources/plugins/GTN750/mac_x64/GTN750.xpl` on a Mac, `Resources/plugins/GTN750/lin_x64/GTN750.xpl` on Linux, with the `web` folder next to it) and that X-Plane is 12.1 or later. On a Mac, see the quarantine step under [Install](../README.md#install). Look for `GTN750` lines in X-Plane's `Log.txt`.
- **The plugin window says "Port 8750 is busy"**: another program uses port 8750. Close it, or set another `port=` in `settings.txt`, then reload plugins or restart X-Plane.
- **Chrome's address bar stays on screen**: tap the full-screen key on the panel, or add the panel to the home screen (⋮ → Add to Home screen) and open it from that icon. If the bars come back after switching panels, tap "Tap to return to full screen".
- **"X-Plane offline" or dashes everywhere**: no flight is loaded.
- **Loading a procedure or flight plan change fails**: the aircraft has no GPS that X-Plane runs (some add-ons replace it with their own).
- **Keys do nothing and a "read only" banner shows**: pairing is on (`require_key=1` in the plugin's `settings.txt`); pair the device as described above.

## Limits

The panel works with any aircraft that uses X-Plane's own GPS; it was developed on the Laminar C172 G1000. The Cessna T210 (Carenado T210M and T210L) also gets G5 speed bugs, T210M POH engine limits and, with SimCoders REP, REP's engine readings and % power. Its KFC 225 autopilot does not arm altitude capture by itself, so the panel arms it when you climb or descend in VS or IAS. On other aircraft the G5 shows speed arcs from the aircraft's Plane Maker limits but no Vr/Vx/Vy bugs, and buttons the aircraft lacks (for example VNAV on a GNS 430) report an error instead of acting. Obstacles, terrain alerting and the Services pages are not simulated. Traffic is shown but gives no aural alerts, and weather is a picture of X-Plane 12's own weather, not a real datalink. Nearest Airspace only knows the airspaces in X-Plane's OpenAir files, which cover the US unless you add your own. Traffic, Weather, Nearest Airspace, VCALC, Flight Timers, Fuel Planning, the T210 support and the Linux build were checked against the test server only and have not been flown in X-Plane yet. Pilot-defined holds are approximated with waypoints, and curved (RF) legs are drawn but were not flight-tested.

## About the screenshots

Taken with the plugin's test server, which stands in for X-Plane: a C172 near David, Panama, for the GTN, G5s, radios and single-engine monitor, and a sample turbocharged six-cylinder twin for the 2 engines page. The test server holds the airplane still with a sample ground speed of 110 kt, so the GTN shows ground speed but the G5's airspeed and altitude read zero, the map has no flight plan and the transponder on the radio page reports flight level 000. The traffic, weather, METARs and airspaces are made-up samples from the test server (the airspaces are labelled TEST), not real data. The test server does not fly the autopilot, so for the GTN pictures the GFC 500 was given a sample state (AP and FD on, HDG 270° and VS +500 fpm active, ALT armed at 5000 ft) to show its lamps. The engine numbers are the test server's sample values, not a recording of a real flight; on the twin the right engine's number 3 cylinder is deliberately hot, to show a CHT in the caution range.

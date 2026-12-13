GTN 750 Panel - X-Plane 12 plugin (Windows, macOS and Linux)
=====================================================

Needs X-Plane 12.1 or later and an aircraft whose GPS X-Plane runs itself
(G1000, GNS 430/530 or FMS). The Laminar Cessna 172 SP G1000 is the most tested.
No Python and no FlyWithLua needed.

Install
1. Close X-Plane.
2. Copy this whole GTN750 folder into X-Plane 12's Resources/plugins folder.
   Windows: X-Plane 12\Resources\plugins\GTN750\win_x64\GTN750.xpl
   Mac:     X-Plane 12/Resources/plugins/GTN750/mac_x64/GTN750.xpl
   Linux:   X-Plane 12/Resources/plugins/GTN750/lin_x64/GTN750.xpl
   Mac only: the plugin is not signed by Apple. If X-Plane does not load it,
   run in Terminal:
     xattr -dr com.apple.quarantine "<X-Plane 12>/Resources/plugins/GTN750"
3. Start X-Plane and load a flight in any aircraft with a GPS.
4. Menu Plugins > GTN 750 Panel > Show tablet addresses. Open the addresses it
   shows on the tablet (GTN) and on the phone (/g5).
   The panel key on each page switches to the G5s, Radios (/avionics),
   1 engine (/single-engine) and 2 engines (/engines).
   If Windows asks whether X-Plane may use the network, allow private networks.
   On a Mac, allow incoming connections for X-Plane if macOS asks.
   On Linux, open TCP port 8750 if a firewall (such as ufw) is on.

GTN 750 in the cockpit (X-Plane 12.4.4 or later): Plugins > GTN 750 Panel >
Show or hide the GTN 750 pop-up. For an aircraft's panel, put this whole
folder in the aircraft's plugins folder instead of Resources/plugins. In Plane
Maker add GTN750.obj and GTN750_screen.obj from its 3D folder at the same
place and tick "clickable" for both. The Charts page opens Navigraph Charts
with your own Navigraph account.

Updates: SkunkCrafts Updater finds this folder by skunkcrafts_updater.cfg and
installs new releases (close X-Plane first). settings.txt and paired devices
are kept.

Settings: copy settings-example.txt to settings.txt and edit it.
Log: X-Plane 12/Log.txt (lines starting with "GTN750").

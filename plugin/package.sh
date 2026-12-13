#!/usr/bin/env bash
# Assemble the X-Plane plugin folder: dist/GTN750/{win_x64, mac_x64 or lin_x64/GTN750.xpl, web/, 3D/, README.txt,
# skunkcrafts_updater.cfg}.
#     plugin/package.sh <path to GTN750.xpl> [output folder, default dist] [win_x64 | mac_x64 | lin_x64, default win_x64]
set -euo pipefail
xpl="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
out="${2:-dist}"
mkdir -p "$out" && out="$(cd "$out" && pwd)"  # absolute: the copies below run from the repo root
platform="${3:-win_x64}"
repo="$(cd "$(dirname "$0")/.." && pwd)"
dest="$out/GTN750"
rm -rf "$dest"
mkdir -p "$dest/$platform" "$dest/web/fonts"
cp "$xpl" "$dest/$platform/GTN750.xpl"
cd "$repo"
cp index.html g5.html avionics.html engines.html single-engine.html cockpit.js navigation.js waypoints.js practice.js utilities.js pairing.js g5.js avionics.js engines.js single-engine.js units.js weather.js traffic.js bezel.js charts.js \
   panel.css gtn.css bezel.css ./*.webp coast.json manifest.json map-context.zip "$dest/web/"
cp fonts/*.ttf "$dest/web/fonts/"
cp -R 3D "$dest/3D"  # the GTN 750 for an aircraft's panel
cp plugin/README.txt "$dest/README.txt"
cp LICENSE "$dest/LICENSE.txt"
cp plugin/settings-example.txt "$dest/settings-example.txt"
cp THIRD_PARTY_NOTICES.txt "$dest/THIRD_PARTY_NOTICES.txt"
# SkunkCrafts Updater finds the plugin by this file and checks its depot for newer releases.
# Same text as plugin/skunkcrafts_depot.py cfg (the depot build refuses a ZIP whose file differs).
version=$(sed -n 's/^project(GTN750Panel VERSION \([0-9.]*\).*/\1/p' plugin/CMakeLists.txt)
case "$platform" in win_x64) depot=windows;; mac_x64) depot=macos;; lin_x64) depot=linux;; *) echo "Unknown platform $platform"; exit 1;; esac
base="${SKUNKCRAFTS_BASE_URL:-https://raw.githubusercontent.com/arturodz/gtn750-xplane/skunkcrafts}"
printf 'name|GTN 750 Panel\nmodule|%s/%s\nversion|%s\nlocked|false\nzone|custom\n' "${base%/}" "$depot" "$version" \
  > "$dest/skunkcrafts_updater.cfg"
echo "Packaged $dest"

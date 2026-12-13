#!/usr/bin/env python3
"""Checks plugin/package.sh and plugin/skunkcrafts_depot.py produce a valid SkunkCrafts depot.

    python plugin/tests/test_skunkcrafts.py
"""

import re
import subprocess
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "plugin"))
import skunkcrafts_depot as depot  # noqa: E402

VERSION = re.search(r"project\(GTN750Panel VERSION ([0-9.]+)", (REPO / "plugin/CMakeLists.txt").read_text()).group(1)


def package(tmp, platform):
    xpl = Path(tmp) / "GTN750.xpl"
    xpl.write_bytes(b"not really a plugin " + platform.encode())
    subprocess.run(["bash", str(REPO / "plugin/package.sh"), str(xpl), str(Path(tmp) / platform), platform],
                   check=True, capture_output=True, cwd=REPO)
    return Path(tmp) / platform / "GTN750"


def read_list(path):
    return dict(line.split("|", 1) for line in path.read_text().splitlines() if line)


class SkunkcraftsTest(unittest.TestCase):
    def test_package_cfg_matches_depot_cfg(self):
        with tempfile.TemporaryDirectory() as tmp:
            for os_name, platform in depot.OSES.items():
                folder = package(tmp, platform)
                self.assertEqual((folder / depot.CFG).read_text(), depot.make_cfg(VERSION, os_name))
                self.assertIn(f"module|{depot.DEFAULT_BASE_URL}/{os_name}\n", (folder / depot.CFG).read_text())

    def test_depot_lists(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = package(tmp, "win_x64")
            # Files the user or plugin writes must never be published.
            (src / "settings.txt").write_text("port=8750\n")
            (src / "panel-key.txt").write_text("secret\n")
            (src / "skunkcrafts").mkdir()
            (src / "skunkcrafts" / "crc_cache.txt").write_text("x")
            depot.build(src, tmp / "v1", "windows", VERSION, notes_url="https://example.com/v1")
            white = read_list(tmp / "v1" / depot.WHITELIST)
            sizes = read_list(tmp / "v1" / depot.SIZESLIST)
            self.assertEqual(set(white), set(sizes))
            self.assertIn("win_x64/GTN750.xpl", white)
            self.assertIn("web/index.html", white)
            for name in ("web/bezel.js", "web/charts.js", "web/bezel-unit.webp", "3D/GTN750.obj", "3D/GTN750_ALB.png"):
                self.assertIn(name, white)
            for never in ("settings.txt", "panel-key.txt", depot.CFG, "skunkcrafts/crc_cache.txt"):
                self.assertNotIn(never, white)
                if never != depot.CFG:  # the depot has its own cfg, but not in the lists
                    self.assertFalse((tmp / "v1" / never).exists(), never)
            for rel, crc in white.items():
                data = (tmp / "v1" / rel).read_bytes()
                self.assertEqual(int(crc), zlib.crc32(data) & 0xFFFFFFFF, rel)
                self.assertEqual(int(sizes[rel]), len(data), rel)
                self.assertEqual(data, (src / rel).read_bytes(), rel)
            self.assertEqual((tmp / "v1" / depot.BLACKLIST).read_text(), "")
            self.assertEqual((tmp / "v1" / depot.CFG).read_text(), depot.make_cfg(VERSION, "windows"))
            self.assertTrue((tmp / "v1" / depot.CHANGELOG).read_text().startswith(f"{VERSION}\n- "))

            # The next release drops a file: the depot asks users' updaters to delete it.
            (src / "web" / "traffic.js").unlink()
            depot.build(src, tmp / "v2", "windows", VERSION, previous=tmp / "v1")
            self.assertEqual((tmp / "v2" / depot.BLACKLIST).read_text(), "web/traffic.js\n")
            # ...and keeps asking in later releases, unless the file comes back.
            depot.build(src, tmp / "v3", "windows", VERSION, previous=tmp / "v2")
            self.assertEqual((tmp / "v3" / depot.BLACKLIST).read_text(), "web/traffic.js\n")
            (src / "web" / "traffic.js").write_text("back")
            depot.build(src, tmp / "v4", "windows", VERSION, previous=tmp / "v3")
            self.assertEqual((tmp / "v4" / depot.BLACKLIST).read_text(), "")

    def test_wrong_platform_or_cfg_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            mac = package(tmp, "mac_x64")
            with self.assertRaises(ValueError):
                depot.build(mac, tmp / "out", "windows", VERSION)
            with self.assertRaises(ValueError):  # the ZIP's cfg says another version
                depot.build(mac, tmp / "out", "macos", VERSION + ".1")

    def test_changelog_keeps_older_versions(self):
        old = "0.1.0\n- Release notes: a\n"
        text = depot.make_changelog("0.2.0", "b", old)
        self.assertEqual(text, "0.2.0\n- Release notes: b\n\n0.1.0\n- Release notes: a\n")
        self.assertEqual(depot.make_changelog("0.2.0", "c", text), "0.2.0\n- Release notes: c\n\n0.1.0\n- Release notes: a\n")

    def test_version_without_v(self):
        with self.assertRaises(ValueError):
            depot.make_cfg("v0.2.0", "windows")


if __name__ == "__main__":
    unittest.main()

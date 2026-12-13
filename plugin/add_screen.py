#!/usr/bin/env python3
"""Puts the GTN 750's screen in the aircraft: where an .acf has GTN750.obj, adds GTN750_screen.obj at the same place, as Plane Maker
would. Changes nothing else, and keeps a copy of the file as <name>.acf.before-gtn750.
    python3 plugin/add_screen.py <aircraft folder>"""
import re
import shutil
import sys
from pathlib import Path

FOLDER = "../plugins/GTN750/3D/"


def add_screen(text):
    """The new text of an .acf, or None if there is nothing to do."""
    row = re.compile(r"^P _obja/(\d+)/_v10_att_file_stl (.*?)\r?$", re.M)
    files = {int(n): name for n, name in row.findall(text)}
    units = [n for n, name in files.items() if re.split(r"[/\\]", name)[-1] == "GTN750.obj"]
    count = re.search(r"^P _obja/count (\d+)", text, re.M)
    if not units or not count:
        return None
    new = text
    if not any(name.endswith("GTN750_screen.obj") for name in files.values()):
        unit, free = units[0], int(count[1])
        block = re.search(rf"(?:^P _obja/{unit}/.*\n)+", text, re.M)[0]
        screen = block.replace(f"P _obja/{unit}/", f"P _obja/{free}/").replace(files[unit], FOLDER + "GTN750_screen.obj")
        new = new.replace(block, block + screen, 1).replace(count[0], f"P _obja/count {free + 1}", 1)
    for n in units:  # an earlier version had it in objects/
        new = new.replace(f"P _obja/{n}/_v10_att_file_stl {files[n]}", f"P _obja/{n}/_v10_att_file_stl {FOLDER}GTN750.obj", 1)
    return new if new != text else None


if __name__ == "__main__":
    for acf in sorted(Path(sys.argv[1]).glob("*.acf")):
        new = add_screen(acf.read_bytes().decode("latin-1"))
        if new is None:
            continue
        backup = acf.with_name(acf.name + ".before-gtn750")
        shutil.copy2(acf, backup)
        acf.write_bytes(new.encode("latin-1"))
        print(f"{acf.name}: the GTN 750's screen is in its place. The file as it was: {backup.name}")

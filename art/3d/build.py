#!/usr/bin/env python3
"""Builds the 3D GTN 750 and the face of its pop-up. Needs Blender, Pillow and cwebp.

    python3 art/3d/build.py [path to blender]

Writes 3D/GTN750.obj with its three textures (color, normal, lit) and bezel-unit.webp / bezel-knobs.webp for bezel.css.
The shape is in model.py; colors and legends are here.
"""
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from layout import ATLAS, H, HOME, KNOB_SCALE, KNOBS, PLACE, VOLUME, VOLUME_R, W

REPO = Path(__file__).resolve().parents[2]
BLENDER = sys.argv[1] if len(sys.argv) > 1 else shutil.which("blender") or "/Applications/Blender.app/Contents/MacOS/Blender"
SIZE = 2048  # texture pixels
EDGE = ((ATLAS - W) / 2, (ATLAS - H) / 2)

#            sRGB color      gloss  grain     in the order of model.py's MATERIALS, after "nothing"
MATERIALS = [((20, 20, 22), 0.30, 1.0),
             ((37, 37, 40), 0.44, 1.0),       # plate
             ((45, 45, 48), 0.46, 0.8),       # key
             ((29, 29, 31), 0.42, 0.6),       # knob
             ((3, 3, 4), 0.94, 0.0),          # glass
             ((9, 9, 10), 0.20, 1.0),         # pocket
             ((46, 60, 92), 0.60, 0.3),       # card
             ((42, 43, 45), 0.40, 0.0)]       # tray: stretched far, so no grain


def blender(mode, work):
    script = Path(__file__).with_name("model.py")
    subprocess.run([BLENDER, "-b", "--python-exit-code", "1", "-P", str(script), "--", mode, str(work)], check=True, stdout=subprocess.DEVNULL)


def legends(materials):
    """White print on the keys, the bezel and the volume knob: coverage 0..1, and the part of it that lights up."""
    k = 4  # drawn four times larger, then reduced
    s = SIZE / ATLAS * k
    at = lambda x, y: ((x + EDGE[0]) * s, (y + EDGE[1]) * s)
    font = lambda px: ImageFont.truetype(str(REPO / "fonts/DejaVuSansCondensed-Bold.ttf"), round(px * s))
    lit, plain = (Image.new("L", (SIZE * k, SIZE * k)) for _ in range(2))
    d = ImageDraw.Draw(lit)
    d.text(at(*PLACE["home"]), "HOME", 255, font(21), anchor="mm")
    # Direct-To: a D crossed by an arrow.
    x, y = PLACE["dto"]
    d.text(at(x - 5, y), "D", 255, font(33), anchor="mm")
    d.line([at(x - 25, y), at(x + 17, y)], 0, round(8.4 * s))
    d.line([at(x - 23, y), at(x + 16, y)], 255, round(3.6 * s))
    d.polygon([at(x + 28, y), at(x + 14, y - 8), at(x + 14, y + 8)], 255)
    d = ImageDraw.Draw(plain)
    d.text(at(HOME[0], 29), "GTN 750", 255, font(17), anchor="mm")
    # The mark on the volume knob's cap, which follows the knurled strip of its side in the texture.
    cx = PLACE["volume"][0] + KNOB_SCALE * VOLUME_R
    column = materials[:, round((cx + EDGE[0]) * SIZE / ATLAS)] == 3
    starts = np.flatnonzero(np.diff(column.astype(int)) == 1) / SIZE * ATLAS - EDGE[1]
    top = starts[starts > PLACE["volume"][1] + 5][0]
    d.line([at(cx, top + 4), at(cx, top + 20)], 235, round(5 * s))
    small = lambda im: np.asarray(im.resize((SIZE, SIZE), Image.LANCZOS), dtype=np.float32) / 255
    lit, plain = small(lit), small(plain)
    return np.maximum(lit, plain * 0.8), lit


def textures(work, out):
    kind = np.rint(np.load(work / "materials.npy")[..., 0] * 16).astype(int).clip(0, len(MATERIALS) - 1)
    ao = np.load(work / "ao.npy")[..., 0].clip(0, 1)
    ao[kind == 0] = 1
    rng = np.random.default_rng(750)
    noise = lambda step: np.kron(rng.normal(0, 1, (SIZE // step,) * 2), np.ones((step, step)))  # blocky: a pixel is 0.09 mm
    color, gloss, grain = (np.array([m[i] for m in MATERIALS], dtype=np.float32)[kind] for i in range(3))
    printed, lit = legends(kind)

    shade = 0.25 + 0.75 * ao ** 0.8
    rgb = color * (1 + 0.035 * grain * noise(2))[..., None]
    rgb = rgb * (1 - printed[..., None]) + np.array([222, 224, 220]) * printed[..., None]
    Image.fromarray((rgb * shade[..., None]).clip(0, 255).astype(np.uint8)).save(out / "GTN750_ALB.png", optimize=True)

    # Normal map for NORMAL_METALNESS: x, y, metalness (none here) and gloss. Molded plastic has a fine, shallow grain.
    n = [127.5 + grain * (3.2 * noise(2) + 1.6 * noise(4)) for _ in range(2)]
    a = 255 * (gloss + 0.03 * grain * noise(2)) * (1 - 0.3 * printed)
    nrm = np.stack([*n, np.zeros_like(a), a], -1)
    Image.fromarray(nrm.clip(0, 255).astype(np.uint8), "RGBA").save(out / "GTN750_NRM.png", optimize=True)

    Image.fromarray((np.array([255, 250, 236]) * lit[..., None]).astype(np.uint8)).save(out / "GTN750_LIT.png", optimize=True)


def pop_up(work, out):
    """bezel-unit.webp: the unit without knobs. bezel-knobs.webp: the volume, large and small knob, 120 GTN pixels apart."""
    webp = lambda png, name: subprocess.run(["cwebp", "-quiet", "-q", "92", "-alpha_q", "100", "-m", "6", str(png), "-o", str(out / name)], check=True)
    webp(work / "render-bezel.png", "bezel-unit.webp")
    strip = Image.new("RGBA", (720, 240))
    for i, (name, (x, y)) in enumerate((("volume", VOLUME), ("outer", KNOBS), ("inner", KNOBS))):
        knob = Image.open(work / f"render-{name}.png").crop((2 * x - 120, 2 * y - 120, 2 * x + 120, 2 * y + 120))
        strip.paste(knob, (240 * i, 0))
    strip.save(work / "knobs.png")
    webp(work / "knobs.png", "bezel-knobs.webp")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        blender("export", work)
        textures(work, work)
        blender("render", work)
        target = REPO / "3D"
        target.mkdir(exist_ok=True)
        for name in ("GTN750.obj", "GTN750_ALB.png", "GTN750_NRM.png", "GTN750_LIT.png"):
            shutil.copy(work / name, target / name)
        pop_up(work, REPO)
        if len(sys.argv) > 2:  # keep the work files to look at
            shutil.copytree(work, sys.argv[2], dirs_exist_ok=True)

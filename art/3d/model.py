"""The GTN 750 as a 3D unit. Runs inside Blender; art/3d/build.py calls it (see art/README.md).

    blender -b -P model.py -- export <work folder>   geometry -> GTN750.obj, and the ambient occlusion of its texture

Sizes are in GTN screen pixels: the unit is 840 x 808 of them, 6.25 x 6.00 in, with
the 600 x 708 screen 106 from the left and 50 from the top. Depths are in mm from the surface of the instrument panel.
Model space is X-Plane's: x right, y up, z towards the pilot; the OBJ is in metres with its origin on the panel surface,
in the middle of the unit.
"""
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

sys.path.insert(0, str(Path(__file__).parent))
from layout import ATLAS, DTO, H, HOME, INNER_R, KEY, KEY_SCALE, KNOB_SCALE, KNOBS, MM, OPENING, OUTER_R, PHOTOCELL, PLACE, SCREEN, SCREW, SD_SLOT, VOLUME, VOLUME_R, W  # noqa: E402

FACE = 8.5    # front of the bezel
WING = 7.7    # its lower parts: left below the card slot, and right below the screw
GLASS = 4.6   # the display glass, well behind it
MATERIALS = ["plate", "key", "knob", "glass", "pocket", "card", "tray", "screw"]


def rrect(cx, cy, w, h, r, n=12):
    """Outline of a rounded rectangle (or circle), counter-clockwise seen from the pilot, in pixels with y down."""
    r = max(0.01, min(r, w / 2, h / 2))
    out = []
    for k, (sx, sy) in enumerate([(1, -1), (-1, -1), (-1, 1), (1, 1)]):
        for i in range(n + 1):
            a = math.radians(90 * k + 90 * i / n)
            out.append((cx + sx * (w / 2 - r) + r * math.cos(a), cy + sy * (h / 2 - r) - r * math.sin(a)))
    return out


class Part:
    """Triangles with a position (mm), a texture place (atlas pixels) and a material."""

    def __init__(self, name, origin=(0, 0)):
        self.name, self.origin = name, origin  # the axis of a knob, in pixels
        self.xyz, self.uv, self.tris, self.mats = [], [], [], []

    def add(self, points, uvs):
        first = len(self.xyz)
        for (px, py, z), uv in zip(points, uvs):
            self.xyz.append(((px - W / 2) * MM, (H / 2 - py) * MM, z))
            self.uv.append(uv)
        return range(first, first + len(points))

    def tri(self, a, b, c, mat):
        pa, pb, pc = (np.array(self.xyz[i]) for i in (a, b, c))
        if np.linalg.norm(np.cross(pb - pa, pc - pa)) < 1e-7:
            return  # where a corner closes to a point
        self.tris.append((a, b, c))
        self.mats.append(MATERIALS.index(mat))

    def strip(self, a, b, mat, closed=True):
        """Joins two rings; `a` is the one nearer the middle of a raised shape (or farther from the middle of a hole)."""
        n = len(a)
        for i in range(n if closed else n - 1):
            j = (i + 1) % n
            self.tri(a[i], b[i], b[j], mat)
            self.tri(a[i], b[j], a[j], mat)

    def fill(self, rings, mat):
        """Flat face between an outline and the outlines of its holes."""
        flat = [i for ring in rings for i in ring]
        pts = [[Vector((self.xyz[i][0], self.xyz[i][1], 0)) for i in ring] for ring in rings]
        for t in tessellate_polygon(pts):
            a, b, c = (flat[i] for i in t)
            (ax, ay, _), (bx, by, _), (cx, cy, _) = self.xyz[a], self.xyz[b], self.xyz[c]
            area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
            if abs(area) > 1e-9:
                self.tri(*((a, b, c) if area > 0 else (a, c, b)), mat)


def outline(part, shape, steps, at, mat, hole=False):
    """A wall that follows `shape` through (offset mm, z mm) steps. In the texture the wall unfolds outwards from the face
    (into the hole for a hole), so it keeps its length. Returns its first and last ring."""
    cx, cy, w, h, r = shape
    first = ring = None
    length, last = steps[0][0], None
    for offset, z in steps:
        if last:
            length += (-1 if hole else 1) * math.hypot(offset - last[0], z - last[1])
        last = (offset, z)
        o, u = offset / MM, length / MM
        points = rrect(cx, cy, w + 2 * o, h + 2 * o, r + o)
        room = min(w, h) / 2 - 1
        u = max(u, -room)
        flat = rrect(cx, cy, w + 2 * u, h + 2 * u, max(r + u, 0.01))
        new = part.add([(x, y, z) for x, y in points], [at(x, y) for x, y in flat])
        if ring is not None:
            part.strip(new, ring, mat) if hole else part.strip(ring, new, mat)
        else:
            first = new
        ring = new
    return first, ring


def on_face(x, y):
    return x + (ATLAS - W) / 2, y + (ATLAS - H) / 2


def chart(cx, cy, name, scale=1):
    """Moves a shape around (cx, cy) to its own place in the texture."""
    ox, oy = on_face(*PLACE[name])
    return lambda x, y: (ox + (x - cx) * scale, oy + (y - cy) * scale)


def curve(a, b, c, d, n=14):
    """Points of a Bezier curve, without its last one."""
    out = []
    for i in range(n):
        t = i / n
        k = ((1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3)
        out.append(tuple(sum(f * p[axis] for f, p in zip(k, (a, b, c, d))) for axis in (0, 1)))
    return out


def slab():
    """Outline of the raised middle of the face, counter-clockwise seen from the pilot: full width at the top, and only a ridge
    around the screen further down."""
    r, right, bottom = 13, W - 5, 794
    corner = lambda cx, cy, r, start: [(cx + r * math.cos(math.radians(start + 15 * i)), cy - r * math.sin(math.radians(start + 15 * i))) for i in range(7)]
    return [*corner(right - r, 5 + r, r, 0), *corner(5 + r, 5 + r, r, 90),
            *curve((5, 233), (38, 240), (63, 285), (63, 350)), (63, 350), *corner(63 + 8, bottom - 8, 8, 180), *corner(743 - 6, bottom - 6, 6, 270),
            *curve((743, 200), (746, 140), (800, 85), (right, 62))]


def inset(points, by):
    """The outline moved inwards by `by` pixels."""
    out, n = [], len(points)
    for i, (x, y) in enumerate(points):
        (ax, ay), (bx, by_) = points[i - 1], points[(i + 1) % n]
        dx, dy = bx - ax, by_ - ay
        size = math.hypot(dx, dy) or 1
        out.append((x + dy / size * by, y - dx / size * by))
    return out


def bezel():
    p = Part("bezel")
    # The lower parts of the face reach the outer edge, rounded off; the raised middle stands on them.
    outer, back = outline(p, (W / 2, H / 2, W, H, 17), [(-0.8, WING), (-0.5, WING - 0.07), (-0.24, WING - 0.23), (-0.07, WING - 0.5), (0, WING - 1.3), (0.2, 0)],
                          on_face, "plate")
    edge = slab()
    foot, shoulder, top = (p.add([(*q, z) for q in inset(edge, d)], [on_face(*q) for q in inset(edge, d)])
                           for d, z in ((0, WING), (0.8, FACE - 0.2), (2.2, FACE)))
    p.strip(shoulder, foot, "plate")
    p.strip(top, shoulder, "plate")
    holes = {FACE: [], WING: []}

    def hole(shape, steps, mat, floor=None, level=FACE):
        rim, bottom = outline(p, shape, [(o, level + z) for o, z in steps], on_face, mat, hole=True)
        holes[level].append(rim)
        if floor:
            p.fill([bottom], floor)
        return bottom

    # The opening slopes down to the glass, wide at the sides and the bottom; the glass keeps a black border around the picture.
    x, y, w, h = SCREEN
    border = 7
    ox, oy, ow, oh = OPENING
    rings = []
    for share, z in ((0, FACE), (0.03, FACE - 0.12), (0.08, FACE - 0.42), (0.97, GLASS + 0.25), (1, GLASS)):
        mix = lambda a, b: a + (b - a) * share
        cx, cy = mix(ox + ow / 2, x + w / 2), mix(oy + oh / 2, y + h / 2)
        pts = rrect(cx, cy, mix(ow, w + 2 * border), mix(oh, h + 2 * border), mix(13, 6))
        rings.append(p.add([(*q, z) for q in pts], [on_face(*q) for q in pts]))
    for a, b in zip(rings, rings[1:]):
        p.strip(b, a, "plate")
    holes[FACE].append(rings[0])
    ring = p.add([(*pt, GLASS) for pt in rrect(x + w / 2, y + h / 2, w + 2 * border, h + 2 * border, 6)],
                 [on_face(*pt) for pt in rrect(x + w / 2, y + h / 2, w + 2 * border - 12, h + 2 * border - 12, 2)])
    corners = [(x, y), (x, y + h), (x + w, y + h), (x + w, y)]
    lcd = p.add([(*c, GLASS) for c in corners], [on_face(*c) for c in corners])
    p.fill([ring, lcd], "glass")
    # Black glass just behind the picture (GTN750_screen.obj), with its own place in the textures.
    at = chart(x + w / 2, y + h / 2, "off")
    p.fill([p.add([(*c, GLASS - 0.3) for c in corners], [at(x + w / 2 + (cx - x - w / 2) / 10, y + h / 2 + (cy - y - h / 2) / 10) for cx, cy in corners])], "glass")

    for (cx, cy), level in ((HOME, FACE), (DTO, WING)):
        hole((cx, cy, KEY[0] + 3, KEY[1] + 3, 5), [(0.3, 0), (0.1, -0.1), (0, -0.3), (0, -2.4)], "plate", "pocket", level)
    for (cx, cy), r, level in ((VOLUME, VOLUME_R + 2, FACE), (KNOBS, OUTER_R + 3, WING)):
        hole((cx, cy, 2 * r, 2 * r, r), [(0.25, 0), (0.08, -0.08), (0, -0.3), (0, -0.9)], "plate", "pocket", level)
    cx, cy = PHOTOCELL
    hole((cx, cy, 15, 15, 7.5), [(0.4, 0), (0.1, -0.12), (0, -0.5), (0, -1.6)], "plate", "glass", WING)
    # The screw that locks the unit in the panel: a hex socket head in its well.
    cx, cy = SCREW
    hole((cx, cy, 24, 24, 12), [(0.35, 0), (0.1, -0.1), (0, -0.35), (0, -2.0)], "plate", "pocket")
    at = chart(cx, cy, "screw", 2)
    head, _ = outline(p, (cx, cy, 19, 19, 9.5), [(-0.35, FACE - 0.7), (-0.1, FACE - 0.8), (0, FACE - 1.0), (0, FACE - 2.0)], at, "screw")
    hexagon = [(cx + 5 * math.cos(math.radians(60 * i)), cy - 5 * math.sin(math.radians(60 * i))) for i in range(6)]
    rim = p.add([(*q, FACE - 0.7) for q in hexagon], [at(*q) for q in hexagon])
    deep = p.add([(*q, FACE - 1.8) for q in hexagon], [at(*q) for q in inset(hexagon, 2)])
    p.fill([head, rim], "screw")
    p.strip(deep, rim, "pocket")
    p.fill([deep], "pocket")
    # The data card's slot, with a scoop on its left for a fingertip.
    cx, cy, sw, sh = SD_SLOT
    hole((cx, cy, sw, sh, 3), [(0.4, 0), (0.1, -0.15), (0, -0.5), (0, -3.5)], "plate", "pocket")
    hole((cx - sw / 2 - 9, cy + 6, 12, 78, 6), [(0.25, 0), (0, -0.2), (-0.5, -0.75)], "plate", "plate")
    p.fill([outer, foot, *holes[WING]], "plate")
    p.fill([top, *holes[FACE]], "plate")

    # The edge of the card, and the tray behind the panel for cockpits where it can be seen.
    at = chart(cx, cy, "card")
    edge_of_card, _ = outline(p, (cx + 2, cy, 11, 118, 1.5), [(-0.12, FACE - 0.9), (0, FACE - 1.05), (0, FACE - 3.5)], at, "card")
    p.fill([edge_of_card], "card")
    in_by = 18
    front, rear = outline(p, (W / 2, H / 2, W - 2 * in_by, H - 2 * in_by, 4), [(0, 0.5), (0, -40)], lambda x, y: on_face(PLACE["tray"][0] + x / W * 40, PLACE["tray"][1] + y / H * 40), "tray")
    p.fill([list(reversed(rear))], "tray")
    return p


def key(name, at_px):
    p = Part(name)
    at = chart(*at_px, name, KEY_SCALE)
    z = FACE if name == "home" else WING
    top, _ = outline(p, (*at_px, *KEY, 4), [(-0.6, z + 1.0), (-0.3, z + 0.94), (-0.08, z + 0.7), (0, z + 0.35), (0.05, z - 2.3)], at, "key")
    p.fill([top], "key")
    return p


def knob(name, at_px, r, side, cap, grooves, depth):
    """Turned shape: `side` rows are (radius share, z, knurled), `cap` rows (radius share, z) end in the middle."""
    p = Part(name, at_px)
    per, n, scale = 4, grooves * 4, KNOB_SCALE
    angle = [2 * math.pi * i / n for i in range(n)]

    def ring(share, z, cut, uv):
        pts = []
        for i, a in enumerate(angle):
            rr = r * share - (depth / MM if cut and i % per == 0 else 0)
            pts.append((at_px[0] + rr * math.cos(a), at_px[1] - rr * math.sin(a), z))
        return pts, uv

    ox, oy = on_face(*PLACE[name])
    length, rows = 0, []
    for k, (share, z, cut) in enumerate(side):
        if k:
            length += math.hypot((share - side[k - 1][0]) * r, (z - side[k - 1][1]) / MM)
        pts, _ = ring(share, z, cut, None)
        pts.append(pts[0])  # the texture's seam
        v = length
        rows.append(p.add(pts, [(ox + r * 2 * math.pi * i / n * scale, oy + v * scale) for i in range(n + 1)]))
    for a, b in zip(rows, rows[1:]):
        p.strip(a, b, "knob", closed=False)
    cx, cy = ox + r * scale, oy + (length + r + 6) * scale
    rows = []
    for share, z, cut in cap:
        pts, _ = ring(share, z, cut, None)
        rows.append(p.add(pts, [(cx + (x - at_px[0]) * scale, cy + (y - at_px[1]) * scale) for x, y, _ in pts]))
    for b, a in zip(rows, rows[1:]):
        p.strip(a, b, "knob")
    p.fill([rows[-1]], "knob")
    return p


def build():
    """Every part, at rest."""
    small = lambda base, top: (
        [(0.93, top - 0.35, False), (1.0, top - 1.0, True), (1.0, base + 2.6, True), (1.0, base + 2.4, False), (1.06, base + 1.9, False), (1.06, base, False)],
        [(0.93, top - 0.35, False), (0.86, top - 0.08, False), (0.78, top, False), (0.70, top - 0.1, False), (0.62, top - 0.28, False)])
    vol_side, vol_cap = small(7.7, 18.6)
    in_side, in_cap = small(11.0, 22.6)
    out_side = [(0.95, 14.6, False), (1.0, 14.0, True), (1.0, 9.4, True), (1.0, 9.2, False), (1.04, 8.8, False), (1.04, 7.7, False)]
    out_cap = [(0.95, 14.6, False), (0.91, 14.85, False), (0.85, 14.9, False), (0.76, 14.9, False), (0.73, 14.6, False), (0.73, 11.2, False), (0.45, 11.2, False)]
    return [
        bezel(),
        key("home", HOME),
        key("dto", DTO),
        knob("volume", VOLUME, VOLUME_R, vol_side, vol_cap, 24, 0.28),
        knob("outer", KNOBS, OUTER_R, out_side, out_cap, 36, 0.32),
        knob("inner", KNOBS, INNER_R, in_side, in_cap, 24, 0.28),
    ]


def corner_normals(p, limit=38):
    """A normal for each corner: the faces around that point within `limit` degrees, by area, so flat faces stay flat."""
    xyz, tris = np.array(p.xyz), np.array(p.tris)
    cross = np.cross(xyz[tris[:, 1]] - xyz[tris[:, 0]], xyz[tris[:, 2]] - xyz[tris[:, 0]])
    area = np.linalg.norm(cross, axis=1)
    unit = cross / np.maximum(area, 1e-12)[:, None]
    around = {}
    keys = [tuple(k) for k in np.round(xyz, 4).tolist()]
    for t, corners in enumerate(tris.tolist()):
        for i in corners:
            around.setdefault(keys[i], []).append(t)
    out, cos = np.zeros((len(tris), 3, 3)), math.cos(math.radians(limit))
    for t, corners in enumerate(tris.tolist()):
        for k, i in enumerate(corners):
            near = [f for f in set(around[keys[i]]) if unit[f] @ unit[t] > cos]
            n = cross[near].sum(axis=0)
            out[t, k] = n / np.linalg.norm(n)
    return out


# --- X-Plane OBJ

class ObjFile:
    def __init__(self):
        self.vt, self.index, self.seen, self.body = [], [], {}, []

    def vertex(self, xyz, n, uv):
        row = "VT\t" + "\t".join(f"{v + 0.0:.6f}" for v in (*[c / 1000 for c in xyz], *n, *uv))
        if row not in self.seen:
            self.seen[row] = len(self.vt)
            self.vt.append(row)
        return self.seen[row]

    def triangles(self, corners, indent=""):
        """`corners`: triples of (xyz mm, normal, uv), counter-clockwise; X-Plane wants them clockwise."""
        first = len(self.index)
        for a, b, c in corners:
            self.index += [self.vertex(*a), self.vertex(*c), self.vertex(*b)]
        self.say(f"{indent}TRIS\t{first} {len(self.index) - first}")

    def say(self, *lines):
        self.body += lines

    def part(self, p, axis=(0, 0), indent=""):
        normals = corner_normals(p)
        uv = lambda i: (p.uv[i][0] / ATLAS, 1 - p.uv[i][1] / ATLAS)
        move = lambda q: (q[0] - axis[0], q[1] - axis[1], q[2])
        self.triangles([[(move(p.xyz[i]), normals[t][k], uv(i)) for k, i in enumerate(tri)] for t, tri in enumerate(p.tris)], indent)

    def text(self, texture="GTN750"):
        head = ["I", "800", "OBJ", "", "# GTN 750 for X-Plane 12.4.4 or later with the GTN 750 Panel plugin. Made by art/3d/build.py: change that, not this.",
                "# Units are metres. The origin is on the surface of the instrument panel, in the middle of the unit.", "",
                "GLOBAL_cockpit_lit", f"TEXTURE\t{texture}_ALB.png", f"TEXTURE_NORMAL\t{texture}_NRM.png", f"TEXTURE_LIT\t{texture}_LIT.png", "NORMAL_METALNESS",
                "GLOBAL_specular\t1", f"POINT_COUNTS\t{len(self.vt)}\t0\t0\t{len(self.index)}", ""]
        idx = ["IDX10\t" + "\t".join(map(str, self.index[i:i + 10])) for i in range(0, len(self.index) - 9, 10)]
        idx += [f"IDX\t{i}" for i in self.index[len(self.index) // 10 * 10:]]
        return "\n".join([*head, *self.vt, "", *idx, "", *self.body, ""])


def disc(r0, r1, z, n=20):
    """Click area around a knob's axis, facing the pilot: a ring, or a disc for r0 = 0."""
    ring = lambda r, i: ((r * MM * math.cos(2 * math.pi * i / n), r * MM * math.sin(2 * math.pi * i / n), z), (0, 0, 1), (0, 0))
    out = []
    for i in range(n):
        out.append((ring(r0, i), ring(r1, i), ring(r1, i + 1)))
        if r0:
            out.append((ring(r0, i), ring(r1, i + 1), ring(r0, i + 1)))
    return out


def tube(r, z0, z1, n=20):
    out = []
    for i in range(n):
        a, b = 2 * math.pi * i / n, 2 * math.pi * (i + 1) / n
        pt = lambda t, z: ((r * MM * math.cos(t), r * MM * math.sin(t), z), (math.cos(t), math.sin(t), 0), (0, 0))
        out += [(pt(a, z0), pt(b, z0), pt(b, z1)), (pt(a, z0), pt(b, z1), pt(a, z1))]
    return out


def write_obj(parts, path):
    o = ObjFile()
    by = {p.name: p for p in parts}
    centre = lambda px: ((px[0] - W / 2) * MM, (H / 2 - px[1]) * MM)
    o.say("# The bezel, the display glass and the tray")
    o.part(by["bezel"])

    o.say("", "# HOME and Direct-To go in while pressed; their legends light up with the unit", "ATTR_light_level\t0\t1\tgtn750/backlight")
    for name, ref in (("home", "gtn750/home_pressed"), ("dto", "gtn750/direct_to_pressed")):
        o.say("ANIM_begin", f"\tANIM_trans\t0 0 0\t0 0 -0.0011\t0 1\t{ref}")
        o.part(by[name], indent="\t")
        o.say("ANIM_end")

    def turning(name, pressed, travel, turn):
        x, y = centre(by[name].origin)
        o.say("ANIM_begin", f"\tANIM_trans\t{x / 1000:.6f} {y / 1000:.6f} 0\t{x / 1000:.6f} {y / 1000:.6f} 0\t0 0\tno_ref")
        if pressed:
            o.say(f"\tANIM_trans\t0 0 0\t0 0 {-travel}\t0 1\t{pressed}")
        o.say(f"\tANIM_rotate_begin\t0 0 -1\t{turn}", "\tANIM_rotate_key\t0 0", "\tANIM_rotate_key\t1 360", "\tANIM_keyframe_loop\t1", "\tANIM_rotate_end")
        o.part(by[name], axis=(x, y), indent="\t")
        o.say("ANIM_end")

    o.say("", "# Volume knob, and the large and small right knobs")
    turning("volume", "gtn750/volume_pressed", 0.001, "gtn750/volume_turn")
    turning("outer", None, 0, "gtn750/outer_knob_turn")
    turning("inner", "gtn750/inner_knob_pressed", 0.001, "gtn750/inner_knob_turn")
    o.say("ATTR_light_level_reset")

    # Click areas, not drawn: a little larger than the controls. The middle of a knob pushes it, its rim turns it (so does the wheel).
    o.say("", "# Click areas", "ATTR_draw_disable")
    for name, px, command, tip in (("home", HOME, "gtn750/home", "HOME (hold for the map)"), ("dto", DTO, "gtn750/direct_to", "Direct-To")):
        cx, cy = centre(px)
        kw, kh = (KEY[0] / 2 + 3) * MM, (KEY[1] / 2 + 3) * MM
        q = [((cx + sx * kw, cy + sy * kh, 10.2), (0, 0, 1), (0, 0)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        o.say(f"ATTR_manip_command\thand\t{command}\t{tip}")
        o.triangles([(q[0], q[1], q[2]), (q[0], q[2], q[3])])

    def at_axis(px, areas):
        cx, cy = centre(px)
        o.say("ANIM_begin", f"\tANIM_trans\t{cx / 1000:.6f} {cy / 1000:.6f} 0\t{cx / 1000:.6f} {cy / 1000:.6f} 0\t0 0\tno_ref")
        for manip, tris in areas:
            o.say("\t" + manip)
            o.triangles(tris, "\t")
        o.say("ANIM_end")

    at_axis(VOLUME, [("ATTR_manip_command\thand\tgtn750/volume_push\tPush: squelch or ident", disc(0, 14, 18.9)),
                     ("ATTR_manip_command_knob\trotate_medium\tgtn750/volume_up\tgtn750/volume_down\tVolume", disc(14, VOLUME_R + 3, 18.9) + tube(VOLUME_R + 3, 8, 18.9))])
    at_axis(KNOBS, [("ATTR_manip_command\thand\tgtn750/inner_knob_push\tPush: COM or NAV, hold: transfer", disc(0, 14, 22.9)),
                    ("ATTR_manip_command_knob\trotate_small\tgtn750/inner_knob_up\tgtn750/inner_knob_down\tSmall knob", disc(14, INNER_R + 2, 22.9) + tube(INNER_R + 2, 15.2, 22.9)),
                    ("ATTR_manip_command_knob\trotate_large\tgtn750/outer_knob_up\tgtn750/outer_knob_down\tLarge knob", disc(INNER_R + 2, OUTER_R + 4, 15.2) + tube(OUTER_R + 4, 8, 15.2))])
    o.say("ATTR_manip_none", "ATTR_draw_enable")
    Path(path).write_text(o.text())
    print(f"OBJ: {len(o.vt)} vertices, {len(o.index) // 3} triangles")


def write_screen(path):
    """The screen is an object of its own: X-Plane adds the display to the colors of the object, both with the same texture
    coordinates, so it needs a black texture.
    The display is the whole page with the bezel (plugin/src/unit.cpp); these coordinates pick the screen out of it."""
    o = ObjFile()
    x, y, w, h = SCREEN
    corner = lambda u, v: (((x + u * w - W / 2) * MM, (H / 2 - y - (1 - v) * h) * MM, GLASS), (0, 0, 1),
                           ((x + u * w) / W, 1 - (y + (1 - v) * h) / H))
    bl, br, tr, tl = corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)
    o.say("# The GTN 750's screen: goes at the same place as GTN750.obj.",
          "# <device> <electrical buses, a sum of 1 2 4 8 16 32> <brightness knob, -1 for none> <readable in daylight> <nits>",
          "ATTR_cockpit_device\tgtn750_panel\t1\t-1\t1\t2000", "ATTR_manip_device\thand\tgtn750_panel\tGTN 750")
    o.triangles([(bl, br, tr), (bl, tr, tl)])
    o.say("ATTR_manip_none", "ATTR_no_cockpit")
    Path(path).write_text(o.text("GTN750_screen"))


# --- Blender

def to_blender(p, material):
    mesh = bpy.data.meshes.new(p.name)
    mesh.from_pydata(p.xyz, [], p.tris)
    uv = mesh.uv_layers.new(name="atlas")
    for loop in mesh.loops:
        x, y = p.uv[loop.vertex_index]
        uv.data[loop.index].uv = (x / ATLAS, 1 - y / ATLAS)
    mesh.normals_split_custom_set(corner_normals(p).reshape(-1, 3).tolist())
    mesh.materials.append(material)
    obj = bpy.data.objects.new(p.name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def fresh_scene(samples):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.world = bpy.data.worlds.new("world")
    return scene


def material_levels():
    """Materials that emit a grey level each, to bake which material every texel of the atlas belongs to."""
    values = {}
    for m in MATERIALS:
        mat = bpy.data.materials.new(m)
        mat.use_nodes = True
        nodes, links = mat.node_tree.nodes, mat.node_tree.links
        nodes.clear()
        e = nodes.new("ShaderNodeEmission")
        level = (MATERIALS.index(m) + 1) / 16
        e.inputs["Color"].default_value = (level, level, level, 1)
        links.new(e.outputs[0], nodes.new("ShaderNodeOutputMaterial").inputs[0])
        values[m] = mat
    return values


def bake(parts, out, size=2048):
    scene = fresh_scene(192)
    scene.world.light_settings.distance = 9  # mm
    for kind, name in (("EMIT", "materials"), ("AO", "ao")):
        image = bpy.data.images.new(name, size, size, alpha=True, float_buffer=True, is_data=True)
        image.generated_color = (0, 0, 0, 0)
        mats = material_levels()
        for mat in mats.values():
            node = mat.node_tree.nodes.new("ShaderNodeTexImage")
            node.image = image
            mat.node_tree.nodes.active = node
        for obj in list(bpy.data.objects):
            bpy.data.objects.remove(obj)
        objects = []
        for p in parts:
            obj = to_blender(p, mats["plate"])
            obj.data.materials.clear()
            for m in MATERIALS:
                obj.data.materials.append(mats[m])
            for poly, m in zip(obj.data.polygons, p.mats):
                poly.material_index = m
            objects.append(obj)
        for k, obj in enumerate(objects):
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            # A knob shades the bezel where it stands; a key pocket is dark either way.
            bpy.ops.object.bake(type=kind, margin=6, use_clear=k == 0)
        np.save(out / f"{name}.npy", np.flipud(np.array(image.pixels[:], dtype=np.float32).reshape(size, size, 4)))


def render(parts, work):
    """The pop-up's face, two pixels per GTN pixel: the unit without its knobs, then each knob by itself."""
    scene = fresh_scene(160)
    scene.view_settings.view_transform = "Standard"
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = 2 * W, 2 * H
    scene.render.image_settings.color_mode = "RGBA"
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.58, 0.62, 1)
    scene.world.node_tree.nodes["Background"].inputs[1].default_value = 0.34

    mat = bpy.data.materials.new("unit")
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = nodes["Principled BSDF"]
    alb, nrm = nodes.new("ShaderNodeTexImage"), nodes.new("ShaderNodeTexImage")
    alb.image = bpy.data.images.load(str(work / "GTN750_ALB.png"))
    nrm.image = bpy.data.images.load(str(work / "GTN750_NRM.png"))
    nrm.image.colorspace_settings.name = "Non-Color"
    nrm.image.alpha_mode = "CHANNEL_PACKED"
    rough = nodes.new("ShaderNodeMath")
    rough.operation = "SUBTRACT"
    rough.inputs[0].default_value = 1
    links.new(nrm.outputs["Alpha"], rough.inputs[1])
    links.new(alb.outputs["Color"], shader.inputs["Base Color"])
    links.new(rough.outputs[0], shader.inputs["Roughness"])

    objects = {p.name: to_blender(p, mat) for p in parts}
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = W * MM
    camera.location = (0, 0, 300)
    scene.collection.objects.link(camera)
    scene.camera = camera
    for where, size, power in (((-170, 260, 260), 150, 1.9e6), ((220, 120, 320), 200, 3.5e5)):
        light = bpy.data.objects.new("light", bpy.data.lights.new("light", "AREA"))
        light.data.size, light.data.energy = size, power
        light.location = where
        light.rotation_euler = (-Vector(where)).to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(light)
    knobs = ("volume", "outer", "inner")
    for shot in ("bezel", *knobs):
        for name, obj in objects.items():
            # Knobs leave their shadow on the bezel but not their picture.
            obj.visible_camera = name == shot or (shot == "bezel" and name not in knobs)
            obj.hide_render = shot != "bezel" and name == "bezel"
        scene.render.filepath = str(work / f"render-{shot}.png")
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    mode, folder = sys.argv[sys.argv.index("--") + 1:][:2]
    work = Path(folder)
    everything = build()
    if mode == "export":
        write_obj(everything, work / "GTN750.obj")
        write_screen(work / "GTN750_screen.obj")
        bake(everything, work)
    else:
        render(everything, work)

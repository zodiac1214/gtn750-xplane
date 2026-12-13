"""Where everything is on the GTN 750's face, in GTN screen pixels from the top left (see model.py)."""
W, H = 840, 808
SCREEN = (104, 30, 600, 708)
MM = 158.75 / W  # one GTN pixel
ATLAS = 936      # the textures cover this many pixels; unfolded side walls reach 48 past the face

HOME, DTO, KEY = (804, 42), (794, 581), (42, 26)
VOLUME, VOLUME_R = (36.5, 42), 25
KNOBS, OUTER_R, INNER_R = (787, 738), 36, 24
PHOTOCELL, SCREW, SD_SLOT = (34, 771), (768, 80), (43, 178, 20, 136)
# The sloping sides around the screen go from this rectangle (x, y, width, height) on the face down to the glass.
OPENING = (68, 14, 672, 774)

# Parts with their own place in the textures: in the middle of the face, where the screen leaves room
PLACE = {"home": (190, 130), "dto": (350, 130), "card": (330, 650), "screw": (520, 560), "off": (600, 480), "tray": (650, 620),
         "volume": (125, 200), "inner": (410, 200), "outer": (125, 420)}
KNOB_SCALE = 1.5
KEY_SCALE = 2

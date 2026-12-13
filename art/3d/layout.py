"""Where everything is on the GTN 750's face, in GTN screen pixels from the top left (see model.py)."""
W, H = 840, 808
SCREEN = (106, 50, 600, 708)
MM = 158.75 / W  # one GTN pixel
ATLAS = 936      # the textures cover this many pixels; unfolded side walls reach 48 past the face

HOME, DTO, KEY = (778, 80), (778, 468), (86, 54)
VOLUME, VOLUME_R = (52, 66), 27
KNOBS, OUTER_R, INNER_R = (778, 712), 43, 26
PHOTOCELL, SD_SLOT = (52, 140), (52, 590, 20, 172)

# Parts with their own place in the textures: in the middle of the face, where the screen leaves room
PLACE = {"home": (190, 130), "dto": (350, 130), "card": (685, 130), "off": (600, 480), "tray": (650, 620),
         "volume": (125, 200), "inner": (410, 200), "outer": (125, 420)}
KNOB_SCALE = 1.5

"""
Top-view livery designs, authored per team from the official 2024 formula1.com renders (liveries2023/hires2024;
the 2025 Red Bull for the redbull-suzuka slot). Ported from downforce-web. Used by paint_liveries.py for the surfaces that face up and back.

Coordinates: metres in the body's frame, X across (+X the car's left), Y along (nose tip -3.33, front axle
-2.16, cockpit opening about -1.15 to -0.30, rear axle +1.44, rear wing +1.9 to +2.25).
Ops:
  ("base", "#rrggbb")                                   the whole top in one colour
  ("poly", "#rrggbb", [(x, y), ...], mirror)            a filled shape (mirror: also at -x)
  ("logo", "File_name", "#rrggbb" or None, (x, y), width_m, rotation_deg, mirror[, lean])
      a logo from scripts/cars/logos/png (recoloured when a colour is given); rotation 0 = its top towards
      the nose (reads from behind: engine cover), 180 = its top towards the rear (reads from the front or the
      cockpit: nose, front wing). lean True: on a surface leaning back, the rear wing's flap (read from
      behind, its "up" runs to the rear): every rear-wing logo
  ("halo", "#rrggbb")                                   the halo's colour (default black)
  ("move", "lr", (y0, y1, z0, z1), dz or (dy, dz) or (dy, dz, scale))   side photos ('l', 'r' or both): move the
      lettering in the box off the shared body's shoulder or sidepod recess onto a flat panel, scaled about the
      box's centre (a word longer than the panel: scale < 1)
  ("move", "lr", box, (dy, dz, scale), ("#rrggbb", tolerance))   the same for paint of one colour only (RGB distance
      under tolerance, 0-1.7): one of two touching words; it sees what earlier moves laid down
"""


def nose_outline(half_widths):
    """A symmetric shape from (y, half width) pairs, nose to rear."""
    left = [(w, y) for y, w in half_widths]
    right = [(-w, y) for y, w in reversed(half_widths)]
    return left + right


def front_wing(colour):
    """The front wing seen from above (behind the nose)."""
    return ("poly", colour, [(-1.02, -3.36), (1.02, -3.36), (1.02, -2.80), (-1.02, -2.80)], False)


def rear_wing(colour):
    return ("poly", colour, [(-0.62, 1.86), (0.62, 1.86), (0.62, 2.28), (-0.62, 2.28)], False)


def wing_tips(colour, y0=-3.36, y1=-2.85):
    """The outer ends of the front wing (endplates and the last elements)."""
    return ("poly", colour, [(0.78, y0), (1.02, y0), (1.02, y1), (0.78, y1)], True)


RB_NAVY = "#1d2342"
RB_RED = "#d8102b"
RB_YELLOW = "#ffc906"
MERC_BLACK = "#0d0e10"
MERC_SILVER = "#b9bec4"
PETRONAS_TEAL = "#00a19c"
FERRARI_RED = "#d7191c"
PAPAYA = "#ff7d16"
ANTHRACITE = "#1e1f22"
AM_GREEN = "#0f5a4c"
AM_LIME = "#cedc00"
ALPINE_BLACK = "#111318"
ALPINE_BLUE = "#1a5fd0"
ALPINE_PINK = "#f05aa5"
WILLIAMS_BLUE = "#1b2fa3"
WILLIAMS_NAVY = "#0f1a4a"
VCARB_BLUE = "#1f3fc4"
KICK_GREEN = "#38e23c"
HAAS_RED = "#e10600"
CARBON_BLACK = "#121316"

NOSE = [(-3.32, 0.10), (-2.80, 0.14), (-2.20, 0.17), (-1.60, 0.21), (-1.30, 0.23)]
CENTRE = [(-1.25, 0.30), (-0.60, 0.34), (0.00, 0.28), (0.60, 0.20), (1.20, 0.13), (1.70, 0.09)]


def red_bull(halo=RB_NAVY):
    return [
        ("halo", halo),
        ("base", RB_NAVY),
        front_wing(RB_NAVY),
        wing_tips(RB_RED),
        ("poly", RB_YELLOW, nose_outline([(-3.32, 0.10), (-3.05, 0.125), (-2.90, 0.13)]), False),
        ("poly", RB_RED, nose_outline([(-2.90, 0.13), (-2.80, 0.135), (-2.70, 0.14)]), False),
        rear_wing(RB_NAVY),
        ("logo", "Logo_of_Red_bull", None, (0, 0.45), 0.50, 0, False),
        ("logo", "Mobil_logo", "#ffffff", (0, -2.45), 0.18, 180, False),
        ("logo", "Oracle_logo", "#ffffff", (0, 2.045), 0.7, 0, False, True),
    ]


SPECS = {
    # RB20: matte navy, yellow nose tip with a red band, Red Bull on the engine cover, Oracle on the rear wing.
    # Rear-wing logos at 0: read from behind (the chase camera), as on the real cars.
    "redbull": red_bull(),
    # RB21 slot: the 2025 Red Bull (the white Suzuka special is not on formula1.com's image server).
    "redbull-suzuka": red_bull(),
    # W15: black, silver nose with a teal edge, Petronas and INEOS on top.
    "mercedes": [
        ("halo", MERC_BLACK),
        ("base", MERC_BLACK),
        front_wing(MERC_BLACK),
        ("poly", PETRONAS_TEAL, nose_outline([(y, w + 0.015) for y, w in NOSE]), False),
        ("poly", MERC_SILVER, nose_outline(NOSE), False),
        ("logo", "INEOS_logo", "#1a1c1f", (0, -2.68), 0.17, 180, False),
        ("logo", "Petronas_logo", "#1a1c1f", (0, -1.80), 0.26, 180, False),
        ("logo", "Petronas_logo", "#ffffff", (0, 2.045), 0.25, 0, False, True),
    ],
    # SF-24: red, black front and rear wings, Shell on the nose.
    "ferrari": [
        ("halo", "#141414"),
        ("base", FERRARI_RED),
        front_wing(CARBON_BLACK),
        rear_wing(CARBON_BLACK),
        ("poly", FERRARI_RED, nose_outline(NOSE), False),
        ("logo", "Shell_logo", None, (0, -2.44), 0.13, 180, False),
        ("logo", "Prancing_horse", "#ffd200", (0, 0.40), 0.12, 0, False),
    ],
    # MCL38: papaya centre band nose to rear wing, anthracite sidepod tops, papaya wing tips, OKX rear wing.
    "mclaren": [
        ("halo", ANTHRACITE),
        ("base", ANTHRACITE),
        front_wing(CARBON_BLACK),
        wing_tips(PAPAYA),
        ("poly", PAPAYA, nose_outline(NOSE + CENTRE), False),
        rear_wing(PAPAYA),
        ("logo", "McLaren_Speedmark", "#111111", (0, -3.10), 0.10, 180, False),
        ("logo", "OKX_logo", "#111111", (0, 2.045), 0.34, 0, False, True),
    ],
    # AMR24: racing green, lime keyline along the sidepod tops, Aramco on the rear wing.
    "astonmartin": [
        ("halo", AM_GREEN),
        ("base", AM_GREEN),
        front_wing(AM_GREEN),
        ("poly", AM_LIME, [(0.50, -1.05), (0.53, -1.05), (0.40, 1.10), (0.37, 1.10)], True),
        rear_wing(AM_GREEN),
        ("logo", "Aston_Martin_Lagonda_brand_logo", "#ffffff", (0, -2.85), 0.20, 180, False),
        ("logo", "Aston_Martin_wordmark", "#ffffff", (0, -2.30), 0.26, 180, False),
        ("logo", "Saudi_Aramco_logo", "#ffffff", (0, 2.045), 0.34, 0, False, True),
    ],
    # A524: black, blue band over the engine cover with pink, BWT in pink.
    "alpine": [
        ("halo", ALPINE_BLACK),
        ("base", ALPINE_BLACK),
        front_wing(ALPINE_BLACK),
        wing_tips(ALPINE_BLUE),
        ("poly", ALPINE_BLUE, nose_outline(CENTRE), False),
        ("poly", ALPINE_PINK, [(0.24, 0.30), (0.30, 0.30), (0.18, 1.00), (0.12, 1.00)], True),
        rear_wing(ALPINE_BLACK),
        ("logo", "BWT_Logo_2024", ALPINE_PINK, (0.50, 0.15), 0.34, 90, True),
        ("logo", "Alpine_F1_Team_Logo", "#ffffff", (0, -2.55), 0.13, 180, False),
        ("logo", "BWT_Logo_2024", "#ffffff", (0, 2.045), 0.28, 0, False, True),
    ],
    # FW46: blue, navy wings, Komatsu on the sidepod tops and rear wing.
    "williams": [
        ("halo", WILLIAMS_NAVY),
        ("base", WILLIAMS_BLUE),
        front_wing(WILLIAMS_NAVY),
        rear_wing(WILLIAMS_NAVY),
        ("logo", "Komatsu_company_logos", "#ffffff", (0, -2.40), 0.22, 180, False),
        ("logo", "Komatsu_company_logos", "#ffffff", (0, 2.045), 0.47, 0, False, True),
    ],
    # AlphaTauri slot: VCARB 01. Blue, white engine cover with a red pinstripe, Visa on nose and rear wing.
    "alphatauri": [
        ("halo", VCARB_BLUE),
        ("base", VCARB_BLUE),
        front_wing(VCARB_BLUE),
        ("poly", "#f2f2f2", nose_outline([(-0.90, 0.14), (-0.40, 0.24), (0.30, 0.20), (0.90, 0.14), (1.40, 0.06)]), False),
        ("poly", RB_RED, [(0.25, -0.55), (0.28, -0.55), (0.18, 0.95), (0.15, 0.95)], True),
        rear_wing(VCARB_BLUE),
        ("logo", "Visa_Inc._logo_2021", "#ffffff", (0, -2.45), 0.22, 180, False),
        ("logo", "Visa_Inc._logo_2021", "#ffffff", (0, 2.045), 0.29, 0, False, True),
    ],
    # Alfa Romeo slot: Kick Sauber C44. Black, neon green engine cover band and wing tips, Stake on top.
    "alfaromeo": [
        ("halo", CARBON_BLACK),
        ("base", "#16171a"),
        front_wing(CARBON_BLACK),
        wing_tips(KICK_GREEN),
        ("poly", KICK_GREEN, nose_outline([(-0.95, 0.38), (-0.40, 0.42), (0.20, 0.34), (0.80, 0.24), (1.40, 0.14)]), False),
        ("poly", "#16171a", nose_outline([(-0.95, 0.20), (-0.40, 0.24), (0.20, 0.20), (0.80, 0.14), (1.40, 0.08)]), False),
        rear_wing(CARBON_BLACK),
        ("logo", "Stake_logo", "#ffffff", (0, -2.40), 0.20, 180, False),
        ("logo", "Stake_logo", KICK_GREEN, (0, 2.045), 0.19, 0, False, True),
    ],
    # VF-24: black, white engine cover top and nose, red wing tips, MoneyGram on the engine cover.
    "haas": [
        ("halo", "#1a1a1c"),
        ("base", "#141416"),
        front_wing(CARBON_BLACK),
        wing_tips(HAAS_RED),
        ("poly", "#f2f2f2", nose_outline(NOSE), False),
        ("poly", "#f2f2f2", nose_outline([(-0.90, 0.16), (-0.40, 0.26), (0.30, 0.22), (0.90, 0.15), (1.40, 0.07)]), False),
        rear_wing(CARBON_BLACK),
        ("logo", "MoneyGram_Logo", None, (0, 0.30), 0.40, 0, False),
        ("logo", "Haas_F1_Team_logo_2019", "#111111", (0, -2.55), 0.24, 180, False),
        ("logo", "Haas_F1_Team_logo_2019", "#ffffff", (0, 2.045), 0.64, 0, False, True),
    ],
}


# Per-team designs in specs/<team>.py (SPEC = [...ops]) replace the ones above: one file a team, so each can be
# authored and re-baked on its own (Blender -b -P paint_liveries.py -- public/models --diag <dir> <team>)
def _load_team_specs():
    import importlib.util
    import os
    folder = os.path.join(os.path.dirname(os.path.abspath(__file__)), "specs")
    if not os.path.isdir(folder):
        return
    for name in sorted(os.listdir(folder)):
        if name.endswith(".py") and not name.startswith("_"):
            spec = importlib.util.spec_from_file_location(f"livery_spec_{name[:-3]}", os.path.join(folder, name))
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            SPECS[name[:-3]] = mod.SPEC


_load_team_specs()

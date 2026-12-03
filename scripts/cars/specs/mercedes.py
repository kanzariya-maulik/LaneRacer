"""W15 (2024 formula1.com renders): black, silver nose with teal edges, the star near the tip and the teal
Petronas drop mid-nose, black front wing with teal stripes, red airbox, Petronas on the rear wing.
Rotation 180 on the nose: upright seen from ahead, as in the front render."""
from livery_specs import MERC_BLACK, MERC_SILVER, PETRONAS_TEAL, NOSE, nose_outline

INEOS_RED = "#c4141d"

SPEC = [
    ("halo", MERC_BLACK),
    ("base", MERC_BLACK),
    ("poly", "#111214", [(-1.02, -3.36), (1.02, -3.36), (1.02, -2.80), (-1.02, -2.80)], False),
    ("poly", PETRONAS_TEAL, [(0.70, -3.20), (0.74, -3.20), (0.80, -2.86), (0.76, -2.86)], True),
    ("poly", PETRONAS_TEAL, nose_outline([(y, w + 0.018) for y, w in NOSE]), False),
    ("poly", MERC_SILVER, nose_outline(NOSE), False),
    ("logo", "Mercedes-Benz_Star_(1969-1986,_2025-)", "#3a3d42", (0, -3.02), 0.11, 180, False),
    ("logo", "Petronas_mark", None, (0, -2.25), 0.10, 180, False),
    ("logo", "Petronas_logo", "#2a2c30", (0, -1.62), 0.26, 180, False),
    # red airbox and engine cover top
    ("poly", INEOS_RED, nose_outline([(-0.62, 0.10), (-0.50, 0.15), (-0.20, 0.17), (0.10, 0.12), (0.25, 0.06)]), False),
    ("poly", "#0f1012", [(-0.62, 1.86), (0.62, 1.86), (0.62, 2.28), (-0.62, 2.28)], False),
    ("logo", "Petronas_logo", "#ffffff", (0, 2.045), 0.25, 0, False, True),
]

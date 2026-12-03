"""SF-24 (2024 formula1.com renders): red, Italian flag at the nose tip, Shell on the nose, the yellow and white
stripes ahead of the cockpit, black front wing with a red flap, black rear wing with Ferrari in white.
Rotation 180 on the nose: upright seen from ahead, as in the front render."""
from livery_specs import FERRARI_RED, NOSE, nose_outline

WING_BLACK = "#121316"

SPEC = [
    ("halo", FERRARI_RED),
    ("base", FERRARI_RED),
    ("poly", WING_BLACK, [(-1.02, -3.36), (1.02, -3.36), (1.02, -2.80), (-1.02, -2.80)], False),
    ("poly", FERRARI_RED, [(0.16, -2.95), (0.96, -2.95), (0.96, -2.86), (0.16, -2.86)], True),
    ("poly", FERRARI_RED, nose_outline(NOSE), False),
    # flag at the tip: green on the car's right, read from ahead
    ("poly", "#009246", [(-0.045, -3.26), (-0.015, -3.26), (-0.015, -3.21), (-0.045, -3.21)], False),
    ("poly", "#f4f5f0", [(-0.015, -3.26), (0.015, -3.26), (0.015, -3.21), (-0.015, -3.21)], False),
    ("poly", "#ce2b37", [(0.015, -3.26), (0.045, -3.26), (0.045, -3.21), (0.015, -3.21)], False),
    ("logo", "Shell_logo", None, (0, -2.30), 0.13, 180, False),
    # yellow and white stripes across the chassis ahead of the cockpit
    ("poly", "#ffd200", nose_outline([(-1.42, 0.24), (-1.39, 0.24)]), False),
    ("poly", "#f4f5f0", nose_outline([(-1.39, 0.24), (-1.36, 0.24)]), False),
    ("poly", WING_BLACK, [(-0.62, 1.86), (0.62, 1.86), (0.62, 2.28), (-0.62, 2.28)], False),
    ("logo", "Ferrari_wordmark", "#ffffff", (0, 2.045), 0.43, 0, False, True),
]

# A524 (formula1.com 2024 renders): black, a blue nose (light blue towards the cockpit, a dark chevron mid-nose,
# deeper blue with the sponsors to the tip), black front wing with BWT on the flaps, blue and light blue bands
# along the engine cover with pink keylines, pink rear wing with a blue BWT.
# Logo rotations: 180 reads from in front (nose, front wing), 0 from behind; lean for the rear wing flap.
from livery_specs import ALPINE_BLACK, ALPINE_BLUE, ALPINE_PINK, CARBON_BLACK, nose_outline, rear_wing

LIGHT_BLUE = "#6fb2f0"
NOSE_HW = [(-3.34, 0.11), (-2.80, 0.14), (-2.20, 0.17), (-1.60, 0.21), (-1.25, 0.23)]

SPEC = [
    ("halo", ALPINE_BLACK),
    ("base", ALPINE_BLACK),
    ("poly", CARBON_BLACK, [(-1.04, -3.38), (1.04, -3.38), (1.04, -2.62), (-1.04, -2.62)], False),
    ("logo", "BWT_Logo_2024", ALPINE_BLUE, (0.48, -2.86), 0.36, 180, True),
    # nose: blue to the tip, light blue towards the cockpit, a dark chevron between them
    ("poly", ALPINE_BLUE, nose_outline(NOSE_HW), False),
    ("poly", LIGHT_BLUE, nose_outline([(-2.10, 0.17), (-1.60, 0.21), (-1.25, 0.23)]), False),
    ("poly", "#14204a", [(0.0, -2.40), (0.17, -2.18), (0.17, -2.06), (0.0, -2.28), (-0.17, -2.06), (-0.17, -2.18)], False),
    ("logo", "Alpine_F1_Team_Logo", "#ffffff", (0, -3.10), 0.10, 180, False),
    ("logo", "BWT_Logo_2024", "#ffffff", (0, -2.80), 0.13, 180, False),
    ("logo", "Microsoft_logo_(2012)", "#ffffff", (0, -2.62), 0.13, 180, False),
    # engine cover: blue band with a light blue centre, pink keylines
    ("poly", ALPINE_BLUE, nose_outline([(-0.30, 0.30), (0.00, 0.28), (0.60, 0.20), (1.20, 0.13), (1.70, 0.09)]), False),
    ("poly", LIGHT_BLUE, nose_outline([(-0.10, 0.12), (0.60, 0.10), (1.20, 0.07), (1.70, 0.05)]), False),
    ("poly", ALPINE_PINK, [(0.24, 0.30), (0.30, 0.30), (0.18, 1.00), (0.12, 1.00)], True),
    rear_wing(ALPINE_PINK),
    ("logo", "BWT_Logo_2024", "#1a3fa0", (0, 2.045), 0.28, 0, False, True),
]

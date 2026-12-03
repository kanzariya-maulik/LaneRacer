# AMR24 (formula1.com 2024 renders): racing green, black front wing, carbon nose tip with the Aston Martin
# wings and Valvoline, lime keylines along the sidepod tops and the engine cover shoulders, Aramco on the rear
# wing. Logo rotations: 180 reads from in front (nose), 0 from behind (rear wing).
from livery_specs import AM_GREEN, AM_LIME, CARBON_BLACK, NOSE, nose_outline, rear_wing

SPEC = [
    ("halo", AM_GREEN),
    ("base", AM_GREEN),
    ("poly", CARBON_BLACK, [(-1.04, -3.38), (1.04, -3.38), (1.04, -2.62), (-1.04, -2.62)], False),
    ("poly", AM_GREEN, nose_outline(NOSE), False),
    ("poly", CARBON_BLACK, nose_outline([(-3.34, 0.11), (-3.12, 0.12)]), False),
    ("logo", "Aston_Martin_Lagonda_brand_logo", "#ffffff", (0, -3.02), 0.10, 180, False),
    ("logo", "Valvoline_company_logo", None, (0, -2.86), 0.10, 180, False),
    # lime keylines: sidepod tops and engine cover shoulders
    ("poly", AM_LIME, [(0.50, -1.05), (0.53, -1.05), (0.40, 1.10), (0.37, 1.10)], True),
    ("poly", AM_LIME, [(0.15, -0.30), (0.175, -0.30), (0.10, 1.35), (0.08, 1.35)], True),
    rear_wing(AM_GREEN),
    ("logo", "Saudi_Aramco_logo", "#ffffff", (0, 2.045), 0.34, 0, False, True),
]

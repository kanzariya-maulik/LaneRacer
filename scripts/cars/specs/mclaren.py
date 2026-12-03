# MCL38 (formula1.com 2024 renders): carbon nose tip with a papaya chevron behind it, papaya nose and cockpit
# surround, papaya airbox top, anthracite engine cover (the side photos show it black along the top edge up
# to the rear), papaya rear of the engine cover and sidepod ramps, front wing papaya flaps over a black mainplane
# with white McLaren wordmarks, twin OKX on the papaya rear wing.
from livery_specs import ANTHRACITE, CARBON_BLACK, PAPAYA, nose_outline, rear_wing

SPEC = [
    ("halo", ANTHRACITE),
    ("base", ANTHRACITE),
    # front wing: black mainplane, papaya flaps (the rear part of the chord); wordmarks
    # at 180 read from in front of the car, as on the real wing (top of the logo towards the rear)
    ("poly", CARBON_BLACK, [(-1.04, -3.38), (1.04, -3.38), (1.04, -2.62), (-1.04, -2.62)], False),
    ("poly", PAPAYA, [(0.14, -2.90), (0.40, -2.87), (0.82, -2.82), (0.82, -2.66), (0.14, -2.66)], True),
    ("logo", "McLaren_Racing_logo", "#ffffff", (0.50, -3.08), 0.30, 180, True),
    # nose: carbon tip, papaya from a chevron above the wing's flaps back to the cockpit
    ("poly", CARBON_BLACK, nose_outline([(-3.34, 0.11), (-2.70, 0.15)]), False),
    ("poly", PAPAYA, [(0.0, -2.82), (0.15, -2.70), (0.17, -2.20), (0.21, -1.60), (0.25, -1.25), (0.25, -0.90),
                      (0.19, -0.50), (-0.19, -0.50), (-0.25, -0.90), (-0.25, -1.25), (-0.21, -1.60), (-0.17, -2.20),
                      (-0.15, -2.70)], False),
    ("logo", "McLaren_Speedmark", PAPAYA, (0, -3.12), 0.07, 180, False),
    # airbox top papaya, engine cover anthracite (base), rear of the engine cover and the sidepod ramps papaya
    ("poly", PAPAYA, nose_outline([(-0.55, 0.15), (-0.05, 0.14)]), False),
    ("poly", PAPAYA, [(0.0, 0.85), (0.20, 0.85), (0.45, 0.55), (0.52, 0.80), (0.42, 1.15), (0.15, 1.78),
                      (0.0, 1.78)], True),
    rear_wing(PAPAYA),
    ("logo", "OKX_logo", "#111111", (0.27, 2.045), 0.34, 0, True, True),
]

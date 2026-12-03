"""Alfa Romeo slot: the 2024 Kick Sauber C44 (formula1.com 2024kicksaubercar*). Plan-view coordinates measured on the
shared body (see alphatauri.py for the front-wing chord; rear wing main plane Y 1.62 to 1.80, flap 1.80 to 2.16).
Nose logos at 180 read from the front, rear wing at 0 with lean read from behind.
Not available as logos (skipped): SAUBER, Singha, cielo, Accelleron, the 24; the Kick K is drawn as blocks."""
from livery_specs import nose_outline

GREEN = "#1fe00a"
BLACK = "#141515"

LE = [(0.06, -3.37), (0.30, -3.30), (0.50, -3.20), (0.70, -3.14), (0.90, -3.04), (1.03, -3.02)]
TE = [(0.06, -2.85), (0.30, -2.77), (0.50, -2.68), (0.70, -2.61), (0.90, -2.55), (1.03, -2.55)]


def wing_band(colour, f0, f1):
    """The front wing between fractions f0 and f1 of its chord (0 = leading edge), both halves."""
    a = [(x, le + f0 * (te - le)) for (x, le), (_, te) in zip(LE, TE)]
    b = [(x, le + f1 * (te - le)) for (x, le), (_, te) in zip(LE, TE)]
    return ("poly", colour, a + b[::-1], True)


def rect(colour, x0, x1, y0, y1):
    return ("poly", colour, [(x0, y0), (x1, y0), (x1, y1), (x0, y1)], False)


SPEC = [
    ("halo", BLACK),
    ("base", BLACK),
    # front wing: green, black endplates
    wing_band(GREEN, 0.0, 1.0),
    ("poly", BLACK, [(0.90, -3.10), (1.06, -3.10), (1.06, -2.50), (0.90, -2.50)], True),
    # nose: green, a black panel down its middle from the cockpit to the Stake, the Kick K below it
    ("poly", GREEN, nose_outline([(-3.40, 0.09), (-2.80, 0.12), (-2.20, 0.14), (-1.80, 0.16), (-1.45, 0.20), (-1.30, 0.24), (-1.15, 0.27), (-0.92, 0.27)]), False),
    ("poly", BLACK, nose_outline([(-2.68, 0.085), (-2.20, 0.105), (-1.80, 0.12), (-1.45, 0.15), (-1.30, 0.17), (-1.15, 0.19), (-0.92, 0.20)]), False),
    ("logo", "Stake_logo", "#ffffff", (0, -2.56), 0.15, 180, False),
    # the K as read from the front: its upright on the car's right (-X), its top towards the cockpit
    rect(BLACK, -0.065, -0.025, -2.97, -2.76),
    rect(BLACK, -0.025, 0.015, -2.89, -2.84),
    rect(BLACK, 0.015, 0.065, -2.84, -2.76),
    rect(BLACK, 0.015, 0.065, -2.97, -2.89),
    # engine cover: the green block from the airbox to behind the Stake on the sides
    ("poly", GREEN, [(-0.80, -0.36), (0.80, -0.36), (0.80, 0.62), (-0.80, 0.62)], False),
    # rear wing: green main plane, black flap with two Stakes
    rect(GREEN, -0.64, 0.64, 1.62, 1.80),
    rect(BLACK, -0.64, 0.64, 1.80, 2.16),
    ("logo", "Stake_logo", "#ffffff", (0.28, 2.045), 0.19, 0, True, True),
]

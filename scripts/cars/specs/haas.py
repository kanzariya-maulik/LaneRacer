"""Haas: the 2024 VF-24 (formula1.com 2024haascar*). Plan-view coordinates measured on the shared body (see
alphatauri.py for the front-wing chord). Nose and front-wing logos at 180 read from the front, engine cover at 0 and
rear wing at 0 with lean read from behind.
Not available as logos (skipped): the slanted HAAS wordmark (the Haas F1 Team logo stands in on the rear wing),
PLAY'n GO, CHIPOTLE, the US flag and the 20."""
from livery_specs import nose_outline

BLACK = "#141416"
RED = "#d0181f"
WHITE = "#e4e4e6"

LE = [(0.06, -3.37), (0.30, -3.30), (0.50, -3.20), (0.70, -3.14), (0.90, -3.04), (1.03, -3.02)]
TE = [(0.06, -2.85), (0.30, -2.77), (0.50, -2.68), (0.70, -2.61), (0.90, -2.55), (1.03, -2.55)]


def wing_band(colour, f0, f1):
    """The front wing between fractions f0 and f1 of its chord (0 = leading edge), both halves."""
    a = [(x, le + f0 * (te - le)) for (x, le), (_, te) in zip(LE, TE)]
    b = [(x, le + f1 * (te - le)) for (x, le), (_, te) in zip(LE, TE)]
    return ("poly", colour, a + b[::-1], True)


SPEC = [
    ("halo", WHITE),
    ("base", BLACK),
    # front wing: red flaps with MoneyGram across them, black main plane and endplates
    wing_band(BLACK, 0.0, 0.30),
    wing_band(RED, 0.30, 1.0),
    ("poly", BLACK, [(0.90, -3.10), (1.06, -3.10), (1.06, -2.50), (0.90, -2.50)], True),
    ("logo", "MoneyGram_Logo", "#ffffff", (0.0, -2.80), 1.60, 180, False),
    # nose: black centre strip, silver flanks with a red keyline, silver tip with the MoneyGram mark
    ("poly", WHITE, nose_outline([(-3.40, 0.10), (-2.80, 0.125), (-2.30, 0.14), (-1.95, 0.15)]), False),
    ("poly", RED, nose_outline([(-3.10, 0.075), (-2.80, 0.090), (-2.30, 0.10), (-1.95, 0.11)]), False),
    ("poly", BLACK, nose_outline([(-3.08, 0.060), (-2.80, 0.075), (-2.30, 0.085), (-1.95, 0.10), (-1.40, 0.16)]), False),
    ("logo", "MoneyGram_Logo", None, (0.04, -3.22), 0.30, 180, False),  # only its red mark lands on the nose
    ("logo", "Haas_F1_Team_logo_2019", "#ffffff", (0, -2.55), 0.16, 180, False),
    ("logo", "MoneyGram_Logo", "#ffffff", (0, -1.62), 0.22, 180, False),
    # silver chassis top ahead of the cockpit, the black nose running into it as a red-edged tongue
    ("poly", WHITE, nose_outline([(-1.42, 0.20), (-1.30, 0.24), (-1.15, 0.265), (-0.92, 0.27)]), False),
    ("poly", RED, [(-0.11, -1.44), (0.11, -1.44), (0.08, -1.14), (-0.08, -1.14)], False),
    ("poly", BLACK, [(-0.09, -1.44), (0.09, -1.44), (0.065, -1.17), (-0.065, -1.17)], False),
    # engine cover: silver spine from the airbox back, MoneyGram on it
    ("poly", WHITE, nose_outline([(-0.30, 0.16), (0.20, 0.17), (0.80, 0.13), (1.30, 0.08), (1.65, 0.05)]), False),
    ("logo", "MoneyGram_Logo", None, (0, 0.30), 0.30, 0, False),
    # rear wing: black main plane, red top flap with the team logo
    ("poly", BLACK, [(-0.64, 1.62), (0.64, 1.62), (0.64, 1.80), (-0.64, 1.80)], False),
    ("poly", RED, [(-0.64, 1.80), (0.64, 1.80), (0.64, 2.16), (-0.64, 2.16)], False),
    ("logo", "Haas_F1_Team_logo_2019", "#ffffff", (0, 2.045), 0.64, 0, False, True),
]

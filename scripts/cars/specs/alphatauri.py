"""AlphaTauri slot: the 2024 VCARB 01 (formula1.com 2024rbcar*). Plan-view coordinates measured on the shared body:
front wing from its leading edge (LE) to trailing edge (TE), swept back towards the tips; rear wing top Y 1.6 to 2.1 (main plane to about 1.8, flap behind it).
Nose and front-wing logos at 180 read from the front, engine cover and rear wing at 0 read from behind.
Not available as logos (skipped): HUGO and Cash App on the front wing, ORLEN on the rear wing and halo, the 22, TUDOR."""
from livery_specs import nose_outline

BLUE = "#2a1fc2"
WHITE = "#f2f2f4"
RED = "#e0182d"
BLACK = "#121316"

LE = [(0.06, -3.37), (0.30, -3.30), (0.50, -3.20), (0.70, -3.14), (0.90, -3.04), (1.03, -3.02)]
TE = [(0.06, -2.85), (0.30, -2.77), (0.50, -2.68), (0.70, -2.61), (0.90, -2.55), (1.03, -2.55)]


def wing_band(colour, f0, f1):
    """The front wing between fractions f0 and f1 of its chord (0 = leading edge), both halves."""
    a = [(x, le + f0 * (te - le)) for (x, le), (_, te) in zip(LE, TE)]
    b = [(x, le + f1 * (te - le)) for (x, le), (_, te) in zip(LE, TE)]
    return ("poly", colour, a + b[::-1], True)


SPEC = [
    ("halo", RED),
    ("base", BLUE),
    # front wing: black main plane, white flaps, black endplates
    wing_band(BLACK, 0.0, 0.36),
    wing_band(WHITE, 0.36, 1.0),
    ("poly", BLACK, [(0.90, -3.10), (1.06, -3.10), (1.06, -2.50), (0.90, -2.50)], True),
    # nose: blue to the tip, white flashes either side at the ORLEN
    ("poly", BLUE, nose_outline([(-3.40, 0.09), (-2.80, 0.12), (-2.20, 0.14), (-1.80, 0.16)]), False),
    ("poly", WHITE, [(0.075, -2.74), (0.13, -2.80), (0.13, -2.50), (0.10, -2.50)], True),
    ("logo", "Honda_Racing_logo_(2022)", "#ffffff", (0, -3.16), 0.11, 180, False),
    ("logo", "Visa_Inc._logo_2021", "#ffffff", (0, -2.96), 0.10, 180, False),
    ("logo", "Visa_Inc._logo_2021", "#ffffff", (0, -2.08), 0.17, 180, False),
    # white chassis top ahead of the cockpit, a red line at its front edge
    ("poly", RED, nose_outline([(-1.86, 0.150), (-1.45, 0.205), (-1.30, 0.245), (-1.15, 0.27), (-0.92, 0.27)]), False),
    ("poly", WHITE, nose_outline([(-1.81, 0.150), (-1.45, 0.200), (-1.30, 0.240), (-1.15, 0.265), (-0.92, 0.265)]), False),
    ("logo", "Visa_Inc._logo_2021", None, (0, -1.18), 0.16, 180, False),
    # sidepod tops: a white stripe with a red keyline along the outer edge, inlet to the Honda panel
    ("poly", WHITE, [(0.52, -1.08), (0.60, -1.00), (0.60, 0.40), (0.52, 0.80), (0.48, 0.80), (0.52, 0.40)], True),
    ("poly", RED, [(0.60, -1.00), (0.63, -0.97), (0.63, 0.40), (0.60, 0.40)], True),
    # rear wing: black main plane, white top flap
    ("poly", BLACK, [(-0.64, 1.62), (0.64, 1.62), (0.64, 1.80), (-0.64, 1.80)], False),
    ("poly", WHITE, [(-0.64, 1.80), (0.64, 1.80), (0.64, 2.16), (-0.64, 2.16)], False),
    ("poly", RED, [(-0.64, 2.07), (0.64, 2.07), (0.64, 2.16), (-0.64, 2.16)], False),
]

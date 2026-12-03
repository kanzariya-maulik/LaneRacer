"""RB20 (2024 formula1.com renders): matte navy, yellow nose tip with the charging bulls where it meets the
navy, nose sponsors, carbon front wing with Red Bull in red, yellow airbox, carbon rear wing with Oracle.
Rotation 180 on the nose and front wing: upright seen from ahead, as in the front render."""
from livery_specs import RB_NAVY, RB_YELLOW, RB_RED, nose_outline

WING_BLACK = "#15161b"


def rb20(halo="#15171f"):
    return [
        ("halo", halo),
        ("base", RB_NAVY),
        # front wing: carbon, Red Bull in red on each half
        ("poly", WING_BLACK, [(-1.02, -3.36), (1.02, -3.36), (1.02, -2.80), (-1.02, -2.80)], False),
        ("logo", "Logo_of_Red_bull", RB_RED, (0.55, -3.08), 0.42, 180, True),
        # yellow nose tip, the bulls charging at the yellow/navy edge
        ("poly", RB_YELLOW, nose_outline([(-3.34, 0.10), (-3.05, 0.125), (-2.85, 0.135), (-2.74, 0.14)]), False),
        ("logo", "Red_Bull_bulls", None, (0, -2.70), 0.30, 180, False),
        ("logo", "Mobil_logo", "#ffffff", (0, -2.50), 0.13, 180, False),
        ("logo", "Visa_Inc._logo_2021", "#ffffff", (0, -2.18), 0.15, 180, False),
        # yellow airbox and roll hoop top
        ("poly", RB_YELLOW, nose_outline([(-0.62, 0.10), (-0.50, 0.14), (-0.30, 0.14), (-0.18, 0.10)]), False),
        ("logo", "Logo_of_Red_bull", RB_RED, (0, 0.45), 0.42, 0, False),
        # rear wing: carbon, Oracle in white read from behind
        ("poly", WING_BLACK, [(-0.62, 1.86), (0.62, 1.86), (0.62, 2.28), (-0.62, 2.28)], False),
        ("logo", "Oracle_logo", "#ffffff", (0, 2.045), 0.62, 0, False, True),
        # sidepods: ORACLE ran its last letter into the shared body's sidepod recess (read "ORACL E"); with Red Bull
        # above its end, both a little smaller, forward and lower, sit whole on the flat panel
        # HONDA ran under the photo's rear tyre (its A lost) and no wordmark asset exists: dropped, not shown cut
        ("move", "lr", (0.80, 1.20, 0.475, 0.565), None),
        ("move", "lr", (-1.15, 1.17, 0.33, 0.625), (-0.12, -0.08, 0.82)),
    ]


SPEC = rb20()

"""RB19 (2023) from the RB20's 2024 formula1.com renders, the sharpest of the car (2023's exist only at 465 px): the
same sponsors in the same places but for the sidepod's Red Bull (RB19_SIDEPOD). RB20: matte navy, yellow nose tip with the charging bulls where it meets the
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
        ("move", "lr", (-1.15, 1.17, 0.33, 0.625), (-0.04, -0.08, 0.82)),
    ]


# The RB19 (2023 team-page render): Red Bull above and behind ORACLE's rear end, clear of it, not run into its last
# letter as on the RB20. Only the red paint moves (the box holds ORACLE's end too); under the shoulder at about 0.60 m.
# With Red Bull out of its way ORACLE moves forward only 4 cm (12 cm wrapped its O into the sidepod inlet)
RB19_SIDEPOD = [("move", "lr", (0.06, 0.64, 0.33, 0.53), (0.02, 0.08, 0.9), ("#f00010", 0.6))]

SPEC = rb20() + RB19_SIDEPOD

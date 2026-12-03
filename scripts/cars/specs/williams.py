# FW46 (formula1.com 2024 renders): dark navy (the bright blue is only on the sidepod and engine cover flanks,
# which the side photos paint), black front and rear wings, black engine cover top, Komatsu and Gulf on the nose.
# The real rear wing carries a WILLIAMS wordmark; no plain one is in logos/ (only the 2025 Atlassian Williams
# lockup), so it carries Komatsu, which is on the 2024 car's endplates.
# Logo rotations: 180 reads from in front (nose), 0 from behind; lean for the rear wing flap.
from livery_specs import CARBON_BLACK, NOSE, nose_outline, rear_wing

NAVY = "#1b2548"

SPEC = [
    ("halo", "#14182a"),
    ("base", NAVY),
    ("poly", CARBON_BLACK, [(-1.04, -3.38), (1.04, -3.38), (1.04, -2.62), (-1.04, -2.62)], False),
    ("poly", NAVY, nose_outline(NOSE), False),
    ("logo", "Komatsu_company_logos", "#ffffff", (0, -2.95), 0.13, 180, False),
    ("logo", "Gulf_Oil_logo", None, (0, -2.30), 0.10, 180, False),
    # engine cover: black top from the airbox back
    ("poly", CARBON_BLACK, nose_outline([(-0.55, 0.15), (0.00, 0.15), (0.60, 0.12), (1.20, 0.09), (1.70, 0.06)]), False),
    rear_wing(CARBON_BLACK),
    ("logo", "Komatsu_company_logos", "#ffffff", (0, 2.045), 0.47, 0, False, True),
]

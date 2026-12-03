"""Self-check of the livery painter's pure steps (moves, drops, the plan view without the rear-wing flap's logos).
Run: Blender -b --python scripts/cars/check_paint.py   (exits 1 on a failure)"""
import os
import sys
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402
import paint_liveries as P  # noqa: E402

M = P.PX_PER_M
CANVAS = SimpleNamespace(y0=0.0, z0=0.0)


def layer():
    """A 0.1 x 0.1 m canvas: navy paint, a white letter block at Y 0.02..0.03, Z 0.04..0.06; flat is the paint."""
    n = int(0.1 * M)
    paint = np.zeros((n, n, 4), np.float32)
    paint[:] = (0.1, 0.1, 0.3, 1)
    body = paint.copy()
    letters = np.zeros((n, n), bool)
    letters[int(0.04 * M):int(0.06 * M), int(0.02 * M):int(0.03 * M)] = True
    body[letters] = (1, 1, 1, 1)
    return {"body": body, "flat": paint.copy(), "lettering": letters.copy()}, letters


def white(px):
    return int((px[:, :, :3].min(axis=2) > 0.9).sum())


def check(name, ok):
    print(("ok   " if ok else "FAIL ") + name)
    return ok


def main():
    good = True
    r, c = lambda z: int(z * M), lambda y: int(y * M)

    lay, letters = layer()
    P.apply_moves(lay, [("move", "lr", (0.01, 0.04, 0.03, 0.07), None)], CANVAS, "r")
    good &= check("drop: letters gone, flat paint in their place", white(lay["body"]) == 0)
    good &= check("drop: lettering mask cleared in the box", not lay["lettering"].any())

    lay, _ = layer()
    before = lay["body"].copy()
    P.apply_moves(lay, [("move", "l", (0.01, 0.04, 0.03, 0.07), None)], CANVAS, "r")
    good &= check("a left-only op leaves the right side untouched", np.array_equal(before, lay["body"]))

    lay, _ = layer()
    moves = [("move", "lr", (0.01, 0.04, 0.03, 0.07), None), ("move", "lr", (0.0, 0.05, 0.02, 0.08), (0.03, 0.0, 1.0))]
    P.apply_moves(lay, moves, CANVAS, "r")
    good &= check("a drop listed first is not carried by a later move", white(lay["body"]) == 0)

    lay, _ = layer()
    P.apply_moves(lay, [("move", "lr", (0.0, 0.05, 0.02, 0.08), (0.03, 0.0, 1.0))], CANVAS, "r")
    b = lay["body"]
    good &= check("move (dy, dz, k): old place is flat paint", white(b[r(0.04):r(0.06), c(0.02):c(0.03)]) == 0)
    good &= check("move (dy, dz, k): letters at Y + 0.03", white(b[r(0.04):r(0.06), c(0.05):c(0.06)]) > 0.5 * 0.02 * 0.01 * M * M)

    lay, _ = layer()
    P.apply_moves(lay, [("move", "lr", (0.0, 0.05, 0.02, 0.08), 0.02)], CANVAS, "r")
    b = lay["body"]
    good &= check("scalar shift is dz: letters at Z + 0.02", white(b[r(0.06):r(0.08), c(0.02):c(0.03)]) > 0.5 * 0.02 * 0.01 * M * M)

    lay, _ = layer()
    P.apply_moves(lay, [("move", "lr", (0.0, 0.05, 0.02, 0.08), (0.0, 0.0, 0.5))], CANVAS, "r")
    area = 0.02 * 0.01 * M * M
    good &= check("scale 0.5: a quarter of the letter area", 0.15 * area < white(lay["body"]) < 0.35 * area)

    lay, _ = layer()
    box = (0.0, 0.05, 0.02, 0.08)
    P.apply_moves(lay, [("move", "lr", box, (0.03, 0.0, 1.0)), ("move", "lr", box, (0.0, 0.02, 1.0))], CANVAS, "r")
    good &= check("letters lifted once: an overlapping later move does not lay them again",
                  white(lay["body"][r(0.06):r(0.08), c(0.02):c(0.03)]) == 0)

    xs, ys = np.linspace(-0.6, 0.6, 121), np.linspace(1.5, 2.3, 81)
    P.LIVERY_SPECS["_check"] = [("base", "#000000"), ("logo", "Oracle_logo", "#ffffff", (0, 2.05), 0.62, 0, False, True)]
    top, low = P.top_overlay("_check", (xs, ys)), P.top_overlay("_check", (xs, ys), low=True)
    good &= check("plan view: the flap's logo is painted", (top[:, :, :3].min(axis=2) > 0.9).any())
    good &= check("low plan view (beam wing): without the flap's logo", not (low[:, :, :3].max(axis=2) > 0.1).any())
    P.LIVERY_SPECS["_check"] = [("base", "#000000"), ("logo", "Oracle_logo", "#ffffff", (0, 2.05), 0.62, 0, False)]
    low = P.top_overlay("_check", (xs, ys), low=True)
    good &= check("low plan view keeps logos that do not lean", (low[:, :, :3].min(axis=2) > 0.9).any())
    del P.LIVERY_SPECS["_check"]

    # a big hole (a tyre) between red and blue paint fills as a smooth blend, not in the pyramid's blocks
    px = np.zeros((256, 256, 4), np.float32)
    px[:, :128] = (1, 0, 0, 1)
    px[:, 128:] = (0, 0, 1, 1)
    px[40:216, 40:216, 3] = 0
    f = P.pull_push_fill(px)[48:208, 48:208, :3]
    step = max(np.abs(np.diff(f, axis=0)).max(), np.abs(np.diff(f, axis=1)).max())
    good &= check("tyre-hole fill carries red on the left, blue on the right",
                  f[:, 0, 0].min() > 0.9 and f[:, -1, 2].min() > 0.9)
    good &= check(f"tyre-hole fill is smooth (largest step between pixels {step:.3f})", step < 0.05)  # nearest-neighbour pyramid: 0.077

    print("ALL OK" if good else "FAILED")
    sys.exit(0 if good else 1)


main()

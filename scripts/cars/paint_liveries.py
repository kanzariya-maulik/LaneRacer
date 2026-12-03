"""
Paint each team's livery onto the shared car (public/models/f1car.glb) and bake it into the car's UVs.
Ported from the downforce-web project (tools/blender/paint_liveries.py).

    Blender -b -P scripts/cars/paint_liveries.py -- public/models [--diag <dir>] [teams...]

Run from the repo root. Sources (scripts/cars/): formula1.com 3840 px side and front renders
(liveries2023/hires2024: 2023 renders exist there only at 465 px, see liveries2023/sources.json), logo PNGs
rendered from SVG (logos/png, scripts/cars/render_logos.mjs), and per-team top-view specs (livery_specs.py).
Writes <assets_dir>/liveries/<team>_{4096,2048,1024}.webp (lossless-quality PNG first, encoded with cwebp).

Every photo is first warped into a canvas in the car's own space, so all teams line up with the shared body:
- side canvases: column = Y (along the car), row = Z (height); landmarks rear end, rear axle, front axle,
  nose tip (along) and ground, airbox top (height) are found in the photo and moved onto the body's own.
- the tyres, and the cockpit opening (the photo's driver and helmet show through it), are cut out and
  filled from the surrounding bodywork.
"""
import os
import sys

import bpy
import numpy as np

sys.path.append(os.path.dirname(os.path.abspath(__file__)))

U = 1 / 0.62  # the car's authoring scale (downforce build_f1car.py) -> real size
FRONT_Y, REAR_Y, GROUND = -1.34 * U, 0.89 * U, -0.03 * U
HIRES = "scripts/cars/liveries2023/hires2024"
TEAMS = {  # LanRace team id: (season, formula1.com file id), sides and front; front falls back to FRONT_FALLBACK
    "redbull": (2024, "redbullracing"), "mercedes": (2024, "mercedes"), "ferrari": (2024, "ferrari"),
    "mclaren": (2024, "mclaren"), "astonmartin": (2024, "astonmartin"), "alpine": (2024, "alpine"),
    "williams": (2024, "williams"), "alphatauri": (2024, "rb"), "alfaromeo": (2024, "kicksauber"),
    "haas": (2024, "haas"), "redbull-suzuka": (2025, "redbullracing"),
}
FRONT_FALLBACK = {"redbull-suzuka": (2024, "redbullracing")}  # no 2025 Red Bull front render on formula1.com
PX_PER_M = 800          # canvas resolution (the body's texture gives about 630 px/m)
TYRE_R_PHOTO = 0.36      # m (2024 cars: 720 mm tyres), for the tyre cut-out radius relative to the wheelbase
WHEELBASE_PHOTO = 3.6    # m (2024 cars)


# ---------------------------------------------------------------- image helpers (numpy, row 0 = bottom)

def load_pixels(path):
    img = bpy.data.images.load(os.path.abspath(path))
    w, h = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
    bpy.data.images.remove(img)
    return px


def segments(row):
    cols = np.where(row)[0]
    if not len(cols):
        return []
    cuts = np.where(np.diff(cols) > 1)[0]
    return list(zip(np.concatenate(([cols[0]], cols[cuts + 1])), np.concatenate((cols[cuts], [cols[-1]]))))


def find_landmarks(px, nose_right):
    """Photo landmarks in pixels: ground row, top row, rear and front wheel centres, rear end and nose tip
    columns. Tyres: the two widest opaque segments a little above the ground (the renders have a slight rake)."""
    alpha = px[:, :, 3] > 0.5
    rows = np.where(alpha.any(axis=1))[0]
    cols = np.where(alpha.any(axis=0))[0]
    lowest, top = rows.min(), rows.max()
    segs = []
    for probe in range(lowest + int(0.02 * px.shape[0]), lowest + int(0.12 * px.shape[0])):
        wide = [s for s in segments(alpha[probe]) if s[1] - s[0] > 0.03 * px.shape[1]]
        if len(wide) >= 2:
            segs = sorted(wide, key=lambda s: s[1] - s[0], reverse=True)[:2]
            break
    assert len(segs) == 2, "tyres not found"
    (a0, a1), (b0, b1) = sorted(segs)
    left, right = (a0 + a1) / 2, (b0 + b1) / 2
    rear, front = (left, right) if nose_right else (right, left)
    ground = sum(np.where(alpha[:, int(c)])[0].min() for c in (rear, front)) / 2
    first, last = cols.min(), cols.max()
    rear_end, nose = (first, last) if nose_right else (last, first)
    return dict(ground=ground, top=top, rear=rear, front=front, rear_end=rear_end, nose=nose)


def body_bounds():
    """The shared body's own landmarks (metres): nose tip and rear end (Y), top (Z)."""
    ys, zs = [], []
    for o in bpy.data.objects:
        if o.type == "MESH" and o.name.startswith("Body_"):
            mw = o.matrix_world
            for v in o.data.vertices:
                w = mw @ v.co
                ys.append(w.y)
                zs.append(w.z)
    covers = [o for o in bpy.data.objects if o.type == "MESH" and o.name.startswith("Cover_F")]
    track = max(abs((o.matrix_world @ v.co).x) for o in covers for v in o.data.vertices) if covers else 0.97
    return dict(nose=min(ys), rear_end=max(ys), top=max(zs), track=track)


def piecewise(x, xs, ys):
    """Linear interpolation through (xs, ys), extrapolating with the end segments' slopes."""
    order = np.argsort(xs)
    xs, ys = np.asarray(xs, float)[order], np.asarray(ys, float)[order]
    out = np.interp(x, xs, ys)
    lo, hi = x < xs[0], x > xs[-1]
    out[lo] = ys[0] + (x[lo] - xs[0]) * (ys[1] - ys[0]) / (xs[1] - xs[0])
    out[hi] = ys[-1] + (x[hi] - xs[-1]) * (ys[-1] - ys[-2]) / (xs[-1] - xs[-2])
    return out


def sample(px, cols, rows):
    """Bilinear sample of px at fractional (cols, rows) arrays; outside is transparent."""
    h, w = px.shape[:2]
    c0, r0 = np.floor(cols).astype(int), np.floor(rows).astype(int)
    fc, fr = (cols - c0)[..., None], (rows - r0)[..., None]
    out = np.zeros(cols.shape + (4,), np.float32)
    inside = (c0 >= 0) & (r0 >= 0) & (c0 < w - 1) & (r0 < h - 1)
    c, r = c0[inside], r0[inside]
    a, b = fc[inside], fr[inside]
    out[inside] = ((px[r, c] * (1 - a) + px[r, c + 1] * a) * (1 - b) + (px[r + 1, c] * (1 - a) + px[r + 1, c + 1] * a) * b)
    return out


class Canvas:
    """A side canvas: Y (along) and Z (height) in metres mapped to pixels."""

    def __init__(self, y0, y1, z0, z1):
        self.y0, self.y1, self.z0, self.z1 = y0, y1, z0, z1
        self.w = int(round((y1 - y0) * PX_PER_M))
        self.h = int(round((z1 - z0) * PX_PER_M))

    def grid(self):
        cols = np.arange(self.w) + 0.5
        rows = np.arange(self.h) + 0.5
        return self.y0 + cols / PX_PER_M, self.z0 + rows / PX_PER_M


def side_canvas(path, nose_right, body, canvas):
    """Warp a side photo into the canvas (RGBA float, row 0 = Z0)."""
    px = load_pixels(path)
    lm = find_landmarks(px, nose_right)
    ys, zs = canvas.grid()
    # Along: four landmarks per side onto the body's.
    col = piecewise(ys, [body["rear_end"], REAR_Y, FRONT_Y, body["nose"]],
                    [lm["rear_end"], lm["rear"], lm["front"], lm["nose"]])
    row = piecewise(zs, [GROUND, body["top"]], [lm["ground"], lm["top"]])
    cols, rows = np.meshgrid(col, row)
    return sample(px, cols, rows), lm


# Photo cut-outs: tyres (circles at the wheel centres) and the mirrors with their stalks (one box for all
# teams: formula1.com draws every livery on the same car each season), as fractions of the photo's wheelbase from
# the front wheel centre towards the rear (along) and of the wheelbase above the ground (up).
MIRROR_BOX = (0.36, 0.52, 0.17, 0.27)
DETAIL = 0.08            # local contrast that marks lettering when making the textless copy
LETTER_BG = 24           # canvas px: the blur that stands for the paint under the lettering
LETTER_OFF = 0.22        # a pixel this far (any channel) from that paint is part of a letter


def cutouts(px, lm, nose_right, mirrors=True):
    """Alpha mask (True = keep) without the tyres (and the mirrors)."""
    h, w = px.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    wb = abs(lm["front"] - lm["rear"])
    r = TYRE_R_PHOTO / WHEELBASE_PHOTO * wb
    hub = lm["ground"] + r
    keep = np.ones((h, w), bool)
    for c in (lm["rear"], lm["front"]):
        keep &= (xx - c) ** 2 + (yy - hub) ** 2 >= (r * 1.04) ** 2
    if not mirrors:
        return keep
    a0, a1, u0, u1 = MIRROR_BOX
    back = -1 if nose_right else 1  # towards the rear in photo columns
    c0, c1 = sorted((lm["front"] + back * a0 * wb, lm["front"] + back * a1 * wb))
    keep &= ~((xx >= c0) & (xx <= c1) & (yy >= lm["ground"] + u0 * wb) & (yy <= lm["ground"] + u1 * wb))
    return keep


def side_layers(path, nose_right, body, canvas):
    """Side canvases: 'body' (tyres and mirrors cut and filled), 'whole' (tyres kept, for the wheel covers),
    'flat' (body without lettering: flat colour regions for the top base)."""
    px = load_pixels(path)
    lm = find_landmarks(px, nose_right)
    ys, zs = canvas.grid()
    col = piecewise(ys, [body["rear_end"], REAR_Y, FRONT_Y, body["nose"]],
                    [lm["rear_end"], lm["rear"], lm["front"], lm["nose"]])
    row = piecewise(zs, [GROUND, body["top"]], [lm["ground"], lm["top"]])
    cols, rows = np.meshgrid(col, row)
    whole = sample(px, cols, rows)
    # The photo's tyres and mirrors cut out and filled smoothly from the livery round them (pull-push: no streaks):
    # the shared body's wheels don't sit exactly where the photo car's do, so the bodywork behind them shows from
    # most angles and must carry the paint on (bare carbon there read as tyre-shaped blank patches)
    holed = px.copy()
    holed[~cutouts(px, lm, nose_right), 3] = 0
    inside = box_blur(np.dstack([(px[:, :, 3] > 0.5).astype(np.float32)] * 4), 12)[:, :, 0] > 0.5  # the car's outline
    cut = pull_push_fill(holed)
    cut[:, :, 3] = np.where(inside | (px[:, :, 3] > 0.5), 1, 0)
    bodyl = sample(cut, cols, rows)
    bodyl[:, :, 3] = (bodyl[:, :, 3] > 0.5).astype(np.float32)
    flat = bodyl.copy()
    # lettering: fine detail (edges), and whole strokes: pixels far off the paint round them (a wide stroke's middle
    # has no edge, so the edge test alone left ORACLE's letters hollow and a move lifted only their outlines)
    detail = np.abs(bodyl - box_blur(bodyl, 2))[:, :, :3].mean(axis=2)
    off_paint = np.abs(bodyl - box_blur(bodyl, LETTER_BG))[:, :, :3].max(axis=2)
    strokes = (detail > DETAIL) | (off_paint > LETTER_OFF)
    lettering = box_blur(strokes.astype(np.float32)[:, :, None], 3)[:, :, 0] > 0.01
    flat[lettering, 3] = 0
    body_out = pull_push_fill(bodyl)
    body_out[:, :, 3] = 1
    return dict(body=body_out, whole=pull_push_fill(whole), flat=pull_push_fill(flat), landmarks=lm,
                lettering=lettering)


# The shared body's sidepods are taller than the photo car's, so a few logos would wrap over its shoulder
# (a curved band at about z 0.60 to 0.70 m). Each team's spec moves those onto the flat panels nearby
# ("move" ops); the flatness map below is drawn over the photos in the diagnostics to author them.
FLAT_NX = 0.82           # a side panel counts as flat where its normal is at least this sideways
FIT_STEP = 4             # the flatness map is sampled every FIT_STEP canvas pixels


def side_flatness(canvas):
    """|normal.x| of the body seen from the side, per FIT_STEP canvas pixels (0 where no body)."""
    import bmesh
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    bm = bmesh.new()
    for o in bpy.data.objects:
        if o.type == "MESH" and o.name.startswith("Body_"):
            tmp = bmesh.new()
            tmp.from_mesh(o.data)
            tmp.transform(o.matrix_world)
            m = bpy.data.meshes.new("tmp")
            tmp.to_mesh(m)
            bm.from_mesh(m)
            bpy.data.meshes.remove(m)
            tmp.free()
    tree = BVHTree.FromBMesh(bm)
    ys, zs = canvas.grid()
    ys, zs = ys[::FIT_STEP], zs[::FIT_STEP]
    out = np.zeros((len(zs), len(ys)), np.float32)
    d = Vector((1, 0, 0))
    for i, z in enumerate(zs):
        for j, y in enumerate(ys):
            hit = tree.ray_cast(Vector((-3.0, y, z)), d, 6.0)
            if hit[0] is not None:
                out[i, j] = abs(hit[1].x)
    bm.free()
    return out


def apply_moves(layer, moves, canvas, side):
    """Move logos in boxes (Y0, Y1, Z0, Z1 metres) by dz, by (dy, dz), or by (dy, dz, scale) about the box's centre
    (shift None drops the box's lettering; list drops before the moves that would carry it):
    the lettering is lifted from the photo, its old place filled from the textless copy, and laid down (scaled) at the
    new place. Scale fits a word onto the shared body's flat panel where the photo car's was longer."""
    body, flat, lettering = layer["body"], layer["flat"], layer["lettering"]
    out = body.copy()
    H, W = body.shape[:2]
    for op in moves:
        _, sides, (Y0, Y1, Z0, Z1), shift = op[:4]
        if side not in sides:
            continue
        C0, C1 = int((Y0 - canvas.y0) * PX_PER_M), int((Y1 - canvas.y0) * PX_PER_M)
        R0, R1 = int((Z0 - canvas.z0) * PX_PER_M), int((Z1 - canvas.z0) * PX_PER_M)
        if len(op) > 4:  # colour key: only paint of that colour in the box moves (one of two touching words; also
            # lettering an earlier move laid down, which the lettering mask does not know)
            rgb, tol = np.array(hex_rgb(op[4][0])), op[4][1]
            keyed = np.linalg.norm(out[R0:R1, C0:C1, :3] - rgb, axis=2) < tol
            patch = out[R0:R1, C0:C1].copy()
            patch[:, :, 3:4] = box_blur(keyed.astype(np.float32)[:, :, None], 1)[:, :, :1]
            # the old place, the letters' soft edges too, back to the text-free copy; where that is well brighter than
            # the box's plain paint (filled in grey from a white word alongside), the plain paint's median instead
            wide = box_blur(np.pad(keyed, 4).astype(np.float32)[:, :, None], 4)[4:-4, 4:-4, 0] > 0.01
            a0 = box_blur(wide.astype(np.float32)[:, :, None], 2)[:, :, :1]
            median = np.median(out[R0:R1, C0:C1][~wide & ~lettering[R0:R1, C0:C1]], axis=0)
            fill = flat[R0:R1, C0:C1].copy()
            fill[fill[:, :, :3].mean(axis=2) > median[:3].mean() + 0.06] = median
            out[R0:R1, C0:C1] = out[R0:R1, C0:C1] * (1 - a0) + fill * a0
            dy, dz, k = (*shift, 1.0)[:3]
            lay_patch(out, patch, R0, R1, C0, C1, dy, dz, k)
            continue
        if shift is None:  # drop: lettering the photo cut off (under a tyre) goes, and no later move carries it
            lettering[R0:R1, C0:C1] = False
            out[R0:R1, C0:C1] = flat[R0:R1, C0:C1]
            continue
        dy, dz, k = (*shift, 1.0)[:3] if isinstance(shift, tuple) else (0.0, shift, 1.0)
        mask = lettering[R0:R1, C0:C1].astype(np.float32)[:, :, None]
        patch = body[R0:R1, C0:C1].copy()
        patch[:, :, 3:4] = box_blur(mask, 1)[:, :, :1]  # the letters' coverage
        lettering[R0:R1, C0:C1] = False  # lifted: a later box overlapping this one does not lay them twice
        # the whole box back to the paint under the lettering (feathered at its edges): no ghost of the old place
        edge = np.ones((R1 - R0, C1 - C0, 1), np.float32)
        edge = box_blur(np.pad(edge, ((8, 8), (8, 8), (0, 0)))[:, :, :], 6)[8:-8, 8:-8]
        out[R0:R1, C0:C1] = out[R0:R1, C0:C1] * (1 - edge) + flat[R0:R1, C0:C1] * edge
        lay_patch(out, patch, R0, R1, C0, C1, dy, dz, k)
    layer["body"] = out


def lay_patch(out, patch, R0, R1, C0, C1, dy, dz, k):
    """Lay a lifted patch (alpha: its letters' coverage) down with its box's centre moved by (dy, dz), its size times k."""
    H, W = out.shape[:2]
    cr, cc = (R0 + R1) / 2 + dz * PX_PER_M, (C0 + C1) / 2 + dy * PX_PER_M
    hr, hc = (R1 - R0) * k / 2, (C1 - C0) * k / 2
    r0, r1, c0, c1 = max(0, int(cr - hr)), min(H, int(cr + hr)), max(0, int(cc - hc)), min(W, int(cc + hc))
    rr, cc_ = np.meshgrid(np.arange(r0, r1), np.arange(c0, c1), indexing="ij")
    laid = sample(patch, (cc_ - (cc - hc)) / k, (rr - (cr - hr)) / k)
    a = laid[:, :, 3:4]
    out[r0:r1, c0:c1, :3] = out[r0:r1, c0:c1, :3] * (1 - a) + laid[:, :, :3] * a


def pull_push_fill(px):
    """Fill transparent pixels from the surrounding opaque ones (premultiplied image pyramid), then smooth
    only the filled area; the image's own pixels stay sharp."""
    known = px[:, :, 3:4] > 0.5
    filled = _pull_push(px)
    return np.where(known, filled, box_blur(filled, 6))


def _pull_push(px):
    levels = [px.copy()]
    while min(levels[-1].shape[:2]) > 1:
        p = levels[-1]
        h, w = (p.shape[0] // 2) * 2, (p.shape[1] // 2) * 2
        p = p[:h, :w]
        pre = p.copy()
        pre[:, :, :3] *= pre[:, :, 3:4]
        down = (pre[0::2, 0::2] + pre[1::2, 0::2] + pre[0::2, 1::2] + pre[1::2, 1::2]) / 4
        a = down[:, :, 3:4]
        out = down.copy()
        out[:, :, :3] = np.where(a > 1e-6, down[:, :, :3] / np.maximum(a, 1e-6), 0)
        out[:, :, 3:4] = np.minimum(a * 4, 1)
        levels.append(out)
    top = levels[-1]
    valid = top[:, :, 3] > 1e-6
    top[~valid, :3] = top[valid, :3].mean(axis=0) if valid.any() else 0.5
    top[:, :, 3] = 1
    for k in range(len(levels) - 2, -1, -1):
        fine, coarse = levels[k], levels[k + 1]
        # repeated then box-blurred (about bilinear): a plain repeat leaves the coarse levels as blocks in the hole
        up = box_blur(np.repeat(np.repeat(coarse, 2, axis=0), 2, axis=1), 1)
        up = np.pad(up, ((0, fine.shape[0] - up.shape[0]), (0, fine.shape[1] - up.shape[1]), (0, 0)), mode="edge")
        a = fine[:, :, 3:4]
        fine[:, :, :3] = fine[:, :, :3] * a + up[:, :, :3] * (1 - a)
        fine[:, :, 3] = 1
    return levels[0]


def box_blur(px, r):
    out = px.copy()
    for axis in (0, 1):
        c = np.cumsum(np.pad(out, [(r + 1, r) if a == axis else (0, 0) for a in range(out.ndim)], mode="edge"), axis=axis)
        n = out.shape[axis]
        out = (np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=axis) - np.take(c, np.arange(0, n), axis=axis)) / (2 * r + 1)
    return out


def front_layer(path, body, canvas_x, canvas_z):
    """Front render warped into a front canvas: column = X (car's left to right as seen from the front),
    row = Z. Landmarks: the tyres' outer edges onto the wheel covers' outer faces, ground and top."""
    px = load_pixels(path)
    alpha = px[:, :, 3] > 0.5
    rows = np.where(alpha.any(axis=1))[0]
    cols = np.where(alpha.any(axis=0))[0]
    ground, top = rows.min(), rows.max()
    left, right = cols.min(), cols.max()
    xs = canvas_x[0] + (np.arange(canvas_x[2]) + 0.5) / PX_PER_M
    zs = canvas_z[0] + (np.arange(canvas_z[2]) + 0.5) / PX_PER_M
    # Seen from the front, the car's right side (-X) is on the image's left.
    col = piecewise(xs, [-body["track"], body["track"]], [left, right])
    row = piecewise(zs, [GROUND, body["top"]], [ground, top])
    c, r = np.meshgrid(col, row)
    out = sample(px, c, r)
    out[:, :, 3] = (out[:, :, 3] > 0.5).astype(np.float32)
    return pull_push_fill(out)


def to_image(name, px):
    """Float Blender image from sRGB pixels (float images are linear: convert, or blacks bake grey)."""
    h, w = px.shape[:2]
    lin = px.astype(np.float32).copy()
    c = lin[:, :, :3]
    lin[:, :, :3] = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    img = bpy.data.images.new(name, w, h, alpha=True, float_buffer=True)
    img.pixels.foreach_set(lin.ravel())
    img.update()
    return img


def save_png(px, path):
    h, w = px.shape[:2]
    img = bpy.data.images.new("out", w, h, alpha=True, float_buffer=False)
    img.pixels.foreach_set(np.clip(px, 0, 1).astype(np.float32).ravel())
    img.filepath_raw = os.path.abspath(path)
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def silhouette(canvas, path):
    """Diagnostics: the body's side silhouette rendered into the canvas frame."""
    scene = bpy.context.scene
    cam = bpy.data.objects.new("diagcam", bpy.data.cameras.new("diagcam"))
    scene.collection.objects.link(cam)
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = canvas.y1 - canvas.y0
    # Look along -X (from the car's right) with image right = +Y... the canvas's columns run with +Y.
    cam.location = (5, (canvas.y0 + canvas.y1) / 2, (canvas.z0 + canvas.z1) / 2)
    cam.rotation_euler = (np.pi / 2, 0, np.pi / 2)
    scene.camera = cam
    scene.render.resolution_x, scene.render.resolution_y = canvas.w, canvas.h
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "FLAT"
    scene.display.shading.color_type = "SINGLE"
    scene.display.shading.single_color = (0, 0, 0)
    scene.render.film_transparent = True
    scene.render.filepath = os.path.abspath(path)
    bpy.ops.render.render(write_still=True)


# ---------------------------------------------------------------- top view: authored overlays

# Per team, drawn over the top-facing surfaces in plan view (X across, Y along; metres, body frame:
# nose at Y -3.33, rear wing at +2.25, +X the car's left). Ops:
#   ("base", "#rrggbb")                          the whole top in one colour (else the side's colours extended)
#   ("poly", "#rrggbb", [(x, y), ...], mirror)   a filled shape (mirror: also at -x)
#   ("logo", "File_name", "#rrggbb" or None, (x, y), width_m, rotation_deg, mirror[, lean])
#       a logo PNG from assets-src/logos/png, recoloured when a colour is given, its top towards the nose.
from livery_specs import SPECS  # noqa: E402

LIVERY_SPECS = {team: SPECS.get(team, []) for team in TEAMS}
LOGOS = "scripts/cars/logos/png"
CARBON = (0.035, 0.036, 0.04)


def hex_rgb(h):
    return tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))


def poly_mask(xs, ys, pts, ss=2):
    """Anti-aliased coverage of a polygon over the grid (even-odd rule, ss x ss supersampling)."""
    cov = np.zeros((len(ys), len(xs)), np.float32)
    step_x = (xs[1] - xs[0]) if len(xs) > 1 else 1
    step_y = (ys[1] - ys[0]) if len(ys) > 1 else 1
    px_ = np.array([p[0] for p in pts]); py_ = np.array([p[1] for p in pts])
    for i in range(ss):
        for j in range(ss):
            gx, gy = np.meshgrid(xs + (i + 0.5) / ss * step_x - step_x / 2, ys + (j + 0.5) / ss * step_y - step_y / 2)
            inside = np.zeros(gx.shape, bool)
            n = len(pts)
            for k in range(n):
                x1, y1, x2, y2 = px_[k], py_[k], px_[(k + 1) % n], py_[(k + 1) % n]
                if y1 == y2:
                    continue
                cross = ((y1 > gy) != (y2 > gy)) & (gx < (x2 - x1) * (gy - y1) / (y2 - y1) + x1)
                inside ^= cross
            cov += inside
    return cov / (ss * ss)


def over(dst, rgb, alpha):
    a = alpha[..., None]
    dst[:, :, :3] = dst[:, :, :3] * (1 - a) + np.asarray(rgb)[None, None, :3] * a if np.ndim(rgb) == 1 else dst[:, :, :3] * (1 - a) + rgb * a
    dst[:, :, 3] = dst[:, :, 3] * (1 - alpha) + alpha


def logo_layer(name, colour, centre, width, rot_deg, xs, ys, lean=False):
    """A logo placed in plan view: returns (rgb, alpha) over the grid. Its top points to the nose (-Y)."""
    px = load_pixels(f"{LOGOS}/{name}.png")
    h, w = px.shape[:2]
    height = width * h / w
    th = np.radians(rot_deg)
    gx, gy = np.meshgrid(xs, ys)
    dx, dy = gx - centre[0], gy - centre[1]
    # Logo frame: u across the logo (left to right as read from above, nose up), v up the logo (towards -Y).
    u = dx * np.cos(th) + dy * np.sin(th)
    v = dx * np.sin(th) - dy * np.cos(th)
    # Read from above with the nose at the top of the picture, the car's +X is on the reader's left.
    cols = (-u / width + 0.5) * w
    rows = (v / height + 0.5) * h  # (load_pixels: row 0 is the image's bottom)
    if lean:  # on a surface leaning back (a rear wing's flap), "up" as read from behind runs to the rear: flipped
        rows = h - rows
    lay = sample(px, cols, rows)
    rgb = lay[:, :, :3] if colour is None else np.broadcast_to(np.array(hex_rgb(colour), np.float32), lay[:, :, :3].shape)
    return rgb, lay[:, :, 3]


def top_overlay(team, grid, low=False):
    """The top design: the team's base colour everywhere (when given), then shapes and logos. low: without the
    leaning (rear-wing flap) logos, for every surface but the flap."""
    xs, ys = grid
    out = np.zeros((len(ys), len(xs), 4), np.float32)
    for op in LIVERY_SPECS[team]:
        if op[0] in ("move", "halo"):
            continue
        if op[0] == "base":
            out[:, :, :3] = hex_rgb(op[1])
            out[:, :, 3] = 1
        elif op[0] == "poly":
            _, colour, pts, mirror = op
            for sign in ((1, -1) if mirror else (1,)):
                over(out, hex_rgb(colour), poly_mask(xs, ys, [(sign * x, y) for x, y in pts]))
        elif op[0] == "logo":
            _, name, colour, (cx, cy), width, rot, mirror, *more = op
            lean = bool(more and more[0])
            if low and lean:
                continue
            for sign in ((1, -1) if mirror else (1,)):
                rgb, a = logo_layer(name, colour, (sign * cx, cy), width, rot, xs, ys, lean)
                over(out, rgb, a)
    return out


# ---------------------------------------------------------------- the painting shader

def node(nt, kind, **attrs):
    n = nt.nodes.new(kind)
    for k, v in attrs.items():
        setattr(n, k, v)
    n.name = "paint_" + n.name
    return n


def fmath(nt, op, a, b=None, clamp=False):
    n = node(nt, "ShaderNodeMath", operation=op, use_clamp=clamp)
    for i, x in enumerate((a, b)):
        if x is None:
            continue
        if isinstance(x, (int, float)):
            n.inputs[i].default_value = x
        else:
            nt.links.new(x, n.inputs[i])
    return n.outputs[0]


def vscale(nt, v, f):
    n = node(nt, "ShaderNodeVectorMath", operation="SCALE")
    nt.links.new(v, n.inputs[0])
    nt.links.new(f, n.inputs["Scale"]) if not isinstance(f, (int, float)) else setattr(n.inputs["Scale"], "default_value", f)
    return n.outputs[0]


def vadd(nt, a, b):
    n = node(nt, "ShaderNodeVectorMath", operation="ADD")
    nt.links.new(a, n.inputs[0])
    nt.links.new(b, n.inputs[1])
    return n.outputs[0]


def mixc(nt, factor, a, b):
    m = node(nt, "ShaderNodeMix", data_type="RGBA")
    nt.links.new(factor, m.inputs["Factor"])
    nt.links.new(a, m.inputs[6])
    nt.links.new(b, m.inputs[7])
    return m.outputs[2]



# The halo seen from above: |x| below, y between, z above (metres); only its tubes are that high there.
HALO_BOX = (0.34, -1.42, -0.30, 0.80)


def painting_material(mat, imgs, frames, halo_rgb):
    """Emission shader: every surface takes the view it faces (side, top, front), so nothing is stretched.
    imgs: Blender images; frames: (a0, a1, b0, b1) world ranges of each canvas's two axes."""
    nt = mat.node_tree
    for n in [n for n in nt.nodes if n.name.startswith("paint_")]:
        nt.nodes.remove(n)
    geo = node(nt, "ShaderNodeNewGeometry")
    pos = node(nt, "ShaderNodeSeparateXYZ")
    nt.links.new(geo.outputs["Position"], pos.inputs[0])
    nrm = node(nt, "ShaderNodeSeparateXYZ")
    nt.links.new(geo.outputs["Normal"], nrm.inputs[0])
    P = {"X": pos.outputs["X"], "Y": pos.outputs["Y"], "Z": pos.outputs["Z"]}

    def tex(key, axes):
        (ax, ay) = axes
        a0, a1, b0, b1 = frames[key]
        uv = node(nt, "ShaderNodeCombineXYZ")
        nt.links.new(fmath(nt, "MULTIPLY", fmath(nt, "SUBTRACT", P[ax], a0), 1 / (a1 - a0)), uv.inputs["X"])
        nt.links.new(fmath(nt, "MULTIPLY", fmath(nt, "SUBTRACT", P[ay], b0), 1 / (b1 - b0)), uv.inputs["Y"])
        t = node(nt, "ShaderNodeTexImage", image=imgs[key], extension="EXTEND", interpolation="Cubic")
        nt.links.new(uv.outputs[0], t.inputs["Vector"])
        return t

    tex_r, tex_l = tex("body_r", "YZ"), tex("body_l", "YZ")
    side_r, side_l = tex_r.outputs["Color"], tex_l.outputs["Color"]
    whole_r, whole_l = tex("whole_r", "YZ").outputs["Color"], tex("whole_l", "YZ").outputs["Color"]
    flat_r, flat_l = tex("flat_r", "YZ").outputs["Color"], tex("flat_l", "YZ").outputs["Color"]
    front = tex("front", "XZ").outputs["Color"]
    top_t, low_t = tex("top", "XY"), tex("top_low", "XY")
    on_left = fmath(nt, "GREATER_THAN", P["X"], 0)
    flat = mixc(nt, on_left, flat_r, flat_l)
    # the rear wing's flap (its own mesh, pass index 1) carries the leaning logos; every other surface the design
    # without them: under the flap in plan view lie the main plane's trailing edge and the beam wing, where a flap
    # logo showed again cut or reversed
    on_flap = fmath(nt, "GREATER_THAN", node(nt, "ShaderNodeObjectInfo").outputs["Object Index"], 0.5)
    top_low = mixc(nt, low_t.outputs["Alpha"], flat, low_t.outputs["Color"])
    top = mixc(nt, on_flap, top_low, mixc(nt, top_t.outputs["Alpha"], flat, top_t.outputs["Color"]))
    carbon = node(nt, "ShaderNodeRGB")
    carbon.outputs[0].default_value = (*[c ** 2.2 for c in CARBON], 1)

    def w(component, sign):
        return fmath(nt, "POWER", fmath(nt, "MAXIMUM", fmath(nt, "MULTIPLY", nrm.outputs[component], sign), 0), BLEND_POWER)

    # Sideways surfaces: those facing out take their own side's photo; those facing in (the inner faces of
    # endplates and wheel fairings) take their side's text-free colours, or the other side's lettering
    # would show mirrored.
    own_side = mixc(nt, on_left, side_r, side_l)
    facing_out = fmath(nt, "POWER", fmath(nt, "MAXIMUM", fmath(nt, "MULTIPLY", nrm.outputs["X"],
                       fmath(nt, "SUBTRACT", fmath(nt, "MULTIPLY", on_left, 2), 1)), 0), BLEND_POWER)
    facing_in = fmath(nt, "SUBTRACT", fmath(nt, "ADD", w("X", 1), w("X", -1)), facing_out)
    # The halo is one colour (it sits above whatever the plan view paints under it).
    halo_c = node(nt, "ShaderNodeRGB")
    halo_c.outputs[0].default_value = (*[c ** 2.2 for c in halo_rgb], 1)
    in_halo = fmath(nt, "MULTIPLY", fmath(nt, "MULTIPLY",
                    fmath(nt, "LESS_THAN", fmath(nt, "ABSOLUTE", P["X"]), HALO_BOX[0]),
                    fmath(nt, "MULTIPLY", fmath(nt, "GREATER_THAN", P["Y"], HALO_BOX[1]), fmath(nt, "LESS_THAN", P["Y"], HALO_BOX[2]))),
                    fmath(nt, "GREATER_THAN", P["Z"], HALO_BOX[3]))
    top = mixc(nt, fmath(nt, "MULTIPLY", in_halo, 1.0 if halo_rgb is not None else 0.0), top, halo_c.outputs[0])
    # Rear-facing surfaces follow the top design (a rear wing's back matches its top).
    parts = [(facing_out, own_side), (facing_in, flat), (w("Z", 1), top), (w("Y", -1), front),
             (w("Y", 1), top), (w("Z", -1), carbon.outputs[0])]
    total, acc = None, None
    for weight, colour in parts:
        term = vscale(nt, colour, weight)
        acc = term if acc is None else vadd(nt, acc, term)
        total = weight if total is None else fmath(nt, "ADD", total, weight)
    colour = vscale(nt, acc, fmath(nt, "DIVIDE", 1.0, fmath(nt, "MAXIMUM", total, 1e-4)))
    # The halo in one colour on every face: the front render's airbox lines up behind its tubes otherwise.
    colour = mixc(nt, fmath(nt, "MULTIPLY", in_halo, 1.0 if halo_rgb is not None else 0.0), colour, halo_c.outputs[0])
    # Wheel covers (outside the wheels' inner faces) show their side's rims from the photo.
    outer = fmath(nt, "GREATER_THAN", fmath(nt, "ABSOLUTE", P["X"]), OUTER_X)
    colour = mixc(nt, outer, colour, mixc(nt, on_left, whole_r, whole_l))
    emit = node(nt, "ShaderNodeEmission")
    nt.links.new(colour, emit.inputs["Color"])
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    nt.links.new(emit.outputs[0], out.inputs["Surface"])


BLEND_POWER = 14         # how sharply a surface switches between views as it turns (side text on a slanted
                         # panel stretches; the top design takes over before that shows)
OUTER_X = 0.82           # beyond this |x| a surface is a wheel cover
FLAP_MESH = "DRS_FlapMesh"  # the rear wing's top flap: the only surface the leaning (lean) logos are painted on


def save_webps(image, out_dir, team, tmp):
    """Save the bake as a 16-bit PNG, then each size as WebP with cwebp (Lanczos-style downscale, sharp
    lettering): q 95 at 4096, q 92 at 2048 and 1024. A copy of a baked image comes out blank, so the baked
    image itself is saved."""
    import subprocess
    png = os.path.join(tmp, f"{team}_bake.png")
    image.filepath_raw = os.path.abspath(png)
    image.file_format = "PNG"
    image.save()
    for px_, q in ((4096, 95), (2048, 92), (1024, 92)):
        out = os.path.abspath(f"{out_dir}/{team}_{px_}.webp")
        resize = [] if px_ == image.size[0] else ["-resize", str(px_), str(px_)]
        subprocess.run(["cwebp", "-quiet", "-q", str(q), "-m", "6", "-sharp_yuv", *resize, png, "-o", out], check=True)


def main():
    args = sys.argv[sys.argv.index("--") + 1:]
    assets_dir = args.pop(0)
    diag = None
    if "--diag" in args:
        i = args.index("--diag")
        diag = args[i + 1]
        del args[i:i + 2]
    teams = args or list(TEAMS)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=f"{assets_dir}/f1car.glb")
    body = body_bounds()
    canvas = Canvas(body["nose"] - 0.05, body["rear_end"] + 0.05, GROUND - 0.02, body["top"] + 0.05)
    fx = (-body["track"] - 0.05, body["track"] + 0.05)
    front_x = (fx[0], fx[1], int(round((fx[1] - fx[0]) * PX_PER_M)))
    front_z = (canvas.z0, canvas.z1, canvas.h)
    top_x = np.linspace(fx[0], fx[1], front_x[2])
    top_y = np.linspace(canvas.y0, canvas.y1, canvas.w)
    frames = {k: (canvas.y0, canvas.y1, canvas.z0, canvas.z1) for k in ("body_r", "body_l", "whole_r", "whole_l", "flat_r", "flat_l")}
    frames["front"] = (fx[0], fx[1], canvas.z0, canvas.z1)
    frames["top"] = frames["top_low"] = (fx[0], fx[1], canvas.y0, canvas.y1)
    print("BODY", {k: round(v, 3) for k, v in body.items()}, "canvas", canvas.w, canvas.h)

    targets = [o for o in bpy.data.objects if o.type == "MESH" and any(s.material and s.material.name == "Livery_Primary" for s in o.material_slots)]
    for o in targets:
        o.pass_index = 1 if o.name.startswith(FLAP_MESH) else 0
    assert any(o.pass_index for o in targets), f"no {FLAP_MESH} among the painted meshes"
    mat = bpy.data.materials["Livery_Primary"]
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 1
    scene.cycles.device = "CPU"
    scene.render.bake.use_selected_to_active = False
    scene.render.bake.margin = 8
    os.makedirs(f"{assets_dir}/liveries", exist_ok=True)
    flat_nx = side_flatness(canvas)
    if diag:
        os.makedirs(diag, exist_ok=True)
        f = np.repeat(np.repeat(flat_nx, FIT_STEP, 0), FIT_STEP, 1)[:canvas.h, :canvas.w]
        save_png(np.dstack([f, f, f, np.ones_like(f)]), f"{diag}/flatness.png")
    for team in teams:
        yr, fid = TEAMS[team]
        r = side_layers(f"{HIRES}/{yr}{fid}carright.png", True, body, canvas)
        lft = side_layers(f"{HIRES}/{yr}{fid}carleft.png", False, body, canvas)
        moves = [op for op in LIVERY_SPECS[team] if op[0] == "move"]
        apply_moves(r, moves, canvas, "r")
        apply_moves(lft, moves, canvas, "l")
        fyr, ffid = FRONT_FALLBACK.get(team, (yr, fid))
        fr = front_layer(f"{HIRES}/{fyr}{ffid}carfront.png", body, front_x, front_z)
        top = top_overlay(team, (top_x, top_y))
        top_low = top_overlay(team, (top_x, top_y), low=True)
        layers = {"body_r": r["body"], "body_l": lft["body"], "whole_r": r["whole"], "whole_l": lft["whole"],
                  "flat_r": r["flat"], "flat_l": lft["flat"], "front": fr, "top": top, "top_low": top_low}
        imgs = {k: to_image(f"{team}_{k}", v) for k, v in layers.items()}
        if diag:
            os.makedirs(diag, exist_ok=True)
            for k in ("body_r", "body_l", "flat_r", "front", "top"):
                save_png(layers[k], f"{diag}/{team}_{k}.png")
            # Authoring aid: the body's curved bands (green) over each side's photo.
            curved = np.repeat(np.repeat((flat_nx > 0.03) & (flat_nx < FLAT_NX), FIT_STEP, 0), FIT_STEP, 1)[:canvas.h, :canvas.w]
            for nm, lay in (("r", r), ("l", lft)):
                o = lay["body"].copy()
                o[curved, :3] = o[curved, :3] * 0.4 + np.array([0, 1, 0.25]) * 0.6
                save_png(o, f"{diag}/{team}_curved_{nm}.png")
        halo = next((op[1] for op in LIVERY_SPECS[team] if op[0] == "halo"), None)
        painting_material(mat, imgs, frames, hex_rgb(halo) if halo else (0, 0, 0))
        target = bpy.data.images.new(f"paint_{team}", BAKE_PX, BAKE_PX, alpha=False)
        bake_node = node(mat.node_tree, "ShaderNodeTexImage", image=target)
        mat.node_tree.nodes.active = bake_node
        bpy.ops.object.select_all(action="DESELECT")
        for o in targets:
            o.select_set(True)
        bpy.context.view_layer.objects.active = targets[0]
        bpy.ops.object.bake(type="EMIT")
        save_webps(target, f"{assets_dir}/liveries", team, diag or bpy.app.tempdir)
        for img in list(imgs.values()) + [target]:
            bpy.data.images.remove(img)
        print("PAINTED", team)


BAKE_PX = 4096


if __name__ == "__main__":
    main()

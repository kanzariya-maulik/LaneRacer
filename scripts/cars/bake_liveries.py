"""
Bake each LanRace team's livery from its own car model (public/models/cars/<team>.glb) onto the shared car body's UVs
(public/models/f1car.glb: Redgrund's McLaren MCL60, CC-BY-4.0, as rebuilt by the downforce-web project), as
downforce-web's tools/blender/bake_liveries.py does, with the gaps filled.

    Blender -b -P scripts/cars/bake_liveries.py -- <f1car.glb> <lanrace_cars_dir> <out_dir> [teams...]

Writes <out_dir>/<team>_4096.webp, _2048.webp and _1024.webp. Each team car is lined up with the shared body by its
wheel nodes (same axles, track and hub height), then its base colour is baked onto every Livery_Primary surface (body,
DRS flap, wheel covers) with Cycles "selected to active".

Gaps: the team models' own colour maps are pure black (0, 0, 0) wherever their build's bake missed, whole panels among
them (sidepod and engine cover tops), and some rays miss the team car. Both are marked while baking (HOLE in the source
map, MISS as the target's fill; sampled nearest so they never blend), then filled: from the paint around them within a
few texels, else with the team's main body colour (carbon on the floor and undersides). Outside the islands the image
is bled from them (a push-pull fill), so no mip level shows a seam.
"""
import json
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from livery_coverage import texel_maps, panels  # noqa: E402

# The shared car at real size (Blender: front = -Y, left = +X, Z up), downforce-web build_f1car.py's constants x 1/0.62
U = 1 / 0.62
FRONT_Y, REAR_Y, TRACK_HALF, GROUND = -1.34 * U, 0.89 * U, 0.5 * U, -0.03 * U
HUB_Z = GROUND + 0.36
# Baked at 4096: the team maps are 2048 px on their own UVs; sampling them twice as fine keeps their detail through the
# remap onto the shared body (shipped 4096 for the near car on High/Ultra, 2048 on Medium, 1024 for the far LOD and Low)
PX = 4096
SIZES = (4096, 2048, 1024)
# Rays start this far outside the shared body and reach this far in (the team cars' sidepods and engine covers differ
# from the McLaren's by up to ~0.2 m)
CAGE_EXTRUSION = 0.2
MAX_RAY = 0.5
TEAMS = ["redbull", "mercedes", "ferrari", "mclaren", "astonmartin", "alpine", "williams", "alphatauri", "alfaromeo", "haas", "redbull-suzuka"]
HOLE = (1.0, 0.0, 1.0)  # the source map's pure black, while baking
MISS = (0.0, 1.0, 0.0)  # no ray hit the team car
SOURCE_BLACK = 3 / 255  # every channel under this in a team map: its own bake's miss, not paint (carbon is ~0.02-0.06)
FILL_TEXELS = 12        # gaps this close to paint take the paint around them (4096 px)
CARBON = (0.025, 0.025, 0.028)
CARBON_Z = 0.15         # m: the floor, plank and front wing's lower planes stay carbon


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def align_matrix(objs):
    """LanRace (X forward, Y left, ground z = 0) to the shared car, from the wheel nodes."""
    w = {o.name: o.matrix_world.translation for o in objs if o.name.startswith("wheel_") and o.name != "wheel_pos"}
    xf = (w["wheel_FL"].x + w["wheel_FR"].x) / 2
    xr = (w["wheel_RL"].x + w["wheel_RR"].x) / 2
    half = sum(abs(w[n].y) for n in ("wheel_FL", "wheel_FR", "wheel_RL", "wheel_RR")) / 4
    hub = sum(w[n].z for n in ("wheel_FL", "wheel_FR", "wheel_RL", "wheel_RR")) / 4
    sy = (REAR_Y - FRONT_Y) / (xf - xr)
    sx = TRACK_HALF / half
    sz = (HUB_Z - GROUND) / hub
    return Matrix(((0, sx, 0, 0), (-sy, 0, 0, FRONT_Y + xf * sy), (0, 0, sz, GROUND), (0, 0, 0, 1)))


def setup_cycles():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 1
    scene.cycles.device = "CPU"
    bake = scene.render.bake
    bake.use_selected_to_active = True
    bake.cage_extrusion = CAGE_EXTRUSION
    bake.max_ray_distance = MAX_RAY
    bake.margin = 0  # the islands are bled afterwards (fill_gaps), from filled paint, not from the markers
    bake.use_pass_direct = False
    bake.use_pass_indirect = False
    bake.use_pass_color = True


def mark_source_holes(source):
    """The team map's pure black becomes HOLE, sampled nearest (no blend into the paint around it)."""
    for slot in source.material_slots:
        for n in slot.material.node_tree.nodes:
            if n.type == "TEX_IMAGE" and any(l.to_socket.name == "Base Color" for l in n.outputs[0].links):
                img = n.image
                a = np.empty(len(img.pixels), np.float32)
                img.pixels.foreach_get(a)
                a = a.reshape(-1, 4)
                a[(a[:, :3] < SOURCE_BLACK).all(1), :3] = HOLE
                img.pixels.foreach_set(a.ravel())
                n.interpolation = "Closest"


def bake_team(path, targets):
    objs = import_glb(path)
    m = align_matrix(objs)
    source = next(o for o in objs if o.name == "lod_near")
    world = m @ source.matrix_world
    for o in objs:
        if o is not source:
            bpy.data.objects.remove(o, do_unlink=True)
    source.parent = None
    source.matrix_world = world
    mark_source_holes(source)
    bpy.context.view_layer.update()
    for target in targets:
        bpy.ops.object.select_all(action="DESELECT")
        source.select_set(True)
        target.select_set(True)
        bpy.context.view_layer.objects.active = target
        bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, use_clear=False)
    bpy.data.objects.remove(source, do_unlink=True)


def main_colour(rgb, where):
    """The most common colour (16 levels a channel) among these texels: the team's body colour."""
    q = (rgb[where] * 15.999).astype(np.int32)
    key = q[:, 0] * 256 + q[:, 1] * 16 + q[:, 2]
    k = np.bincount(key).argmax()
    return rgb[where][key == k].mean(0)


def pull_fill(rgb, valid):
    """Every non-valid texel from the valid ones around it (push-pull: averaged down a pyramid, filled back up)."""
    cs, ws = [rgb * valid[..., None]], [valid.astype(np.float32)]
    while cs[-1].shape[0] > 1:
        n = cs[-1].shape[0] // 2
        cs.append(cs[-1].reshape(n, 2, n, 2, 3).sum((1, 3)))
        ws.append(ws[-1].reshape(n, 2, n, 2).sum((1, 3)))
    out = cs[-1] / np.maximum(ws[-1], 1e-6)[..., None]
    for c, w in zip(reversed(cs[:-1]), reversed(ws[:-1])):
        up = np.repeat(np.repeat(out, 2, 0), 2, 1)
        out = np.where(w[..., None] > 0, c / np.maximum(w, 1e-6)[..., None], up)
    return out


def fill_gaps(rgb, cover, z, nz):
    """HOLE and MISS texels inside the islands: from the paint around them, else the body colour or carbon; then the
    space between islands bled from them. Returns the filled image and the share of island texels that were gaps."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]  # the markers come back colour-managed (1 reads ~0.94): loose tests
    hole = (g < 0.08) & (b - g > 0.25) & (r > 0.2)  # HOLE, and its blends with paint at the edges (no livery is this purple)
    miss = (g > 0.7) & (r < 0.1) & (b < 0.1)
    gap = cover & (hole | miss)
    share = gap[cover].mean()
    valid = cover & ~gap
    for _ in range(FILL_TEXELS):  # grow the paint into the gaps, a texel a step (4 neighbours)
        acc, cnt = np.zeros_like(rgb), np.zeros(valid.shape, np.float32)
        for ax, sh in ((0, 1), (0, -1), (1, 1), (1, -1)):
            v = np.roll(valid, sh, ax)
            acc += np.roll(rgb, sh, ax) * v[..., None]
            cnt += v
        grow = gap & ~valid & (cnt > 0)
        rgb[grow] = acc[grow] / cnt[grow][:, None]
        valid |= grow
    body = main_colour(rgb, valid & panels(cover, z, nz))
    rest = cover & ~valid
    carbon = rest & ((z < CARBON_Z) | (nz < -0.5))
    rgb[carbon] = CARBON
    rgb[rest & ~carbon] = body
    rgb[:] = pull_fill(rgb, cover)  # islands keep their texels; between them, what bleeds from them
    return rgb, share, body


def save_webp(image, path, px):
    image.scale(px, px)
    image.filepath_raw = path
    image.file_format = "WEBP"
    image.save(quality=92)  # text and logos stay crisp (85 smeared sponsor lettering)


def main():
    args = sys.argv[sys.argv.index("--") + 1:]
    body, cars_dir, out_dir = args[0], args[1], args[2]
    teams = args[3:] or TEAMS
    bpy.ops.wm.read_factory_settings(use_empty=True)
    import_glb(body)
    targets = [o for o in bpy.data.objects if o.type == "MESH" and any(s.material and s.material.name == "Livery_Primary" for s in o.material_slots)]
    assert targets, "no Livery_Primary surfaces in the body"
    cover, z, nz = texel_maps(PX)
    mat = bpy.data.materials["Livery_Primary"]
    node = mat.node_tree.nodes.new("ShaderNodeTexImage")
    mat.node_tree.nodes.active = node
    setup_cycles()
    os.makedirs(out_dir, exist_ok=True)
    report = {}
    for team in teams:
        image = bpy.data.images.new(f"bake_{team}", PX, PX)
        image.generated_color = (*MISS, 1.0)
        node.image = image
        bake_team(f"{cars_dir}/{team}.glb", targets)
        a = np.empty(PX * PX * 4, np.float32)
        image.pixels.foreach_get(a)
        a = a.reshape(PX, PX, 4)
        rgb, share, colour = fill_gaps(a[:, :, :3].copy(), cover, z, nz)
        a[:, :, :3] = rgb
        a[:, :, 3] = 1
        image.pixels.foreach_set(a.ravel())
        for px in SIZES:  # largest first: each one scales the image down from the last
            save_webp(image, f"{out_dir}/{team}_{px}.webp", px)
        bpy.data.images.remove(image)
        report[team] = {"gaps": round(float(share), 3), "body": [round(float(c), 3) for c in colour]}
        print("BAKED", team, json.dumps(report[team]), flush=True)


if __name__ == "__main__":
    main()

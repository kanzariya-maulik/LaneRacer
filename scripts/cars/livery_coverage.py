"""
How much of each baked livery is near-black where the shared body actually uses it (bake_liveries.py's misses show as
black): the share of near-black texels over every Livery_Primary triangle, and over the upper panels only (facing up,
over the floor: engine cover, sidepod tops, nose, halo, wing tops: painted on these cars, so black there is a miss).

    Blender -b -P scripts/cars/livery_coverage.py -- <f1car.glb> <liveries_dir> [px] [teams...]
"""
import os
import sys

import bpy
import numpy as np

DARK = 40 / 255  # every channel under this: near-black


def texel_maps(px):
    """Per texel (bottom-up rows, as Blender stores images) of the Livery_Primary triangles: covered, the surface's height
    over the ground (m, Blender z) and its normal's z (+1 facing up)."""
    cover = np.zeros((px, px), bool)
    z, nz = np.zeros((px, px), np.float32), np.zeros((px, px), np.float32)
    for o in bpy.data.objects:
        if o.type != "MESH":
            continue
        me = o.data
        slots = [i for i, s in enumerate(o.material_slots) if s.material and s.material.name == "Livery_Primary"]
        if not slots:
            continue
        me.calc_loop_triangles()
        uv = me.uv_layers.active.data
        W = o.matrix_world
        for t in me.loop_triangles:
            if t.material_index not in slots:
                continue
            p = np.array([uv[k].uv[:] for k in t.loops]) * px
            h = [(W @ me.vertices[v].co).z for v in t.vertices]
            x0, y0 = np.floor(p.min(0)).astype(int).clip(0, px - 1)
            x1, y1 = np.ceil(p.max(0)).astype(int).clip(0, px - 1)
            xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
            a, b, c = p
            d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
            if abs(d) < 1e-12:
                continue
            l1 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / d
            l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / d
            inside = (l1 >= 0) & (l2 >= 0) & (1 - l1 - l2 >= 0)
            win = (slice(y0, y1 + 1), slice(x0, x1 + 1))
            cover[win] |= inside
            z[win] = np.where(inside, l1 * h[0] + l2 * h[1] + (1 - l1 - l2) * h[2], z[win])
            nz[win] = np.where(inside, (W.to_3x3() @ t.normal).normalized().z, nz[win])
    return cover, z, nz


def panels(cover, z, nz):
    """Painted bodywork: facing up and over the floor (engine cover, sidepod tops, nose, halo): never bare carbon"""
    return cover & (nz > 0.5) & (z > 0.3)


def main():
    args = sys.argv[sys.argv.index("--") + 1:]
    body, live = args[0], args[1]
    px = int(args[2]) if len(args) > 2 else 1024
    teams = args[3:] or sorted({f.rsplit("_", 1)[0] for f in os.listdir(live) if f.endswith(f"_{px}.webp")})
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=body)
    every, z, nz = texel_maps(px)
    up = panels(every, z, nz)
    print(f"COVERAGE texels: livery {every.sum()}, upper panels {up.sum()}")
    for team in teams:
        img = bpy.data.images.load(f"{live}/{team}_{px}.webp")
        rgb = np.array(img.pixels[:], dtype=np.float32).reshape(px, px, 4)[:, :, :3]
        dark = (rgb < DARK).all(2)
        print(f"COVERAGE {team:15s} near-black: livery {100 * dark[every].mean():5.1f} %, upper panels {100 * dark[up].mean():5.1f} %")
        bpy.data.images.remove(img)


if __name__ == "__main__":
    main()

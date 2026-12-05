"""
Sticker check (docs/superpowers/plans/2026-12-05-2026-grid.md Task 9): the owner's source car and the shipped car26.glb
painted with that car's own sheets, rendered with the same cameras (Workbench, texture colours, studio light: stickers
and faceting show plainly), into shots/2026-grid/<key>_<view>_{src,car26}.png.

    blender -b --python scripts/cars/compare26.py -- <source.glb> <key>      (key like mclaren-1)
"""
import bpy, math, os, sys
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'shots', '2026-grid')
SHEETS = os.path.join(ROOT, 'public', 'models', 'liveries26')
# Views in the source's Blender frame (nose at -x, the driver's left at -y, z up), relative to the car's bounding box:
# (camera offset from the target, target offset from the box centre, lens mm)
VIEWS = {
    'threequarter': ((-5.2, -4.4, 2.2), (0, 0, 0), 40),
    'side': ((0, -9.0, 0.5), (0, 0, 0), 50),
    'top': ((0, 0, 11), (0, 0, 0), 40),
    'frontwing': ((-1.5, -1.3, 0.9), (-2.35, 0, -0.35), 50),
    'sidepod': ((0.3, -2.4, 0.6), (0.35, -0.5, -0.1), 50),
    'halo': ((-1.1, -1.4, 1.0), (-0.1, 0, 0.35), 50),
}


def meshes():
    return [o for o in bpy.data.objects if o.type == 'MESH']


def bbox():
    pts = [o.matrix_world @ Vector(c) for o in meshes() for c in o.bound_box]
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    return lo, hi


def load(path, rotate_z=0.0):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    if rotate_z:
        for o in bpy.data.objects:
            if o.parent is None:
                o.rotation_mode = 'XYZ'
                o.rotation_euler.z += rotate_z
        bpy.context.view_layer.update()


def paint_sheets(key):
    """car26's Livery_Primary (the shipped file carries no image: the game sets the sheet): the car's own colour and metal
    / roughness sheets on its first UV map, as render/carModels.js paints them."""
    nt = bpy.data.materials['Livery_Primary'].node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    sheet = lambda name, colour: (lambda n: (setattr(n, 'image', bpy.data.images.load(os.path.join(SHEETS, name))),
                                           setattr(n.image.colorspace_settings, 'name', 'sRGB' if colour else 'Non-Color'), n)[-1])(nt.nodes.new('ShaderNodeTexImage'))
    colour, mr = sheet(f'{key}_own.webp', True), sheet(f'{key}_mr_own.webp', False)
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(colour.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(mr.outputs['Color'], sep.inputs['Color'])
    nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
    nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])
    nt.nodes.active = colour  # Workbench's texture colour shows the active image node


def render(key, tag, centre):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sh = sc.display.shading
    sh.light, sh.color_type, sh.show_specular_highlight = 'STUDIO', 'TEXTURE', True
    sc.render.resolution_x, sc.render.resolution_y = 1600, 900
    sc.render.film_transparent = False
    sc.world = sc.world or bpy.data.worlds.new('w')
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    os.makedirs(OUT, exist_ok=True)
    for view, (off, aim, lens) in VIEWS.items():
        target = centre + Vector(aim)
        cam.location = target + Vector(off)
        d = target - cam.location
        cam.rotation_euler = d.to_track_quat('-Z', 'Y' if view == 'top' else 'Z').to_euler()
        cam.data.lens = lens
        sc.render.filepath = os.path.join(OUT, f'{key}_{view}_{tag}.png')
        bpy.ops.render.render(write_still=True)


def main():
    src, key = sys.argv[sys.argv.index('--') + 1:][:2]
    load(src)
    lo, hi = bbox()
    centre = (lo + hi) / 2
    print(f'[compare26] source box {tuple(round(v, 3) for v in lo)} .. {tuple(round(v, 3) for v in hi)}')
    render(key, 'src', centre)
    # car26's body frame (glTF x left, z forward) is the source's turned a quarter about up: turned back here
    load(os.path.join(ROOT, 'public', 'models', 'car26.glb'), rotate_z=-math.pi / 2)
    paint_sheets(key)
    lo2, hi2 = bbox()
    print(f'[compare26] car26 box {tuple(round(v, 3) for v in lo2)} .. {tuple(round(v, 3) for v in hi2)}')
    render(key, 'car26', centre + ((lo2 + hi2) / 2 - centre))


if __name__ == '__main__':
    main()

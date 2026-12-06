"""
The boot screen's hero shots (public/boot/<team>.png, then webp): each team's seat-1 car, the shipped car26.glb painted with
its own sheets, from a low front three-quarter on a dark glossy floor, a soft overhead light, two rim lights and a faint
glow of the team's colour on the backdrop behind it. The car sits right of centre: the boot screen sets its type at the
bottom left (index.html #boot).

    /Applications/Blender.app/Contents/MacOS/Blender -b --python scripts/cars/hero26.py [-- <team id> ...]
"""
import bpy, json, math, os, sys
from mathutils import Vector

sys.path.insert(0, os.path.dirname(__file__))
from compare26 import ROOT, load, bbox, paint_sheets  # noqa: E402

OUT = os.path.join(ROOT, 'public', 'boot')
W, H, SAMPLES = 1920, 1080, 64


def hex_rgb(h):
    h = h.lstrip('#')
    return tuple((int(h[i:i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4))


def material(name, colour, rough, emit=None, strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*colour, 1)
    b.inputs['Roughness'].default_value = rough
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1)
        b.inputs['Emission Strength'].default_value = strength
    return m


def plane(name, size, loc, rot, mat):
    bpy.ops.mesh.primitive_plane_add(size=size, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.data.materials.append(mat)
    return o


def area(name, loc, target, energy, size, size_y=None, colour=(1, 1, 1)):
    l = bpy.data.objects.new(name, bpy.data.lights.new(name, 'AREA'))
    l.data.energy, l.data.color = energy, colour
    if size_y:
        l.data.shape, l.data.size, l.data.size_y = 'RECTANGLE', size, size_y
    else:
        l.data.size = size
    l.location = loc
    l.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(l)


def stage(lo, hi, team_colour):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'GPU'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.get_devices()
    for d in prefs.devices:
        d.use = True
    sc.cycles.samples, sc.cycles.use_denoising = SAMPLES, True
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = W, H, 100
    sc.render.image_settings.file_format, sc.render.image_settings.color_mode = 'PNG', 'RGB'
    sc.view_settings.view_transform, sc.view_settings.look = 'AgX', 'AgX - Punchy'
    w = sc.world = bpy.data.worlds.new('void')
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.002, 0.002, 0.003, 1)
    c = (lo + hi) / 2
    floor_z = lo.z
    floor = material('floor', (0.008, 0.008, 0.009), 0.34)
    floor.node_tree.nodes['Principled BSDF'].inputs['Specular IOR Level'].default_value = 0.25  # a soft sheen, no hotspot under the type
    plane('floor', 80, (c.x, c.y, floor_z), (0, 0, 0), floor)
    # backdrop far behind the car (seen past its tail), lit by a soft wash of the team's colour
    plane('backdrop', 60, (c.x + 14, c.y + 10, floor_z + 6), (math.pi / 2, 0, math.radians(-125)), material('backdrop', (0.02, 0.02, 0.022), 0.9))
    area('wash', (c.x + 6, c.y + 4, floor_z + 0.4), (c.x + 14, c.y + 10, floor_z + 4), 2500, 6, colour=team_colour)
    area('key', (c.x + 0.8, c.y, hi.z + 4.5), (c.x + 0.8, c.y, c.z), 800, 6, 2.2)          # overhead softbox: the bodywork's long highlight
    area('rim_l', (c.x + 4, c.y - 5, floor_z + 1.6), (c.x, c.y, c.z), 700, 3)  # behind, both sides: the outline
    area('rim_r', (c.x + 5, c.y + 4, floor_z + 1.8), (c.x, c.y, c.z), 500, 3)
    area('fill', (c.x - 7, c.y - 5, floor_z + 1.6), (c.x, c.y, c.z), 90, 4)   # the camera side, low: the face of the car


def camera(lo, hi):
    c = (lo + hi) / 2
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.lens, cam.data.shift_x = 55, -0.2  # the car right of centre
    cam.location = c + Vector((-6.4, -4.6, -(c.z - lo.z) + 0.55))
    cam.rotation_euler = (c + Vector((0.6, 0, -0.15)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(cam)
    bpy.context.scene.camera = cam


def main():
    teams = json.load(open(os.path.join(ROOT, 'public', 'teams.json')))
    only = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    os.makedirs(OUT, exist_ok=True)
    for t in teams:
        if only and t['id'] not in only:
            continue
        load(os.path.join(ROOT, 'public', 'models', 'car26.glb'), rotate_z=-math.pi / 2)
        paint_sheets(f"{t['id']}-{t['drivers'][0]['number']}")
        lo, hi = bbox()
        stage(lo, hi, hex_rgb(t['chatColor']))
        camera(lo, hi)
        bpy.context.scene.render.filepath = os.path.join(OUT, f"{t['id']}.png")
        bpy.ops.render.render(write_still=True)
        print(f"[hero26] {t['id']}")


if __name__ == '__main__':
    main()

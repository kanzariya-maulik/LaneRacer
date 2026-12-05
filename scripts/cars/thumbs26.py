"""
The lobby's team thumbnails (public/liveries/<team>-thumb.png, 320 x 120, transparent): each team's seat-1 car, the
shipped car26.glb painted with its own sheets (as render/carModels.js paints it), in profile, nose to the right, under a
soft studio light. The garage's team list shows them (js/app.js renderTeamGrid).

    /Applications/Blender.app/Contents/MacOS/Blender -b --python scripts/cars/thumbs26.py
"""
import bpy, json, math, os, sys
from mathutils import Vector

sys.path.insert(0, os.path.dirname(__file__))
from compare26 import ROOT, load, bbox, paint_sheets  # noqa: E402

OUT = os.path.join(ROOT, 'public', 'liveries')


def stage(centre, length):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = 320, 120, 100
    sc.render.film_transparent = True
    sc.render.image_settings.file_format, sc.render.image_settings.color_mode = 'PNG', 'RGBA'
    sc.view_settings.view_transform = 'Standard'
    w = sc.world = bpy.data.worlds.new('studio')
    w.use_nodes = True  # Blender 5 still builds the world's node tree from this
    bg = w.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.42, 0.44, 0.48, 1)  # grey studio: the gloss and the metal read
    bg.inputs['Strength'].default_value = 0.9
    for name, loc, energy, size in [('key', (1.5, 3.0, 4.0), 900, 4.0), ('rim', (-3.0, -2.5, 2.5), 500, 3.0)]:
        light = bpy.data.objects.new(name, bpy.data.lights.new(name, 'AREA'))
        light.data.energy, light.data.size = energy, size
        light.location = centre + Vector(loc)
        light.rotation_euler = (centre - light.location).to_track_quat('-Z', 'Y').to_euler()
        sc.collection.objects.link(light)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type, cam.data.ortho_scale = 'ORTHO', length * 1.08
    cam.location = centre + Vector((0, 10, 0.05))  # the car's right side: its nose (-x) on the right of the frame
    cam.rotation_euler = (centre - cam.location).to_track_quat('-Z', 'Z').to_euler()
    cam.rotation_euler.rotate_axis('Z', math.pi)  # looking along -y the track quaternion leaves the frame upside down
    sc.collection.objects.link(cam)
    sc.camera = cam


def main():
    teams = json.load(open(os.path.join(ROOT, 'public', 'teams.json')))
    for t in teams:
        key = f"{t['id']}-{t['drivers'][0]['number']}"
        load(os.path.join(ROOT, 'public', 'models', 'car26.glb'), rotate_z=-math.pi / 2)
        paint_sheets(key)
        lo, hi = bbox()
        stage((lo + hi) / 2, hi.x - lo.x)
        bpy.context.scene.render.filepath = os.path.join(OUT, f"{t['id']}-thumb.png")
        bpy.ops.render.render(write_still=True)
        print(f"[thumbs26] {t['id']}: {key}")


if __name__ == '__main__':
    main()

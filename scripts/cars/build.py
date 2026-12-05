# The Blender helpers scripts/cars/build_parts.py imports (a downloaded Sketchfab model in, meshes, bounds, decimation)
# and public/models/credits.json (write_credits). The 2023 per-team car build is gone: the 2026 car is built by
# build26.mjs / simplify26.mjs / liveries26.mjs.
#   blender -b --python scripts/cars/build.py -- --credits
import bpy, bmesh, json, os, sys, glob, math, subprocess
from mathutils import Vector, Matrix

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CACHE = os.path.join(ROOT, 'scripts', 'build', 'cars')


def log(*a):
    print('[build]', *a, flush=True)


def meshes():
    return [o for o in bpy.context.scene.objects if o.type == 'MESH']


def world_bbox(o):
    pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
    return Vector([min(p[k] for p in pts) for k in range(3)]), Vector([max(p[k] for p in pts) for k in range(3)])


def import_model(uid, keyed=None, drop=(), colours=None):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    f = glob.glob(os.path.join(CACHE, uid, '**', '*.gltf'), recursive=True)[0]
    bpy.ops.import_scene.gltf(filepath=f)
    # flatten: every mesh in world space, no parents, no empties
    for o in list(bpy.context.scene.objects):
        if o.type == 'MESH':
            m = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = m
    for o in list(bpy.context.scene.objects):
        if o.type != 'MESH':
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.object.select_all(action='SELECT')
    bpy.context.view_layer.objects.active = meshes()[0]
    bpy.ops.object.make_single_user(object=True, obdata=True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in list(meshes()):  # models.json "drop": materials of another season's livery (logo sheets) left out
        if any(m and m.name in drop for m in o.data.materials):
            bpy.data.objects.remove(o, do_unlink=True)
    for m in bpy.data.materials:  # models.json "colours": untextured materials (flat grey in the download) given theirs
        b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if m.use_nodes else None
        if m.name in (colours or {}) and b and not b.inputs['Base Color'].is_linked:
            b.inputs['Base Color'].default_value = (*[c ** 2.2 for c in _hex(colours[m.name])], 1)  # linear
    for m in bpy.data.materials:
        if m.name in (keyed or {}):
            key_alpha(m, keyed[m.name])
    # decals: sponsor logos on thin planes with see-through textures; never part of the drawn mesh, baked on instead
    for o in meshes():
        o['decal'] = any(is_decal(m) for m in o.data.materials if m)


def key_alpha(m, background):
    # a logo sheet whose see-through parts were flattened to a colour (models.json "keyed": black or white): its alpha
    # from how far each texel is from that background
    t = m.node_tree
    b = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED')
    tex = b.inputs['Base Color'].links[0].from_node
    sep = t.nodes.new('ShaderNodeSeparateColor')
    t.links.new(tex.outputs['Color'], sep.inputs['Color'])
    op = 'MAXIMUM' if background == 'black' else 'MINIMUM'
    m1 = t.nodes.new('ShaderNodeMath'); m1.operation = op
    m2 = t.nodes.new('ShaderNodeMath'); m2.operation = op
    t.links.new(sep.outputs[0], m1.inputs[0]); t.links.new(sep.outputs[1], m1.inputs[1])
    t.links.new(m1.outputs[0], m2.inputs[0]); t.links.new(sep.outputs[2], m2.inputs[1])
    mr = t.nodes.new('ShaderNodeMapRange')  # clamped: near the background 0, clearly off it 1
    mr.inputs['From Min'].default_value, mr.inputs['From Max'].default_value = (0.08, 0.3) if background == 'black' else (0.92, 0.7)
    t.links.new(m2.outputs[0], mr.inputs['Value'])
    t.links.new(mr.outputs['Result'], b.inputs['Alpha'])


def is_decal(m):
    if not m.use_nodes:
        return False
    b = m.node_tree.nodes.get('Principled BSDF')
    return bool(b and (b.inputs['Alpha'].is_linked or b.inputs['Alpha'].default_value < 0.99))


def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


def decimated_copy(src, name, target, keep_materials=False):
    o = src.copy(); o.data = src.data.copy(); o.name = name
    bpy.context.scene.collection.objects.link(o)
    mod = o.modifiers.new('dec', 'DECIMATE')
    mod.ratio = min(1.0, target / max(1, tris(src)))
    mod.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier='dec')
    # a few % over after triangulation: once more on the triangulated count
    if tris(o) > target:
        mod = o.modifiers.new('dec', 'DECIMATE'); mod.ratio = target / tris(o) * 0.99
        bpy.ops.object.modifier_apply(modifier='dec')
    if not keep_materials:  # the body bakes into one new material
        o.data.materials.clear()
    log(f'{name}: {tris(o)} triangles')
    return o


def _hex(h):
    return [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]


REPAINTS = {
    # Red Bull's Japanese GP special: the navy body white; red, yellow and carbon stay
    'RB-suzuka': lambda h, s, v: [((h > 0.55) & (h < 0.75) & (s > 0.25) & (v < 0.55), '#f4f4f4')],
    # Williams FW45: navy body (the 2024 model is white), its light blue kept as the 2023 cyan accent
    'FW45-2023': lambda h, s, v: [((s < 0.2) & (v > 0.6), '#041e42'), ((h > 0.5) & (h < 0.6) & (s > 0.4) & (v > 0.5), '#00a0de')],
    # Haas VF-23: the 2026 model's white bodywork black, its reds the 2023 red
    'VF23-2023': lambda h, s, v: [((s < 0.2) & (v > 0.6), '#111111'), (((h < 0.04) | (h > 0.95)) & (s > 0.5) & (v > 0.3), '#e10600')],
}


def write_credits():
    # public/models/credits.json: every model the game uses (models.json: the owner's 2026 car and the Sketchfab parts), for the lobby
    models = json.load(open(os.path.join(ROOT, 'scripts', 'cars', 'models.json')))
    used = {m['uid']: m for m in [models['car26'], models['tyre'], models['helmet'], models['safetyCar']]}
    credits = [{k: m[k] for k in ('uid', 'name', 'author', 'licence', 'url')} for m in used.values()]
    with open(os.path.join(ROOT, 'public', 'models', 'credits.json'), 'w') as f:
        json.dump(credits, f, indent=1, ensure_ascii=False)
        f.write('\n')


if __name__ == '__main__':  # build_parts.py imports the helpers
    write_credits()

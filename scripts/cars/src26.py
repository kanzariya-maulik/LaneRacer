"""
The owner's 2026 cars (Apex Livery Studio exports in cars/, one per driver, gitignored): reading them, and the check
that all 22 share one geometry (only their livery textures differ), as docs/superpowers/specs/2026-12-05-2026-grid-own-models-design.md
measured.

    <blender python> scripts/cars/src26.py --check

Runs under Blender's bundled Python (numpy, PIL from Blender's site-packages are not needed here: images are read
with PIL only by panel_images, imported lazily).
"""
import glob
import hashlib
import json
import os
import struct
import sys

import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC_DIR = os.path.join(ROOT, 'cars')

# Team order and seats (seat 1, seat 2) as public/teams.json lists them
GRID = [('mclaren', 1, 81), ('ferrari', 16, 44), ('redbull', 3, 6), ('mercedes', 63, 12), ('astonmartin', 14, 18),
        ('alpine', 10, 43), ('williams', 23, 55), ('racingbulls', 30, 41), ('audi', 27, 5), ('haas', 31, 87),
        ('cadillac', 11, 77)]
TEAM_IDS = {'aston-martin': 'astonmartin', 'racing-bulls': 'racingbulls'}  # the files' team ids -> the game's
DRIVER_NAMES = {'Linbdlad': 'Lindblad', 'perez': 'Perez'}                    # file name spellings -> the driver's
CLEARCOAT_ROUGHNESS = {'cadillac': 0.4}                                      # every other team 0.17
LIVERY_MATERIALS = {4: 'body', 37: 'engine', 38: 'engine_rear', 54: 'frontWing', 55: 'halo', 58: 'mirrorL',
                    59: 'mirrorR', 64: 'nose', 99: 'rearWing', 102: 'sidepods'}


def read_glb(path):
    """(gltf json, file bytes, acc) where acc(i) is accessor i as an (n, k) numpy array."""
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + n])
    off = 20 + n + 8

    def view(i):
        v = j['bufferViews'][i]
        return b[off + v.get('byteOffset', 0):][:v['byteLength']]

    def acc(i):
        a = j['accessors'][i]
        v = j['bufferViews'][a['bufferView']]
        dt = np.dtype({5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}[a['componentType']])
        k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
        es, st = dt.itemsize * k, v.get('byteStride') or dt.itemsize * k
        raw = np.frombuffer(b, np.uint8, st * (a['count'] - 1) + es, off + v.get('byteOffset', 0) + a.get('byteOffset', 0))
        rows = np.lib.stride_tricks.as_strided(raw, (a['count'], es), (st, 1))
        return np.ascontiguousarray(rows).view(dt).reshape(-1, k)

    acc.view = view
    return j, b, acc


def design(j):
    return (j['scenes'][0].get('extras') or {}).get('design') or {}


def _sources():
    out = {}
    for path in sorted(glob.glob(os.path.join(SRC_DIR, '*.glb'))):
        j, _, _ = read_glb(path)
        d = design(j)
        team = TEAM_IDS.get(d['team'], d['team'])
        driver = os.path.basename(path)[:-4].split(' ')[-1]
        out[f'{team}-{d["number"]}'] = {'path': path, 'team': team, 'number': int(d['number']),
                                         'driver': DRIVER_NAMES.get(driver, driver), 'car': d['name']}
    return out


SOURCES = _sources()


def geometry_hash(path):
    j, _, acc = read_glb(path)
    h = hashlib.md5()
    for m in j['meshes']:
        for p in m['primitives']:
            for k in ('POSITION', 'TEXCOORD_0'):
                h.update(acc(p['attributes'][k]).tobytes())
            if 'indices' in p:
                h.update(acc(p['indices']).astype(np.uint32).tobytes())
    return h.hexdigest()


def panel_images(path, material_index):
    """(colour, metal_rough) PIL images of one livery panel."""
    import io
    from PIL import Image
    j, _, acc = read_glb(path)
    m = j['materials'][material_index]['pbrMetallicRoughness']

    def img(key):
        src = j['textures'][m[key]['index']]['source']
        return Image.open(io.BytesIO(acc.view(j['images'][src]['bufferView']))).copy()

    return img('baseColorTexture'), img('metallicRoughnessTexture')


def clearcoat_roughness(path):
    j, _, _ = read_glb(path)
    return {i: j['materials'][i]['extensions']['KHR_materials_clearcoat']['clearcoatRoughnessFactor'] for i in LIVERY_MATERIALS}


def check():
    assert len(SOURCES) == 22, f'{len(SOURCES)} sources, want 22'
    want = {f'{t}-{n}' for t, a, b in GRID for n in (a, b)}
    assert set(SOURCES) == want, f'missing {sorted(want - set(SOURCES))}, extra {sorted(set(SOURCES) - want)}'
    hashes = {}
    for key, s in SOURCES.items():
        hashes.setdefault(geometry_hash(s['path']), []).append(key)
        rough = set(clearcoat_roughness(s['path']).values())
        assert rough == {CLEARCOAT_ROUGHNESS.get(s['team'], 0.17)}, f'{key}: livery clearcoat roughness {rough}'
    assert len(hashes) == 1, f'geometries differ: {list(hashes.values())}'
    print(f'{len(SOURCES)} sources, {len(hashes)} geometry')


if __name__ == '__main__' and '--check' in sys.argv:
    check()

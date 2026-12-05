// The 2026 body's two shipped levels from scripts/build/cars26/body_full.glb (build26.mjs):
//   public/models/car26.glb       near: every moving part, simplified to about NEAR_M of geometric error
//   public/models/car26_lod1.glb  far: corners, the rear top flap and the lights move; FAR_M of error, no clearcoat
// Near: every open edge is locked (each livery UV island is its own piece: its outline is an open edge) and so is
// every UV seam of a printed part (livery, tyre lettering), and the texture coordinates weigh in the error at half a
// texel per error budget, so no collapse inside an island stretches the mapping either (meshoptimizer
// simplifyWithAttributes; plain lockBorder alone still slides UV seams). Hard edges (normal-only seams) may move
// within the error: they carry no print. Far (45 m+): seams may slide. Geometry meshopt-compressed and quantized, textures WebP.
//   node scripts/cars/simplify26.mjs [--near 0.0005] [--far 0.02]
import path from 'node:path';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { simplifyPrimitive, compactPrimitive, transformPrimitive, textureCompress, meshopt, prune, join, dedup } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : d; };
export const NEAR_M = arg('--near', 0.0005); // absolute error, metres
const FAR_M = arg('--far', 0.02);
// texture sizes of the printed parts: half a texel of drift costs the whole error budget
const PRINTED = { Livery_Primary: 8192, Tyre_Band: 2048, '2026 Pirelli slick rubber': 2048 };
const NORMAL_WEIGHT = 0.01; // metres per unit of normal: about 1 degree of shading change per 0.2 mm
const STATIC_IN_FAR = ['Aero_RearMid', 'Aero_FrontUpper_L', 'Aero_FrontUpper_R', 'Aero_FrontLower_L', 'Aero_FrontLower_R'];

// Seams and open edges locked, normals and UVs in the error (absolute, metres)
export function simplifyLocked(p, error) {
    const P = Float32Array.from(p.getAttribute('POSITION').getArray()), I = Uint32Array.from(p.getIndices().getArray()), n = P.length / 3;
    const N = p.getAttribute('NORMAL')?.getArray(), T = p.getAttribute('TEXCOORD_0')?.getArray(), A = new Float32Array(n * 5);
    const texels = PRINTED[p.getMaterial()?.getName()], lock = new Uint8Array(n);
    if (texels && T) { // UV seams of a print: one position, two texture coordinates
        const remap = MeshoptSimplifier.generatePositionRemap(P, 3), first = new Map();
        for (let v = 0; v < n; v++) {
            const r = remap[v], f = first.get(r);
            if (f === undefined) first.set(r, v);
            else if (T[f * 2] !== T[v * 2] || T[f * 2 + 1] !== T[v * 2 + 1]) lock[v] = lock[f] = 1;
        }
        for (let v = 0; v < n; v++) if (lock[remap[v]]) lock[v] = 1;
    }
    for (let v = 0; v < n; v++) for (let k = 0; k < 3; k++) { if (N) A[v * 5 + k] = N[v * 3 + k]; if (k < 2 && T) A[v * 5 + 3 + k] = T[v * 2 + k]; }
    const wu = texels ? error / (0.5 / texels) : error / 0.01; // unprinted (tiled carbon): a hundredth of a tile
    const [out] = MeshoptSimplifier.simplifyWithAttributes(I, P, 3, A, 5, [NORMAL_WEIGHT, NORMAL_WEIGHT, NORMAL_WEIGHT, wu, wu], lock, 0, error, ['LockBorder', 'ErrorAbsolute']);
    p.getIndices().setArray(Uint32Array.from(out));
    compactPrimitive(p);
}

async function level(io, far) {
    const doc = await io.read(path.join(ROOT, 'scripts/build/cars26/body_full.glb'));
    const root = doc.getRoot(), node = (n) => root.listNodes().find((x) => x.getName() === n);
    if (far) { // closed flaps join the static body, the steering wheel goes, clearcoat goes
        const body = node('Body_Static').getMesh();
        for (const n of STATIC_IN_FAR) {
            const a = node(n), t = a.getTranslation();
            for (const p of a.getMesh().listPrimitives()) { transformPrimitive(p, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1]); body.addPrimitive(p); }
            a.dispose();
        }
        node('SteeringWheel').dispose();
        for (const p of body.listPrimitives()) if (p.getMaterial()?.getName() === 'Reference titanium fasteners') p.dispose(); // bolts: unseen from 45 m
        for (const m of root.listMaterials()) m.setExtension('KHR_materials_clearcoat', null);
        await doc.transform(prune({ keepAttributes: true }), dedup({ keepUniqueNames: true }), join({ keepNamed: true }));
    }
    const budget = far ? FAR_M : NEAR_M;
    for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) {
        if (far) {
            const a = p.getAttribute('POSITION'), lo = a.getMin([]), hi = a.getMax([]);
            const radius = Math.max(1e-6, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2); // the error is a fraction of this
            simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: 0, error: Math.min(1, budget / radius), lockBorder: false });
        } else simplifyLocked(p, budget);
        if (p.getIndices().getCount() === 0) p.dispose(); // a part smaller than the error (a bolt seen from 45 m) is gone
    }
    await doc.transform(
        prune({ keepAttributes: true }),
        textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 92, resize: far ? [512, 512] : [2048, 2048] }),
        // UVs at 16 bits: a quarter texel of the 8192 sheet (the default 12 bits would step two texels and move stickers)
        meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 16 }),
    );
    const out = path.join(ROOT, 'public/models', far ? 'car26_lod1.glb' : 'car26.glb');
    await io.write(out, doc);
    let tris = 0;
    for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) tris += p.getIndices().getCount() / 3;
    console.log(`[simplify26] ${path.basename(out)}: ${tris} triangles at ${(budget * 1000).toFixed(1)} mm`);
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
    await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
    await level(io, false);
    await level(io, true);
}

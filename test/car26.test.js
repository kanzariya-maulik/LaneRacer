// The 2026 car (scripts/cars/build26.mjs, simplify26.mjs): the built body's contract with the game (render/cars.js),
// its budgets, and the lossless livery atlas. docs/superpowers/specs/2026-12-05-2026-grid-own-models-design.md
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { readGlb } = require('../scripts/cars/glb.cjs');

const ROOT = path.join(__dirname, '..');
const STAGE = path.join(ROOT, 'scripts/build/cars26');
const CORNERS = ['FL', 'FR', 'RL', 'RR'];
const AERO = ['Aero_RearTop', 'Aero_RearMid', 'Aero_FrontUpper_L', 'Aero_FrontUpper_R', 'Aero_FrontLower_L', 'Aero_FrontLower_R'];
const has = (G, name) => G.nodes.has(name);
const materials = (G) => new Set(G.json.materials.map((m) => m.name));

// The stage output is built from the sources, which exist only on the owner's machine (cars/ is gitignored): skipped elsewhere
const stage = fs.existsSync(path.join(ROOT, 'cars'));

test('body_full: frame, groups, pivots, materials', { skip: !stage && 'no cars/ sources' }, () => {
    const G = readGlb(path.join(STAGE, 'body_full.glb'));
    const f = G.nodes.get('Car26')?.extras;
    assert.ok(f, 'root Car26 with its frame');
    assert.ok(f.rearZ < 0 && f.frontZ > 0, `axles at z ${f.rearZ}, ${f.frontZ}`);
    assert.ok(Math.abs(f.frontZ - f.rearZ - 3.34) <= 0.02, `wheelbase ${(f.frontZ - f.rearZ).toFixed(3)}`);
    assert.ok(f.wheelR > 0.34 && f.wheelR < 0.37, `wheel radius ${f.wheelR}`);
    for (const k of ['eye', 'head', 'wheelPos']) assert.strictEqual(f[k]?.length, 3, k);
    for (const c of CORNERS) {
        assert.ok(has(G, `Corner_${c}`) && has(G, `Spin_${c}`), c);
        const t = G.nodes.get(`Corner_${c}`).translation;
        assert.ok(Math.abs(t[1] - f.wheelR) < 0.02, `${c}: hub ${t[1].toFixed(3)} m up`);
        assert.strictEqual(Math.sign(t[0]), c[1] === 'L' ? 1 : -1, `${c}: x = the driver's left`);
        assert.strictEqual(Math.sign(t[2]), c[0] === 'F' ? 1 : -1, `${c}: z forward`);
        assert.ok(G.triangles(`Spin_${c}`) > 1000, `${c}: a wheel spins`);
    }
    for (const a of AERO) {
        assert.ok(has(G, a), a);
        assert.ok(G.nodes.get(a).extras.openRad > 0, `${a}: openRad`);
        assert.ok(G.triangles(a) > 200, `${a}: carries its flap`);
    }
    const top = G.nodes.get('Aero_RearTop').translation;
    assert.ok(Math.abs(top[2] + 2.255) < 0.03 && Math.abs(top[1] - 1.04) < 0.03, `rear top hinge at ${top.map((v) => v.toFixed(3))}`);
    assert.ok(has(G, 'SteeringWheel') && G.nodes.get('SteeringWheel').extras.axis?.length === 3, 'SteeringWheel with its axis');
    for (const m of ['Livery_Primary', 'Tyre_Band', 'Light_Rear']) assert.ok(materials(G).has(m), `material ${m}`);
    const li = G.json.materials.findIndex((m) => m.name === 'Livery_Primary');
    const livery = G.json.meshes.flatMap((m) => m.primitives).filter((p) => p.material === li);
    assert.ok(livery.length && livery.every((p) => p.attributes.TEXCOORD_0 !== undefined), 'every livery primitive keeps its UVs (the sheet is painted through them)');
    assert.ok(![...G.nodes.keys()].some((n) => /^Panel_fastener/.test(n)), 'fasteners merged into the static body');
});

test('atlas: islands inside the sheet, apart by the gutter, copied at the source scale', { skip: !stage && 'no cars/ sources' }, () => {
    const A = JSON.parse(fs.readFileSync(path.join(STAGE, 'atlas.json'), 'utf8'));
    assert.deepStrictEqual(A.size, [8192, 4096]); // lossless at the source's scale (spec ruling: 4096 square cannot hold the islands)
    assert.strictEqual(A.gutter, 8);
    const R = A.islands.map((i) => ({ ...i, x0: i.dstXY[0], y0: i.dstXY[1], x1: i.dstXY[0] + i.srcRect[2], y1: i.dstXY[1] + i.srcRect[3] }));
    for (const r of R) {
        assert.ok(Number.isInteger(r.x0) && Number.isInteger(r.y0), 'whole-pixel positions');
        assert.ok(r.x0 >= 0 && r.y0 >= 0 && r.x1 <= A.size[0] && r.y1 <= A.size[1], `inside: ${JSON.stringify(r.dstXY)}`);
    }
    const g = A.gutter / 2; // each block keeps half the gutter of margin on every side (srcRect includes it)
    for (let i = 0; i < R.length; i++) for (let k = i + 1; k < R.length; k++) {
        const a = R[i], b = R[k];
        assert.ok(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0, `blocks ${i} and ${k} overlap`);
    }
    assert.ok(g > 0);
});

// The shipped levels (scripts/cars/simplify26.mjs): committed files, checked everywhere
const NEAR = path.join(ROOT, 'public/models/car26.glb'), FAR = path.join(ROOT, 'public/models/car26_lod1.glb');
// car frame (x forward from mid-wheelbase, y left, z up) from the body frame (x left, y up, z forward)
const carBounds = (G) => { const f = G.nodes.get('Car26').extras, b = G.bounds('Car26'), mid = (f.frontZ + f.rearZ) / 2; return { x: [b.min[2] - mid, b.max[2] - mid], y: [b.min[0], b.max[0]], z: [b.min[1] - f.groundY, b.max[1] - f.groundY] }; };

test('car26: budgets and size', () => {
    const near = readGlb(NEAR), far = readGlb(FAR);
    const n = near.triangles('Car26'), f = far.triangles('Car26');
    assert.ok(n >= 80000 && n <= 120000, `near ${n} triangles`);
    assert.ok(f <= 12000, `far ${f} triangles`);
    assert.ok(near.bytes + far.bytes <= 4e6, `${((near.bytes + far.bytes) / 1e6).toFixed(2)} MB together`);
});

test('car26: inside the collision box along and across, the model\'s own top as the height bound', () => {
    for (const file of [NEAR, FAR]) {
        const b = carBounds(readGlb(file)), name = path.basename(file);
        assert.ok(b.x[0] >= -2.57 && b.x[1] <= 2.94, `${name}: x ${b.x.map((v) => v.toFixed(2))}`);
        assert.ok(b.y[0] >= -0.98 && b.y[1] <= 0.98, `${name}: y ${b.y.map((v) => v.toFixed(2))}`);
        assert.ok(b.z[0] >= -0.01 && b.z[1] <= 1.25, `${name}: z ${b.z.map((v) => v.toFixed(2))}`);
    }
});

test('car26: the far level keeps the corners, the rear top flap and the lights; the near level every moving part', () => {
    const near = readGlb(NEAR), far = readGlb(FAR), mats = (G) => new Set(G.json.materials.map((m) => m.name));
    for (const n of [...CORNERS.flatMap((c) => [`Corner_${c}`, `Spin_${c}`]), ...AERO, 'SteeringWheel']) assert.ok(near.nodes.has(n), `near: ${n}`);
    for (const n of [...CORNERS.flatMap((c) => [`Corner_${c}`, `Spin_${c}`]), 'Aero_RearTop']) assert.ok(far.nodes.has(n), `far: ${n}`);
    for (const m of ['Livery_Primary', 'Tyre_Band', 'Light_Rear']) assert.ok(mats(near).has(m), m);
    assert.ok(!far.nodes.has('SteeringWheel'), 'far: no steering wheel');
});

// The print's borders: livery edges that are open (each UV island is its own piece) or that join two different texture
// coordinates (a UV seam), on welded positions. The near level's simplifier (simplify26.mjs simplifyLocked) must keep
// every one exactly where it is (before compression, which then rounds every position alike by at most 0.15 mm)
function printBorders(p) {
    const I = p.getIndices().getArray(), P = p.getAttribute('POSITION').getArray(), T = p.getAttribute('TEXCOORD_0').getArray();
    const key = (v) => `${P[v * 3]},${P[v * 3 + 1]},${P[v * 3 + 2]}`, edges = new Map();
    for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) {
        const ends = [I[t + k], I[t + (k + 1) % 3]].sort((a, b) => (key(a) < key(b) ? -1 : 1)), e = ends.map(key).join('|');
        if (!edges.has(e)) edges.set(e, []);
        edges.get(e).push(ends.map((v) => `${T[v * 2]},${T[v * 2 + 1]}`).join(';'));
    }
    return new Set([...edges].filter(([, uvs]) => uvs.length === 1 || new Set(uvs).size > 1).map(([e, uvs]) => `${e}#${[...new Set(uvs)].sort().join('/')}`));
}
test('car26: the near simplification keeps every livery border edge (open edges and UV seams) in place', { skip: !stage && 'no cars/ sources' }, async () => {
    const { NodeIO } = await import('@gltf-transform/core');
    const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
    const { MeshoptSimplifier } = await import('meshoptimizer');
    const { simplifyLocked, NEAR_M } = await import('../scripts/cars/simplify26.mjs');
    await MeshoptSimplifier.ready;
    const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(path.join(STAGE, 'body_full.glb'));
    let checked = 0;
    for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
        if (p.getMaterial()?.getName() !== 'Livery_Primary') continue;
        const before = printBorders(p), tris = p.getIndices().getCount();
        simplifyLocked(p, NEAR_M);
        const after = printBorders(p), lost = [...before].filter((e) => !after.has(e));
        assert.ok(p.getIndices().getCount() < tris, `${mesh.getName()}: simplified`);
        assert.strictEqual(lost.length, 0, `${mesh.getName()}: ${lost.length} of ${before.size} border edges moved, e.g. ${lost[0]}`);
        checked += before.size;
    }
    assert.ok(checked > 10000, `${checked} border edges checked`);
});

// The far level is what every other car draws on Low (and past 45 m on every level): its draw calls, not its triangles,
// set the cost of a full grid. The old far body drew 12 pieces; the plain parts fold into one vertex-coloured paint
test('car26: the far level draws few pieces: the livery, the lights and one vertex-coloured paint per moving part', () => {
    const far = readGlb(FAR), drawn = far.json.nodes.filter((n) => n.mesh !== undefined).reduce((k, n) => k + far.json.meshes[n.mesh].primitives.length, 0);
    assert.ok(drawn <= 12, `far: ${drawn} draws per car (the 2023 car: 12)`);
    assert.deepStrictEqual(new Set(far.json.materials.map((m) => m.name)), new Set(['Livery_Primary', 'Light_Rear', 'Far_Paint']));
    const paint = far.json.materials.findIndex((m) => m.name === 'Far_Paint');
    assert.ok(far.json.meshes.flatMap((m) => m.primitives).filter((p) => p.material === paint).every((p) => p.attributes.COLOR_0 !== undefined), 'the paint is in the vertex colours');
});

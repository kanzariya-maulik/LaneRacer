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

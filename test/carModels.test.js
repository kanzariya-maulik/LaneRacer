// The real F1 car models (scripts/cars, public/models): which models, their licences, and the built files
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TEAMS = require('../public/teams.json').map((t) => t.id);
const models = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/cars/models.json'), 'utf8'));
const LICENCES = ['CC Attribution', 'CC Attribution-NonCommercial', 'CC Attribution-NonCommercial-ShareAlike'];

test('models.json covers every team, allowed licences, no rips', () => {
    const M = models(), all = [...Object.values(M.cars), M.tyre, M.helmet, M.safetyCar];
    assert.deepStrictEqual(Object.keys(M.cars).sort(), [...TEAMS].sort());
    for (const m of all) {
        assert.match(m.uid, /^[0-9a-f]{32}$/, m.name);
        assert.ok(LICENCES.includes(m.licence), `${m.name}: ${m.licence}`);
        assert.ok(!/^unpacked/i.test(m.name), `${m.name}: a ripped game file`);
        for (const k of ['name', 'author', 'url']) assert.ok(m[k], `${m.name}: ${k}`);
    }
    assert.strictEqual(M.cars['redbull-suzuka'].uid, M.cars.redbull.uid);
    assert.strictEqual(M.cars['redbull-suzuka'].repaint?.to, 'RB-suzuka');
    assert.ok(!M.cars.williams.repaint && M.cars.williams.colours, 'Williams: the model\'s own 2023 paint, its untextured parts coloured');
    assert.strictEqual(M.cars.haas.repaint?.to, 'VF23-2023');
});

// A built car (scripts/cars/build.py): markers, budgets, real proportions in the game's car frame. glTF is y up:
// glTF (x, y, z) = car frame (x forward, z up, -y left) → car (x, -z, y)
const { readGlb } = require('../scripts/cars/glb.cjs');
const WHEEL_NAMES = ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR'];
function checkCar(team) {
    const file = path.join(ROOT, 'public/models/cars', `${team}.glb`);
    assert.ok(fs.existsSync(file), `${team}.glb missing`);
    const G = readGlb(file), car = (name) => { const t = G.nodes.get(name).translation; return [t[0], -t[2], t[1]]; };
    for (const n of ['lod_near', 'lod_far', ...WHEEL_NAMES, 'eye', 'wheel_pos', 'head']) assert.ok(G.nodes.has(n), `${team}: node ${n}`);
    assert.ok(G.triangles('lod_near') <= 60000, `${team}: near ${G.triangles('lod_near')} triangles`);
    assert.ok(G.triangles('lod_far') <= 10000, `${team}: far ${G.triangles('lod_far')} triangles`);
    const [FL, FR, RL, RR] = WHEEL_NAMES.map(car);
    const base = (FL[0] + FR[0]) / 2 - (RL[0] + RR[0]) / 2, track = Math.abs(FL[1] - FR[1]);
    assert.ok(base >= 3.3 && base <= 3.75, `${team}: wheelbase ${base.toFixed(2)} m`);
    assert.ok(track >= 1.4 && track <= 1.75, `${team}: track ${track.toFixed(2)} m`);
    for (const w of WHEEL_NAMES) {
        const r = G.nodes.get(w).extras.radius;
        assert.ok(r > 0.3 && r < 0.4, `${team}: ${w} radius ${r}`);
        const wd = G.nodes.get(w).extras.width; // the whole tyre (a model can split it into sidewall halves)
        assert.ok(wd > 0.25 && wd < 0.5, `${team}: ${w} width ${wd}`);
        assert.ok(Math.abs(car(w)[2] - r) < 0.02, `${team}: ${w} centre ${car(w)[2].toFixed(3)} m high, radius ${r}`);
    }
    const b = G.bounds('lod_near'), len = b.max[0] - b.min[0];
    assert.ok(len >= 4.9 && len <= 5.8, `${team}: ${len.toFixed(2)} m long`);
    const eye = car('eye');
    assert.ok(eye[0] < FL[0] && eye[2] > 0.7 && Math.abs(eye[1]) < 0.1, `${team}: eye at ${eye.map((v) => v.toFixed(2))}`);
    assert.ok(G.bytes <= 8e6, `${team}: ${(G.bytes / 1e6).toFixed(1)} MB`);
}

for (const team of TEAMS) test(`${team}: markers, budgets and real proportions`, () => checkCar(team));

test('every model together stays under 80 MB', () => {
    const size = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
    const mb = size(path.join(ROOT, 'public/models')) / 1e6;
    assert.ok(mb <= 80, `${mb.toFixed(1)} MB`);
});

test('tyres: Soft, Medium and Hard tyres and a rim, light, at the game\'s wheel radius, unit width on the axle', () => {
    const G = readGlb(path.join(ROOT, 'public/models/tyre.glb'));
    for (const n of ['tyre_S', 'tyre_M', 'tyre_H']) {
        assert.ok(G.nodes.has(n), n);
        assert.ok(G.triangles(n) <= 3000, `${n}: ${G.triangles(n)} triangles`);
        const b = G.bounds(n), r = (b.max[1] - b.min[1]) / 2, w = b.max[2] - b.min[2];
        assert.ok(Math.abs(r - 0.36) <= 0.01, `${n}: radius ${r.toFixed(3)}`);
        assert.ok(Math.abs(w - 1) <= 0.05, `${n}: width ${w.toFixed(2)} (unit, along the axle: three.js z)`);
    }
    assert.ok(G.nodes.has('rim') && G.triangles('rim') <= 1500, `rim: ${G.triangles('rim')} triangles`);
});

test('helmet: paint the game tints, a visor, shoulders; light and helmet-sized', () => {
    const G = readGlb(path.join(ROOT, 'public/models/helmet.glb')), mats = (G.json.materials || []).map((m) => m.name);
    for (const m of ['helmet_paint', 'visor', 'suit']) assert.ok(mats.includes(m), `material ${m}`);
    assert.ok(G.nodes.has('helmet') && G.triangles('helmet') <= 4000, `helmet: ${G.triangles('helmet')} triangles`);
    assert.ok(G.nodes.has('shoulders') && G.triangles('shoulders') <= 800, `shoulders: ${G.triangles('shoulders')} triangles`);
    const b = G.bounds('helmet'), h = b.max[1] - b.min[1];
    assert.ok(h >= 0.26 && h <= 0.32, `helmet ${h.toFixed(2)} m tall`);
});

test('credits.json lists exactly the models used, each with name, author, licence and link', () => {
    const M = models(), used = new Map([...Object.values(M.cars), M.tyre, M.helmet, M.safetyCar].map((m) => [m.uid, m]));
    const credits = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/models/credits.json'), 'utf8'));
    assert.deepStrictEqual(credits.map((c) => c.uid).sort(), [...used.keys()].sort());
    for (const c of credits) {
        for (const k of ['name', 'author', 'licence', 'url']) assert.strictEqual(c[k], used.get(c.uid)[k], `${c.uid}: ${k}`);
    }
});

// The shared car every team drives (downforce-web's MCL60 body, models/f1car.glb + its far LOD) and the team liveries
// baked onto it (scripts/cars/bake_liveries.py)
test('shared body: real size, its own wheels with the cover and nut outside on both sides, the DRS flap; light', () => {
    for (const [file, maxTris, maxMb] of [['f1car.glb', 80000, 1.5], ['f1car_lod1.glb', 6000, 0.25]]) {
        const G = readGlb(path.join(ROOT, 'public/models', file)), n = (k) => G.nodes.get(k);
        assert.ok(G.bytes / 1e6 <= maxMb, `${file}: ${(G.bytes / 1e6).toFixed(2)} MB`);
        assert.ok(G.triangles('F1Car') <= maxTris, `${file}: ${G.triangles('F1Car')} triangles`);
        assert.ok((G.json.extensionsUsed || []).includes('EXT_meshopt_compression'), `${file}: meshopt`);
        assert.ok(n('DRS_Flap') && n('DRS_FlapMesh'), `${file}: DRS flap`);
        assert.ok(G.json.materials.some((m) => m.name === 'Livery_Primary'), `${file}: the livery material`);
        for (const c of ['FL', 'FR', 'RL', 'RR']) {
            const corner = n(`Corner_${c}`).translation, left = c.endsWith('L');
            assert.ok(n(`Spin_${c}`), `${file}: Spin_${c}`);
            assert.ok(Math.abs(Math.abs(corner[0]) - 0.806) < 0.01 && (corner[0] > 0) === left, `${file}: ${c} track (x is the driver's left)`);
            assert.ok(Math.abs(corner[1] - (0.36 - 0.03 / 0.62)) < 0.01, `${file}: ${c} hub at the tyre radius over the ground`);
        }
        const wb = n('Corner_FL').translation[2] - n('Corner_RL').translation[2];
        assert.ok(Math.abs(wb - 3.596) < 0.01, `${file}: wheelbase ${wb}`);
    }
    const G = readGlb(path.join(ROOT, 'public/models/f1car.glb'));
    for (const c of ['FL', 'FR', 'RL', 'RR']) { // the wheel nut sits outboard of the hub: the outer face out on both sides
        const nut = G.json.nodes[G.nodes.get(`Nut_${c}`).index].translation[0];
        assert.ok(c.endsWith('L') ? nut > 0.1 : nut < -0.1, `Nut_${c} outboard (${nut})`);
    }
    const b = G.bounds('Body_Static'), len = b.max[2] - b.min[2];
    assert.ok(Math.abs(len - 5.6) < 0.1, `length ${len.toFixed(2)} m`);
});

test('liveries: every team baked at 4096, 2048 and 1024 px (webp)', () => {
    for (const team of TEAMS) for (const px of [4096, 2048, 1024]) {
        const f = path.join(ROOT, 'public/models/liveries', `${team}_${px}.webp`);
        assert.ok(fs.existsSync(f), `${team}_${px}.webp`);
        const b = fs.readFileSync(f);
        assert.strictEqual(b.toString('ascii', 8, 12), 'WEBP', `${team}_${px}: webp`);
    }
});

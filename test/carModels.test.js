// The real F1 car models (scripts/cars, public/models): which models, their licences, and the built files
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const models = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/cars/models.json'), 'utf8'));
const LICENCES = ['CC Attribution', 'CC Attribution-NonCommercial', 'CC Attribution-NonCommercial-ShareAlike'];

test('models.json: the 2026 car is the owner\'s own work; the parts are free Sketchfab models', () => {
    const M = models();
    assert.strictEqual(M.cars, undefined, 'no per-team models');
    assert.deepStrictEqual({ author: M.car26.author, licence: M.car26.licence }, { author: 'dnishchay', licence: 'Own work' });
    for (const m of [M.tyre, M.helmet, M.safetyCar]) {
        assert.match(m.uid, /^[0-9a-f]{32}$/, m.name);
        assert.ok(LICENCES.includes(m.licence), `${m.name}: ${m.licence}`);
        for (const k of ['name', 'author', 'url']) assert.ok(m[k], `${m.name}: ${k}`);
    }
});

const { readGlb } = require('../scripts/cars/glb.cjs');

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
    const M = models(), used = new Map([M.car26, M.tyre, M.helmet, M.safetyCar].map((m) => [m.uid, m]));
    const credits = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/models/credits.json'), 'utf8'));
    assert.deepStrictEqual(credits.map((c) => c.uid).sort(), [...used.keys()].sort());
    for (const c of credits) {
        for (const k of ['name', 'author', 'licence', 'url']) assert.strictEqual(c[k], used.get(c.uid)[k], `${c.uid}: ${k}`);
    }
});

// Every driver's livery sheets (scripts/cars/liveries26.mjs): colour and metal / roughness at the three levels the
// game loads (render/carModels.js), named by the car's key (team and driver number, as carKey writes it)
const TEAM_LIST = require('../public/teams.json');
const SHEETS = { own: [8192, 4096], near: [2896, 1448], far: [1448, 724] };
test('liveries26: every driver\'s sheets at their sizes (webp; the own colour sheet lossless)', async () => {
    const sharp = require('sharp');
    for (const t of TEAM_LIST) for (const d of t.drivers) for (const [level, [w, h]] of Object.entries(SHEETS)) {
        const key = `${t.id}-${d.number}`;
        for (const [file, size] of [[`${key}_${level}.webp`, [w, h]], [`${key}_mr_${level}.webp`, [w / 2, h / 2]]]) {
            const f = path.join(ROOT, 'public/models/liveries26', file);
            assert.ok(fs.existsSync(f), file);
            const m = await sharp(f).metadata();
            assert.deepStrictEqual([m.format, m.width, m.height], ['webp', ...size], file);
        }
        if (level === 'own') assert.strictEqual(fs.readFileSync(path.join(ROOT, 'public/models/liveries26', `${key}_own.webp`)).toString('ascii', 12, 16), 'VP8L', `${key}: lossless`);
    }
});

test('the 2023 body, team models and liveries are gone', () => {
    for (const f of ['f1car.glb', 'f1car_lod1.glb', 'cars', 'liveries']) assert.ok(!fs.existsSync(path.join(ROOT, 'public/models', f)), f);
    const thumbs = fs.readdirSync(path.join(ROOT, 'public/liveries')).map((f) => f.replace('-thumb.png', '')).sort();
    assert.deepStrictEqual(thumbs, TEAM_LIST.map((t) => t.id).sort(), 'a thumbnail per 2026 team, no others');
});

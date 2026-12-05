// test/tyres.test.js
const { test, before } = require('node:test');
const assert = require('node:assert');
let T;
before(async () => { T = await import('../public/js/sim/tyres.js'); });

test('grip: soft > medium > hard when new', () => {
    assert.ok(T.gripOf('S', 0) > T.gripOf('M', 0) && T.gripOf('M', 0) > T.gripOf('H', 0));
    assert.strictEqual(T.gripOf('M', 0), 1);
});

test('grip from wear: -3 % at 0.8, -12 % at 1.0, clamped past it', () => {
    assert.ok(Math.abs(T.gripOf('M', 0.8) - 0.97) < 1e-9);
    assert.ok(Math.abs(T.gripOf('M', 1) - 0.88) < 1e-9);
    assert.strictEqual(T.gripOf('M', 1.5), T.gripOf('M', 1));
    assert.ok(T.gripOf('S', 0.9) < T.gripOf('S', 0.85)); // the cliff keeps falling
});

test('wear per metre: a set lasts its share of the race at typical load', () => {
    const lapM = 5000, laps = 10;
    for (const c of ['S', 'M', 'H']) {
        const metres = 1 / T.wearPerM(c, lapM, laps);
        assert.ok(Math.abs(metres - T.COMPOUNDS[c].life * lapM * laps) < 1e-6, c);
    }
});

test('wear load: harder driving wears faster, normalised by LOAD_TYPICAL', () => {
    assert.ok(T.wearLoad(0.9, 0, 0) > T.wearLoad(0.3, 0, 0));
    assert.ok(T.wearLoad(0.3, 1, 0) > T.wearLoad(0.3, 0, 0));
    assert.ok(T.wearLoad(0.3, 0, 0.21) > T.wearLoad(0.3, 0, 0));
    assert.ok(Math.abs(T.wearLoad(0, 0, 0) - 1 / T.LOAD_TYPICAL) < 1e-12);
});

test('next harder compound, and compound names', () => {
    assert.deepStrictEqual(['S', 'M', 'H'].map(T.nextHarder), ['M', 'H', 'M']);
    assert.ok(T.isCompound('S') && !T.isCompound('X') && !T.isCompound(undefined));
});

test('calibrated: a clean lap wears each circuit at its typical rate (±15 %)', async () => {
    const { execFileSync } = require('node:child_process');
    const out = execFileSync('node', ['scripts/calibrate-tyres.js'], { encoding: 'utf8' });
    const per = out.split('\n').filter((l) => /^\w+\s+\d/.test(l)).map((l) => +l.trim().split(/\s+/)[1]);
    assert.strictEqual(per.length, 14);
    for (const v of per) assert.ok(Math.abs(v / T.LOAD_TYPICAL - 1) < 0.15, `${v} vs ${T.LOAD_TYPICAL}`);
});

// Per-circuit compounds: each circuit's Hard, Medium and Soft are three of Pirelli's C1 (hardest) to C5 (softest), as
// nominated for 2026 (sim/tyres.js CIRCUIT_TYRES); the roles keep their grip and life everywhere
test('circuit tyres: every circuit with data has a 2026 trio, hardest first, inside C1..C5', () => {
    const fs = require('fs'), path = require('path');
    const ids = fs.readdirSync(path.join(__dirname, '../data/tracks')).filter((f) => /^[a-z]+\.json$/.test(f) && f !== 'circuits.json').map((f) => f.slice(0, -5));
    for (const id of ids) {
        const t = T.CIRCUIT_TYRES[id];
        assert.ok(t && t.length === 3, `${id}: a trio`);
        assert.ok(t[0] >= 1 && t[2] <= 5 && t[0] < t[1] && t[1] < t[2], `${id}: ${t}`);
    }
    assert.deepStrictEqual(T.CIRCUIT_TYRES.silverstone, [1, 2, 3], 'Silverstone: the hardest trio');
    assert.deepStrictEqual(T.CIRCUIT_TYRES.monaco, [3, 4, 5], 'Monaco: the softest');
    assert.deepStrictEqual(T.CIRCUIT_TYRES.spa, [2, 3, 4]);
});

test('circuit tyres: names carry the C number where the circuit is known', () => {
    assert.strictEqual(T.cOf('S', 'monaco'), 'C5');
    assert.strictEqual(T.cOf('H', 'silverstone'), 'C1');
    assert.strictEqual(T.cOf('M', 'nowhere'), '');
    assert.strictEqual(T.tyreName('M', 'monza'), 'MEDIUM C4');
    assert.strictEqual(T.tyreName('H', 'spa'), 'HARD C2');
    assert.strictEqual(T.tyreName('S'), 'SOFT', 'no circuit: the role alone');
    assert.strictEqual(T.gripOf('S', 0), 1.06, 'the role keeps its grip on every circuit');
});

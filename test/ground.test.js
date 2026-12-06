const test = require('node:test');
const assert = require('node:assert');
const Track = require('../src/game/Track');
const { groundGrid, SINK_M } = require('../public/js/sim/ground.js');
const { buildTrackGeometry } = require('../public/js/trackMesh.js');
const { terrainHeights } = require('../public/js/scenery.js');

const q = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(p * (s.length - 1))]; };

// The grass beside the road is level with it: a wheel off the edge meets no step and no ditch. The press under the road
// once lowered every corner of a triangle reaching a bank behind the verge, digging a trough up to a metre deep just past
// the edge (Spa), and the ground sat 5 cm under the asphalt everywhere
for (const id of Track.TRACK_IDS) test(`${id}: the grass just past the road edge is level with the road, and never above the road or kerbs`, () => {
    const t = Track.load(id), sc = t.scale, g = groundGrid(t), G = buildTrackGeometry(t), P = G.road.position, steps = [];
    for (const r of G.road.edgeRows) for (const [v, o] of [[r.right, r.left], [r.left, r.right]]) {
        const x = P[v * 3], h = P[v * 3 + 1], z = P[v * 3 + 2], d = Math.hypot(x - P[o * 3], z - P[o * 3 + 2]) || 1;
        for (const m of [0.3, 1, 2]) steps.push(h / sc - g.at(x + ((x - P[o * 3]) / d) * m * sc, z + ((z - P[o * 3 + 2]) / d) * m * sc));
    }
    assert.ok(q(steps, 0.5) < 0.03, `${id}: median step ${q(steps, 0.5).toFixed(3)} m`);
    if (id !== 'monaco') assert.ok(q(steps, 0.95) < 0.15, `${id}: 95th percentile step ${q(steps, 0.95).toFixed(3)} m`); // Monaco: walls at the edge, the ground behind them is its own
    let worst = -Infinity;
    for (const m of [G.road, ...G.kerbs]) {
        const p = m.position, I = m.index;
        for (let k = 0; k < I.length; k += 3) {
            const [a, b, c] = [I[k], I[k + 1], I[k + 2]], x = (p[a * 3] + p[b * 3] + p[c * 3]) / 3, z = (p[a * 3 + 2] + p[b * 3 + 2] + p[c * 3 + 2]) / 3;
            worst = Math.max(worst, g.at(x, z) - (p[a * 3 + 1] + p[b * 3 + 1] + p[c * 3 + 1]) / 3 / sc);
        }
    }
    assert.ok(worst <= 0, `${id}: ground ${worst.toFixed(3)} m above the drawn road or a kerb`);
});

test('terrainHeights: a flat track ignores drawn points; drawn points press the ground under them', () => {
    const flat = { path: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], scale: 1 };
    const H = terrainHeights(flat, 0, 0, 10, 10, 2, () => 0, SINK_M, 1, [{ x: 5, y: 5, h: -5 }]);
    assert.ok(H.every((v) => v === -SINK_M));
    // a track with heights, the ground at 1 m; one drawn point at 0 m in the middle of the grid must end up SINK_M under
    const hilly = { path: [{ x: -100, y: -100 }, { x: -90, y: -100 }, { x: -90, y: -90 }], z: [1, 1, 1], scale: 1, edgeR: [1, 1, 1], edgeL: [1, 1, 1] };
    const G = terrainHeights(hilly, 0, 0, 8, 8, 2, () => 1, SINK_M, 0, [{ x: 3, y: 3, h: 0 }]), N = 3;
    const at = (x, y) => { const u = x / 4, v = y / 4, ix = Math.floor(u), iy = Math.floor(v), fu = u - ix, fv = v - iy, A = G[iy * N + ix], B = G[(iy + 1) * N + ix], C = G[(iy + 1) * N + ix + 1], D = G[iy * N + ix + 1]; return fu + fv <= 1 ? A * (1 - fu - fv) + D * fu + B * fv : C * (fu + fv - 1) + B * (1 - fu) + D * (1 - fv); };
    assert.ok(at(3, 3) <= -SINK_M + 0.011, `ground ${at(3, 3)} under a drawn point at 0 m`);
    assert.ok(G.every(Number.isFinite));
    // a corner already under the target is left alone (the old least-change press dug it deeper: the ditch by the road)
    const low = terrainHeights(hilly, 0, 0, 8, 8, 2, (x, y) => (x === 0 && y === 0 ? -2 : 1), SINK_M, 0, [{ x: 2.4, y: 1.2, h: 0 }]);
    assert.strictEqual(low[0], -2 - SINK_M);
    const there = 0.1 * low[0] + 0.6 * low[1] + 0.3 * low[N]; // (2.4, 1.2): corners a, d, b of cell 0
    assert.ok(there <= -SINK_M + 0.011 && low[1] < 1 - SINK_M && low[N] < 1 - SINK_M, `ground ${there} under the point, the high corners came down`);
});

// A corner comes down no further than its own target: one at +1 m weighted 0.9 beside one at +10 m weighted 0.1 was
// lowered 1.88 m (0.88 m under: a trough beside the road again)
test('terrainHeights: no corner is pressed under the target', () => {
    const t = { path: [{ x: -100, y: -100 }, { x: -90, y: -100 }, { x: -90, y: -90 }], z: [0, 0, 0], scale: 1, edgeR: [1, 1, 1], edgeL: [1, 1, 1] };
    const target = 0 - SINK_M, ground = (x, y) => (x === 0 && y === 0 ? 1 : x === 4 && y === 0 ? 10 : 50); // + SINK_M back below
    const H = terrainHeights(t, 0, 0, 8, 8, 2, ground, SINK_M, 0, [{ x: 0.4, y: 0, h: 0 }]); // weights: a 0.9, d 0.1
    assert.ok(0.9 * H[0] + 0.1 * H[1] <= target + 0.011, 'the point is pressed');
    assert.ok(H[0] >= target - 1e-9 && H[1] >= target - 1e-9, `corners ${H[0].toFixed(3)}, ${H[1].toFixed(3)} under the target ${target}`);
});

// The lobby computes the grid in a worker (js/groundWorker.js) and hands it to the page: the same heights as computing it here
test('a grid computed elsewhere (gridData) and adopted (adoptGrid) samples the same as groundGrid', () => {
    const { gridData, adoptGrid } = require('../public/js/sim/ground.js');
    const a = Track.load('monaco'), b = Track.load('monaco');
    const g = groundGrid(a), data = structuredClone(gridData(a));
    adoptGrid(b, data);
    const h = groundGrid(b);
    assert.notStrictEqual(h, g, 'b was not computed again from a\'s cache');
    for (const [fx, fy] of [[0.31, 0.47], [0.5, 0.5], [0.12, 0.88]]) {
        const x = g.x0 + g.w * fx, y = g.y0 + g.h * fy;
        assert.strictEqual(h.at(x, y), g.at(x, y));
    }
    assert.deepStrictEqual([...h.havok.slice(0, 50)], [...g.havok.slice(0, 50)]);
});

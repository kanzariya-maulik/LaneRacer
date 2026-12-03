// The racing line solver and the attack choice (public/js/sim/raceline.js), ported from downforce-web's
// src/raceLine.test.ts and src/attack.test.ts onto a LanRace track object: an oval, two 500 m straights, R 60 m ends,
// 12 m wide (6 m each side of the centreline), points every 2 m, driven turning right. World units = metres x 6.
const { test } = require('node:test');
const assert = require('node:assert');
const R = require('../public/js/sim/raceline.js');
const { C } = require('../public/js/sim/carphysics.js');

const { oval, SC } = require('./helpers/oval');

const sum2 = (k) => k.reduce((a, v) => a + v * v, 0);

test('stations: ~2 m apart, 6 m each side, turning right at the ends', () => {
    const st = R.buildStations(oval());
    for (let i = 0; i < st.n; i++) {
        const j = (i + 1) % st.n, ds = Math.hypot(st.x[j] - st.x[i], st.y[j] - st.y[i]);
        assert.ok(Math.abs(ds - 2) < 0.1, `spacing ${ds} at ${i}`);
        assert.ok(Math.abs(st.wl[i] + st.wr[i] - 12) < 0.05 && Math.abs(st.wl[i] - 6) < 0.2, `widths ${st.wl[i]} ${st.wr[i]}`);
    }
    const k = R.curvature(st, new Float64Array(st.n)), end = Math.round((500 + 60 * Math.PI / 2) / st.stepM);
    assert.ok(k[end] > 0, 'the oval turns right: positive curvature in the ends');
    assert.ok(Math.abs(k[end] - 1 / 60) < 0.002, `R 60 m: ${1 / k[end]}`);
});

test('minimum curvature: inside the usable width, less curvature and a faster lap than the centre line', () => {
    const st = R.buildStations(oval()), off = R.minCurvature(st);
    for (let i = 0; i < st.n; i++) {
        const [lo, hi] = R.bounds(st, i);
        assert.ok(off[i] >= lo - 1e-6 && off[i] <= hi + 1e-6, `bounds at ${i}`);
        assert.ok(off[i] <= 6 - R.EDGE_MARGIN_M + 1e-6 && off[i] >= -6 + R.EDGE_MARGIN_M - 1e-6, `inside the white lines at ${i}`);
    }
    const z = new Float64Array(st.n);
    assert.ok(sum2(R.curvature(st, off)) < sum2(R.curvature(st, z)));
    assert.ok(R.speedProfile(st, off).lapTime < R.speedProfile(st, z).lapTime, 'faster than the centre line');
});

test('speed profile: a circle runs at the grip limit; no point asks for more grip than the car has', () => {
    // A full circle, R 80 m, 14 m wide
    const path = [], Rr = 80;
    for (let a = 0; a < 2 * Math.PI - 1e-9; a += 2 / Rr) path.push({ x: Rr * Math.sin(a) * SC, y: (Rr - Rr * Math.cos(a)) * SC });
    const n = path.length, cum = [0];
    for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + Math.hypot(path[i % n].x - path[i - 1].x, path[i % n].y - path[i - 1].y));
    const circle = { path, cum, scale: SC, edgeL: new Array(n).fill(7 * SC), edgeR: new Array(n).fill(7 * SC) };
    const st = R.buildStations(circle), p = R.speedProfile(st, new Float64Array(st.n));
    // The model's steady limit: drive balancing drag takes part of the friction circle
    const down = (0.5 * C.RHO * C.CLA) / C.MASS, drag = (v) => (0.5 * C.RHO * C.CDA * v * v) / C.MASS + C.ROLL_G * C.G;
    const g = (v) => C.MU * (C.G + down * v * v);
    let vLim = 0;
    for (let v = 20; v < 90; v += 0.001) if (((v * v) / Rr / (C.LAT_ASSIST * g(v))) ** 2 + (drag(v) / g(v)) ** 2 <= 1) vLim = v;
    for (let i = 0; i < st.n; i += 37) assert.ok(Math.abs(p.speed[i] - vLim) / vLim < 0.01, `${p.speed[i]} vs ${vLim}`);
    const so = R.buildStations(oval()), off = R.minCurvature(so), q = R.speedProfile(so, off), kk = R.curvature(so, off);
    for (let i = 0; i < so.n; i++) {
        const v = q.speed[i], latA = v * v * Math.abs(kk[i]), cap = C.LAT_ASSIST * g(v);
        assert.ok(latA <= cap * 1.001, `lateral at ${i}: ${latA} > ${cap}`);
        const j = (i + 1) % so.n, decel = (v * v - q.speed[j] ** 2) / (2 * so.stepM);
        assert.ok(decel <= g(v) + drag(v) + 0.5, `braking at ${i}: ${decel}`);
    }
    assert.ok(q.phase.includes(2) && q.phase.includes(1) && q.phase.includes(0), 'brake, lift and flat-out phases exist');
});

test('apex refinement never slows the lap and keeps the bounds; the line wraps smoothly at station 0', () => {
    const st = R.buildStations(oval()), off = R.minCurvature(st);
    const before = R.speedProfile(st, off).lapTime, ref = R.refineApexes(st, off);
    assert.ok(R.speedProfile(st, ref).lapTime <= before + 1e-9);
    for (let i = 0; i < st.n; i++) { const [lo, hi] = R.bounds(st, i); assert.ok(ref[i] >= lo - 1e-6 && ref[i] <= hi + 1e-6); }
    const k = R.curvature(st, ref);
    assert.ok(Math.abs(k[0] - k[st.n - 1]) < 0.01, 'curvature continuous across the start');
});

test('corners and attack lines: both ends found turning right; every attack line legal and genuinely different', () => {
    const st = R.buildStations(oval()), off = R.minCurvature(st), prof = R.speedProfile(st, off);
    const corners = R.findCorners(st, off, prof);
    assert.strictEqual(corners.length, 2);
    for (const c of corners) assert.strictEqual(c.inside, 1, 'an oval driven this way turns right: the inside is the right');
    assert.deepStrictEqual(corners.map((c) => c.name), ['T1', 'T2']);
    const vars = R.attackVariants(st, off, corners);
    assert.deepStrictEqual(new Set(vars.map((v) => v.kind)), new Set(['inside', 'switchback', 'tow']));
    for (const v of vars) {
        let maxDiff = 0;
        v.offset.forEach((x, k) => {
            const i = (v.from + k) % st.n, [lo, hi] = R.bounds(st, i);
            assert.ok(x >= lo - 1e-6 && x <= hi + 1e-6, `${v.kind} out of bounds at ${i}`);
            maxDiff = Math.max(maxDiff, Math.abs(x - off[i]));
        });
        assert.ok(maxDiff > 1, `${v.kind} differs by only ${maxDiff} m`);
    }
});

test('narrow road: the line keeps the car EDGE_MARGIN_M inside both white lines, kerbs or not', () => {
    // 4 m on the right, 6 on the left, a 1.2 m kerb beyond the left edge everywhere: LanRace's line never uses a kerb
    const st = R.buildStations(oval({ kerbL: 1.2, wr: 4 })), off = R.minCurvature(st);
    for (let i = 0; i < st.n; i++) {
        assert.ok(off[i] <= 4 - R.EDGE_MARGIN_M + 1e-6, `right: ${off[i]} at ${i}`);
        assert.ok(off[i] >= -6 + R.EDGE_MARGIN_M - 1e-6, `left: ${off[i]} at ${i}`);
    }
    assert.ok(Math.max(...off) > 4 - R.EDGE_MARGIN_M - 0.2, 'still uses the right side up to the margin');
});

test('a hairpin: the line\'s apex is no tighter than the centre line\'s (the 1/ds⁵ guard)', () => {
    // 500 m straights joined by R 15 m hairpins, 12 m wide: unweighted, the stations bunch on the inside and pinch the apex
    const pts = [], Rh = 15;
    for (let x = 0; x < 500; x += 2) pts.push({ x, y: 0 });
    for (let a = 0; a < Math.PI; a += 2 / Rh) pts.push({ x: 500 + Rh * Math.sin(a), y: Rh - Rh * Math.cos(a) });
    for (let x = 500; x > 0; x -= 2) pts.push({ x, y: 2 * Rh });
    for (let a = 0; a < Math.PI; a += 2 / Rh) pts.push({ x: -Rh * Math.sin(a), y: Rh + Rh * Math.cos(a) });
    const path = pts.map((p) => ({ x: p.x * SC, y: p.y * SC })), n = path.length, cum = [0];
    for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + Math.hypot(path[i % n].x - path[i - 1].x, path[i % n].y - path[i - 1].y));
    const st = R.buildStations({ path, cum, scale: SC, edgeL: new Array(n).fill(6 * SC), edgeR: new Array(n).fill(6 * SC) });
    const kmax = (o) => Math.max(...R.curvature(st, o).map(Math.abs));
    assert.ok(kmax(R.minCurvature(st)) <= kmax(new Float64Array(st.n)) * 1.02, `apex R ${(1 / kmax(R.minCurvature(st))).toFixed(1)} m vs centre ${(1 / kmax(new Float64Array(st.n))).toFixed(1)} m`);
});

// ---- The game's line and the attack choice (downforce-web's src/attack.test.ts) ----

const track = oval(), geom = R.solveGeometry(track), line = R.pathLine(track, geom), T1 = line.corners[0], N = track.path.length;
const at = (i, speed, extra = {}) => ({ i: ((i % N) + N) % N, lateral: line.offset[((i % N) + N) % N] / SC, speed, drs: false, facing: 1, ...extra });
const ptsFor = (m) => Math.round(m / 2); // points are 2 m apart

test('the game\'s line: per centreline point, inside the white lines, with corners and attack lines on points', () => {
    assert.strictEqual(line.offset.length, N);
    assert.strictEqual(line.speed.length, N);
    line.offset.forEach((o, i) => assert.ok(Math.abs(o / SC) <= 6 - R.EDGE_MARGIN_M + 0.1, `point ${i}: ${o / SC} m`));
    assert.ok(R.geometryFits(track, geom) && !R.geometryFits({ ...track, edgeL: track.edgeL.map((e) => e + 1) }, geom), 'a stored solve fits only its own track');
    assert.strictEqual(line.corners.length, 2);
    assert.strictEqual(line.variants.length, 6);
    for (const v of line.variants) {
        assert.strictEqual(v.offset.length, v.speed.length);
        assert.strictEqual(v.offset.length, v.phase.length);
        assert.ok(v.from >= 0 && v.from < N && v.brake >= 0 && v.brake < N);
    }
    assert.ok(line.lapS > 20 && line.lapS < 60, `lap ${line.lapS}`);
});

test('close behind before a corner with a speed advantage: an inside pass, naming the corner and the braking', () => {
    // 400 m out, 20 km/h faster (downforce-web's 300 m and 15 km/h: this car's edge fades toward the same top speed first)
    const s = T1.brake - ptsFor(400);
    const me = at(s, line.speed[s] + 20 / 3.6), rival = at(s + ptsFor(10 + 5.6), line.speed[s]);
    const plan = R.chooseAttack(track, line, me, rival);
    assert.ok(plan.variant && ['inside', 'tow'].includes(plan.variant.kind), JSON.stringify({ k: plan.variant?.kind, t: plan.text }));
    assert.match(plan.text, /T1/);
    assert.match(plan.text, /brake (\d+ m (later|earlier)|as normal)/);
});

test('far behind with no speed advantage: stay in the tow', () => {
    const s = T1.brake - ptsFor(300);
    const plan = R.chooseAttack(track, line, at(s, line.speed[s]), at(s + ptsFor(70 + 5.6), line.speed[s]));
    assert.strictEqual(plan.variant, null);
    assert.strictEqual(plan.text, 'Stay in the tow');
});

test('no plan: facing the wrong way, rival behind, nobody near, corner too far', () => {
    const s = T1.brake - ptsFor(300);
    assert.strictEqual(R.chooseAttack(track, line, at(s, 60, { facing: -1 }), at(s + 6, 60)), null);
    assert.strictEqual(R.chooseAttack(track, line, at(s, 60), at(s - 6, 60)), null);
    assert.strictEqual(R.chooseAttack(track, line, at(s, 60), null), null);
    assert.strictEqual(R.chooseAttack(track, line, at(T1.exit + 5, 60), at(T1.exit + 11, 60))?.corner.id ?? 1, 1, 'next corner is T2 or none, never T1 behind');
});

test('gap across the start line works', () => {
    const plan = R.chooseAttack(track, line, at(N - 3, 70), at(4, 70));
    assert.ok(plan === null || plan.corner.brake >= 0);
});

test('the tow is the game\'s (Game.js updateTow): 10 % right behind, none past 40 m or 3 m aside', () => {
    assert.strictEqual(R.towAt(5, 0), 0.1);
    assert.ok(Math.abs(R.towAt(22.5, 1) - 0.05) < 1e-9);
    assert.strictEqual(R.towAt(41, 0), 0);
    assert.strictEqual(R.towAt(10, 3.1), 0);
});

test('picker: a new plan must hold 0.5 s before it replaces the shown one', () => {
    const p = (kind, score) => ({ variant: { ...line.variants[0], kind }, corner: T1, text: kind, score });
    const pick = new R.AttackPicker();
    assert.strictEqual(pick.update(p('inside', 1), 0), null, 'not shown at once');
    assert.strictEqual(pick.update(p('inside', 1), 0.6)?.text, 'inside');
    assert.strictEqual(pick.update(p('tow', 2), 0.7)?.text, 'inside', 'held: the new one is too fresh');
    assert.strictEqual(pick.update(p('tow', 2), 1.3)?.text, 'tow', 'switched after 0.5 s');
    assert.strictEqual(pick.update(null, 1.4)?.text, 'tow');
    assert.strictEqual(pick.update(null, 2.0), null, 'dropped after 0.5 s of nothing');
});

test('picker: a plan for the next corner replaces one for a corner already passed, whatever its score', () => {
    const T2 = line.corners[1], pick = new R.AttackPicker();
    const t1 = { variant: line.variants[0], corner: T1, text: 'Inside for T1', score: 1.4 };
    const t2 = { variant: null, corner: T2, text: 'Stay in the tow', score: 0.3 };
    pick.update(t1, 0); pick.update(t1, 0.6);
    assert.strictEqual(pick.update(t2, 1.0)?.text, 'Inside for T1', 'held 0.5 s first');
    assert.strictEqual(pick.update(t2, 1.6)?.text, 'Stay in the tow');
});

test('budget: 1000 choices well under 300 ms', () => {
    // this process's CPU time, the best of three batches: the suite runs its files in parallel processes, and a core
    // shared with them (CPU time too grows under that load, about 2x) is not the choices' cost
    const s = T1.brake - ptsFor(300), me = at(s, 80), rival = at(s + 5, 78);
    const batch = () => { const c0 = process.cpuUsage(); for (let k = 0; k < 1000; k++) R.chooseAttack(track, line, me, rival); const u = process.cpuUsage(c0); return (u.user + u.system) / 1000; };
    const ms = Math.min(batch(), batch(), batch());
    assert.ok(ms < 300, `${ms} ms`);
});


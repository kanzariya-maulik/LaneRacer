// The racing line on every circuit (downforce-web's line, public/js/sim/raceline.js; the solve stored per track by
// scripts/calibrate-lines.mjs)
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const Track = require('../src/game/Track');
const RL = require('../src/game/RacingLine');
const S = require('../public/js/sim/raceline.js');
const { MAX_SAFE } = require('../src/game/Assist');

const tracks = Track.loadAll();
const idxAt = (t, s) => t.cum.findIndex((c) => c >= s);
const stored = (id) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'tracks', `${id}.limits.json`), 'utf8'));

for (const id of Track.TRACK_IDS) {
    test(`${id}: racing line stays on track, slower than nothing it can't hold, faster than the centreline`, () => {
        const t = tracks[id], rl = t.racingLine, n = t.path.length, sc = t.scale;
        assert.ok(rl && rl.offset.length === n && rl.speed.length === n && rl.phase.length === n);
        // car centre half a width + 0.5 m inside the white line (+ rounding and the 2 m stations' projection onto the 10 m path)
        rl.offset.forEach((o, i) => {
            const right = (o - t.edgeR[i]) / sc + S.EDGE_MARGIN_M, left = (-o - t.edgeL[i]) / sc + S.EDGE_MARGIN_M;
            assert.ok(right <= 0.15 && left <= 0.15, `point ${i}: ${Math.max(right, left).toFixed(2)} m inside the margin`);
        });
        rl.speed.forEach((v, i) => assert.ok(v <= t.lineLimit[i] + 0.06, `point ${i}: ${v} m/s faster than the line's corner limit`));
        const st = S.buildStations(t), geom = RL.geometry(t, stored(id).line);
        const line = S.speedProfile(st, Float64Array.from(geom.offset)).lapTime, centre = S.speedProfile(st, new Float64Array(st.n)).lapTime;
        assert.ok(line < centre, `line ${line.toFixed(1)} s not faster than the centreline ${centre.toFixed(1)} s`);
        assert.ok(rl.phase.includes(0) && rl.phase.includes(1) && rl.phase.includes(2), 'flat, lift and brake all present');
    });

    test(`${id}: the solve is stored and loading stays fast; corners and attack lines on the path`, () => {
        const t = tracks[id], rl = t.racingLine, n = t.path.length;
        assert.ok(S.geometryFits(t, stored(id).line), 'stored solve missing or stale: node scripts/calibrate-lines.mjs');
        const t0 = performance.now();
        Track.load(id);
        assert.ok(performance.now() - t0 < 1500, `load ${(performance.now() - t0).toFixed(0)} ms`);
        assert.ok(rl.corners.length >= 5, `${rl.corners.length} corners`);
        rl.corners.forEach((c, k) => { assert.strictEqual(c.name, `T${k + 1}`); for (const i of [c.brake, c.apex, c.exit]) assert.ok(i >= 0 && i < n); });
        assert.ok(rl.variants.length >= rl.corners.length, `${rl.variants.length} attack lines`);
        for (const v of rl.variants) {
            assert.ok(v.from >= 0 && v.from < n && v.offset.length === v.speed.length && v.offset.length === v.phase.length && v.offset.length < n);
            v.offset.forEach((o, k) => { const i = (v.from + k) % n; assert.ok(o <= t.edgeR[i] && o >= -t.edgeL[i], `${v.kind} for T${v.corner + 1}: point ${i} off the road`); });
        }
    });
}

for (const id of ['monza', 'spa']) {
    test(`${id}: a brake zone before the first slow corner`, () => {
        const t = tracks[id], n = t.path.length, s0 = idxAt(t, t.startS || 0);
        let m = s0;
        for (let k = 0; k < n; k++) {
            const i = (s0 + k) % n;
            if (((t.cum[i] - t.cum[s0] + t.cum[n]) % t.cum[n]) / t.scale > 1000) break;
            if (t.safeSpeed[i] < t.safeSpeed[m]) m = i;
        }
        let braking = false;
        for (let k = 1; k <= n; k++) {
            const i = (m - k + n) % n;
            if (((t.cum[m] - t.cum[i] + t.cum[n]) % t.cum[n]) / t.scale > 250) break;
            if (t.racingLine.phase[i] === 2) braking = true;
        }
        assert.ok(braking, `no brake zone in the 250 m before point ${m}`);
    });
}

test('a track without pit data still gets a line', () => {
    const t = { ...tracks.monza, pit: null };
    const rl = RL.compute(t, null, stored('monza').line);
    assert.strictEqual(rl.offset.length, t.path.length);
});

const { driveLap } = require('./helpers/lineBot');

for (const id of Track.TRACK_IDS) {
    // A bot driving the line at its speeds (flying lap, steering help on, braking itself) gets close to the profile's lap.
    // It is not an ideal driver (pure pursuit, speed corrected a moment late). The old line's profile kept 2 % slack on the
    // grip and was 6-9 % faster than this car; downforce-web's plans at the true limit and is 10-12 %, hence 13 %
    test(`${id}: a car following the line at its speeds laps cleanly (steering help on, braking its own)`, () => {
        const t = tracks[id];
        const lap = RL.compute(t, t.lineScale, stored(id).line).lapS; // the profile's promise (racingLine.lapS: the car's lap)
        const r = driveLap(t, '100,0', { driver: 'limit', aim: 1 });
        assert.ok(r.finished, `${id}: no lap`);
        assert.strictEqual(r.walls, 0, `${id}: ${r.walls} wall hits`);
        assert.strictEqual(r.off, 0, `${id}: off the road for ${r.off} ticks`);
        assert.ok(r.time <= lap * 1.13, `${id}: ${r.time.toFixed(1)} s vs profile ${lap.toFixed(1)} s`);
    });
}

for (const id of Track.TRACK_IDS) {
    test(`${id}: flat out at the speed cap on a straight is green, not lift`, () => {
        const t = tracks[id], rl = t.racingLine, n = rl.speed.length;
        const wrong = rl.speed.map((v, i) => (t.lineLimit[i] >= MAX_SAFE - 0.1 && rl.speed[(i + 1) % n] >= v && rl.phase[i] !== 0 ? i : -1)).filter((i) => i >= 0);
        assert.deepStrictEqual(wrong, [], `${wrong.length} straight points marked lift/brake`);
    });
}

test('a corner scale raises that corner\'s limit and speed, and only there', () => {
    const t = tracks.monza, n = t.path.length, geom = stored('monza').line;
    const base = RL.compute(t, null, geom);
    // the first corner: every point from the first slow one on while the grip model limits it
    let i0 = base.limit.findIndex((v) => v < 40), a = i0, b = i0;
    while (base.limit[(a - 1 + n) % n] < MAX_SAFE) a = (a - 1 + n) % n;
    while (base.limit[(b + 1) % n] < MAX_SAFE) b = (b + 1) % n;
    const corner = []; for (let i = a; i !== (b + 1) % n; i = (i + 1) % n) corner.push(i);
    const scale = new Array(n).fill(1);
    for (const i of corner) scale[i] = 1.05;
    const up = RL.compute(t, scale, geom);
    for (const i of corner) assert.ok(up.limit[i] >= Math.min(MAX_SAFE, base.limit[i] * 1.05) - 0.11, `point ${i}: limit ${up.limit[i]} vs ${base.limit[i]}`);
    const apex = corner.reduce((m, i) => (base.speed[i] < base.speed[m] ? i : m), corner[0]);
    assert.ok(up.speed[apex] >= base.speed[apex] * 1.04, `apex ${apex}: ${up.speed[apex]} vs ${base.speed[apex]}`);
    const far = (apex + Math.floor(n / 2)) % n; // half a lap away
    assert.ok(Math.abs(up.speed[far] - base.speed[far]) <= 0.1, 'speeds elsewhere unchanged');
    assert.ok(up.lapS < base.lapS, 'a faster corner is a faster lap');
});

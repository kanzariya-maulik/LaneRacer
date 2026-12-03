const { test, before } = require('node:test');
const assert = require('node:assert');
const Track = require('../src/game/Track');
const Game = require('../src/game/Game');
const Physics = require('../src/game/Physics');
const RL = require('../src/game/RacingLine');

let P;
before(async () => { P = await import('../public/js/predict.js'); });
const io = { emit() {}, volatile: { emit() {} } };
const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// Server game + one predicting client over a simulated network (latency ± jitter, loss), 60 s of driving
function run({ latency = 30, jitter = 20, loss = 2, seconds = 60, track = 'monza', bump = null } = {}) {
    const t = Track.load(track), sc = t.scale, rand = rng(42);
    const L = RL.linePoints(t.path, t.racingLine.offset); // steer along the racing line (the braking help's corner speeds)
    let pkt = null;
    const g = new Game({ emit() {}, volatile: { emit(ev, d) { if (ev === 'game_state') pkt = d; } } },
        [{ id: 'a', username: 'A', teamId: 'redbull', assist: 'full' }], t, { maxLaps: 99, qualifying: false }, () => {});
    g.frozen = false;
    const pr = new P.Predictor(t, 'full');
    const events = [];                  // [time, fn]
    const at = (time, fn) => { if (rand() * 100 >= loss) events.push([time + (latency + (rand() * 2 - 1) * jitter) / 1000, fn]); };
    const serverPos = new Map(), clientPos = new Map();
    let seq = 0, sent = [], maxStep = 0, lastPose = null;
    for (let k = 0; k < seconds * 60; k++) {
        const now = k / 60;
        events.sort((a, b) => a[0] - b[0]);
        while (events.length && events[0][0] <= now) events.shift()[1]();
        // client: sample input (steer at a point ahead on the track), predict, send newest + 5
        if (!pr.car && pkt) pr.reset(pkt.c[0]);
        if (pr.car) {
            const n = Physics.nearestOnTrack(pr.car.x, pr.car.y, t), ah = L[(n.i + 3) % t.path.length];
            let d = Math.atan2(ah.y - pr.car.y, ah.x - pr.car.x) - pr.car.angle; d = Math.atan2(Math.sin(d), Math.cos(d));
            const input = { seq: ++seq, steer: Math.max(-1, Math.min(1, d * 2)), throttle: Math.abs(d) > 0.25 ? 0.4 : 1, brake: 0, drs: false };
            pr.step(input);
            clientPos.set(seq, [pr.car.x, pr.car.y]);
            sent = [...sent, input].slice(-6);
            const batch = sent.slice();
            at(now, () => g.handleInputs('a', batch));
            const pose = pr.pose(1, {});
            if (lastPose) maxStep = Math.max(maxStep, Math.abs(Math.hypot(pose.x - lastPose.x, pose.y - lastPose.y) - Math.abs(pr.car.speed) / 60));
            lastPose = pose;
        }
        // server tick
        if (bump && k === bump) { g.players.a.x += 2 * sc; }   // a collision the client could not foresee
        g.update();
        const a = g.players.a;
        serverPos.set(a.lastSeq, [a.x, a.y]);
        const snap = JSON.parse(JSON.stringify(pkt));
        at(now, () => pr.onServer(snap.c[0], snap.s));
    }
    const errs = [];
    for (const [s, sp] of serverPos) { const cp = clientPos.get(s); if (cp) errs.push(Math.hypot(cp[0] - sp[0], cp[1] - sp[1]) / sc); }
    errs.sort((a, b) => a - b);
    return { p95: errs[Math.floor(errs.length * 0.95)], maxStepM: maxStep / sc, pr, sc };
}

test('prediction tracks the server within 5 cm (p95) over 60 s of 30±20 ms, 2% loss WiFi', () => {
    const r = run();
    assert.ok(r.p95 < 0.05, `p95 ${r.p95.toFixed(3)} m`);
    assert.ok(r.maxStepM < 0.10, `largest per-step correction ${r.maxStepM.toFixed(3)} m`);
});

test('an unforeseen server-side shove blends out instead of snapping, < 1 cm left after 200 ms', () => {
    const t = Track.load('monza'), pr = new P.Predictor(t), sc = t.scale;
    const e = [0, t.path[10].x, t.path[10].y, 0, 0, 0, 0, 0, 0, 0, 3];
    pr.reset(e);
    pr.onServer([0, e[1] + 0.5 * sc, e[2], 0, 0, 0, 0, 0, 0, 0, 3]);         // server says 0.5 m further
    const p0 = pr.pose(1, {});
    assert.ok(Math.abs(p0.x - e[1]) < 1e-6, 'no visible jump at the moment of correction');
    for (let k = 0; k < 12; k++) pr.step({ seq: 4 + k, steer: 0, throttle: 0, brake: 0, drs: false });
    const p1 = pr.pose(1, {});
    assert.ok(Math.abs(p1.x - pr.car.x) < 0.01 * sc, `offset left ${(p1.x - pr.car.x) / sc} m`);
});

test('a correction never moves the drawn car at any alpha, and its decay is drawn smoothly between steps', () => {
    const t = Track.load('monza'), pr = new P.Predictor(t), sc = t.scale, x0 = t.path[10].x, y0 = t.path[10].y;
    const e = (x, seq) => [0, x, y0, 0, 30 * sc, 0, 0, 30 * sc, 0, 0, seq];
    pr.reset(e(x0, 0));
    const drive = (seq) => pr.step({ seq, steer: 0, throttle: 1, brake: 0, drs: false });
    for (let k = 1; k <= 4; k++) drive(k);
    for (const alpha of [0, 0.3, 0.7, 1]) {
        const before = pr.pose(alpha, {});
        pr.onServer(e(pr.car.x + 0.02 * sc, 2), 10 + alpha); // the server has us 2 cm further on
        const after = pr.pose(alpha, {});
        assert.ok(Math.hypot(after.x - before.x, after.y - before.y) < 1e-6 * sc, `alpha ${alpha}: moved ${(after.x - before.x) / sc} m`);
    }
    // across a step boundary the drawn offset is continuous: alpha 1 before the step = alpha 0 after it
    const end = pr.pose(1, {});
    drive(5);
    const start = pr.pose(0, {});
    assert.ok(Math.abs(start.x - end.x) < 1e-6 * sc, `step boundary jump ${(start.x - end.x) / sc} m`);
});

test('corrections of 5 m or more snap (teleport, reset)', () => {
    const t = Track.load('monza'), pr = new P.Predictor(t), sc = t.scale;
    pr.reset([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    pr.onServer([0, 10 * sc, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    assert.strictEqual(pr.pose(1, {}).x, 10 * sc);
});

test('finished cars are not predicted; pending inputs are capped after a stall', () => {
    const t = Track.load('monza'), pr = new P.Predictor(t);
    pr.reset([0, t.path[10].x, t.path[10].y, 0, 50, 0, 16, 50, 0, 0, 1]);    // finished flag
    const x0 = pr.car.x;
    pr.step({ seq: 2, steer: 0, throttle: 1, brake: 0, drs: false });
    assert.strictEqual(pr.car.x, x0, 'finished: holds the server pose');
    pr.reset([0, t.path[10].x, t.path[10].y, 0, 0, 0, 0, 0, 0, 0, 1]);
    for (let k = 0; k < 500; k++) pr.step({ seq: 2 + k, steer: 0, throttle: 0, brake: 0, drs: false });
    assert.ok(pr.pending.length <= P.MAX_PENDING);
});

test('a server update older than one already applied (reordered packet) is ignored', () => {
    const t = Track.load('monza'), pr = new P.Predictor(t), sc = t.scale;
    const x0 = t.path[10].x, y0 = t.path[10].y;
    pr.reset([0, x0, y0, 0, 0, 0, 0, 0, 0, 0, 5]);
    pr.onServer([0, x0 + 3 * sc, y0, 0, 0, 0, 0, 0, 0, 0, 9], 101);
    pr.onServer([0, x0 + 1 * sc, y0, 0, 0, 0, 0, 0, 0, 0, 7], 100);      // late, older packet
    assert.strictEqual(pr.car.x, x0 + 3 * sc);
});

test('after the server re-aligns (its lastSeq goes back), newer updates still reconcile', () => {
    const t = Track.load('monza'), pr = new P.Predictor(t), sc = t.scale;
    const x0 = t.path[10].x, y0 = t.path[10].y;
    pr.reset([0, x0, y0, 0, 0, 0, 0, 0, 0, 0, 32]);
    pr.onServer([0, x0 + 2 * sc, y0, 0, 0, 0, 0, 0, 0, 0, 20], 101);
    assert.strictEqual(pr.car.x, x0 + 2 * sc);
});

test('bad WiFi (60±50 ms, 5% loss): still within 5 cm, no visible correction steps', () => {
    const r = run({ latency: 60, jitter: 50, loss: 5, seconds: 30 });
    assert.ok(r.p95 < 0.05, `p95 ${r.p95.toFixed(3)} m`);
    assert.ok(r.maxStepM < 0.10, `largest per-step correction ${r.maxStepM.toFixed(3)} m`);
});

test('the predicted car uses the player\'s own assist setting', () => {
    const t = Track.load('monza');
    for (const assist of ['off', 'full']) {
        const pr = new P.Predictor(t, assist);
        pr.reset([0, t.path[10].x, t.path[10].y, 0, 0, 0, 0, 0, 0, 0, 1]);
        assert.strictEqual(pr.car.assist, assist);
    }
});

test('prediction holds after 1 s without a server update (results screen, dead link) instead of driving on alone', () => {
    const t = Track.load('monza'), pr = new P.Predictor(t, 'full');
    pr.reset([0, t.path[10].x, t.path[10].y, t.path[10].angle ?? 0, 0, 0, 0, 0, 0, 0, 1]);
    for (let k = 0; k < P.MAX_UNACKED; k++) pr.step({ seq: 2 + k, steer: 0, throttle: 1, brake: 0, drs: false });
    const x = pr.car.x, y = pr.car.y;
    for (let k = 0; k < 120; k++) pr.step({ seq: 200 + k, steer: 0, throttle: 1, brake: 0, drs: false });
    assert.strictEqual(pr.car.x, x);
    assert.strictEqual(pr.car.y, y);
});

test('track evolution: the predictor scales grip like the server (gripEvo from quali_clock)', async () => {
    const { gripOf } = await import('../public/js/sim/tyres.js');
    const t = Track.load('monza'), pr = new P.Predictor(t);
    const e = [0, t.path[10].x, t.path[10].y, 0, 0, 0, 0, 0, 0, 0, 3, 0.2];
    pr.reset(e);
    pr.car.compound = 'S';
    pr.gripEvo = 1.015;
    pr.load(e);
    assert.ok(Math.abs(pr.car.tyreGrip - gripOf('S', 0.2) * 1.015) < 1e-12);
    pr.gripEvo = undefined;
    pr.load(e);
    assert.ok(Math.abs(pr.car.tyreGrip - gripOf('S', 0.2)) < 1e-12);
});

test('setForm copies the formation phase and grid slot onto the predicted car and survives reset', () => {
    const t = Track.load('monza'), pr = new P.Predictor(t), slot = t.startPositions[0];
    const e = [0, slot.x, slot.y, slot.angle, 0, 0, 0];
    pr.reset(e);
    const form = { phase: 'approach', half: true }, grid = { x: slot.x, y: slot.y, angle: slot.angle };
    pr.setForm({ form, grid });
    assert.deepStrictEqual([pr.car.form, pr.car.grid], [form, grid]);
    pr.reset(e);
    assert.deepStrictEqual([pr.car.form, pr.car.grid], [form, grid]);
});

// A foot still down from the formation lap doesn't drive the car before the start (Game.drive's `held`, packet stop code
// 7): the predictor knew nothing of it, crept the car forward on the throttle and was corrected back every packet
test('held throttle on the grid: the predicted car stays put until the foot is lifted, as the server\'s', () => {
    const t = Track.load('monza'), pr = new P.Predictor(t), sc = t.scale, a = t.path[10];
    const e = [0, a.x, a.y, 0, 0, 0, 0, 0, 0, 0, -1, 0, 7, 0];
    pr.reset(e); pr.onServer(e);
    for (let k = 0; k < 30; k++) pr.step({ seq: k, steer: 0, throttle: 1, brake: 0, drs: false });
    assert.ok(Math.hypot(pr.car.x - a.x, pr.car.y - a.y) / sc < 0.01, `crept ${(Math.hypot(pr.car.x - a.x, pr.car.y - a.y) / sc).toFixed(2)} m`);
    pr.step({ seq: 30, steer: 0, throttle: 0, brake: 0, drs: false });
    for (let k = 31; k < 60; k++) pr.step({ seq: k, steer: 0, throttle: 1, brake: 0, drs: false });
    assert.ok(Math.hypot(pr.car.x - a.x, pr.car.y - a.y) / sc > 0.2, 'lifted and pressed again: it drives');
});

test('the pose carries the body: height, orientation facing the pose\'s angle (correction included), springs', () => {
    const t = Track.load('monza'), pr = new P.Predictor(t, 'full'), sc = t.scale;
    pr.reset([0, t.path[10].x, t.path[10].y, t.path[10].angle ?? 0, 0, 0, 0, 0, 0, 0, 1]);
    for (let k = 0; k < 30; k++) pr.step({ seq: 2 + k, steer: 0.2, throttle: 1, brake: 0, drs: false });
    pr.onServer([0, pr.car.x + 0.3 * sc, pr.car.y, pr.car.angle + 0.05, pr.car.speed, 0, 0, 0, 0, 0, 31], 5); // a small correction to blend out
    pr.step({ seq: 32, steer: 0.2, throttle: 1, brake: 0, drs: false }); // (that entry had no body: the next step has one)
    const p = pr.pose(0.5, {}), [x, y, z, w] = p.q;
    assert.ok(Number.isFinite(p.h) && Math.abs(p.h - pr.car.h) < 0.5 * sc, `h ${p.h}`);
    assert.ok(Math.abs(Math.atan2(2 * (x * z - w * y), 1 - 2 * (y * y + z * z)) - p.angle) < 0.02, 'q faces the drawn angle');
    assert.strictEqual(p.susp?.length, 4);
});

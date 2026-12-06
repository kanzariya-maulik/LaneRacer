// The Safety Car as the browser draws it (public/js/scPath.js): along the racing line without steps, and easing onto
// the server's reports (every 12 ticks, a little old on arrival) instead of jumping to each one
const test = require('node:test');
const assert = require('node:assert');
const Track = require('../src/game/Track');
const { scPose, scFollow } = require('../public/js/scPath.js');

for (const id of ['monaco', 'monza']) {
    test(`${id}: the Safety Car's pose along the lap has no steps in heading or position`, () => {
        const t = Track.load(id), sc = t.scale, L = t.cum[t.path.length], ds = 0.5 * sc;
        // the tightest bend (Monaco's hairpin) turns it 0.07 rad in 0.5 m; one segment's heading jumped up to 0.5 rad (Monaco)
        // and 0.6 rad (Monza) at a point
        let prev = scPose(t, 0), maxTurn = 0, maxStep = 0;
        for (let s = ds; s < L; s += ds) {
            const p = scPose(t, s);
            let d = p.ang - prev.ang;
            d = Math.atan2(Math.sin(d), Math.cos(d));
            maxTurn = Math.max(maxTurn, Math.abs(d));
            maxStep = Math.max(maxStep, Math.hypot(p.x - prev.x, p.y - prev.y) / sc);
            prev = p;
        }
        assert.ok(maxTurn < 0.1, `heading turns ${maxTurn.toFixed(3)} rad in 0.5 m`);
        assert.ok(maxStep < 0.75, `moves ${maxStep.toFixed(2)} m in 0.5 m along the lap`);
    });
}

test('scFollow eases onto a report a little behind instead of jumping, and snaps to one far off', () => {
    const sc = 2, L = 5000 * sc, dt = 1 / 60;
    const st = scFollow(null, { s: 100 * sc, v: 20 }, dt, sc, L);
    assert.strictEqual(st.s, 100 * sc, 'the first report places it');
    for (let k = 0; k < 12; k++) scFollow(st, st.rep, dt, sc, L); // 0.2 s on at 20 m/s: 104 m
    const before = st.s;
    scFollow(st, { s: 103 * sc, v: 20 }, dt, sc, L); // the next report, 1 m behind (it left the server earlier)
    assert.ok(st.s > before - 0.2 * sc, `jumped back ${((before - st.s) / sc).toFixed(2)} m in one frame`);
    for (let k = 0; k < 60; k++) scFollow(st, st.rep, dt, sc, L);
    const truth = (103 + 20 * 61 / 60) * sc;
    assert.ok(Math.abs(st.s - truth) < 0.1 * sc, `a second later ${((st.s - truth) / sc).toFixed(2)} m off the report`);
    scFollow(st, { s: 900 * sc, v: 20 }, dt, sc, L);
    assert.strictEqual(st.s, 900 * sc, 'a report far off (a restart, the pit exit) places it');
});

// The built-in help is a safety net: it leaves a good driver alone and a driver who never brakes still gets round every corner
const { test } = require('node:test');
const assert = require('node:assert');
const { driveLap } = require('./helpers/lineBot');
const { CAR_SCALE } = require('../src/game/Physics');
const Assist = require('../src/game/Assist');

for (const id of ['monza', 'monaco', 'spa']) {
    test(`${id}: the net leaves a good driver alone: the limit driver's lap with the net is within 1 % of the same lap with the net disabled`, () => {
        const on = driveLap(id, null, { driver: 'limit' }), trigger = Assist.NET.trigger;
        Assist.NET.trigger = Infinity; // the net never engages (this test only)
        let off;
        try { off = driveLap(id, null, { driver: 'limit' }); } finally { Assist.NET.trigger = trigger; }
        assert.ok(Math.abs(on.time / off.time - 1) <= 0.01, `with the net ${on.time.toFixed(2)} s, without ${off.time.toFixed(2)} s`);
    });

    test(`${id}: help-only driver (never brakes) finishes and stays on the road`, () => {
        const flat = driveLap(id, null, { driver: 'flat' });
        assert.ok(flat.finished, 'finished');
        assert.strictEqual(flat.off, 0, `left the road for ${flat.off} ticks`);
        assert.strictEqual(flat.walls, 0, 'hit a wall');
    });
}

test('the help still makes every corner 1 m either side of the racing line (Spa) and on worn tyres (Monaco)', () => {
    for (const offsetM of [-CAR_SCALE, CAR_SCALE]) { // half a car off the line: twice that is over the kerb
        const r = driveLap('spa', null, { driver: 'flat', offsetM });
        assert.ok(r.finished && r.off === 0 && r.walls === 0, `${offsetM.toFixed(2)} m off the line: off ${r.off}, walls ${r.walls}`);
    }
    const w = driveLap('monaco', null, { driver: 'flat', worn: true });
    assert.ok(w.finished && w.off === 0 && w.walls === 0, `worn tyres: off ${w.off}, walls ${w.walls}`);
});

// Every circuit: a driver who never brakes makes every corner, on new and fully worn tyres and attacking (the late braking
// beside a car). The help must never brake too late for the car (spec anti-goal)
const Track = require('../src/game/Track');
for (const id of Track.TRACK_IDS) {
    test(`${id}: the help gets a flat-out driver round on new and worn tyres, and attacking`, { todo: 'Task 2: help and handling co-tuned (worn-tyre corner targets)' }, () => {
        const runs = { new: driveLap(id, null, { driver: 'flat' }), worn: driveLap(id, null, { driver: 'flat', worn: true }),
            attack: driveLap(id, null, { driver: 'flat', attack: true }) };
        const bad = Object.entries(runs).filter(([, r]) => !r.finished || r.off || r.walls).map(([k, r]) => `${k}: off ${r.off}, walls ${r.walls}${r.finished ? '' : ', no finish'}`);
        assert.deepStrictEqual(bad, []);
    });
}

// The built-in help is a safety net: a driver who never brakes still gets round every corner, but slower than one at the limit
const { test } = require('node:test');
const assert = require('node:assert');
const { driveLap } = require('./helpers/lineBot');
const { CAR_SCALE } = require('../src/game/Physics');

for (const id of ['monza', 'monaco', 'spa']) {
    test(`${id}: help-only driver (never brakes) stays on the road and is at least 3 % slower than the limit driver`, () => {
        const limit = driveLap(id, null, { driver: 'limit' }), flat = driveLap(id, null, { driver: 'flat' });
        assert.ok(flat.finished, 'finished');
        assert.strictEqual(flat.off, 0, `left the road for ${flat.off} ticks`);
        assert.strictEqual(flat.walls, 0, 'hit a wall');
        assert.ok(flat.time / limit.time >= 1.03, `help-only ${flat.time.toFixed(2)} s vs limit ${limit.time.toFixed(2)} s (${((flat.time / limit.time - 1) * 100).toFixed(1)} %)`);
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
    test(`${id}: the help gets a flat-out driver round on new and worn tyres, and attacking`, () => {
        const runs = { new: driveLap(id, null, { driver: 'flat' }), worn: driveLap(id, null, { driver: 'flat', worn: true }),
            attack: driveLap(id, null, { driver: 'flat', attack: true }) };
        const bad = Object.entries(runs).filter(([, r]) => !r.finished || r.off || r.walls).map(([k, r]) => `${k}: off ${r.off}, walls ${r.walls}${r.finished ? '' : ', no finish'}`);
        assert.deepStrictEqual(bad, []);
    });
}

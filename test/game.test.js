const test = require('node:test');
const assert = require('node:assert');
const Game = require('../src/game/Game');
const Track = require('../src/game/Track');
const Physics = require('../src/game/Physics');
const Drive = require('../public/js/sim/drive.js');
const CarPhysics = require('../src/game/CarPhysics');

const io = { emit() {}, volatile: { emit() {} } };
const monza = Track.load('monza');
const lp = (id, teamId = 'ferrari') => ({ id, username: id.toUpperCase(), teamId });
const RACE = { maxLaps: 3, qualifying: false };
// Fast-packet bytes per car at worst (see 'worst-case car entry'): a car in a pit stop with every field at its widest
const CAR_BYTES = 158; // as JSON (Socket.IO tests); on the wire it's 52 binary bytes (netcodec.js format 3)
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

// Teleport p through checkpoints in order; each call to lap() ends on the start line
const flatMonza = { ...monza, grade: null, vcurv: null }; // same geometry, hills switched off
function crossLine(g, p, t) {
    g.time = t;
    const cp = g.track.checkpoints[0];
    p.x = cp.x; p.y = cp.y;
    g.checkLapProgress(p);
}
function lap(g, p, startTime, seconds) {
    const cps = g.track.checkpoints;
    for (let k = 1; k <= cps.length; k++) {
        const target = (p.checkpoint + 1) % cps.length;
        g.time = startTime + (seconds * k) / cps.length;
        p.x = cps[target].x; p.y = cps[target].y;
        g.checkLapProgress(p);
    }
}

test('rankPlayers: finished by finish order, then lap, checkpoint, distance to next', () => {
    const cps = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }];
    const players = [
        { id: 'a', lap: 0, checkpoint: 1, x: 150, y: 0, finished: false },
        { id: 'b', lap: 1, checkpoint: 0, x: 0, y: 0, finished: false },
        { id: 'c', lap: 0, checkpoint: 1, x: 110, y: 0, finished: false },
        { id: 'd', lap: 3, checkpoint: 0, x: 0, y: 0, finished: true, finishOrder: 2 },
        { id: 'e', lap: 3, checkpoint: 0, x: 0, y: 0, finished: true, finishOrder: 1 },
    ];
    assert.deepStrictEqual(Game.rankPlayers(players, cps).map(p => p.id), ['e', 'd', 'b', 'a', 'c']);
});

test('players start on grid slots at rest', () => {
    const g = new Game(io, [lp('a'), lp('b')], monza, RACE, () => {});
    assert.strictEqual(g.players.a.x, monza.startPositions[0].x);
    assert.strictEqual(g.players.b.y, monza.startPositions[1].y);
    assert.strictEqual(g.players.a.angle, monza.startPositions[0].angle);
    assert.strictEqual(g.players.a.vx, 0);
    assert.strictEqual(g.players.a.teamId, 'ferrari');
});

test('race cars wait on the grid without input, then launch at lights out', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    const a = g.players.a, x0 = a.x, y0 = a.y;
    for (let i = 0; i < 60; i++) g.update();
    assert.strictEqual(a.x, x0);
    assert.strictEqual(a.y, y0);
    g.release();
    for (let i = 0; i < 60; i++) {
        if (i % 6 === 0) g.handleInput('a', { throttle: 1, brake: 0, steer: 0 }); // clients resend every 100 ms
        g.update();
    }
    assert.ok(Math.hypot(a.x - x0, a.y - y0) > 3 * monza.scale, 'should launch > 3 m in 1 s');
    assert.strictEqual(a.penalty, 0);
});

test('removing last unfinished racer ends race', () => {
    let finishedCalls = 0;
    const g = new Game(io, [lp('a'), lp('b')], monza, RACE, () => finishedCalls++);
    g.release();
    g.players.a.finished = true;
    g.update();
    assert.strictEqual(finishedCalls, 0);
    g.removePlayer('b');
    g.update();
    assert.strictEqual(finishedCalls, 1);
});

test('initPayload carries players, track and mode', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {}, 'quali');
    const p = g.initPayload();
    assert.strictEqual(p.track.id, 'monza');
    assert.strictEqual(p.mode, 'quali');
    assert.ok(p.players.a);
});

test('quali cars are ghosts; race cars collide; finished race cars are not pushed', () => {
    for (const [mode, expectMoved] of [['quali', false], ['race', true]]) {
        const g = new Game(io, [lp('a'), lp('b')], monza, { maxLaps: 1, qualifying: true, ghostStart: false }, () => {}, mode);
        g.release();
        const { a, b } = g.players;
        b.x = a.x + 1; b.y = a.y; b.angle = a.angle;
        const bx = b.x;
        g.update();
        assert.strictEqual(Math.abs(b.x - bx) > 1e-6, expectMoved, mode);
    }
    const g = new Game(io, [lp('a'), lp('b')], monza, { ...RACE, ghostStart: false }, () => {});
    g.release();
    const { a, b } = g.players;
    b.x = a.x + 1; b.y = a.y; b.angle = a.angle; b.finished = true;
    const bx = b.x;
    g.update();
    assert.strictEqual(b.x, bx);
});

test('wall hit at speed: car ends inside the wall line, finite, slowed', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.release();
    const a = g.players.a;
    // Put the car 5 m inside the barrier, heading straight at it at 300 km/h
    const n = Physics.nearestOnTrack(a.x, a.y, monza);
    const k = monza.pit.trackSide; // away from the pit lane, which sits on the other side of the straight
    const wall = (k > 0 ? monza.barrierR : monza.barrierL)[n.i];
    const dirX = -Math.sin(a.angle) * k, dirY = Math.cos(a.angle) * k;
    a.x = n.px + dirX * (wall - 5 * monza.scale); a.y = n.py + dirY * (wall - 5 * monza.scale);
    a.vx = dirX * (300 / 3.6) * monza.scale; a.vy = dirY * (300 / 3.6) * monza.scale;
    for (let k = 0; k < 10; k++) g.update(); // 5 m at 83 m/s: the wall within 4 ticks
    const after = Physics.nearestOnTrack(a.x, a.y, monza);
    assert.ok(after.dist <= wall, `${after.dist} > ${wall}`);
    assert.ok([a.x, a.y, a.vx, a.vy].every(Number.isFinite));
    assert.ok(Math.hypot(a.vx, a.vy) < 0.5 * (300 / 3.6) * monza.scale);
});

test('race lap times are recorded from lights out', () => {
    const events = [];
    const spyIo = { emit: (ev, d) => { if (ev === 'timing') events.push(d); }, volatile: { emit() {} } };
    const g = new Game(spyIo, [lp('a')], monza, RACE, () => {});
    g.release();
    const a = g.players.a;
    lap(g, a, 0, 85);
    close(a.lastLap, 85);
    lap(g, a, 85, 82);
    close(a.bestLap, 82);
    assert.deepStrictEqual(events.map(e => e.lap), [1, 2]);
});

test('race gap = time difference at the last checkpoint both passed; lapped cars show laps down', () => {
    const g = new Game(io, [lp('a'), lp('b'), lp('c')], monza, { maxLaps: 5, qualifying: false }, () => {});
    const { a, b, c } = g.players;
    Object.assign(a, { lap: 1, checkpoint: 3, progress: 19, passTimes: { 18: 96, 19: 100 } });
    Object.assign(b, { lap: 1, checkpoint: 2, progress: 18, passTimes: { 18: 97.5 } });
    Object.assign(c, { lap: 0, checkpoint: 2, progress: 2, passTimes: { 2: 20 } });
    g.updateRanks();
    assert.deepStrictEqual([a.rank, b.rank, c.rank], [1, 2, 3]);
    assert.strictEqual(a.gap, null);
    close(b.gap, 1.5);
    assert.strictEqual(c.lapsDown, 1);
    assert.strictEqual(c.gap, null);
});

test('quali: best lap sets order, no-time drivers last in join order', () => {
    const g = new Game(io, [lp('a'), lp('b'), lp('c'), lp('d')], monza, { maxLaps: 3, qualifying: true }, () => {}, 'quali');
    const P = g.players;
    crossLine(g, P.a, 10); lap(g, P.a, 10, 95); lap(g, P.a, 105, 92);
    crossLine(g, P.b, 12); lap(g, P.b, 12, 90);
    assert.deepStrictEqual(Game.qualiOrder(Object.values(P)).map(p => p.id), ['b', 'a', 'c', 'd']);
    close(P.a.bestLap, 92);
    g.updateRanks();
    close(P.a.gap, 2);
});

test('grazing the wall at a shallow angle keeps most of the speed; head-on does not', () => {
    for (const [deg, check] of [[5, (kept) => kept > 0.85], [90, (kept) => kept < 0.5]]) {
        const g = new Game(io, [lp('a')], monza, RACE, () => {});
        g.release();
        const a = g.players.a;
        const n = Physics.nearestOnTrack(a.x, a.y, monza);
        const k = monza.pit.trackSide; // away from the centreline, on the side without the pit lane
        const wall = (k > 0 ? monza.barrierR : monza.barrierL)[n.i];
        const out = { x: -Math.sin(a.angle) * k, y: Math.cos(a.angle) * k };
        const along = { x: Math.cos(a.angle), y: Math.sin(a.angle) };
        const r = (deg * Math.PI) / 180, v = (300 / 3.6) * monza.scale;
        a.x = n.px + out.x * (wall - 2 * monza.scale); a.y = n.py + out.y * (wall - 2 * monza.scale); // 2 m inside the barrier
        a.vx = (along.x * Math.cos(r) + out.x * Math.sin(r)) * v;
        a.vy = (along.y * Math.cos(r) + out.y * Math.sin(r)) * v;
        a.angle = Math.atan2(a.vy, a.vx);
        // the speed kept through the first tick of contact with the barrier (Havok's contact impulse says when: a 5° graze
        // meets it ~23 m on, within 16 ticks)
        let prev = v, kept = null;
        for (let t = 0; t < 30 && kept === null; t++) { g.update(); const now = Math.hypot(a.vx, a.vy); if (a.hitWall > 0) kept = now / prev; prev = now; }
        assert.ok(kept !== null && check(kept), `${deg}°: kept ${kept}`);
    }
});

const box = (team, i = 0) => monza.pit.garages.find(g => g.teamId === team).boxes[i];
function place(p, at, speedMs = 0) {
    p.x = at.x; p.y = at.y; p.angle = at.angle;
    p.vx = Math.cos(at.angle) * speedMs * monza.scale;
    p.vy = Math.sin(at.angle) * speedMs * monza.scale;
    p.speed = speedMs * monza.scale;
}
const kmh = (p) => (Math.hypot(p.vx, p.vy) / monza.scale) * 3.6;
const FULL = { throttle: 1, brake: 0, steer: 0 };

test('pit limiter holds 80 km/h at full throttle in the limiter zone', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    const p = g.players.a;
    place(p, box('ferrari'), 40);
    p.input = FULL;
    for (let k = 0; k < 60; k++) {
        g.drive(p);
        assert.ok(kmh(p) <= 80 + 1e-6, `${kmh(p).toFixed(1)} km/h`);
    }
    assert.ok(p.inPit && p.limiter);
    assert.ok(kmh(p) > 79, 'limiter should hold the limit, not stop the car');
});

test('no limiter on the track', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    const p = g.players.a;
    place(p, monza.start, 60);
    p.input = FULL;
    for (let k = 0; k < 10; k++) g.drive(p);
    assert.ok(!p.inPit && !p.limiter);
    assert.ok(kmh(p) > 200);
});

test('pit lane is asphalt, not grass', () => {
    const g = new Game(io, [lp('a')], flatMonza, { ...RACE, tyreWear: false }, () => {}); // surfaces, not hills: compared with a flat-road step
    const p = g.players.a;
    const c = monza.pit.garages[5];
    place(p, c, 0);
    p.input = FULL;
    for (let k = 0; k < 30; k++) {
        g.beginDrive(p);
        assert.deepStrictEqual(p.pre.grounds, [null, null, null, null], `tick ${k}: every tyre on asphalt`);
        g.world.step(g.dt);
        g.drive(p);
    }
    assert.ok(p.speed > 0, 'drove off');
});

test('racing line beside the pit entry is not the pit lane', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    const p = g.players.a;
    const e = monza.pit.path[3];
    const c = Physics.nearestOnTrack(e.x, e.y, monza);
    p.x = c.px; p.y = c.py;
    g.updatePit(p);
    assert.ok(!p.inPit && !p.limiter);
});

test('pit wall blocks the straight → pit and pit → straight', () => {
    const w = monza.pit.wall[monza.pit.wall.length >> 1];
    const c = Physics.nearestOnTrack(w.x, w.y, monza);
    const wallOff = Physics.nearestOnTrack(w.x, w.y, monza).dist;
    const toPit = Math.atan2(w.y - c.py, w.x - c.px);

    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    const p = g.players.a;
    place(p, { x: c.px, y: c.py, angle: toPit }, 30);
    p.input = FULL;
    for (let k = 0; k < 120; k++) {
        g.drive(p);
        assert.ok(!p.inPit, 'car got into the pit lane');
    }
    assert.ok(Physics.nearestOnTrack(p.x, p.y, monza).dist < wallOff);

    const q = Physics.nearestOnPath(w.x, w.y, monza.pit.path, false);
    place(p, { x: q.px, y: q.py, angle: toPit + Math.PI }, 20);
    for (let k = 0; k < 120; k++) g.drive(p);
    assert.ok(Physics.nearestOnTrack(p.x, p.y, monza).dist > wallOff, 'car got out of the pit lane through the wall');
});

// The pit wall stopped only the car's centre: nose-on, half the car (2.8 m) passed through it and sat there, the wall
// drawn through the cockpit. Now the whole body stays on its own side, either way
test('pit wall: a car driven square into it stays out of it, body and all', () => {
    const pit = monza.pit, sc = monza.scale, w = pit.wall[pit.wall.length >> 1];
    const c = Physics.nearestOnTrack(w.x, w.y, monza), q = Physics.nearestOnPath(w.x, w.y, pit.path, false);
    const toPit = Math.atan2(w.y - c.py, w.x - c.px), toWall = Math.hypot(w.x - c.px, w.y - c.py);
    for (const [from, angle] of [[{ x: w.x - Math.cos(toPit) * 6 * sc, y: w.y - Math.sin(toPit) * 6 * sc }, toPit], [{ x: q.px, y: q.py }, toPit + Math.PI]]) {
        const g = new Game(io, [lp('a')], monza, RACE, () => {}), p = g.players.a;
        place(p, { ...from, angle }, 15);
        p.input = FULL;
        for (let k = 0; k < 120; k++) {
            g.drive(p);
            const ov = Physics.wallOverlap(p, pit.wall, sc);
            assert.ok(!ov || ov.depth < 0.05 * sc, `tick ${k}: ${(ov?.depth / sc).toFixed(2)} m into the pit wall`);
        }
    }
    assert.ok(toWall > 0);
});

test('tracks without a pit lane still drive', () => {
    const pts = Array.from({ length: 100 }, (_, i) => ({ x: Math.cos(i / 50 * Math.PI) * 3000, y: Math.sin(i / 50 * Math.PI) * 3000 }));
    const ring = Track.build({ id: 'ring', name: 'Ring', scale: 6, width: 80, path: pts });
    const g = new Game(io, [lp('a')], ring, RACE, () => {});
    g.release();
    g.players.a.input = FULL;
    g.update();
    assert.ok(g.players.a.speed > 0);
    assert.strictEqual(g.players.a.inPit, false);
});

const QUALI = { maxLaps: 3, qualifying: true };

test('quali cars start in their own garage box, at rest, facing pit exit', () => {
    const g = new Game(io, [lp('a'), lp('b'), lp('c', 'haas')], monza, QUALI, () => {}, 'quali');
    for (const [id, b] of [['a', box('ferrari', 0)], ['b', box('ferrari', 1)], ['c', box('haas', 0)]]) {
        const p = g.players[id];
        assert.deepStrictEqual([p.x, p.y, p.angle, p.speed], [b.x, b.y, b.angle, 0], id);
    }
});

test('quali: a team with no garage starts in the first garage', () => {
    const g = new Game(io, [lp('z', 'nope')], monza, QUALI, () => {}, 'quali');
    assert.strictEqual(g.players.z.x, monza.pit.garages[0].boxes[0].x);
});

test('race cars still start on the grid', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    assert.strictEqual(g.players.a.x, monza.startPositions[0].x);
});

test('quali: out-lap from the garage; timing starts at the first line crossing after pit exit', () => {
    // The garage furthest from pit exit is before the line, so the car crosses the line in the pit lane
    const first = monza.pit.garages.reduce((a, b) => (b.s < a.s ? b : a)).teamId;
    const g = new Game(io, [lp('a', first)], monza, QUALI, () => {}, 'quali');
    const p = g.players.a, pit = monza.pit;
    const from = Physics.nearestOnPath(p.x, p.y, pit.path, false).i;
    let crossed = false;
    for (let i = from; i < pit.path.length; i++) {
        g.time = i * 0.1;
        p.x = pit.path[i].x; p.y = pit.path[i].y;
        g.updatePit(p);
        const before = p.checkpoint;
        g.checkLapProgress(p);
        if (before !== p.checkpoint && p.checkpoint === 0) crossed = true;
        if (p.inPit) assert.strictEqual(p.lapStart, null, 'timing started in the pit lane');
    }
    assert.ok(crossed, 'car never crossed the line in the pit lane');
    assert.ok(!p.inPit);
    lap(g, p, 20, 30); // before the 60 s flag
    assert.notStrictEqual(p.lapStart, null, 'timing never started');
    assert.strictEqual(p.lastLap, null, 'out-lap must not be timed');
});

test('quali: crossing the pit entry line cancels the timed lap', () => {
    const g = new Game(io, [lp('a')], monza, QUALI, () => {}, 'quali');
    const p = g.players.a;
    p.x = monza.start.x; p.y = monza.start.y;
    g.updatePit(p);
    p.lapStart = 3;
    g.time = 50;
    const b = box('haas');
    p.x = b.x; p.y = b.y;
    g.updatePit(p);
    assert.strictEqual(p.lapStart, null);
});

test('race: a lap through the pit lane counts even where checkpoints are out of reach of the pit', () => {
    const tight = { ...monza, checkpoints: monza.checkpoints.map(c => ({ ...c, radius: 5 * monza.scale })) };
    const g = new Game(io, [lp('a')], tight, RACE, () => {});
    g.release();
    const p = g.players.a;
    p.checkpoint = tight.checkpoints.length - 1;
    monza.pit.path.forEach((q, i) => {
        g.time = 60 + i * 0.1;
        p.x = q.x; p.y = q.y;
        g.updatePit(p);
        g.checkLapProgress(p);
    });
    assert.strictEqual(p.lap, 1);
});

test('Monza pit entry, past the limiter line before the wall: on the track not limited, over the entry line limited', () => {
    const g = new Game(io, [lp('a')], monza, QUALI, () => {}, 'quali');
    const p = g.players.a, pit = monza.pit;
    const i = pit.cum.findIndex(c => c >= 80 * monza.scale); // inside the 60 m limiter line, before the wall: the entry road splitting off
    const q = pit.path[i], c = Physics.nearestOnTrack(q.x, q.y, monza);
    const d = Math.hypot(q.x - c.px, q.y - c.py), edge = Track.edgeAt(monza, c, q.x, q.y);
    const at = (off) => { p.x = c.px + ((q.x - c.px) / d) * off; p.y = c.py + ((q.y - c.py) / d) * off; p.lapStart = 3; g.updatePit(p); };
    at(edge - 0.5 * monza.scale); // on the track's edge, left of the line
    assert.ok(!p.limiter, 'limiter on, on the track');
    assert.strictEqual(p.lapStart, 3);
    at(edge + 1 * monza.scale); // over the line, on the entry road
    assert.ok(p.limiter, 'not limited on the pit entry road');
});

const pitS = (p) => {
    const n = Physics.nearestOnPath(p.x, p.y, monza.pit.path, false);
    return monza.pit.cum[n.i] + n.t * (monza.pit.cum[n.i + 1] - monza.pit.cum[n.i]);
};
const pitPoint = (s) => Track.pointAt(monza.pit.path, monza.pit.cum, s, false);

for (const id of Track.TRACK_IDS) {
    // The lane tapers to nothing at the white line: a car running wide over the line at the mouth isn't in the pit lane,
    // so the pit assist mustn't take it (it steered it into the start of the pit wall and held it there)
    test(`${id}: running wide over the line at the pit entry mouth doesn't start a pit stop; the open lane does`, () => {
        const tr = Track.load(id), pit = tr.pit, g = new Game(io, [lp('a')], tr, RACE, () => {});
        g.release();
        const p = g.players.a, at = (m) => { p.stop = null; Object.assign(p, { inPit: true, wasInLane: false, pitS: m * tr.scale }); g.updateStop(p); return p.stop; };
        assert.strictEqual(at(9), null, '9 m into the taper');
        p.boxCall = 'this';
        assert.ok(at(9), 'called in: taken from the mouth');
        p.boxCall = null;
        const open = pit.cum[pit.widthAt.findIndex((w) => w >= 0.9 * Math.max(...pit.widthAt))] / tr.scale;
        assert.ok(at(open + 2), `the open lane (${open.toFixed(0)} m) starts the stop`);
    });
}

for (const id of Track.TRACK_IDS) {
    // The pit wall stands at the lane's edge: a car rubbing it from the track side had its centre inside the lane's width,
    // counted as in the pit, and the assist pinned it against the wall steering for the lane centre
    test(`${id}: nothing on the track side of the pit wall counts as in the pit lane`, () => {
        const tr = Track.load(id), pit = tr.pit, sc = tr.scale, wrong = [];
        for (let i = 0; i < pit.path.length - 1; i++) {
            const a = pit.path[i], b = pit.path[i + 1], L = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / L, ny = (b.x - a.x) / L;
            for (let k = -28; k <= 28; k++) { // every 25 cm across, 7 m either side of the centre line
                const x = a.x + nx * k * 0.25 * sc, y = a.y + ny * k * 0.25 * sc, np = Physics.nearestOnPath(x, y, pit.path, false);
                const p = { x, y, vx: 0, vy: 0 };
                Drive.updatePitState(p, tr, Physics.nearestOnTrack(x, y, tr), np);
                if (p.inPit && Physics.crossWall(x, y, np.px, np.py, pit.wall)) wrong.push(`${(p.pitS / sc).toFixed(0)} m`);
            }
        }
        assert.deepStrictEqual(wrong, [], 'in the pit lane behind the pit wall');
    });
}

test('pit entry is open: a car drives down the lane past the garages under the limiter', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    const p = g.players.a, pit = monza.pit;
    place(p, pitPoint(pit.cum[3]), 20);
    for (let k = 0; k < 60 * 25 && pitS(p) < pit.garageSpan[1]; k++) {
        const ah = pitPoint(Math.min(pit.len, pitS(p) + 15 * monza.scale));
        let d = Math.atan2(ah.y - p.y, ah.x - p.x) - p.angle; d = Math.atan2(Math.sin(d), Math.cos(d));
        p.input = { throttle: 1, brake: 0, steer: Math.max(-1, Math.min(1, d * 2)) };
        g.drive(p);
        if (pitS(p) > pit.limStart + 20 * monza.scale && pitS(p) < pit.limEnd) assert.ok(p.limiter, 'limiter on');
    }
    assert.ok(pitS(p) >= pit.garageSpan[1], 'got past the garages');
});

for (const id of Track.TRACK_IDS) {
    // At 90 % of the safe speed over the 160 m around the entry, and slow enough that the run (1.5 s) never has to brake for a
    // corner past it: from where the run ends, braking at 1 g reaches each corner's safe speed (Buddh: a hairpin 120 m on)
    test(`${id}: a car racing past the pit entry on the track keeps its speed and stays out of the pit lane`, () => {
        const tr = Track.load(id), pit = tr.pit, g = new Game(io, [lp('a')], tr, RACE, () => {});
        const p = g.players.a, s0 = pit.entryS - 80 * tr.scale, q = Track.pointAt(tr.path, tr.cum, s0);
        const safeAt = (m) => 0.9 * tr.safeSpeed[Physics.nearestOnTrack(...Object.values(Track.pointAt(tr.path, tr.cum, s0 + m * tr.scale)).slice(0, 2), tr).i];
        let safe = 80;
        for (let m = 0; m <= 160; m += 10) safe = Math.min(safe, safeAt(m));
        const runM = 1.5 * safe * 1.1; // metres from s0 the run covers (gaining a little speed)
        for (let m = 170; m <= 800; m += 10) safe = Math.min(safe, Math.sqrt(safeAt(m) ** 2 + 2 * 9.81 * Math.max(0, m - runM)));
        const v = safe * tr.scale;
        Object.assign(p, { x: q.x, y: q.y, angle: q.angle, vx: Math.cos(q.angle) * v, vy: Math.sin(q.angle) * v, speed: v });
        for (let n = 0; n < 90; n++) {
            const near = Physics.nearestOnTrack(p.x, p.y, tr), ah = Track.pointAt(tr.path, tr.cum, tr.cum[near.i] + 20 * tr.scale);
            let d = Math.atan2(ah.y - p.y, ah.x - p.x) - p.angle; d = Math.atan2(Math.sin(d), Math.cos(d));
            // it lifts at the grip limit (holding full throttle there slides the car and scrubs speed: hk.js CAR.SPIN_*)
            p.input = { throttle: (p.latUse || 0) > 0.9 ? 0 : 1, brake: 0, steer: Math.max(-1, Math.min(1, d * 2)) };
            g.drive(p);
            assert.ok(!p.inPit && !p.limiter, 'flagged in the pit lane');
        }
        assert.ok(p.speed > 0.8 * v, `${(p.speed / tr.scale * 3.6).toFixed(0)} km/h left`);
    });
}

test('pit wall: a car on the track can\'t cut into the pit lane beside the garages', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    const p = g.players.a, pit = monza.pit, mid = pitPoint((pit.garageSpan[0] + pit.garageSpan[1]) / 2);
    const n = Physics.nearestOnTrack(mid.x, mid.y, monza), q = Track.pointAt(monza.path, monza.cum, monza.cum[n.i]);
    const toPit = Math.atan2(mid.y - q.y, mid.x - q.x);
    place(p, { x: q.x, y: q.y, angle: toPit }, 15);
    p.input = { throttle: 1, brake: 0, steer: 0 };
    for (let k = 0; k < 120; k++) g.drive(p);
    assert.ok(!p.inPit, 'went through the pit wall');
});

test('garage cars still drive out of the pit lane', () => {
    const g = new Game(io, [lp('a', 'cadillac')], monza, QUALI, () => {}, 'quali');
    const p = g.players.a, s0 = pitS(p);
    p.box = null; p.stop = null; // no box: pit assist off (this test drives the lane itself); off its 'wait' too
    p.input = FULL;
    for (let k = 0; k < 120; k++) g.drive(p);
    assert.ok(pitS(p) - s0 > 10 * monza.scale, 'garage car could not drive off');
});

test('racing line past the pit entry is not blocked', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    const p = g.players.a;
    const e = monza.pit.path[3], c = Physics.nearestOnTrack(e.x, e.y, monza);
    const ahead = Track.pointAt(monza.path, monza.cum, monza.cum[c.i]);
    place(p, { x: c.px, y: c.py, angle: ahead.angle }, 70);
    const x0 = p.x, y0 = p.y;
    for (let k = 0; k < 60; k++) g.drive(p);
    assert.ok(Math.hypot(p.x - x0, p.y - y0) / monza.scale > 50, 'track car was stopped by the pit barrier');
});

function spy() {
    const events = [];
    return { events, io: { emit: (ev, d) => events.push([ev, d]), volatile: { emit() {} } } };
}
const sectorsOf = (events, id) => events.filter(([ev, d]) => ev === 'sector' && d.id === id).map(([, d]) => d);

test('sectors: three per lap, adding up to the lap time, with personal and session bests', () => {
    const { events, io: sio } = spy();
    const g = new Game(sio, [lp('a'), lp('b')], monza, QUALI, () => {}, 'quali');
    const { a, b } = g.players;
    crossLine(g, a, 10);
    lap(g, a, 10, 90);
    const s = sectorsOf(events, 'a');
    assert.deepStrictEqual(s.map(x => x.sector), [1, 2, 3]);
    close(s.reduce((sum, x) => sum + x.time, 0), 90);
    assert.ok(s.every(x => x.valid && x.personalBest && x.sessionBest));
    assert.deepStrictEqual(a.bestLapSectors, s.map(x => x.time));

    crossLine(g, b, 12);
    lap(g, b, 12, 80);
    assert.ok(sectorsOf(events, 'b').every(x => x.sessionBest), 'faster lap should set session bests');
    lap(g, a, 100, 95);
    const slow = sectorsOf(events, 'a').slice(3);
    assert.ok(slow.every(x => !x.personalBest && !x.sessionBest));
});

test('sectors: an invalid lap never sets a best; the out-lap is untimed', () => {
    const { events, io: sio } = spy();
    const g = new Game(sio, [lp('a')], monza, QUALI, () => {}, 'quali');
    const a = g.players.a;
    a.checkpoint = 0; // on the out-lap, crossing sector lines before the start line
    lap(g, a, 0, 60);
    assert.strictEqual(sectorsOf(events, 'a').length, 0, 'out-lap produced sector times');
    lap(g, a, 60, 90);
    a.lapValid = false;
    lap(g, a, 150, 85);
    const bad = sectorsOf(events, 'a').filter(x => x.lap === 2);
    assert.ok(bad.length === 3 && bad.every(x => !x.valid && !x.personalBest && !x.sessionBest));
    close(a.bestLap, 90);
    assert.strictEqual(a.lastValid, false);
    const timing = events.filter(([ev]) => ev === 'timing').map(([, d]) => d);
    assert.strictEqual(timing.at(-1).valid, false);
});

// A point beside the inside of Monza's tightest bend (a corner cut, not a run wide), `m` metres from the centreline
const bendI = monza.path.reduce((b, _, i) => (Math.abs(Game.bendAt(monza, i)) > Math.abs(Game.bendAt(monza, b)) ? i : b), 0);
const cutAt = (m) => {
    const a = monza.path[bendI], b = monza.path[(bendI + 1) % monza.path.length], h = Math.atan2(b.y - a.y, b.x - a.x);
    const k = Math.sign(Game.bendAt(monza, bendI)); // > 0 turns toward (-sin h, cos h): that side is the inside
    return { x: a.x - Math.sin(h) * k * m * monza.scale, y: a.y + Math.cos(h) * k * m * monza.scale, angle: h };
};
// A point beside Monza's start straight, on the side away from the pit lane, `m` metres from the centreline
const beside = (m) => {
    const s = monza.start, k = monza.pit.trackSide;
    return { x: s.x - Math.sin(s.angle) * k * m * monza.scale, y: s.y + Math.cos(s.angle) * k * m * monza.scale, angle: s.angle };
};
const halfM = monza.width / 2 / monza.scale;  // the drawn road edge (surfaces)
const lineM = (() => { const b = cutAt(1); return Track.edgeAt(monza, Physics.nearestOnTrack(b.x, b.y, monza), b.x, b.y) / monza.scale; })(); // the real white line here (track limits)
function excursion(g, p) {
    for (const m of [0, lineM + 3, 0]) { // on track first so a previous excursion is re-armed
        const at = cutAt(m);
        p.x = at.x; p.y = at.y;
        g.checkLimits(p, Physics.nearestOnTrack(p.x, p.y, monza));
    }
}

test('track limits: one violation per excursion, re-armed back on track', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.release();
    const p = g.players.a;
    const off = cutAt(lineM + 3);
    p.x = off.x; p.y = off.y;
    g.checkLimits(p, Physics.nearestOnTrack(p.x, p.y, monza));
    g.checkLimits(p, Physics.nearestOnTrack(p.x, p.y, monza));
    assert.strictEqual(p.limits, 1);
    excursion(g, p);
    assert.strictEqual(p.limits, 2);
});

test('track limits are the real white line: fully past it on a straight is wide, the lap stops counting', () => {
    const { events, io: sio } = spy();
    const g = new Game(sio, [lp('a')], monza, RACE, () => {});
    g.release();
    // on the main straight (point 5): the car fully past the right-hand white line
    const p = g.players.a, i = 5, q = monza.path[i];
    const h = Math.atan2(monza.path[i + 1].y - q.y, monza.path[i + 1].x - q.x), off = monza.edgeR[i] + (Physics.CAR_HALF_WIDTH_M + 0.3) * monza.scale;
    p.x = q.x - Math.sin(h) * off; p.y = q.y + Math.cos(h) * off;
    g.checkLimits(p, Physics.nearestOnTrack(p.x, p.y, monza));
    // a straight: out of the line, but only "wide" (no strike), the lap stops counting
    assert.strictEqual(p.limits, 0);
    assert.strictEqual(p.lapValid, false);
    assert.ok(events.some(([ev, d]) => ev === 'track_limits' && d.kind === 'wide'));
});

test('the grid sits in the real lanes, inside the white lines', () => {
    for (const t of Object.values(Track.loadAll())) for (const s of t.startPositions) {
        const n = Physics.nearestOnTrack(s.x, s.y, t);
        assert.ok(n.dist + Physics.CAR_HALF_WIDTH_M * t.scale < Track.edgeAt(t, n, s.x, s.y), `: grid slot over the white line`);
    }
});

test('track limits: half a car past the line is not a violation', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    const p = g.players.a, at = cutAt(lineM + 0.5);
    p.x = at.x; p.y = at.y;
    g.checkLimits(p, Physics.nearestOnTrack(p.x, p.y, monza));
    assert.strictEqual(p.limits, 0);
});

test('quali: leaving the track deletes the lap but it is still recorded', () => {
    const { events, io: sio } = spy();
    const g = new Game(sio, [lp('a')], monza, QUALI, () => {}, 'quali');
    const a = g.players.a;
    crossLine(g, a, 10);
    excursion(g, a);
    assert.strictEqual(a.lapValid, false);
    assert.ok(events.some(([ev, d]) => ev === 'track_limits' && d.kind === 'deleted'));
    lap(g, a, 10, 80);
    close(a.lastLap, 80);
    assert.strictEqual(a.bestLap, null);
    lap(g, a, 90, 95);
    close(a.bestLap, 95);
});

test('track limits: quali out-lap and pit lane are exempt', () => {
    const g = new Game(io, [lp('a')], monza, QUALI, () => {}, 'quali');
    const a = g.players.a; // out-lap: lapStart null
    excursion(g, a);
    a.lapStart = 5;
    a.inPit = true;
    const off = cutAt(lineM + 3);
    a.x = off.x; a.y = off.y;
    g.checkLimits(a, Physics.nearestOnTrack(a.x, a.y, monza));
    assert.strictEqual(a.lapValid, true);
});

test('race: three warnings, a flag, then +5 s per violation', () => {
    const { events, io: sio } = spy();
    const g = new Game(sio, [lp('a')], monza, RACE, () => {});
    g.release();
    const p = g.players.a;
    for (let k = 0; k < 6; k++) excursion(g, p);
    const kinds = events.filter(([ev]) => ev === 'track_limits').map(([, d]) => d);
    assert.deepStrictEqual(kinds.map(d => d.kind), ['warning', 'warning', 'warning', 'flag', 'penalty', 'penalty']);
    assert.deepStrictEqual(kinds.slice(0, 3).map(d => d.count), [1, 2, 3]);
    assert.strictEqual(p.penalty, 10);
});

test('race result is re-sorted by finish time plus penalty', () => {
    const g = new Game(io, [lp('a'), lp('b', 'haas')], monza, { maxLaps: 1, qualifying: false }, () => {});
    g.release();
    const { a, b } = g.players;
    a.penalty = 10;
    lap(g, a, 0, 100);
    lap(g, b, 0, 105);
    assert.strictEqual(a.finishOrder, 1, 'a took the flag first');
    g.update();
    assert.strictEqual(b.finishOrder, 1);
    assert.strictEqual(a.finishOrder, 2);
    assert.strictEqual(b.rank, 1);
});

test('race classification works after a driver disconnects', () => {
    const g = new Game(io, [lp('a'), lp('b', 'haas')], monza, { maxLaps: 1, qualifying: false }, () => {});
    g.release();
    lap(g, g.players.a, 0, 100);
    g.removePlayer('b');
    g.update();
    assert.strictEqual(g.players.a.finishOrder, 1);
});

test('kerbs drive like asphalt; further out is grass', () => {
    const g = new Game(io, [lp('a')], flatMonza, RACE, () => {}); // surfaces, not hills: compared with a flat-road step
    const p = g.players.a;
    for (const [m, asphalt] of [[halfM + 1, true], [halfM + 3, false]]) {
        place(p, beside(m), 40);
        p.input = FULL;
        g.beginDrive(p);
        assert.strictEqual(p.pre.grounds.every((q) => q === null), asphalt, `${m.toFixed(1)} m from the centre`);
        g.world.step(g.dt);
        g.drive(p);
    }
});

test('leaving the pit exit onto the track is not a track-limits violation', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.release();
    const p = g.players.a, pit = monza.pit;
    for (let i = pit.path.length - 30; i < pit.path.length; i++) {
        p.x = pit.path[i].x; p.y = pit.path[i].y;
        g.updatePit(p);
        g.checkLimits(p, Physics.nearestOnTrack(p.x, p.y, monza));
    }
    assert.strictEqual(p.limits, 0);
});

test('a sector from a lap deleted later is never a best', () => {
    const { events, io: sio } = spy();
    const g = new Game(sio, [lp('a')], monza, QUALI, () => {}, 'quali');
    const a = g.players.a, cps = monza.checkpoints;
    crossLine(g, a, 10);
    for (let k = 1; k <= monza.sectorCps[1]; k++) { g.time = 10 + k; a.x = cps[k].x; a.y = cps[k].y; g.checkLapProgress(a); }
    assert.ok(sectorsOf(events, 'a')[0].sessionBest, 'S1 looked purple live');
    assert.strictEqual(g.bestSectorIds[0], 'a');
    const wide = cutAt(lineM + 3); a.x = wide.x; a.y = wide.y; // runs wide in S2: lap deleted
    g.checkLimits(a, Physics.nearestOnTrack(a.x, a.y, monza));
    assert.deepStrictEqual(g.bestSectors, [null, null, null], 'deleted lap stops counting at once');
    lap(g, a, 10 + monza.sectorCps[1], 80);  // finishes the deleted lap (and drives on into the next)
    assert.deepStrictEqual(a.bestSectors, [null, null, null]);
    const timing = events.filter(([ev]) => ev === 'timing').map(([, d]) => d).at(-1);
    assert.deepStrictEqual(timing.sessionBest, [null, null, null], 'no best from the deleted lap at the line');
});

// Drive p from the line to the end of sector 1 in `secs` seconds (quali: crosses the line first)
function sector1(g, p, start, secs) {
    crossLine(g, p, start);
    const cps = g.track.checkpoints, end = g.track.sectorCps[1];
    for (let k = 1; k <= end; k++) { g.time = start + (secs * k) / end; p.x = cps[k].x; p.y = cps[k].y; g.checkLapProgress(p); }
}
const bestEvents = (events) => events.filter(([ev]) => ev === 'session_best').map(([, d]) => d);

test('live session best: a faster sector 1 takes purple the moment it is set, mid-lap, and everyone is told', () => {
    const { events, io: sio } = spy();
    const g = new Game(sio, [lp('a'), lp('b')], monza, QUALI, () => {}, 'quali');
    const { a, b } = g.players;
    sector1(g, a, 10, 30);
    assert.deepStrictEqual([g.bestSectorIds[0], g.bestSectors[0]], ['a', 30], 'A holds S1 before finishing the lap');
    sector1(g, b, 20, 28);
    assert.deepStrictEqual([g.bestSectorIds[0], g.bestSectors[0]], ['b', 28], 'B takes S1 while A is still on track');
    const last = bestEvents(events).at(-1);
    assert.deepStrictEqual([last.bestSectorIds[0], last.sessionBest[0]], ['b', 28]);
    assert.deepStrictEqual(g.initPayload().bestSectorIds[0], 'b', 'late joiners see the live holder');
});

test('live session best: a lap deleted for track limits hands purple back to the previous holder', () => {
    const { events, io: sio } = spy();
    const g = new Game(sio, [lp('a'), lp('b')], monza, QUALI, () => {}, 'quali');
    const { a, b } = g.players;
    crossLine(g, a, 10);
    lap(g, a, 10, 90);                                  // A: valid lap, S1 ≈ 30 s
    const aS1 = a.bestSectors[0];
    sector1(g, b, 200, 25);
    assert.strictEqual(g.bestSectorIds[0], 'b');
    const wide = cutAt(lineM + 3); b.x = wide.x; b.y = wide.y; // B runs wide: lap deleted
    g.checkLimits(b, Physics.nearestOnTrack(b.x, b.y, monza));
    assert.strictEqual(b.lapValid, false);
    assert.deepStrictEqual([g.bestSectorIds[0], g.bestSectors[0]], ['a', aS1]);
    assert.strictEqual(bestEvents(events).at(-1).bestSectorIds[0], 'a');
});

test('race: a cut lap stays on the board but no longer counts for the fastest lap', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.release();
    const p = g.players.a;
    excursion(g, p);
    assert.strictEqual(p.limits, 1);
    assert.strictEqual(p.lapValid, false);
});

test('jump start: moving before lights out costs 10 s, once', () => {
    const { events, io: sio } = spy();
    const g = new Game(sio, [lp('a')], monza, { ...RACE, formationLap: false }, () => {}); // the lights on the grid (no formation lap first)
    const p = g.players.a;
    p.input = FULL;
    for (let k = 0; k < 60; k++) g.update(); // lights still on
    assert.strictEqual(p.penalty, 10);
    assert.strictEqual(events.filter(([ev, d]) => ev === 'track_limits' && d.kind === 'jump').length, 1);
    assert.strictEqual(g.time, 0, 'race clock must not run before lights out');
});

test('waiting for the lights: no penalty, and the reaction time is reported', () => {
    const { events, io: sio } = spy();
    const g = new Game(sio, [lp('a')], monza, RACE, () => {});
    const p = g.players.a;
    for (let k = 0; k < 30; k++) g.update();
    g.release();
    for (let k = 0; k < 15; k++) g.update(); // 0.25 s
    p.input = FULL;
    g.update();
    assert.strictEqual(p.penalty, 0);
    const r = events.filter(([ev]) => ev === 'reaction').map(([, d]) => d);
    assert.strictEqual(r.length, 1);
    assert.ok(Math.abs(r[0].time - 0.25) < 0.02, `reaction ${r[0].time}`);
});

// DRS zone 0 at Monza is the main straight; s values are lap distances from the start line
const Z = () => monza.drsZones[0];
const lapPos = (s) => { const q = Track.pointAt(monza.path, monza.cum, monza.startS + s); return { x: q.x, y: q.y, angle: q.angle }; };

test('DRS: within 1 s at detection, from lap 2, opens on the button, closes on the brake', () => {
    const g = new Game(io, [lp('a'), lp('b', 'haas')], monza, RACE, () => {});
    g.release();
    const { a, b } = g.players, z = Z(), d = z.detectS, sc = monza.scale;
    a.lap = b.lap = 1;
    g.time = 50; g.updateDrs(a, d - sc, d + sc);           // a crosses detection first: nobody ahead
    g.time = 50.6; g.updateDrs(b, d - sc, d + sc);         // b 0.6 s behind: eligible
    const inZone = z.startS + 50 * sc;
    b.input = { throttle: 1, brake: 0, steer: 0, drs: false };
    g.updateDrs(b, inZone - sc, inZone);
    assert.ok(b.drsAvailable && !b.drs, 'available but not opened yet');
    b.input.drs = true;
    g.updateDrs(b, inZone, inZone + sc);
    assert.ok(b.drs, 'button opens DRS');
    b.input = { throttle: 0, brake: 1, steer: 0, drs: true };
    g.updateDrs(b, inZone + sc, inZone + 2 * sc);
    assert.ok(!b.drs, 'braking closes DRS');
    a.input = { throttle: 1, brake: 0, steer: 0, drs: true };
    g.updateDrs(a, inZone - sc, inZone);
    assert.ok(!a.drsAvailable && !a.drs, 'leader has no DRS');
});

test('DRS: not on lap 1, and more than 1 s behind is not enough', () => {
    const g = new Game(io, [lp('a'), lp('b', 'haas')], monza, RACE, () => {});
    g.release();
    const { a, b } = g.players, z = Z(), d = z.detectS, sc = monza.scale, inZone = z.startS + 50 * sc;
    g.time = 20; g.updateDrs(a, d - sc, d + sc);
    g.time = 20.5; g.updateDrs(b, d - sc, d + sc);
    b.input = { throttle: 1, brake: 0, steer: 0, drs: true };
    g.updateDrs(b, inZone - sc, inZone);
    assert.ok(!b.drs, 'no DRS on lap 1');
    a.lap = b.lap = 1;
    g.time = 100; g.updateDrs(a, d - sc, d + sc);
    g.time = 101.5; g.updateDrs(b, d - sc, d + sc);
    g.updateDrs(b, inZone - sc, inZone);
    assert.ok(!b.drsAvailable, '1.5 s behind is too far');
});

test('DRS: eligibility is judged afresh each lap; crossing detection in the pit lane leaves the car with none', () => {
    const g = new Game(io, [lp('a'), lp('b', 'haas')], monza, RACE, () => {});
    g.release();
    const { a, b } = g.players, z = Z(), d = z.detectS, sc = monza.scale, inZone = z.startS + 50 * sc;
    a.lap = b.lap = 1;
    g.time = 50; g.updateDrs(a, d - sc, d + sc);
    g.time = 50.5; g.updateDrs(b, d - sc, d + sc);
    assert.ok(b.drsEligible[0], 'lap N: 0.5 s behind, eligible');
    g.time = 150; g.updateDrs(a, d - sc, d + sc);           // next lap: b is in the pit lane at detection, 50 s behind
    g.time = 200; b.inPit = true; g.updateDrs(b, d - sc, d + sc);
    b.inPit = false; b.input = { throttle: 1, brake: 0, steer: 0, drs: true };
    g.updateDrs(b, inZone - sc, inZone);                    // back on track in the zone
    assert.ok(!b.drsAvailable && !b.drs, 'last lap\'s eligibility carried through the pit lane');
});

test('DRS: two cars across detection in one tick are ordered by when each crossed, not by who the server moved first', () => {
    const g = new Game(io, [lp('a'), lp('b', 'haas')], monza, RACE, () => {});
    g.release();
    const { a, b } = g.players, d = Z().detectS, sc = monza.scale;
    a.lap = b.lap = 1;
    g.time = 60;
    g.updateDrs(b, d - 2.5 * sc, d + 0.5 * sc);   // b crossed late in the tick: behind
    g.updateDrs(a, d - 0.5 * sc, d + 2.5 * sc);   // a crossed early in the same tick: ahead, nobody in front of it
    assert.ok(!a.drsEligible[0], 'the leader got DRS from the car behind it');
    assert.ok(b.drsEligible[0], 'the car a fraction behind got none');
});

test('DRS: a car that left the race gives none; a dead heat at detection gives the second car DRS', () => {
    const g = new Game(io, [lp('a'), lp('b', 'haas'), lp('c', 'ferrari')], monza, RACE, () => {});
    g.release();
    const { a, b, c } = g.players, d = Z().detectS, sc = monza.scale;
    a.lap = b.lap = c.lap = 1;
    g.time = 70; g.updateDrs(a, d - sc, d + sc);
    g.removePlayer('a');
    g.time = 70.5; g.updateDrs(b, d - sc, d + sc);
    assert.ok(!b.drsEligible[0], 'DRS from a car no longer in the race');
    g.time = 90; g.updateDrs(b, d - sc, d + sc);
    g.updateDrs(c, d - sc, d + sc);                         // same tick, same spot: a dead heat
    assert.ok(c.drsEligible[0], 'neither car of a dead heat got DRS');
});

test('DRS: free to use in the zones in qualifying', () => {
    const g = new Game(io, [lp('a')], monza, QUALI, () => {}, 'quali');
    const a = g.players.a, inZone = Z().startS + 50 * monza.scale;
    a.input = { throttle: 1, brake: 0, steer: 0, drs: true };
    g.updateDrs(a, inZone - monza.scale, inZone);
    assert.ok(a.drs);
    g.updateDrs(a, Z().endS + 10 * monza.scale, Z().endS + 11 * monza.scale);
    assert.ok(!a.drs && !a.drsAvailable, 'closes after the zone');
});

test('slipstream: right behind another car cuts drag; alongside or far behind does not', () => {
    const g = new Game(io, [lp('a'), lp('b', 'haas'), lp('c', 'mclaren')], monza, RACE, () => {});
    g.release();
    const { a, b, c } = g.players, sc = monza.scale;
    Object.assign(a, lapPos(1000 * sc));
    Object.assign(b, lapPos(985 * sc));    // 15 m behind a
    Object.assign(c, lapPos(800 * sc));    // 200 m behind
    g.updateTow();
    assert.ok(b.tow > 0.05, `tow ${b.tow}`);
    assert.strictEqual(a.tow, 0);
    assert.strictEqual(c.tow, 0);
    const side = lapPos(1000 * sc);
    Object.assign(b, { x: side.x - Math.sin(side.angle) * 4 * sc, y: side.y + Math.cos(side.angle) * 4 * sc, angle: side.angle });
    g.updateTow();
    assert.strictEqual(b.tow, 0, 'alongside is no tow');
});

test('fast update: compact per-car arrays with flags, at most CAR_BYTES per car (velocity, tow, lastSeq for prediction, wear, pit stop)', () => {
    let pkt = null;
    const io2 = { emit() {}, volatile: { emit(ev, d) { if (ev === 'game_state') pkt = d; } } };
    const g = new Game(io2, [lp('a'), lp('b', 'haas')], monza, QUALI, () => {}, 'quali'), s0 = g.seq; // numbers on from earlier sessions
    g.update();
    assert.strictEqual(pkt.s, s0 + 1);
    assert.strictEqual(typeof pkt.t, 'number');
    assert.strictEqual(pkt.c.length, 2);
    const a = pkt.c.find(e => e[0] === g.index.a);
    assert.strictEqual(a.length, 23); // … and the rigid body (height, tilt, vertical speed, spin)
    const F = Game.FLAGS;
    assert.strictEqual(a[6] & (F.inPit | F.limiter | F.ghost), F.inPit | F.limiter | F.ghost, 'garage car: in pit, limiter, ghost');
    for (const e of pkt.c) assert.ok(JSON.stringify(e).length <= CAR_BYTES, `${JSON.stringify(e).length} bytes`);
    assert.deepStrictEqual(g.initPayload().index, g.index);
});

test('info update: everything first, then only what changed, at most 10 Hz', () => {
    const metas = [];
    const io2 = { emit(ev, d) { if (ev === 'game_meta') metas.push(d); }, volatile: { emit() {} } };
    const g = new Game(io2, [lp('a')], monza, RACE, () => {});
    g.release();
    g.update();
    assert.strictEqual(metas.length, 1);
    assert.deepStrictEqual(Object.keys(metas[0].a).sort(), [...Game.META_FIELDS].sort());
    for (let k = 0; k < 5; k++) g.update();
    assert.strictEqual(metas.length, 1, 'nothing changed: no update');
    g.players.a.penalty = 5;
    g.update(); // seq 7: due
    assert.deepStrictEqual(metas[1], { a: { penalty: 5 } });
});

test('late joiners get every field from game_init', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    const p = g.initPayload().players.a;
    for (const f of Game.META_FIELDS) assert.ok(f in p, `${f} missing from game_init`);
});

test('fast update clock keeps running through the race countdown; race time rides in g', () => {
    const pkts = [];
    const io2 = { emit() {}, volatile: { emit(ev, d) { if (ev === 'game_state') pkts.push(d); } } };
    const g = new Game(io2, [lp('a'), lp('b', 'haas')], monza, RACE, () => {});
    assert.ok(g.frozen, 'race starts frozen behind the lights');
    g.update(); g.update();
    assert.ok(pkts[1].t > pkts[0].t, `clock stuck at ${pkts[0].t}`);
    assert.strictEqual(pkts[1].g, 0, 'race clock waits for lights out');
});

test('race gaps never shrink down the order (cars timed at different checkpoints)', () => {
    const g = new Game(io, [lp('a'), lp('b'), lp('c')], monza, { maxLaps: 5, qualifying: false }, () => {});
    const { a, b, c } = g.players;
    Object.assign(a, { lap: 1, checkpoint: 3, progress: 19, passTimes: { 17: 90, 18: 96, 19: 100 } });
    Object.assign(b, { lap: 1, checkpoint: 3, progress: 19, passTimes: { 19: 100.95 } });   // +0.95 at checkpoint 19
    Object.assign(c, { lap: 1, checkpoint: 2, progress: 18, passTimes: { 18: 96.08 } });    // +0.08 at checkpoint 18
    g.updateRanks();
    assert.deepStrictEqual([a.rank, b.rank, c.rank], [1, 2, 3]);
    close(b.gap, 0.95);
    assert.ok(c.gap >= b.gap, `P3 gap ${c.gap} below P2 gap ${b.gap}`);
});

test('a player whose inputs stop arriving (tab hidden, connection lost) lets go of the controls', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.frozen = false;
    g.handleInput('a', { throttle: 1, brake: 0, steer: 0.5, drs: true });
    for (let k = 0; k < 10; k++) g.update();
    assert.strictEqual(g.players.a.input.throttle, 1, 'recent input is kept');
    for (let k = 0; k < 30; k++) g.update();
    assert.deepStrictEqual(g.players.a.input, { throttle: 0, brake: 0, steer: 0, drs: false });
});

test('race ends 60 s after the winner even if a car never finishes; it is classified DNF, last', () => {
    let ended = 0;
    const g = new Game(io, [lp('a'), lp('b'), lp('c')], monza, { maxLaps: 3, qualifying: false }, () => { ended++; });
    g.frozen = false;
    const { a, b, c } = g.players;
    Object.assign(a, { lap: 3, finished: true, finishTime: 100, finishOrder: 1 });
    g.winnerCount = 1;
    g.time = 100;
    g.firstFinishAt = 100;
    Object.assign(c, { progress: 30 });
    Object.assign(b, { progress: 20 });
    for (let k = 0; k < 59 * 60; k++) g.update();
    assert.strictEqual(ended, 0, 'still waiting for the others');
    for (let k = 0; k < 2 * 60; k++) g.update();
    assert.ok(ended >= 1, 'race over'); // the real loop stops at the first call
    assert.ok(b.dnf && c.dnf && !a.dnf);
    assert.deepStrictEqual([a.finishOrder, c.finishOrder, b.finishOrder], [1, 2, 3], 'DNF ordered by distance covered');
});

test('jump start: a car shunted off its slot by the car behind is not penalised', () => {
    const { events, io: sio } = spy();
    const g = new Game(sio, [lp('a'), lp('b', 'haas')], monza, RACE, () => {});
    const a = g.players.a;
    for (let k = 0; k < 30; k++) {
        a.x += 0.2 * monza.scale; // pushed forward, no throttle of its own
        g.update();
    }
    assert.strictEqual(a.penalty, 0);
    assert.strictEqual(events.filter(([ev, d]) => ev === 'track_limits' && d.kind === 'jump').length, 0);
});

test('late joiner: game_init carries the quali clock and the session-best sectors', () => {
    const g = new Game(io, [lp('a')], monza, QUALI, () => {}, 'quali');
    g.time = 100;
    g.bestSectors = [30.1, 40.2, 25.3];
    const init = g.initPayload();
    assert.deepStrictEqual([init.session.phase, init.session.qphase, init.session.format, init.session.segment], ['QUALIFYING', 'running', 'short', 1]);
    assert.ok(Math.abs(init.session.endsInMs - (g.quali.endsAt - 100) * 1000) < 1e-6);
    assert.deepStrictEqual(init.bestSectors, [30.1, 40.2, 25.3]);
    assert.strictEqual(new Game(io, [lp('a')], monza, RACE, () => {}).initPayload().session, null);
});

test('input queue: one input per tick in order; a missing input is guessed in its own slot so server and client stay tick-aligned', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.frozen = false;
    const a = g.players.a, inp = (seq, steer) => ({ seq, steer, throttle: 1, brake: 0, drs: false });
    g.handleInputs('a', [inp(2, 0.2), inp(1, 0.1), inp(3, 0.3)]);   // out of order
    g.handleInputs('a', [inp(1, 0.9), inp(2, 0.9), inp(3, 0.9)]);   // redundant resend: ignored
    g.update();
    assert.strictEqual(a.lastSeq, 1);
    assert.strictEqual(a.input.steer, 0.1);
    g.update(); g.update();
    assert.strictEqual(a.lastSeq, 3);
    assert.strictEqual(a.input.steer, 0.3, 'resent copies never replace the original');
    const s0 = a.starve;
    g.update();
    assert.strictEqual(a.lastSeq, 4, 'input 4 missing: its slot runs on a repeat of input 3');
    assert.strictEqual(a.input.steer, 0.3);
    assert.strictEqual(a.starve, s0 + 1);
    g.handleInputs('a', [inp(4, 0.9), inp(5, 0.5)]);                // 4 arrives too late: its slot is gone
    g.update();
    assert.strictEqual(a.lastSeq, 5);
    assert.strictEqual(a.input.steer, 0.5);
    g.handleInputs('a', [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].map((s) => inp(s, 0)));
    g.update();
    assert.strictEqual(a.lastSeq, 9, 'queue capped at 8: skips ahead to the newest eight');
    g.handleInputs('a', [inp(6, 0.5)]);
    g.update();
    assert.strictEqual(a.lastSeq, 10, 'an input older than one already applied is never applied');
});

// A bogus far-ahead seq (a modded client, a corrupt packet) once made every real input after it "old": the car ran on
// guessed repeats of its last input for the rest of the session
test('input queue: one absurd seq does not lock the driver out of their own car', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.frozen = false;
    const a = g.players.a, inp = (seq, steer) => ({ seq, steer, throttle: 1, brake: 0, drs: false });
    g.handleInputs('a', [inp(1, 0.1), inp(2, 0.1)]);
    g.update(); g.update();
    g.handleInputs('a', [inp(1e15, 1)]);
    for (let s = 3; s < 40; s++) { g.handleInputs('a', [inp(s, -0.5)]); g.update(); }
    assert.strictEqual(a.input.steer, -0.5, `steer ${a.input.steer}, lastSeq ${a.lastSeq}`);
    assert.ok(a.lastSeq < 100, `lastSeq ${a.lastSeq}`);
});

test('input queue: a lasting latency rise (WiFi gets busier) never locks out the driver\'s controls', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.frozen = false;
    const a = g.players.a, sent = [], wire = [];
    let latency = 2;
    for (let tick = 1; tick <= 240; tick++) {
        if (tick === 60) latency = 4;                                 // ~33 ms more delay, from now on
        const steer = tick >= 120 ? -1 : 0.2;                         // the driver turns hard left mid-lock
        sent.push({ seq: tick, steer, throttle: 1, brake: 0, drs: false });
        wire.push({ at: tick + latency, list: sent.slice(-6) });      // newest + 5 resends, like the client
        for (const pkt of wire.filter((w) => w.at === tick)) g.handleInputs('a', pkt.list);
        g.update();
    }
    assert.strictEqual(a.input.steer, -1, 'the server must be applying the driver\'s current input');
    assert.ok(a.applied >= 240 - 4 - 4, `newest real input applied: ${a.applied}`);
});

test('input queue: a client far behind the server slots (tab stall, reconnect) is re-aligned, not ignored forever', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.frozen = false;
    const a = g.players.a, inp = (seq) => ({ seq, steer: 0, throttle: 1, brake: 0, drs: false });
    g.handleInputs('a', [inp(100)]);
    for (let k = 0; k < 10; k++) g.update();                         // 9 guessed slots: lastSeq 109
    g.handleInputs('a', [inp(101), inp(102)]);
    g.update();
    assert.strictEqual(a.lastSeq, 101);
});

test('input cushion: each car reports the fewest spare inputs the server held over half a second, -1 if it guessed', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.frozen = false;
    const a = g.players.a, inp = (seq) => ({ seq, steer: 0, throttle: 1, brake: 0, drs: false });
    let seq = 0;
    const slackAfter = (ticks, perTick) => {
        for (let k = 0; k < ticks; k++) { g.handleInputs('a', Array.from({ length: perTick(k) }, () => inp(++seq))); g.update(); }
        return g.fastPacket().c[0][14];
    };
    g.handleInputs('a', [inp(++seq), inp(++seq)]);                   // two spare once each tick adds one and uses one
    assert.strictEqual(slackAfter(61, () => 1), 2, 'steady: two spare all window');
    assert.strictEqual(slackAfter(30, (k) => (k === 10 ? 0 : k === 11 ? 2 : 1)), 1, 'one late input eats one spare');
    assert.strictEqual(slackAfter(30, (k) => (k < 3 ? 0 : k < 6 ? 2 : 1)), -1, 'ran dry and guessed');
});

test('input queue: guessing stops when the client goes silent (controls released)', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.frozen = false;
    const a = g.players.a;
    g.handleInputs('a', [{ seq: 1, steer: 0, throttle: 1, brake: 0, drs: false }]);
    for (let k = 0; k < 120; k++) g.update();
    assert.ok(a.lastSeq < 1 + 0.3 * 60 + 2, `${a.lastSeq}`);
    assert.strictEqual(a.input.throttle, 0);
});

test('fast update: worst-case car entry fits the per-car byte budget', () => {
    // Worst case: 20 cars (10 teams x 2) so index 19, coordinates to -10140.444 world units (largest circuit), speed and
    // velocity to -572 (95 m/s x scale 6), angle -3.1416, steer -0.563, every flag, tow 0.19, a 7-digit input seq
    // (~46 h at 60 Hz), wear 0.9999, in service (code 3 is the same width) with 2.9 s to go; the body: height -999.9,
    // tilt -0.7071 each, falling at 99.99 m/s, spinning at 40 rad/s
    const ps = Array.from({ length: 20 }, (_, i) => lp('p' + i, ['ferrari', 'mclaren', 'redbull', 'mercedes', 'astonmartin', 'alpine', 'williams', 'racingbulls', 'sauber', 'haas'][i % 10]));
    const g = new Game(io, ps, monza, { ...RACE, collisions: false }, () => {}); // collisions off: the ghost flag too
    const p = g.players.p19;
    Object.assign(p, { x: -10140.4444, y: -10140.4444, angle: -3.14159, speed: -571.84, steer: -0.5634, vx: -571.84, vy: -571.84, tow: 0.194,
        lastSeq: 9999999, wear: 0.99994, inPit: true, limiter: true, drs: true, drsAvailable: true, finished: true, lapValid: true,
        stop: { phase: 'hold', t: 2.94 }, h: -999.9444, q: [-0.70712, -0.70712, -0.70712, 0], vz: -99.994, w: [-39.9994, -39.9994, -39.9994] });
    const e = g.fastPacket().c.find((c) => c[0] === 19);
    assert.strictEqual(JSON.stringify(e), '[19,-10140.444,-10140.444,-3.1416,-571.8,-0.563,127,-571.8,-571.8,0.19,9999999,0.9999,3,2.9,1,-999.944,-0.7071,-0.7071,-0.7071,-99.99,-39.999,-39.999,-39.999]');
    assert.strictEqual(JSON.stringify(e).length, CAR_BYTES);
    const back = require('../public/js/netcodec.js').decodeFast(require('../public/js/netcodec.js').encodeFast({ s: 1, t: 0, g: 0, c: [e] })).c[0];
    e.forEach((v, i) => assert.ok(Math.abs(back[i] - v) < 0.06, `binary field ${i}: ${back[i]} vs ${v}`));
});

test('fast update carries velocity, tow and the last applied input for reconciliation', () => {
    let pkt = null;
    const io2 = { emit() {}, volatile: { emit(ev, d) { if (ev === 'game_state') pkt = d; } } };
    const g = new Game(io2, [lp('a')], monza, RACE, () => {});
    g.frozen = false;
    for (let k = 0; k < 30; k++) { g.handleInputs('a', [{ seq: 7 + k, steer: 0, throttle: 1, brake: 0, drs: false }]); g.update(); }
    const e = pkt.c[0];
    assert.strictEqual(e.length, 23); // … wear, stop code, stop time, input cushion, the rigid body
    assert.ok(Math.abs(e[7]) + Math.abs(e[8]) > 0, 'velocity present');
    assert.strictEqual(e[10], 36);
    assert.ok(JSON.stringify(e).length <= CAR_BYTES, `${JSON.stringify(e).length} bytes`);
});

test('start() runs the fixed-step loop and reports net_stats once a second', async () => {
    const stats = [];
    const io2 = { emit(ev, d) { if (ev === 'net_stats') stats.push(d); }, volatile: { emit() {} } };
    const g = new Game(io2, [lp('a')], monza, RACE, () => {}), s0 = g.seq; // seq numbers on from earlier sessions
    g.start();
    await new Promise((r) => setTimeout(r, 1150));
    g.stop();
    assert.ok(g.ticker === null, 'stop() clears the ticker');
    assert.strictEqual(stats.length, 1);
    assert.strictEqual(typeof stats[0].tickMs, 'number');
    assert.deepStrictEqual(Object.keys(stats[0].starve), ['a']);
    assert.ok(g.seq - s0 >= 66 && g.seq - s0 <= 71, `${g.seq - s0} ticks in 1.15 s`);
});

test('input queue: re-align after a stall never re-applies inputs from the redundant window', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.frozen = false;
    const a = g.players.a, inp = (seq) => ({ seq, steer: 0, throttle: 1, brake: 0, drs: false });
    const win = (top) => [0, 1, 2, 3, 4, 5].map((k) => inp(top - 5 + k)).filter((i) => i.seq >= 1);
    for (let s = 1; s <= 20; s++) { g.handleInputs('a', win(s)); g.update(); }
    for (let k = 0; k < 12; k++) g.update();                         // client hitch: 12 guessed slots, lastSeq 32
    const applied = [];
    for (let s = 21; s <= 26; s++) { g.handleInputs('a', win(s)); g.update(); applied.push(a.input.seq); }
    assert.ok(applied.every((s) => s === undefined || s > 20), `re-applied ${applied}`);
    assert.deepStrictEqual(applied.filter((s) => s !== undefined), [...new Set(applied.filter((s) => s !== undefined))].sort((x, y) => x - y), 'in order, once each');
});

test('finished and DNF race cars park with zero velocity (remote clients must not dead-reckon them forward)', () => {
    const g = new Game(io, [lp('a'), lp('b')], monza, { maxLaps: 1, qualifying: false }, () => {});
    g.release();
    const { a, b } = g.players;
    Object.assign(a, { vx: 80, vy: 5, speed: 80 });
    lap(g, a, 0, 85);
    assert.ok(a.finished);
    assert.deepStrictEqual([a.vx, a.vy, a.speed], [0, 0, 0], 'finisher parked');
    Object.assign(b, { vx: 60, vy: 0, speed: 60 });
    g.time = 85 + 61;
    g.update();
    assert.ok(b.dnf);
    assert.deepStrictEqual([b.vx, b.vy, b.speed], [0, 0, 0], 'DNF parked');
});

test('session fastest lap: only a faster valid lap takes it; everyone is told who and on which lap', () => {
    const events = [];
    const spyIo = { emit: (ev, d) => { if (ev === 'fastest_lap') events.push(d); }, volatile: { emit() {} } };
    const g = new Game(spyIo, [lp('a'), lp('b')], monza, { maxLaps: 5, qualifying: false }, () => {});
    g.release();
    const { a, b } = g.players;
    lap(g, a, 0, 85);
    lap(g, b, 0, 84);
    lap(g, a, 85, 86);                                 // slower: no change
    b.lapValid = false;
    lap(g, b, 84, 80);                                 // faster but invalid: never counts
    assert.deepStrictEqual(events.map((e) => [e.id, e.lap]), [['a', 1], ['b', 1]]);
    close(events[1].time, 84);
    assert.deepStrictEqual({ id: g.fastestLap.id, lap: g.fastestLap.lap }, { id: 'b', lap: 1 });
    assert.deepStrictEqual(g.initPayload().fastestLap, g.fastestLap, 'late joiners see the holder');
});

test('session best sectors record who set them, and the timing update carries both', () => {
    const timing = [];
    const spyIo = { emit: (ev, d) => { if (ev === 'timing') timing.push(d); }, volatile: { emit() {} } };
    const g = new Game(spyIo, [lp('a'), lp('b')], monza, { maxLaps: 5, qualifying: false }, () => {});
    g.release();
    const { a, b } = g.players;
    lap(g, a, 0, 90);                                  // a: every sector 30 s
    lap(g, b, 0, 87);                                  // b: every sector 29 s
    assert.deepStrictEqual(g.bestSectorIds, ['b', 'b', 'b']);
    assert.deepStrictEqual(timing.at(-1).bestSectorIds, ['b', 'b', 'b']);
    assert.strictEqual(timing.at(-1).fastestLap.id, 'b');
    assert.deepStrictEqual(g.initPayload().bestSectorIds, ['b', 'b', 'b']);
});

test('race results: final time = finish time + penalties, order and gaps after penalties, places changed, DNF last', () => {
    const sent = [];
    const spyIo = { emit: (ev, d) => sent.push([ev, d]), volatile: { emit() {} } };
    const g = new Game(spyIo, [lp('a'), lp('b', 'haas'), lp('c', 'alpine'), lp('d', 'williams')], monza, { maxLaps: 1, qualifying: false }, () => {});
    g.release();
    const { a, b, c, d } = g.players;
    b.penalty = 5;
    lap(g, a, 0, 100);
    lap(g, b, 0, 101);
    lap(g, c, 0, 102);
    g.time = 100 + 61; d.progress = 3;
    g.update();                                         // d never finishes: DNF after the 60 s window
    const res = sent.filter(([ev]) => ev === 'race_results').map(([, r]) => r);
    assert.strictEqual(res.length, 1, 'sent once, when the race is classified');
    const rows = res[0].rows;
    assert.deepStrictEqual(rows.map((r) => r.id), ['a', 'c', 'b', 'd']);
    assert.deepStrictEqual(rows.map((r) => r.position), [1, 2, 3, 4]);
    close(rows[2].finishTime, 101); assert.strictEqual(rows[2].penalty, 5); close(rows[2].total, 106);
    assert.strictEqual(rows[0].gap, null);
    close(rows[1].gap, 2); close(rows[2].gap, 6);
    assert.deepStrictEqual(rows.map((r) => r.change), [0, 1, -1, 0], 'b dropped a place to its penalty, c gained it');
    assert.deepStrictEqual(rows.map((r) => r.dnf), [false, false, false, true]);
    assert.strictEqual(rows[3].total, null);
    assert.strictEqual(rows[0].laps, 1);
    assert.strictEqual(res[0].fastestLapId, 'a');
    assert.ok(!sent.some(([ev, m]) => ev === 'chat_msg' && /Result after penalties|finished P/.test(m.msg)), 'results no longer go to chat');
});

test('collisions off: race cars pass through each other and are sent as ghosts', () => {
    let pkt = null;
    const io2 = { emit() {}, volatile: { emit(ev, d) { if (ev === 'game_state') pkt = d; } } };
    for (const collisions of [true, false]) {
        const g = new Game(io2, [lp('a'), lp('b', 'haas')], monza, { maxLaps: 3, qualifying: false, collisions, ghostStart: false }, () => {});
        g.release();
        const { a, b } = g.players;
        Object.assign(b, { x: a.x + 1, y: a.y, angle: a.angle, vx: 0, vy: 0 }); // overlapping
        const bx = b.x;
        g.update();
        assert.strictEqual(b.x !== bx, collisions, `collisions ${collisions}: pushed apart`);
        assert.strictEqual(!!(pkt.c[0][6] & Game.FLAGS.ghost), !collisions, 'ghost flag');
    }
});

// ---- Collision incidents: who hit whom, judged 2 s after first contact ----
function incidentGame(settings = RACE, mode = 'race') {
    const sent = [];
    const g = new Game({ emit: (ev, d) => sent.push([ev, d]), volatile: { emit() {} } }, [lp('a'), lp('b', 'haas')], monza, settings, () => {}, mode);
    if (mode === 'race') { g.release(); for (const p of [g.players.a, g.players.b]) { p.ghost = false; p.lap = 1; } } // solid, past lap 1: the full 2x blame rule
    return { g, a: g.players.a, b: g.players.b, sent };
}
// On the track at distance s (m) from the line, lat m to the driver's left, moving vFwd forward and vLat leftward (m/s)
function placeAt(p, s, lat, vFwd, vLat = 0) {
    const q = lapPos(s * monza.scale), sc = monza.scale, c = Math.cos(q.angle), si = Math.sin(q.angle);
    Object.assign(p, { x: q.x - si * lat * sc, y: q.y + c * lat * sc, angle: q.angle, speed: vFwd * sc,
        vx: (c * vFwd - si * vLat) * sc, vy: (si * vFwd + c * vLat) * sc });
}
const run = (g, seconds) => { for (let k = 0; k < Math.round(seconds * 60); k++) g.update(); };
const said = (sent, re) => sent.some(([ev, d]) => ev === 'chat_msg' && re.test(d.msg));

test('incident: rear-end — the car behind gets +5 s, the car hit gets nothing', () => {
    const { g, a, b, sent } = incidentGame();
    placeAt(a, 300, 0, 60); placeAt(b, 305, 0, 40);   // a 5 m behind, 20 m/s faster: into b's gearbox
    run(g, 2.2);
    assert.strictEqual(a.penalty, 5);
    assert.strictEqual(b.penalty, 0);
    assert.ok(said(sent, /A hit B, \+5s/), 'no chat verdict');
    assert.ok(sent.some(([ev, d]) => ev === 'track_limits' && d.kind === 'collision' && d.id === 'a' && d.penalty === 5), 'no banner for the guilty driver');
    assert.ok(sent.some(([ev, d]) => ev === 'track_limits' && d.kind === 'hit' && d.id === 'b' && d.by === 'A'), 'no banner for the driver hit');
});

test('incident: side swipe — the car that moved across is to blame, not the one driving straight', () => {
    const { g, a, b } = incidentGame();
    placeAt(a, 300, -1.9 * Physics.CAR_SCALE, 50, 6); placeAt(b, 300, 0, 50); // a level with b, 6 m/s sideways into it
    run(g, 2.2);
    assert.deepStrictEqual([a.penalty, b.penalty], [5, 0]);
});

test('incident: both moving into each other alike is a racing incident; light rubbing is nothing', () => {
    let { g, a, b, sent } = incidentGame();
    placeAt(a, 300, -1.9, 50, 5); placeAt(b, 300, 0, 50, -5);
    run(g, 2.2);
    assert.deepStrictEqual([a.penalty, b.penalty], [0, 0]);
    assert.ok(said(sent, /racing incident/i));
    ({ g, a, b, sent } = incidentGame());
    placeAt(a, 300, -1.95, 50, 1.5); placeAt(b, 300, 0, 50);    // ~5 km/h sideways: wheel-to-wheel
    run(g, 2.2);
    assert.deepStrictEqual([a.penalty, b.penalty], [0, 0]);
    assert.ok(!sent.some(([ev]) => ev === 'chat_msg'), 'light contact reported');
});

test('incident: pushing the other car off the track is +10 s, and the victim gets no track-limits strike for it', () => {
    const { g, a, b, sent } = incidentGame();
    placeAt(a, 300, -1.9 * Physics.CAR_SCALE, 50, 6); placeAt(b, 300, 0, 50); // 1.9 m apart at real car size
    g.update();                                        // contact
    placeAt(b, 300, 30, 50);                             // b ends up well off the track
    run(g, 2.2);
    assert.strictEqual(a.penalty, 10);
    assert.ok(said(sent, /A pushed B off track, \+10s/));
    assert.strictEqual(b.limits, 0, 'victim punished for being pushed off');
    assert.strictEqual(b.penalty, 0);
});

test('incident: long contact is one incident; quali ghosts and collisions-off races are never judged', () => {
    let { g, a, b } = incidentGame();
    for (let k = 0; k < 150; k++) { placeAt(a, 300, -1.9 * Physics.CAR_SCALE, 50, 6); placeAt(b, 300, 0, 50); g.update(); } // 2.5 s leaning on b
    run(g, 2.2);
    assert.strictEqual(a.penalty, 5, 'one incident, one penalty');
    for (const [settings, mode] of [[{ ...RACE, collisions: false }, 'race'], [{ maxLaps: 3, qualifying: true }, 'quali']]) {
        ({ g, a, b } = incidentGame(settings, mode));
        placeAt(a, 300, 0, 60); placeAt(b, 305, 0, 40);
        run(g, 2.2);
        assert.deepStrictEqual([a.penalty, b.penalty], [0, 0], `${mode} judged`);
    }
});

test('incident: contact penalties off — cars still bump, nobody is penalised, a pushed-off victim still gets no strike', () => {
    const { g, a, b, sent } = incidentGame({ ...RACE, contactPenalties: false });
    placeAt(a, 300, -1.9, 50, 6); placeAt(b, 300, 0, 50);
    const bx = b.x;
    g.update();
    assert.notStrictEqual(b.x, bx, 'contact physics off');
    placeAt(b, 300, 30, 50);
    run(g, 2.2);
    assert.deepStrictEqual([a.penalty, b.penalty, b.limits], [0, 0, 0]);
    assert.ok(!sent.some(([ev]) => ev === 'chat_msg'), 'verdict announced with penalties off');
});

test('incident: hitting a car that was already off track or spun is +5 s, not +10 s', () => {
    const { g, a, b } = incidentGame();
    placeAt(a, 300, 0, 30); placeAt(b, 305, 0, 0);
    b.angle += Math.PI;                                   // already spun, stopped on track before the hit
    run(g, 2.2);
    assert.strictEqual(a.penalty, 5);
});

test('incident: a hit still pending when the race ends is counted in the result', () => {
    const { g, a, b } = incidentGame();
    placeAt(a, 300, 0, 60); placeAt(b, 300 + 5 * Physics.CAR_SCALE, 0, 40); // 5 m apart at real car size
    g.update();                                           // contact, verdict 2 s away
    Object.assign(a, { finished: true, finishTime: 100 }); Object.assign(b, { finished: true, finishTime: 101 });
    g.update();
    assert.strictEqual(a.penalty, 5);
});

test('lap: a car passing a checkpoint wide of its circle still gets the lap; a cut far down the road does not', () => {
    const total = monza.cum[monza.path.length], sc = monza.scale, r = monza.checkpoints[0].radius / sc;
    const drive = (cut) => {
        const g = new Game(io, [lp('a')], monza, { ...RACE, maxLaps: 1 }, () => {});
        g.release();
        const p = g.players.a, wide = monza.checkpoints[5].s;
        for (let s = 10 * sc; s <= total + 10 * sc && !p.finished; s += 2 * sc) {
            if (cut && Math.abs(s - wide) < 100 * sc) continue;               // never on the road near cp5
            const q = lapPos(s), off = Math.abs(s - wide) < 40 * sc ? (r + 5) * sc : 0; // wide of cp5's circle
            Object.assign(p, { x: q.x - Math.sin(q.angle) * off, y: q.y + Math.cos(q.angle) * off, lapS: s % total });
            g.checkLapProgress(p);
        }
        return p.finished;
    };
    assert.ok(drive(false), 'wide car missed the checkpoint: one extra lap');
    assert.ok(!drive(true), 'a cut past the checkpoint counted');
});

test('DRS: a car is never within 1 s of itself, and a car in the pit lane gives nobody DRS', () => {
    const g = new Game(io, [lp('a'), lp('b', 'haas')], monza, RACE, () => {});
    g.release();
    const { a, b } = g.players, d = Z().detectS, sc = monza.scale;
    a.lap = b.lap = 1;
    g.time = 100; g.updateDrs(a, d - sc, d + sc);
    g.time = 100.3; g.updateDrs(a, d + sc, d - sc);  // rolls back over the line (spin)
    g.time = 100.6; g.updateDrs(a, d - sc, d + sc);  // and across it again
    assert.ok(!a.drsEligible[0], 'DRS from its own crossing');
    g.time = 200; a.inPit = true; g.updateDrs(a, d - sc, d + sc);
    g.time = 200.5; g.updateDrs(b, d - sc, d + sc);
    assert.ok(!b.drsEligible[0], 'DRS from a car in the pit lane');
});

test('tyres: cars start on their chosen compound (medium by default), wear scaled to the race', () => {
    const g = new Game(io, [{ ...lp('a'), compound: 'S' }, lp('b')], monza, { ...RACE, maxLaps: 10 }, () => {});
    const a = g.players.a, b = g.players.b, lapM = monza.cum[monza.path.length] / monza.scale;
    assert.strictEqual(a.compound, 'S'); assert.strictEqual(b.compound, 'M');
    assert.deepStrictEqual(a.compoundsUsed, ['S']);
    assert.ok(Math.abs(1 / a.wearPerM - 0.40 * lapM * 10) < 1e-6);
    assert.strictEqual(a.wear, 0); assert.strictEqual(a.tyreGrip, 1.06);
});

test('tyres: wear builds while driving and the fast packet carries it', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    const p = g.players.a;
    g.frozen = false; p.input = { throttle: 1, brake: 0, steer: 0 };
    for (let k = 0; k < 120; k++) g.drive(p);
    assert.ok(p.wear > 0 && p.tyreGrip < 1);
    const e = g.fastPacket().c.find((c) => c[0] === g.index.a);
    assert.strictEqual(e[11], +p.wear.toFixed(4));
});

test('tyres: wear off means no wear', () => {
    const g = new Game(io, [lp('a')], monza, { ...RACE, tyreWear: false }, () => {});
    const p = g.players.a;
    p.input = { throttle: 1, brake: 0, steer: 0 };
    for (let k = 0; k < 120; k++) g.drive(p);
    assert.strictEqual(p.wear, 0); assert.strictEqual(p.tyreGrip, 1);
});

test('tyres: the next compound is validated and sent as meta', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.frozen = false; // under way a pick sets the next stop's set (on the grid it fits at once)
    g.setNextCompound('a', 'H'); assert.strictEqual(g.players.a.nextCompound, 'H');
    g.setNextCompound('a', 'X'); assert.strictEqual(g.players.a.nextCompound, 'H');
    for (const f of ['compound', 'nextCompound', 'stops', 'compoundsUsed', 'wearPerM']) assert.ok(Game.META_FIELDS.includes(f), f);
});

// From the road into the pit lane at its entry mouth: follow the middle of the road, turn in at the mouth, at pit-entry speeds
for (const id of Track.TRACK_IDS) {
    test(`${id}: a car turns off the road into the pit entry and drives into the lane without a dead stop`, () => {
        const tr = Track.load(id), pit = tr.pit, sc = tr.scale, T = tr.cum[tr.path.length];
        for (const want of [10, 20]) for (const aim of [6, 8, 12]) { // m/s; metres the pilot looks ahead down the lane
            const g = new Game(io, [lp('a')], tr, RACE, () => {}), p = g.players.a;
            const q = Track.pointAt(tr.path, tr.cum, pit.entryS - 80 * sc), v = want * sc;
            Object.assign(p, { x: q.x, y: q.y, angle: q.angle, vx: Math.cos(q.angle) * v, vy: Math.sin(q.angle) * v, speed: v });
            let onLane = false, s = 0;
            for (let k = 0; k < 60 * 30 && s < 80 * sc; k++) {
                const nt = Physics.nearestOnTrack(p.x, p.y, tr), sTr = tr.cum[nt.i] + nt.t * (tr.cum[nt.i + 1] - tr.cum[nt.i]);
                const np = Physics.nearestOnPath(p.x, p.y, pit.path, false);
                s = pit.cum[np.i] + np.t * (pit.cum[np.i + 1] - pit.cum[np.i]);
                const toMouth = (((pit.entryS - sTr) % T) + T) % T;
                onLane ||= toMouth > T / 2; // down the middle of the road until level with the mouth, then turn in (late and sharp)
                const ah = onLane ? Track.pointAt(pit.path, pit.cum, Math.min(pit.len, s + aim * sc), false) : Track.pointAt(tr.path, tr.cum, sTr + 15 * sc);
                let d = Math.atan2(ah.y - p.y, ah.x - p.x) - p.angle; d = Math.atan2(Math.sin(d), Math.cos(d));
                const vms = p.speed / sc, before = p.speed;
                p.input = { throttle: vms < want ? 1 : 0, brake: vms > want + 2 ? 0.5 : 0, steer: Math.max(-1, Math.min(1, d * 2)) };
                g.drive(p);
                assert.ok(p.speed > before / 2, `${want} m/s, aim ${aim} m: dead stop ${(s / sc).toFixed(0)} m into the lane`);
            }
            assert.ok(s >= 80 * sc && p.inPit, `${want} m/s, aim ${aim} m: not in the pit lane (${(s / sc).toFixed(0)} m along)`);
        }
    });
}

test('cars in the pit lane never make contact (the game drives them: no penalty for a pit assist bump)', () => {
    const g = new Game(io, [lp('a'), lp('b')], monza, { ...RACE, formationLap: false }, () => {});
    g.release();
    const a = g.players.a, b = g.players.b, m = monza.pit.path[Math.floor(monza.pit.path.length / 2)];
    for (const p of [a, b]) Object.assign(p, { x: m.x, y: m.y, vx: 0, vy: 0, speed: 0, inPit: true, ghost: false, stop: { phase: 'lane', t: 0, age: 0 } });
    const prev = Drive.updatePitState; Drive.updatePitState = () => {}; // keep them flagged in the lane for this tick
    b.x += 1 * monza.scale;
    try { g.update(); } finally { Drive.updatePitState = prev; }
    assert.strictEqual(g.contacts.size, 0);
});

test('attack (late braking help): a driver beside a car just ahead is attacking; right behind it, far back or ahead is not', () => {
    const g = new Game(io, [lp('a'), lp('b')], monza, { ...RACE, ghostStart: false }, () => {});
    g.update(); g.release();
    const a = g.players.a, b = g.players.b, sc = monza.scale;
    // m metres past the start line, side metres to the driver's left
    const put = (p, m, side) => {
        const q = Track.pointAt(monza.path, monza.cum, monza.startS + m * sc);
        Object.assign(p, { x: q.x - Math.sin(q.angle) * side * sc, y: q.y + Math.cos(q.angle) * side * sc, angle: q.angle, vx: 0, vy: 0, speed: 0 });
    };
    const attacking = (gap, side) => { put(a, 400, side); put(b, 400 + gap, 0); g.update(); return a.attack; };
    assert.strictEqual(attacking(15, 2.5), true);
    assert.strictEqual(attacking(15, 1.7), true, 'still pulled out (it holds down to 1.5 m: no flicker in the braking zone)');
    assert.strictEqual(attacking(15, 1.2), false, 'back in behind it');
    assert.strictEqual(attacking(15, 1.7), false, 'not yet pulled out (a car is 1.6 m wide: from 2 m)');
    assert.strictEqual(attacking(2, 2.5), true, 'alongside');
    assert.strictEqual(attacking(15, 0), false, 'right behind it: braking later would hit it');
    assert.strictEqual(attacking(80, 2.5), false, 'too far back');
    assert.strictEqual(attacking(-15, 2.5), false, 'ahead of it');
    // Sent every tick with the car (the predicted car brakes the same on the same tick, not 10 Hz late)
    attacking(15, 2.5);
    const entry = g.fastPacket().c.find((e) => e[0] === g.index.a);
    assert.ok(entry[6] & Game.FLAGS.attack, 'attack flag in the fast packet');
});

test('track limits judge the tyres, not the car centre: angled with the inside rear tyre still on the white line is legal (FIA: off only with no part on the track)', () => {
    const g = new Game(io, [lp('a')], monza, RACE, () => {});
    g.release();
    const p = g.players.a, i = 5, q = monza.path[i], sc = monza.scale;
    const h = Math.atan2(monza.path[i + 1].y - q.y, monza.path[i + 1].x - q.x);
    const place = (offM, yaw) => { const off = monza.edgeR[i] + offM * sc; Object.assign(p, { x: q.x - Math.sin(h) * off, y: q.y + Math.cos(h) * off, angle: h + yaw, offLimits: false, lapValid: true }); g.checkLimits(p, Physics.nearestOnTrack(p.x, p.y, monza)); return p.lapValid; };
    // centre a car's half-width + 0.1 m past the line: pointing straight, every tyre is past it; drifting out at 15° the inside
    // rear tyre (the wheelbase reaches back across the line) is still on it
    const past = Physics.CAR_HALF_WIDTH_M + 0.1;
    assert.strictEqual(place(past, 0), false, 'straight and fully past: off');
    assert.strictEqual(place(past, 15 * Math.PI / 180), true, 'angled out, inside rear tyre on the line: still on track');
});

test('Parabolica (T11): off on the outside deletes that lap and the next (FIA); off elsewhere only that lap', () => {
    const offAt = (lapM, outside, pushed = false) => {
        const g = new Game(io, [lp('a')], monza, RACE, () => {});
        g.release();
        const p = g.players.a, sc = monza.scale, total = monza.cum[monza.path.length];
        if (pushed) g.incidents.push({ striker: 'b', victim: 'a', at: g.time, off: false, before: false });
        const s = (monza.startS + lapM * sc) % total, i = monza.cum.findIndex((c) => c >= s), a = monza.path[i], b = monza.path[(i + 1) % monza.path.length];
        const h = Math.atan2(b.y - a.y, b.x - a.x), k = Math.sign(Game.bendAt(monza, i)) * (outside ? -1 : 1) || 1;
        const edge = k > 0 ? monza.edgeR[i] : monza.edgeL[i], off = edge + (Physics.CAR_HALF_WIDTH_M + 2) * sc;
        Object.assign(p, { x: a.x - Math.sin(h) * k * off, y: a.y + Math.cos(h) * k * off, angle: h, lapS: s - monza.startS });
        g.checkLimits(p, Physics.nearestOnTrack(p.x, p.y, monza));
        const now = p.lapValid;
        g.newLap(p); const next = p.lapValid;
        g.newLap(p); const after = p.lapValid;
        return [now, next, after];
    };
    assert.deepStrictEqual(offAt(5300, true), [false, false, true], 'Parabolica outside: this lap and the next');
    assert.deepStrictEqual(offAt(2900, true), [false, true, true], 'elsewhere: this lap only');
    assert.deepStrictEqual(offAt(5300, true, true), [true, true, true], 'pushed off there by a rival: neither lap (the striker answers)');
});

// Pit entry gore (painted area between the track and the entry road) and pit exit line: FIA, crossing either is penalised
const lanePoint = (s, lateralM) => { const q = Track.pointAt(monza.pit.path, monza.pit.cum, s, false); return { x: q.x - Math.sin(q.angle) * lateralM * monza.scale, y: q.y + Math.cos(q.angle) * lateralM * monza.scale, angle: q.angle }; };
test('Monza pit entry: the gore lies between the track edge and the entry road; a car on it gets 5 s, once a lap', () => {
    const pit = monza.pit, sc = monza.scale;
    assert.ok(pit.gore && pit.gore.to - pit.gore.from >= 15 * sc && pit.gore.to - pit.gore.from <= 80 * sc, `gore ${pit.gore && ((pit.gore.to - pit.gore.from) / sc).toFixed(0)} m`);
    const { events, io: sio } = spy(), g = new Game(sio, [lp('a')], monza, RACE, () => {});
    g.release();
    const p = g.players.a, s = (pit.gore.from + pit.gore.to) / 2, w = Drive.pitHalf(pit, Physics.nearestOnPath(...Object.values(Track.pointAt(pit.path, pit.cum, s, false)).slice(0, 2), pit.path, false)) / sc;
    const on = lanePoint(s, pit.trackSide * (w + 0.8)); // just outside the lane on the track side: the painted gore
    const n = Physics.nearestOnTrack(on.x, on.y, monza);
    assert.ok(n.dist > Track.edgeAt(monza, n, on.x, on.y), 'probe is off the track');
    Object.assign(p, on);
    g.checkPitLines(p, n);
    assert.strictEqual(p.penalty, 5);
    g.checkPitLines(p, n);
    assert.strictEqual(p.penalty, 5, 'once a lap');
    assert.ok(events.some(([ev, d]) => ev === 'chat_msg' && /pit entry/i.test(d.msg)));
    // in the lane itself, or on the track: nothing
    const g2 = new Game(io, [lp('b')], monza, RACE, () => {}); g2.release();
    const q = g2.players.b;
    for (const at of [lanePoint(s, 0), lanePoint(s, pit.trackSide * (w + 0.8 + 8))]) { Object.assign(q, at); g2.checkPitLines(q, Physics.nearestOnTrack(q.x, q.y, monza)); }
    assert.strictEqual(q.penalty, 0);
});

test('Monza pit exit: leaving the exit road onto the track before the line ends is 5 s; at its end it is not', () => {
    const pit = monza.pit, sc = monza.scale;
    const g = new Game(io, [lp('a')], monza, RACE, () => {}); g.release();
    const p = g.players.a;
    const cross = (s) => { // from the exit road straight onto the track beside it
        Object.assign(p, lanePoint(s, 0), { exiting: true, penalty: 0 });
        g.checkPitLines(p, Physics.nearestOnTrack(p.x, p.y, monza));
        const n = Physics.nearestOnTrack(p.x, p.y, monza), toTrack = pit.trackSide * ((n.dist - Track.edgeAt(monza, n, p.x, p.y)) / sc + 1.5);
        Object.assign(p, lanePoint(s, toTrack));
        g.checkPitLines(p, Physics.nearestOnTrack(p.x, p.y, monza));
        return p.penalty;
    };
    assert.strictEqual(cross(pit.len - 60 * sc), 5, 'across the line');
    assert.strictEqual(cross(pit.len - 20 * sc), 0, 'across the dashes where the road blends into the track');
    assert.strictEqual(cross(pit.len - 1 * sc), 0, 'at the end of the line');
});

// A host restart is a new Game; its packets must number on from the old one's. Numbered from 0 again, a late UDP packet
// from the old session (seq 5000) made each browser's predictor ignore the new session's until it passed 5000: the own
// car froze for as long as the old session had run
test('packet seq runs on across sessions, in step with the tick periods', () => {
    const a = new Game(io, [lp('a')], monza, RACE, () => {});
    a.release();
    for (let k = 0; k < 125; k++) a.update();
    const old = a.seq;
    const b = new Game(io, [lp('a')], monza, RACE, () => {});
    assert.ok(b.seq > old, `new session starts at ${b.seq}, the old one reached ${old}`);
    assert.strictEqual(b.seq % 60, 0, 'same phase for the once-a-second / 10 Hz jobs');
});

// Drive a lap by its checkpoints, ending at startTime + seconds
function lapBy(g, p, startTime, seconds) {
    const cps = g.track.checkpoints;
    for (let k = 1; k <= cps.length; k++) {
        const target = (p.checkpoint + 1) % cps.length;
        g.time = startTime + (seconds * k) / cps.length;
        p.x = cps[target].x; p.y = cps[target].y; p.lapS = null;
        g.checkLapProgress(p);
    }
}

// FIA: once the leader has the flag, every car finishes the next time it crosses the line (a lapped car was made to run
// the full distance, and the 60 s window then classified it DNF)
test('a lapped car takes the flag behind the leader: classified, a lap down, not DNF', () => {
    const { events, io: sio } = spy();
    const g = new Game(sio, [lp('a'), lp('b', 'haas')], monza, { maxLaps: 3, qualifying: false }, () => {});
    g.release();
    const { a, b } = g.players;
    lapBy(g, a, 0, 100); lapBy(g, a, 100, 100); lapBy(g, b, 0, 150);
    lapBy(g, a, 200, 100); // the leader finishes at 300
    lapBy(g, b, 150, 160); // b crosses the line at 310, one lap down
    assert.ok(b.finished && !b.dnf, 'b took the flag');
    g.update();
    const rows = events.find(([e]) => e === 'race_results')[1].rows;
    assert.deepStrictEqual(rows.map((r) => [r.id, r.position, r.dnf, r.lapsDown]), [['a', 1, false, 0], ['b', 2, false, 1]]);
});

test('equal totals: classified in the order they crossed the line, whoever joined first', () => {
    for (const order of [['a', 'b'], ['b', 'a']]) {
        const { events, io: sio } = spy();
        const g = new Game(sio, order.map((id, i) => lp(id, i ? 'haas' : 'ferrari')), monza, { maxLaps: 1, qualifying: false }, () => {});
        g.release();
        const { a, b } = g.players;
        a.penalty = 5;
        lapBy(g, a, 0, 100); lapBy(g, b, 0, 105); // both 105 s
        g.update();
        assert.deepStrictEqual(events.find(([e]) => e === 'race_results')[1].rows.map((r) => r.id), ['a', 'b'], `joined ${order}`);
    }
});

test('live order: a lapped car that took the flag stays behind a lead-lap car still on its last lap', () => {
    const cps = monza.checkpoints;
    const b = { id: 'b', finished: true, finishOrder: 2, lap: 2, checkpoint: 0, x: cps[0].x, y: cps[0].y }; // lapped, flagged
    const c = { id: 'c', finished: false, lap: 2, checkpoint: 5, x: cps[6].x, y: cps[6].y };                // lead lap, last lap
    const a = { id: 'a', finished: true, finishOrder: 1, lap: 3, checkpoint: 0, x: cps[0].x, y: cps[0].y }; // the winner
    assert.deepStrictEqual(Game.rankPlayers([b, c, a], cps).map((p) => p.id), ['a', 'c', 'b']);
});

test('results: no penalty arrows without penalties when a lapped car takes the flag between lead-lap cars', () => {
    const { events, io: sio } = spy();
    const g = new Game(sio, [lp('a'), lp('b', 'haas'), lp('l', 'mclaren')], monza, { maxLaps: 3, qualifying: false }, () => {});
    g.release();
    const { a, b, l } = g.players;
    lapBy(g, a, 0, 100); lapBy(g, a, 100, 100); lapBy(g, b, 0, 101); lapBy(g, b, 101, 101); lapBy(g, l, 0, 150);
    lapBy(g, a, 200, 100); // a wins at 300
    lapBy(g, l, 150, 155); // l, a lap down, flagged at 305
    lapBy(g, b, 202, 101); // b at 303... crossing after l
    g.update();
    const rows = events.find(([e]) => e === 'race_results')[1].rows;
    assert.deepStrictEqual(rows.map((r) => [r.id, r.change]), [['a', 0], ['b', 0], ['l', 0]]);
});

test('a car stopped with no input holds still: parks within 2 s and keeps its heading (no yaw shake turning the view)', () => {
    const g = new Game(io, [lp('a')], monza, { ...RACE, ghostStart: false }, () => {});
    const a = g.players.a;
    g.release();
    const tick = (inp, n) => { for (let k = 0; k < n; k++) { if (k % 6 === 0) g.handleInput('a', inp); g.update(); } };
    tick({ throttle: 1, brake: 0, steer: 0 }, 90); // move a bit
    for (let k = 0; k < 600 && Math.abs(a.speed) > 0.05; k++) tick({ throttle: 0, brake: 1, steer: 0 }, 1); // stop, then let go
    tick({ throttle: 0, brake: 0, steer: 0 }, 120);
    assert.ok(g.world.cars.get(a).parked, 'not parked 2 s after stopping');
    const a0 = a.angle;
    tick({ throttle: 0, brake: 0, steer: 0 }, 600);
    assert.ok(Math.abs(a.angle - a0) < 1e-4, `heading moved ${(a.angle - a0).toFixed(5)} rad in 10 s at rest`);
});

// Seat 1 / seat 2 of a team (render: which of the team's two cars, so its number and livery): dense per team, in race
// order, the same order the garage boxes use
test('seats: dense per team in race order, a lone driver is seat 0', () => {
    const seats = Game.seatOf([lp('a', 'mclaren'), lp('b', 'ferrari'), lp('c', 'mclaren'), lp('d', 'audi')]);
    assert.deepStrictEqual([...seats], [['a', 0], ['b', 0], ['c', 1], ['d', 0]]);
    const g = new Game(io, [lp('x', 'haas'), lp('y', 'haas')], monza, RACE, () => {});
    assert.strictEqual(g.players.x.seat, 0);
    assert.strictEqual(g.players.y.seat, 1);
});

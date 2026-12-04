// Race control: damage, marshal posts, yellow flags, VSC, Safety Car and red flag on a real circuit with bots
const test = require('node:test');
const assert = require('node:assert');
const { newDamage, impact, effects, TERMINAL_MS } = require('../public/js/sim/damage.js');
const Game = require('../src/game/Game');
const Track = require('../src/game/Track');
const RaceControl = require('../src/game/RaceControl');
const { fillGrid, rngOf } = require('../src/game/bots/roster');

test('damage: a touch breaks nothing, a nose hit costs front downforce, a corner hit bends it, a hard hit retires', () => {
    const d = newDamage();
    assert.strictEqual(impact(d, 1.5, 1, 0, true), null);
    const r = impact(d, 12, 1, 0, true, () => 1);
    assert.strictEqual(r.zone, 'front');
    assert.ok(effects(d).front < 1 && effects(d).rear === 1, 'front wing only');
    impact(d, 12, -1, 1, true, () => 1); // rear-left corner
    assert.ok(d.susp[2] > 0 && d.susp[0] === 0, 'rear-left suspension bent');
    assert.ok(effects(d).grip[2] < 1);
    assert.strictEqual(effects(d).power, 1);
    impact(d, TERMINAL_MS, 0, 1, false, () => 1);
    assert.ok(d.out && effects(d).power === 0, 'out');
    assert.strictEqual(impact(d, 30, 1, 0, true), null, 'nothing more once out');
});

test('marshal posts: in lap order, numbered, at most ~300 m apart, beside the road', () => {
    const t = Track.load('monza'), posts = RaceControl.posts(t), L = t.cum[t.path.length], sc = t.scale;
    assert.ok(posts.length >= 15 && posts.length <= 60, `${posts.length} posts`);
    posts.forEach((p, k) => assert.strictEqual(p.n, k + 1));
    for (let k = 0; k < posts.length; k++) {
        const gap = ((posts[(k + 1) % posts.length].s - posts[k].s) % L + L) % L;
        assert.ok(gap <= 310 * sc, `gap after post ${k + 1}: ${(gap / sc).toFixed(0)} m`);
    }
});

const race = (n, seed = 3, extra = []) => {
    const io = { events: [], emit(k, e) { this.events.push([k, e]); }, volatile: { emit() {} } };
    const g = new Game(io, [...extra, ...fillGrid([], 'medium', seed).slice(0, n)], Track.load('monza'), { maxLaps: 20, qualifying: false, collisions: true, ghostStart: false, formationLap: false, rng: rngOf(seed) }, () => {});
    g.update(); g.release();
    return { g, io, run: (s, until = () => false) => { for (let k = 0; k < 60 * s && !until(); k++) g.update(); } };
};

test('a car out on the road: double yellow, the Safety Car, the queue, then green', () => {
    const { g, io, run } = race(8);
    run(40);
    const victim = Object.values(g.players).find((p) => p.rank === 4);
    g.rc.retire(victim, 'test');
    run(1);
    assert.strictEqual(g.rc.mode, 'sc');
    run(3);
    assert.ok(g.rc.postFlags.includes(RaceControl.FLAG.double), 'double yellow at the post before it');
    run(240, () => g.rc.mode === 'green');
    assert.strictEqual(g.rc.mode, 'green', `still ${g.rc.mode}`);
    const msgs = io.events.filter(([k]) => k === 'race_control').map(([, e]) => e.text);
    for (const m of ['Safety Car deployed', 'Safety Car in this lap', 'Green flag']) assert.ok(msgs.includes(m), `${m}: ${msgs.join(' | ')}`);
    assert.ok(victim.finished && victim.dnf, 'craned away, out of the race');
    assert.strictEqual(Object.values(g.players).sort((a, b) => a.rank - b.rank).at(-1), victim, 'classified last');
});

test('a car stopped on the road (not out): double yellow, then the VSC, VSC ending and green', () => {
    const human = { id: 'h', username: 'Stalled', teamId: 'ferrari' };
    const { g, io, run } = race(6, 5, [human]);
    run(30, () => g.rc.mode === 'vsc');
    assert.strictEqual(g.rc.mode, 'vsc');
    assert.ok(Object.values(g.players).filter((p) => p.isBot).every((p) => typeof p.vscDelta === 'number'));
    run(50, () => g.rc.mode === 'green');
    const msgs = io.events.filter(([k]) => k === 'race_control').map(([, e]) => e.text);
    assert.ok(msgs.includes('VSC ending') && msgs.includes('Green flag'), msgs.join(' | '));
    const pens = io.events.filter(([k, e]) => k === 'track_limits' && e.kind === 'rc_penalty' && g.players[e.id].isBot);
    assert.strictEqual(pens.length, 0, 'bots keep to the VSC delta');
});

test('three cars out within 10 s: red flag, onto the grid in order, a standing restart, laps kept', () => {
    const { g, io, run } = race(8, 7);
    run(60);
    const cars = Object.values(g.players).sort((a, b) => a.rank - b.rank);
    const laps = Object.fromEntries(cars.map((p) => [p.id, p.lap]));
    for (const p of cars.slice(5, 8)) g.rc.retire(p, 'test');
    run(1);
    assert.strictEqual(g.rc.mode, 'red');
    run(21);
    assert.strictEqual(g.rc.mode, 'restart');
    assert.ok(g.frozen);
    const order = cars.slice(0, 5);
    order.forEach((p, k) => assert.strictEqual(p.x, g.track.startPositions[k].x, `${p.username} on slot ${k + 1}`));
    run(10, () => g.rc.mode === 'green');
    assert.strictEqual(g.rc.mode, 'green');
    assert.ok(!g.frozen);
    for (const p of order) assert.strictEqual(p.lap, laps[p.id], 'laps done kept');
    assert.ok(io.events.some(([k, e]) => k === 'lights' && e.count === 5));
    run(20);
    assert.ok(order.every((p) => !p.finished && Math.abs(p.speed) > 0), 'racing again');
});

// ---------- edge cases ----------
const IDS = Object.keys(require('../data/tracks/circuits.json'));

test('marshal posts on every circuit: finite positions off the road, numbered, none closer than 20 m', () => {
    for (const id of IDS) {
        const t = Track.load(id), P = RaceControl.posts(t), L = t.cum[t.path.length];
        assert.ok(P.length >= 8, `${id}: ${P.length}`);
        for (const p of P) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.angle), `${id} post ${p.n}`);
        const s = P.map((p) => p.s).sort((a, b) => a - b);
        for (let k = 1; k < s.length; k++) assert.ok(s[k] - s[k - 1] >= 20 * t.scale || L - s[k] + s[0] < 0, `${id}: posts ${(s[k] - s[k - 1]) / t.scale} m apart`);
    }
});

test('damage: bad input breaks nothing', () => {
    for (const v of [undefined, null, NaN, -5, 0, Infinity * 0]) assert.strictEqual(impact(newDamage(), v, 1, 0, true), null, `${v}`);
    assert.strictEqual(effects(null), null);
    const d = newDamage();
    impact(d, 15, 0, 0, true, () => 1); // no direction: still one face, no crash
    assert.ok(Object.values(effects(d)).flat().every(Number.isFinite));
});

// Two cars side by side in a crafted state: race control's own judgement, no driving
const pair = (mode) => {
    const human = { id: 'h', username: 'H', teamId: 'ferrari' }, other = { id: 'o', username: 'O', teamId: 'haas' };
    const { g, io } = race(0, 1, [human, other]);
    const [a, b] = [g.players.h, g.players.o], sc = g.track.scale;
    Object.assign(a, { lap: 3, lapS: 1000 * sc, speed: 60 * sc }); Object.assign(b, { lap: 3, lapS: 1005 * sc, speed: 60 * sc });
    g.time = 100;
    if (mode) g.rc.mode = mode;
    const pens = () => io.events.filter(([k, e]) => k === 'track_limits' && e.kind === 'rc_penalty').map(([, e]) => e);
    return { g, a, b, sc, pens, pass: () => { g.rc.updateOvertakes([a, b]); a.lapS = 1010 * sc; g.rc.updateOvertakes([a, b]); } };
};

test('overtakes: under the Safety Car and the VSC +5 s, green flag nothing, past a stricken car nothing', () => {
    let c = pair(null); c.pass(); assert.strictEqual(c.pens().length, 0, 'green');
    c = pair('vsc'); c.pass(); assert.deepStrictEqual(c.pens().map((e) => e.id), ['h'], 'vsc');
    c = pair('sc'); c.g.rc.safetyCar = { picked: true }; c.pass(); assert.deepStrictEqual(c.pens().map((e) => e.id), ['h'], 'sc');
    c = pair('sc'); c.g.rc.safetyCar = { picked: false }; c.pass(); assert.strictEqual(c.pens().length, 0, 'before the leader is picked up: cars are waved past');
    c = pair('vsc'); c.b.hz = 2; c.pass(); assert.strictEqual(c.pens().length, 0, 'the stricken car');
    c = pair('sc'); c.g.rc.safetyCar = { picked: true, unlap: true }; c.a.lapsDown = 1; c.pass(); assert.strictEqual(c.pens().length, 0, 'lapped car unlapping');
});

test('overtakes under yellow: +5 s where the post shows yellow', () => {
    const c = pair(null), k = c.g.rc.postAt(c.a.lapS);
    c.g.rc.postFlags[k] = RaceControl.FLAG.yellow;
    c.pass();
    assert.deepStrictEqual(c.pens().map((e) => e.id), ['h']);
});

test('blue flags: shown to the lapped car, a warning at 6 s, +5 s at 14 s and every 10 s after; cleared once passed', () => {
    const c = pair(null), cps = c.g.track.checkpoints.length;
    Object.assign(c.b, { progress: 3 * cps + 2, lapS: 990 * c.sc, speed: 60 * c.sc }); // a lap up, 10 m behind on the road
    Object.assign(c.a, { progress: 2 * cps + 2 });
    const tick = (s) => { for (let k = 0; k < 60 * s; k++) c.g.rc.updateBlue([c.a, c.b]); };
    tick(0.1);
    assert.strictEqual(c.a.blueFor, 'o');
    assert.strictEqual(c.b.blueFor, null, 'the faster car gets no blue');
    tick(14);
    assert.strictEqual(c.pens().length, 1);
    tick(10);
    assert.strictEqual(c.pens().length, 2);
    c.b.lapS = 1020 * c.sc; // through
    tick(0.1);
    assert.strictEqual(c.a.blueFor, null);
});

test('a circuit with no pit lane: the Safety Car comes out ahead of the leader', () => {
    const { g, run } = race(4, 2);
    run(20);
    g.track.pit = null;
    g.rc.deploySC();
    assert.ok(Number.isFinite(g.rc.safetyCar.s));
    run(2);
    assert.strictEqual(g.rc.mode, 'sc');
});

test('lobby: the damage setting takes only a boolean', () => {
    const { sanitizeSettings } = require('../src/lobby');
    const cur = { damage: true };
    for (const bad of ['false', 0, null, { toString: () => 'x' }, ['x'], 'a'.repeat(1e6)]) assert.strictEqual(sanitizeSettings(cur, { damage: bad }, []).damage, true);
    assert.strictEqual(sanitizeSettings(cur, { damage: false }, []).damage, false);
});

// ---------- review findings (each failed before its fix) ----------
test('positions: race control reads a car where it is on the path, on a circuit whose line is far from point 0 (Buddh)', () => {
    const io = { emit() {}, volatile: { emit() {} } };
    const g = new Game(io, fillGrid([], 'medium', 4).slice(0, 3), Track.load('buddh'), { maxLaps: 5, qualifying: false, formationLap: false, rng: rngOf(4) }, () => {});
    g.update(); g.release();
    for (let k = 0; k < 60 * 20; k++) g.update();
    const t = g.track;
    for (const p of Object.values(g.players)) {
        const at = t.cum[require('../src/game/Physics').nearestOnTrack(p.x, p.y, t).i];
        assert.ok(Math.abs(g.rc.lapS(p) - at) < 30 * t.scale, `${p.username}: ${(g.rc.lapS(p) / t.scale).toFixed(0)} vs ${(at / t.scale).toFixed(0)} m`);
    }
});

test('flags: a yellow is never hidden by the green after another incident', () => {
    const c = pair(null), rc = c.g.rc, P = rc.posts, sc = c.sc;
    const into = (k, m) => ({ lapS: (((P[k].s + m * sc - (c.g.track.startS ?? 0)) % rc.L) + rc.L) % rc.L });
    for (const order of [[0, 1], [1, 0]]) {
        const cars = [{ ...into(3, 5), hz: 2 }, { ...into(4, 5), hz: 1 }];
        rc.flagsFor(order.map((k) => cars[k]));
        assert.strictEqual(rc.postFlags[4], RaceControl.FLAG.yellow, `order ${order}`);
        assert.strictEqual(rc.postFlags[3], RaceControl.FLAG.double);
        assert.strictEqual(rc.postFlags[5], RaceControl.FLAG.green);
    }
});

test('Safety Car: in the pits it stays there; a hazard that never clears still ends it', () => {
    const { g, run } = race(4, 6);
    run(20);
    g.rc.deploySC();
    const S = g.rc.safetyCar;
    Object.assign(S, { gone: true, v: 0 });
    g.rc.mode = 'scIn';
    const s0 = S.s;
    run(2);
    if (g.rc.safetyCar === S) assert.strictEqual(S.s, s0, 'drove on after pitting');
    const r = race(4, 8, [{ id: 'h', username: 'Stalled', teamId: 'ferrari' }]); // a human never moves: a hazard for good
    r.run(30);
    r.g.rc.pending = null; r.g.rc.deploySC();
    r.run(300, () => r.g.rc.mode === 'green');
    assert.strictEqual(r.g.rc.mode, 'green', `stuck in ${r.g.rc.mode}`);
});

test('a crash during the standing restart does not bring out a Safety Car at the green', () => {
    const { g, run } = race(4, 9);
    run(20);
    g.rc.redFlag(); run(21);
    assert.strictEqual(g.rc.mode, 'restart');
    g.rc.pending = 'sc';
    run(10, () => g.rc.mode === 'green');
    run(0.1);
    assert.strictEqual(g.rc.mode, 'green');
});

test('wall impacts are judged at the closing speed (the barrier\'s bounce taken out): 20 m/s is not a retirement', () => {
    const c = pair(null), p = c.a, { C } = require('../src/game/CarPhysics');
    Object.assign(p, { angle: 0, vx0: 20 * c.sc, vy0: 0, hitWall: 1.25 * 20 * C.MASS, hitWallN: [-1, 0] });
    c.g.rc.damage();
    assert.ok(p.dmg && !p.dmg.out, 'retired at 20 m/s');
});

test('Safety Car queue: a stricken car ahead is passed, not queued behind', () => {
    const c = pair('sc'), rc = c.g.rc;
    rc.safetyCar = { s: 0, v: 20, picked: true, gone: false };
    Object.assign(c.b, { lapS: c.a.lapS + 20 * c.sc, speed: 0, hz: 2, rank: 1 }); c.a.rank = 2;
    assert.ok(rc.capFor(c.a).cap > 10, `capped at ${rc.capFor(c.a).cap.toFixed(1)} m/s behind a stopped car`);
});

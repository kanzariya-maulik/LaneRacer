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

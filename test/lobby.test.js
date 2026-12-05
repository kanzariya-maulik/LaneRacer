const test = require('node:test');
const assert = require('node:assert');
const lobby = require('../src/lobby');

const TRACK_IDS = ['monza', 'spa'];
const DEFAULTS = { trackId: 'monza', maxLaps: 3, qualifying: true };

test('teams.json has the 2026 grid: 11 teams capped at 2, two numbered drivers each', () => {
    assert.deepStrictEqual(lobby.TEAMS.map(t => t.id), ['mclaren', 'ferrari', 'redbull', 'mercedes', 'astonmartin', 'alpine', 'williams', 'racingbulls', 'audi', 'haas', 'cadillac']);
    assert.deepStrictEqual(lobby.TEAMS.map(t => t.drivers.map(d => d.number)),
        [[1, 81], [16, 44], [3, 6], [63, 12], [14, 18], [10, 43], [23, 55], [30, 41], [27, 5], [31, 87], [11, 77]]);
    for (const t of lobby.TEAMS) {
        assert.strictEqual(t.maxPlayers, 2);
        assert.ok(t.name && t.car && /^#[0-9A-F]{6}$/i.test(t.chatColor), t.id);
        for (const d of t.drivers) assert.ok(d.name, `${t.id} #${d.number}: a name`);
    }
});

test('sanitizeUsername', () => {
    assert.strictEqual(lobby.sanitizeUsername('  Max  '), 'Max');
    assert.strictEqual(lobby.sanitizeUsername('A'.repeat(40)).length, 15);
    for (const bad of [undefined, null, 42, {}, '', '   ']) {
        assert.match(lobby.sanitizeUsername(bad), /^Player\d+$/);
    }
});

test('sanitizeChat', () => {
    assert.strictEqual(lobby.sanitizeChat(' hi '), 'hi');
    assert.strictEqual(lobby.sanitizeChat('x'.repeat(500)).length, 100);
    for (const bad of [undefined, null, 42, {}, '', '  ']) assert.strictEqual(lobby.sanitizeChat(bad), null);
});

test('sanitizeSettings clamps and ignores garbage', () => {
    assert.deepStrictEqual(lobby.sanitizeSettings(DEFAULTS, null, TRACK_IDS), DEFAULTS);
    assert.deepStrictEqual(
        lobby.sanitizeSettings(DEFAULTS, { trackId: 'monaco', maxLaps: '7', qualifying: 'yes', maxSpeedKmh: 300, evil: 1 }, TRACK_IDS),
        { trackId: 'monza', maxLaps: 3, qualifying: true },
    );
    assert.deepStrictEqual(
        lobby.sanitizeSettings(DEFAULTS, { trackId: 'spa', maxLaps: 0, qualifying: false }, TRACK_IDS),
        { trackId: 'spa', maxLaps: 1, qualifying: false, qualiFormat: 'off' },
    );
    assert.deepStrictEqual(
        lobby.sanitizeSettings(DEFAULTS, { maxLaps: 4.6, qualiMinutes: 5 }, TRACK_IDS),
        { trackId: 'monza', maxLaps: 5, qualifying: true },
    );
});

test('sanitizeInput clamps analog values', () => {
    assert.deepStrictEqual(lobby.sanitizeInput({ throttle: 2, brake: -1, steer: -3 }), { throttle: 1, brake: 0, steer: -1, drs: false });
    assert.deepStrictEqual(lobby.sanitizeInput({ throttle: 0.5, brake: NaN, steer: '1' }), { throttle: 0.5, brake: 0, steer: 0, drs: false });
    assert.deepStrictEqual(lobby.sanitizeInput(null), { throttle: 0, brake: 0, steer: 0, drs: false });
});

test('sanitizeInput legacy booleans', () => {
    assert.deepStrictEqual(lobby.sanitizeInput({ up: true, left: 1 }), { throttle: 1, brake: 0, steer: -1, drs: false });
    assert.deepStrictEqual(lobby.sanitizeInput({ down: true, right: true }), { throttle: 0, brake: 1, steer: 1, drs: false });
});

test('canJoinTeam rejects unknown team', () => {
    assert.deepStrictEqual(lobby.canJoinTeam({}, 'monaco-team'), { ok: false, reason: 'Unknown team' });
    assert.strictEqual(lobby.canJoinTeam({}, undefined).ok, false);
});

test('canJoinTeam rejects third player on a team', () => {
    const players = {};
    for (const id of ['a', 'b']) {
        const res = lobby.canJoinTeam(players, 'ferrari');
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.team.id, 'ferrari');
        players[id] = { id, teamId: 'ferrari' };
    }
    assert.deepStrictEqual(lobby.canJoinTeam(players, 'ferrari'), { ok: false, reason: 'Ferrari is full' });
    assert.strictEqual(lobby.canJoinTeam(players, 'haas').ok, true);
});

test('pickRacers caps at 22 and skips spectators', () => {
    const players = {};
    for (let i = 0; i < 24; i++) players[`p${i}`] = { id: `p${i}`, isSpectating: false };
    players.spec = { id: 'spec', isSpectating: true };
    const { racers, overflow } = lobby.pickRacers(players);
    assert.strictEqual(racers.length, 22);
    assert.deepStrictEqual(overflow.map(p => p.id), ['p22', 'p23']);
    assert.ok(!racers.some(p => p.id === 'spec'));
});

test('sanitizeInput carries the DRS button as a strict boolean', () => {
    assert.strictEqual(lobby.sanitizeInput({ throttle: 1, brake: 0, steer: 0, drs: true }).drs, true);
    assert.strictEqual(lobby.sanitizeInput({ throttle: 1, brake: 0, steer: 0, drs: 'yes' }).drs, false);
    assert.strictEqual(lobby.sanitizeInput({ up: true }).drs, false);
});

test('sanitizeInputs: batches of sequenced inputs, clamped; legacy single inputs return null', () => {
    assert.deepStrictEqual(lobby.sanitizeInputs({ inputs: [{ seq: 5, steer: 3, throttle: 1, brake: 0, drs: true }, { seq: 'x', steer: 0 }] }),
        [{ seq: 5, steer: 1, throttle: 1, brake: 0, drs: true }]);
    assert.strictEqual(lobby.sanitizeInputs({ throttle: 1, brake: 0, steer: 0 }), null);
    assert.strictEqual(lobby.sanitizeInputs({ inputs: new Array(50).fill({ seq: 1, steer: 0, throttle: 0, brake: 0 }) }).length, 8, 'at most 8 per packet');
});

test('sanitizeSettings: collisions on/off (host), only real booleans', () => {
    assert.strictEqual(lobby.sanitizeSettings(DEFAULTS, { collisions: false }, TRACK_IDS).collisions, false);
    assert.strictEqual(lobby.sanitizeSettings({ ...DEFAULTS, collisions: false }, { collisions: 'yes' }, TRACK_IDS).collisions, false);
    assert.strictEqual(lobby.sanitizeSettings(DEFAULTS, { contactPenalties: false }, TRACK_IDS).contactPenalties, false);
    assert.strictEqual(lobby.sanitizeSettings(DEFAULTS, { contactPenalties: 0 }, TRACK_IDS).contactPenalties, DEFAULTS.contactPenalties);
});

test('sanitizeSettings: day or night, nothing else', () => {
    assert.strictEqual(lobby.sanitizeSettings(DEFAULTS, { timeOfDay: 'night' }, TRACK_IDS).timeOfDay, 'night');
    assert.strictEqual(lobby.sanitizeSettings({ ...DEFAULTS, timeOfDay: 'night' }, { timeOfDay: 'dusk' }, TRACK_IDS).timeOfDay, 'night');
});

test('sanitizeAssist: levels snap (steer Off/On, brake Off/Low/High), anything else is full help', () => {
    assert.deepStrictEqual(lobby.sanitizeAssist('off'),    { steer: 0, brake: 0 });
    assert.deepStrictEqual(lobby.sanitizeAssist('full'),   { steer: 1, brake: 1 });
    assert.deepStrictEqual(lobby.sanitizeAssist('turbo'),  { steer: 1, brake: 1 }); // unknown → full
    assert.deepStrictEqual(lobby.sanitizeAssist('75,50'),  { steer: 1, brake: 0.5 });
    assert.deepStrictEqual(lobby.sanitizeAssist('0,100'),  { steer: 0, brake: 1 });
    assert.deepStrictEqual(lobby.sanitizeAssist('35,80'),  { steer: 0, brake: 1 });   // old slider values snap
    assert.deepStrictEqual(lobby.sanitizeAssist('60,20'),  { steer: 1, brake: 0 });
    assert.deepStrictEqual(lobby.sanitizeAssist('50,25'),  { steer: 1, brake: 0.5 });
    assert.deepStrictEqual(lobby.sanitizeAssist('x,y'),    { steer: 1, brake: 1 });
});

test('sanitizeSettings: out-laps 1–3 and timed quali laps 1–10, whole numbers, junk ignored', () => {
    const base = { trackId: 'monza', maxLaps: 3, qualifying: true, outLaps: 1, qualiLaps: 2 };
    const s = (inc) => lobby.sanitizeSettings(base, inc, ['monza']);
    assert.deepStrictEqual([s({ outLaps: 2, qualiLaps: 5 }).outLaps, s({ outLaps: 2, qualiLaps: 5 }).qualiLaps], [2, 5]);
    assert.deepStrictEqual([s({ outLaps: 0, qualiLaps: 0 }).outLaps, s({ outLaps: 0, qualiLaps: 0 }).qualiLaps], [1, 1]);
    assert.deepStrictEqual([s({ outLaps: 9, qualiLaps: 99 }).outLaps, s({ outLaps: 9, qualiLaps: 99 }).qualiLaps], [3, 10]);
    assert.strictEqual(s({ qualiLaps: 2.6 }).qualiLaps, 3);
    assert.deepStrictEqual([s({ outLaps: '2', qualiLaps: null }).outLaps, s({ outLaps: '2', qualiLaps: null }).qualiLaps], [1, 2]);
});

test('tyreWear setting and compound choice are sanitised', () => {
    const s = lobby.sanitizeSettings({ tyreWear: true }, { tyreWear: false }, ['monza']);
    assert.strictEqual(s.tyreWear, false);
    assert.strictEqual(lobby.sanitizeSettings({ tyreWear: true }, { tyreWear: 'no' }, ['monza']).tyreWear, true);
    assert.strictEqual(lobby.sanitizeCompound('S'), 'S');
    assert.strictEqual(lobby.sanitizeCompound('Z'), 'M');
});

test('sanitizeSettings: driver help mode and levels, snapped; garbage keeps the current value', () => {
    const cur = { ...DEFAULTS, help: { mode: 'choose', steer: 100, brake: 100 } };
    assert.deepStrictEqual(lobby.sanitizeSettings(cur, { help: { mode: 'fixed', steer: 0, brake: 60 } }, TRACK_IDS).help, { mode: 'fixed', steer: 0, brake: 50 });
    assert.deepStrictEqual(lobby.sanitizeSettings(cur, { help: { mode: 'evil', steer: 'x' } }, TRACK_IDS).help, { mode: 'choose', steer: 100, brake: 100 });
    assert.deepStrictEqual(lobby.sanitizeSettings(cur, { help: 7 }, TRACK_IDS).help, cur.help);
    assert.deepStrictEqual(lobby.sanitizeSettings(DEFAULTS, { help: { mode: 'fixed' } }, TRACK_IDS).help, { mode: 'fixed', steer: 100, brake: 50 }); // the default: braking help Low
});

test('effectiveAssist: the host\'s levels when fixed, otherwise the driver\'s own', () => {
    const own = { steer: 0, brake: 0 };
    assert.deepStrictEqual(lobby.effectiveAssist({ help: { mode: 'choose', steer: 100, brake: 100 } }, own), own);
    assert.deepStrictEqual(lobby.effectiveAssist({ help: { mode: 'fixed', steer: 100, brake: 50 } }, own), { steer: 1, brake: 0.5 });
    assert.deepStrictEqual(lobby.effectiveAssist({}, own), own);
});

test('sanitizeSettings keeps formationLap booleans and ignores other types', () => {
    const lobby = require('../src/lobby');
    const base = { formationLap: true };
    assert.strictEqual(lobby.sanitizeSettings(base, { formationLap: false }, ['monza']).formationLap, false);
    assert.strictEqual(lobby.sanitizeSettings(base, { formationLap: 'no' }, ['monza']).formationLap, true);
});

// Joins aren't rate limited: many sockets joining under one name must not freeze the server (each join walked k upward,
// rescanning every player per k: 1000 joins took 32 s)
test('uniqueName stays fast with many players sharing one name', () => {
    const { uniqueName } = require('../src/lobby'), players = {}, t0 = Date.now();
    for (let i = 0; i < 1000; i++) players['s' + i] = { id: 's' + i, username: uniqueName('Bob', players, 's' + i) };
    assert.strictEqual(new Set(Object.values(players).map((p) => p.username.toLowerCase())).size, 1000);
    assert.strictEqual(players.s999.username, 'Bob 1000');
    assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
});

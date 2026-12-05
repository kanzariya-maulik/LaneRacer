const { test, before } = require('node:test');
const assert = require('node:assert');
const Track = require('../src/game/Track');
const Game = require('../src/game/Game');
const Physics = require('../src/game/Physics');

let D;
before(async () => { D = await import('../public/js/sim/drive.js'); });
const io = { emit() {}, volatile: { emit() {} } };

// The predictor rewinds to the server's car and replays the inputs since (a handful of ticks): over a window like that
// two worlds must agree. Driving on its wheels, they do to the micrometre: the car's forces come from its rigid body
// alone. With the body itself in contact (a barrier, another car, the chassis on the ground after a crash) they need not:
// Havok keeps contact points from step to step (warm starting), state a rewind can't carry, so a crash is corrected from
// the server (the predictor blends that away). Every WINDOW ticks b takes a's full state,
// as from a server packet; returns the largest gap (m) over the windows with no barrier contact, and how many there were
const WINDOW = 20, BODY = ['x', 'y', 'angle', 'vx', 'vy', 'speed', 'h', 'q', 'vz', 'w', 'wear', 'tyreGrip', 'roadI'];
function inStep(ticks, drive, a, b, sc, watch = () => 0) {
    let worst = 0, inWindow = 0, wall = 0, clean = 0, windows = 0, err = 0;
    const close = () => { windows++; if (!wall) { clean++; worst = Math.max(worst, inWindow); err = Math.max(err, watch.peak || 0); } };
    for (let k = 0; k < ticks; k++) {
        if (k % WINDOW === 0) {
            if (k) close();
            for (const f of BODY) if (a[f] !== undefined) b[f] = Array.isArray(a[f]) ? [...a[f]] : a[f];
            inWindow = wall = 0; watch.peak = 0;
        }
        drive(k);
        wall += (a.touch || 0) + (b.touch || 0); // the body touched something: a barrier, a kerb, the ground
        inWindow = Math.max(inWindow, Math.hypot(a.x - b.x, a.y - b.y) / sc);
        watch.peak = Math.max(watch.peak || 0, watch(a, b));
    }
    close();
    return { worst, clean, windows, err };
}

test('driveCar moves a car like Game.drive: a prediction window apart by under 1 mm', () => {
    const t = Track.load('monza');
    const g = new Game(io, [{ id: 'a', username: 'A', teamId: 'redbull', assist: 'full' }], t, { maxLaps: 9, qualifying: false }, () => {});
    const p = g.players.a, q = JSON.parse(JSON.stringify(p));
    const input = (k) => ({ steer: 0.25 * Math.sin(k / 25), throttle: 0.6, brake: k % 100 > 90 ? 1 : 0, drs: false }); // weaving down the straight
    const r = inStep(300, (k) => { p.input = q.input = input(k); g.drive(p); D.driveCar(q, q.input, t, 1 / 60); }, p, q, t.scale);
    assert.ok(r.clean >= r.windows / 2, `only ${r.clean} of ${r.windows} windows clear of the barriers`);
    assert.ok(r.worst < 0.001, `${(r.worst * 1000).toFixed(2)} mm apart`);
});

test('driveCar on the client copy of the track (JSON round trip, as sent in game_init) keeps with the server', () => {
    const Tr = require('../src/game/Track');
    for (const id of Tr.TRACK_IDS) {
        const t = Tr.load(id), wire = JSON.parse(JSON.stringify(t));
        const a = { ...JSON.parse(JSON.stringify(t.startPositions[0])), vx: 0, vy: 0, speed: 0, steer: 0, assist: 'full', tow: 0 };
        a.lastSafeX = a.x; a.lastSafeY = a.y;
        const b = { ...a };
        // weaving down the straight, on the road: Monaco's real width (walls 0.5 m past the line) leaves no room for the wider
        // weave, and a wheel crossing onto the verge turns a 1e-12 difference in state the windows don't carry into centimetres
        const amp = id === 'monaco' ? 0.1 : 0.25;
        const input = (k) => ({ steer: amp * Math.sin(k / 25), throttle: 0.6, brake: k % 100 > 90 ? 1 : 0, drs: false });
        const r = inStep(300, (k) => { D.driveCar(a, input(k), t, 1 / 60); D.driveCar(b, input(k), wire, 1 / 60); }, a, b, t.scale);
        assert.ok(r.clean >= r.windows / 2, `${id}: only ${r.clean} of ${r.windows} windows clear of the barriers`);
        assert.ok(r.worst < 0.001, `${id}: ${(r.worst * 1000).toFixed(2)} mm apart`);
    }
});

test('driveCar feels the real hills: full throttle up Raidillon (Spa) ends slower than the same run with the hills flattened', () => {
    const spa = Track.load('spa'), flat = { ...spa, z: null, grade: null, vcurv: null }; // the hills are the road's heights (z) now
    const i = spa.cum.findIndex((c) => c / spa.scale >= 1150), a = spa.path[i], b = spa.path[i + 1]; // climbing out of Eau Rouge
    const run = (t) => {
        const p = { x: a.x, y: a.y, angle: Math.atan2(b.y - a.y, b.x - a.x), vx: 0, vy: 0, speed: 0, steer: 0, assist: 'off' };
        const v0 = 60 * t.scale; p.vx = Math.cos(p.angle) * v0; p.vy = Math.sin(p.angle) * v0; p.speed = v0;
        for (let k = 0; k < 90; k++) { // steer at the centreline 3 points ahead
            const n = Physics.nearestOnTrack(p.x, p.y, t), ah = t.path[(n.i + 3) % t.path.length];
            let d = Math.atan2(ah.y - p.y, ah.x - p.x) - p.angle; d = Math.atan2(Math.sin(d), Math.cos(d));
            D.driveCar(p, { throttle: 1, brake: 0, steer: Math.max(-1, Math.min(1, d * 3)) }, t, 1 / 60);
        }
        return { v: p.speed / t.scale, grade: p.grade };
    };
    const hill = run(spa), level = run(flat);
    assert.ok(hill.grade > 0.05, `grade felt ${hill.grade}`);
    assert.ok(hill.v < level.v - 1, `uphill ${hill.v.toFixed(1)} m/s vs flat ${level.v.toFixed(1)} m/s`);
});

// Suzuka's bridge: the back straight over the road beneath, each level with its own walls
const suzuka = Track.load('suzuka'), bridge = suzuka.bridges[0];
const launch = (rd, turn, v) => { // at the crossing on road rd, heading turned by `turn` (rad), v m/s
    const angle = rd.angle + turn, s = v * suzuka.scale;
    return { x: bridge.x, y: bridge.y, angle, vx: Math.cos(angle) * s, vy: Math.sin(angle) * s, speed: s, steer: 0, assist: 'off', roadI: rd.i }; // arrived along rd
};
const outward = (rd, p) => (-Math.sin(rd.angle) * (p.x - bridge.x) + Math.cos(rd.angle) * (p.y - bridge.y)) / suzuka.scale; // m right
const COAST = { throttle: 0, brake: 0, steer: 0 };

test('bridge: a car on the upper road drives straight over, untouched by the underpass walls beneath it', () => {
    const p = launch(bridge.upper, 0, 60);
    for (let k = 0; k < 40; k++) D.driveCar(p, COAST, suzuka, 1 / 60);
    assert.ok(p.speed / suzuka.scale > 55, `slowed to ${(p.speed / suzuka.scale).toFixed(1)} m/s`);
});

for (const level of ['lower', 'upper']) {
    test(`bridge: a car on the ${level} road swerving at the side wall is stopped by it`, () => {
        const rd = bridge[level], p = launch(rd, 1.2, 30), wall = suzuka.width / 2 / suzuka.scale + 1;
        for (let k = 0; k < 30; k++) D.driveCar(p, COAST, suzuka, 1 / 60); // ~70 deg at the wall, still alongside it
        assert.ok(outward(rd, p) < wall + 0.1, `went ${outward(rd, p).toFixed(1)} m out, wall at ${wall.toFixed(1)} m`);
    });
}

// Monaco's Fairmont hairpin: the way in and the way out run side by side, a median barrier between them
test("Fairmont: a car on either leg swerving across at the hairpin's two close legs is stopped on its own side", () => {
    const t = Track.load('monaco'), P = t.path, n = P.length, total = t.cum[n], s = 30 * t.scale;
    // the closest two points far apart along the lap: the way into the Fairmont hairpin and the way out, ~14 m apart
    let best = null;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const gap = Math.min(t.cum[j] - t.cum[i], total - (t.cum[j] - t.cum[i])), d = Math.hypot(P[i].x - P[j].x, P[i].y - P[j].y);
        if (gap > 100 * t.scale && (!best || d < best.d)) best = { i, j, d };
    }
    assert.ok(best.d < 20 * t.scale, `closest legs ${best.d / t.scale} m apart`);
    const c = { x: (P[best.i].x + P[best.j].x) / 2, y: (P[best.i].y + P[best.j].y) / 2 };
    for (const i of [best.i, best.j]) {
        const p0 = P[i], side = (q) => Math.sign((q.x - c.x) * (p0.x - c.x) + (q.y - c.y) * (p0.y - c.y)); // + = this leg's side
        const angle = Math.atan2(c.y - p0.y, c.x - p0.x); // straight at the other leg
        const p = { x: p0.x, y: p0.y, angle, vx: Math.cos(angle) * s, vy: Math.sin(angle) * s, speed: s, steer: 0, assist: 'off', roadI: i };
        for (let k = 0; k < 60; k++) D.driveCar(p, COAST, t, 1 / 60);
        assert.strictEqual(side(p), 1, `car from the leg at ${(t.cum[i] / t.scale).toFixed(0)} m crossed to the other`);
    }
});

test('tyre wear keeps with the server on the client copy of the track', () => {
    const t = Track.load('suzuka'), wire = JSON.parse(JSON.stringify(t));
    const a = { ...JSON.parse(JSON.stringify(t.startPositions[0])), vx: 0, vy: 0, speed: 0, steer: 0, assist: 'full', tow: 0,
        compound: 'S', wear: 0, wearPerM: 1 / 3000, tyreGrip: 1.06 };
    a.lastSafeX = a.x; a.lastSafeY = a.y;
    const b = { ...a };
    const input = (k) => ({ steer: 0.25 * Math.sin(k / 25), throttle: 0.6, brake: k % 100 > 90 ? 1 : 0, drs: false }); // weaving down the straight
    const r = inStep(300, (k) => { D.driveCar(a, input(k), t, 1 / 60); D.driveCar(b, input(k), wire, 1 / 60); }, a, b, t.scale, (x, y) => Math.abs(x.wear - y.wear));
    assert.ok(a.wear > 0);
    assert.ok(r.clean >= r.windows / 2, `only ${r.clean} of ${r.windows} windows clear of the barriers`);
    assert.ok(r.err < 1e-9, `wear apart by ${r.err}`);
});

test('assistBrake: set only when the braking help brakes harder than the driver', () => {
    const t = Track.load('monza'), io = { emit() {}, volatile: { emit() {} } };
    for (const [helpOff, expect] of [[false, true], [true, false]]) {
        const g = new Game(io, [{ id: 'a', username: 'a', teamId: 'ferrari' }], t, { maxLaps: 3, qualifying: false }, () => {});
        const p = g.players.a, s0 = t.start, v = 85 * t.scale;
        Object.assign(p, { vx: Math.cos(s0.angle) * v, vy: Math.sin(s0.angle) * v, speed: v, helpOff });
        let seen = false;
        for (let k = 0; k < 60 * 20 && !seen; k++) { D.driveCar(p, { throttle: 1, brake: 0, steer: 0, drs: false }, t, 1 / 60); seen = !!p.assistBrake; }
        assert.strictEqual(seen, expect, `helpOff ${helpOff}`);
    }
});

// A plain ring (500 m radius, no pit lane), a car this far right of the centreline (m), heading along the lap at v m/s
function onRing(offM, v, surfaces = []) {
    const pts = Array.from({ length: 100 }, (_, i) => ({ x: Math.cos(i / 50 * Math.PI) * 3000, y: Math.sin(i / 50 * Math.PI) * 3000 }));
    const t = Track.build({ id: 'ring', name: 'Ring', scale: 6, width: 72, path: pts }), sc = t.scale;
    t.build.surfaces = surfaces.map((s) => ({ ...s, poly: s.poly(t) }));
    const P = t.path, a = P[10], b = P[11], l = Math.hypot(b.x - a.x, b.y - a.y), nx = -(b.y - a.y) / l, ny = (b.x - a.x) / l, ang = Math.atan2(b.y - a.y, b.x - a.x);
    const p = { x: a.x + nx * offM * sc, y: a.y + ny * offM * sc, angle: ang, vx: Math.cos(ang) * v * sc, vy: Math.sin(ang) * v * sc, speed: v * sc, steer: 0, assist: 'off' };
    p.lastSafeX = p.x; p.lastSafeY = p.y;
    // a band beside the road from offM - 3 to offM + 3 m, a quarter lap long, as a polygon
    const band = (tt) => { const out = [], inn = []; for (let i = 5; i <= 30; i++) { const q = tt.path[i], r = tt.path[i + 1], L = Math.hypot(r.x - q.x, r.y - q.y), mx = -(r.y - q.y) / L, my = (r.x - q.x) / L; out.push({ x: q.x + mx * (offM + 3) * sc, y: q.y + my * (offM + 3) * sc }); inn.push({ x: q.x + mx * (offM - 3) * sc, y: q.y + my * (offM - 3) * sc }); } return [...out, ...inn.reverse()]; };
    return { t, p, band };
}
const coast = (t, p, s) => { for (let k = 0; k < s * 60; k++) D.driveCar(p, { steer: 0, throttle: 0, brake: 0, drs: false }, t, 1 / 60); return Math.hypot(p.vx, p.vy) / t.scale; };

test('asphalt run-off drives like asphalt; gravel slows harder than grass', () => {
    const road = onRing(0, 50), vRoad = coast(road.t, road.p, 1);
    const band = onRing(10, 50).band, off = (kind) => { const r = onRing(10, 50, [{ kind, poly: band }]); return coast(r.t, r.p, 1); };
    const vAsphalt = off('asphalt'), vGravel = off('gravel'), vGrass = off('grass');
    assert.ok(Math.abs(vAsphalt - vRoad) / vRoad < 0.005, `asphalt run-off ${vAsphalt} vs road ${vRoad} m/s`);
    assert.ok(vGravel < vGrass && vGrass < vAsphalt, `gravel ${vGravel} < grass ${vGrass} < asphalt ${vAsphalt}`);
});

test('the drawn wall stops the car', () => {
    const { t, p } = onRing(0, 80), w = t.walls[0].pts, i = Math.floor(w.length / 4), a = w[i], b = w[i + 1];
    // aim square at the middle of one barrier segment from 20 m inside it
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, l = Math.hypot(b.x - a.x, b.y - a.y), nx = -(b.y - a.y) / l, ny = (b.x - a.x) / l;
    const toward = Math.hypot(mx + nx * 20 * t.scale - t.path[0].x, my + ny * 20 * t.scale - t.path[0].y) < Math.hypot(mx - nx * 20 * t.scale - t.path[0].x, my - ny * 20 * t.scale - t.path[0].y) ? 1 : -1;
    const sx = mx + toward * nx * 20 * t.scale, sy = my + toward * ny * 20 * t.scale, ang = Math.atan2(my - sy, mx - sx);
    Object.assign(p, { x: sx, y: sy, angle: ang, vx: Math.cos(ang) * 80 * t.scale, vy: Math.sin(ang) * 80 * t.scale, speed: 80 * t.scale, lastSafeX: sx, lastSafeY: sy, roadI: undefined });
    const side = (q) => Math.sign((q.x - mx) * nx + (q.y - my) * ny);
    for (let k = 0; k < 120; k++) { D.driveCar(p, { steer: 0, throttle: 1, brake: 0, drs: false }, t, 1 / 60); assert.strictEqual(side(p), toward, `through the wall at tick ${k}`); }
});

// The kerb rumble (audio/sfx.js makeKerb) is loud by how many tyres are on a kerb: drive.js counts them each tick
test('kerbWheels: the right-hand tyres on a kerb count 2, mid-road 0', () => {
    const t = Track.load('monza'), P = t.path, n = P.length, sc = t.scale;
    const g = new Game(io, [{ id: 'a', username: 'A', teamId: 'redbull', assist: 'full' }], t, { maxLaps: 9, qualifying: false }, () => {});
    g.release?.();
    const p = g.players.a, i = t.kerbR.findIndex((w, k) => w >= 1.4 * sc && t.kerbR[(k + 3) % n] >= 1.4 * sc && t.kerbR[(k - 3 + n) % n] >= 1.4 * sc);
    const b = P[(i + 1) % n], ang = Math.atan2(b.y - P[i].y, b.x - P[i].x), nx = -Math.sin(ang), ny = Math.cos(ang);
    const put = (off) => { // mid-segment (7.5 m long here), so all four tyres measure against the same edge
        Object.assign(p, { x: (P[i].x + b.x) / 2 + nx * off, y: (P[i].y + b.y) / 2 + ny * off, angle: ang, vx: 0, vy: 0, speed: 0, roadI: i });
        g.update();
        return p.kerbWheels;
    };
    assert.strictEqual(put(0), 0, 'mid-road');
    assert.strictEqual(put(t.edgeR[i] + 0.2 * sc), 2, 'right tyres on the kerb'); // wheels ~0.8 m either side: right ones 1 m onto the 1.5 m kerb
});

test('the same inputs drive the same, whatever worlds ran before in this process (each world its own Havok)', () => {
    const run = (id, amp) => {
        const t = Track.load(id), a = { ...JSON.parse(JSON.stringify(t.startPositions[0])), vx: 0, vy: 0, speed: 0, steer: 0, assist: 'full', tow: 0 };
        a.lastSafeX = a.x; a.lastSafeY = a.y;
        for (let k = 0; k < 300; k++) D.driveCar(a, { steer: amp * Math.sin(k / 25), throttle: 0.6, brake: k % 100 > 90 ? 1 : 0, drs: false }, t, 1 / 60);
        return [a.x, a.y, a.h];
    };
    const first = run('monaco', 0.25);
    run('spa', 0.25); run('monza', 0.25); run('monaco', 0.4); // a shared Havok carried their state: 65 cm apart after these
    assert.deepStrictEqual(run('monaco', 0.25), first);
});

test('a rewind takes the body back even when the rotation from a packet is a hair off unit length (Havok rejects it raw)', () => {
    const t = Track.load('monza'), sc = t.scale;
    const p = { ...JSON.parse(JSON.stringify(t.startPositions[0])), vx: 0, vy: 0, speed: 0, steer: 0, assist: 'full', tow: 0 };
    p.lastSafeX = p.x; p.lastSafeY = p.y;
    const go = { steer: 0, throttle: 1, brake: 0, drs: false };
    let snap = null;
    for (let k = 0; k < 30; k++) { D.driveCar(p, go, t, 1 / 60); if (k === 9) snap = JSON.parse(JSON.stringify(p)); }
    // the packet's quaternion: x, y, z sent as int16, w rebuilt, |q| off by ~8e-6 (netcodec.js)
    Object.assign(p, snap, { q: snap.q.map((v) => v * (1 + 8e-6)) });
    D.driveCar(p, go, t, 1 / 60);
    const fromSnap = Math.hypot(p.x - snap.x, p.y - snap.y) / sc, oneTick = Math.hypot(snap.vx, snap.vy) / sc / 60;
    assert.ok(Math.abs(fromSnap - oneTick) < 0.05, `moved ${fromSnap.toFixed(2)} m from the rewound state in one tick (expected ${oneTick.toFixed(2)} m)`);
});

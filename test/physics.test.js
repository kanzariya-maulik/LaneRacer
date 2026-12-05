const test = require('node:test');
const assert = require('node:assert');
const Physics = require('../src/game/Physics');

const S = 6, K = Physics.CAR_SCALE; // positions below in real-car metres: the cars (and their box) are drawn at K of that
const car = (x, y, angleDeg = 0, vx = 0, vy = 0) =>
    ({ x: x * K * S, y: y * K * S, angle: (angleDeg * Math.PI) / 180, vx: vx * S, vy: vy * S });
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test('side by side 2.3 m apart does not collide (old 3 m circle did)', () => {
    assert.strictEqual(Physics.carOverlap(car(0, 0), car(0, 2.3), S), null);
    assert.ok(2.3 * S < 2 * 18, 'old circle hitbox (radius 18) would have reported a hit');
});

// Box: half-length 2.815 m, half-width 1.0 m, centred 0.295 m ahead of the car's origin
test('nose to tail 5.4 m apart collides along the length axis', () => {
    const hit = Physics.carOverlap(car(0, 0), car(5.4, 0), S);
    assert.ok(hit);
    close(hit.depth, (2 * 2.815 - 5.4) * K * S); // same heading: the offsets cancel
    close(hit.nx, -1);
    close(hit.ny, 0);
});

test('car rotated 90°: collides at 3.5 m, clear at 4.2 m', () => {
    const hit = Physics.carOverlap(car(0, 0), car(3.5, 0, 90), S);
    assert.ok(hit);
    close(hit.depth, (0.295 + 2.815 + 1 - 3.5) * K * S); // a's box front reaches 3.11, b's side is 1.0 m from its centre
    assert.strictEqual(Physics.carOverlap(car(0, 0), car(4.2, 0, 90), S), null);
});

test('car rotated 45°: SAT separates at 5.6 m even though x-extents overlap', () => {
    assert.strictEqual(Physics.carOverlap(car(0, 0), car(5.6, 0, 45), S), null);
    const hit = Physics.carOverlap(car(0, 0), car(4.9, 0, 45), S);
    assert.ok(hit);
    // min overlap is on b's sideways axis: 2.815·√½ + 1·√½ + 1 − (distance between box centres on that axis)
    const n = [-Math.SQRT1_2, Math.SQRT1_2], ca = [0.295, 0], cb = [4.9 + 0.295 * Math.SQRT1_2, 0.295 * Math.SQRT1_2];
    const gap = Math.abs((ca[0] - cb[0]) * n[0] + (ca[1] - cb[1]) * n[1]);
    close(hit.depth, (2.815 * Math.SQRT1_2 + Math.SQRT1_2 + 1 - gap) * K * S);
});

test('resolve separates the cars', () => {
    const a = car(0, 0), b = car(5, 0.5, 10);
    assert.ok(Physics.resolveCarCollision(a, b, S));
    const after = Physics.carOverlap(a, b, S);
    assert.ok(after === null || after.depth < 1e-6);
});

test('rear-ender: front car speeds up, rear car slows, momentum kept', () => {
    const a = car(0, 0, 0, 30, 0);   // behind, faster
    const b = car(5.4, 0, 0, 20, 0); // in front
    Physics.resolveCarCollision(a, b, S);
    assert.ok(b.vx > 20 * S);
    assert.ok(a.vx < 30 * S);
    close(a.vx + b.vx, 50 * S);
});

test('after contact each car\'s speed is its new forward speed (the assists and bots read it before the next step)', () => {
    const a = car(0, 0, 0, 30, 0), b = car(5.4, 0, 0, 20, 0);
    a.speed = 30 * S; b.speed = 20 * S;
    Physics.resolveCarCollision(a, b, S);
    for (const c of [a, b]) close(c.speed, c.vx * Math.cos(c.angle) + c.vy * Math.sin(c.angle));
});

// A barrier's corner sticking out toward the car: each segment left the joint to the other, so nothing held the nose
// until the centre reached the corner (2.4 m of car through a Monza barrier)
test('a convex wall corner stops the nose, not just the centre', () => {
    const wall = [{ x: -100 * S, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 100 * S }]; // an L: its outside corner at the origin
    const d = 1.2 * K * S, c = { x: d, y: -d, angle: (135 * Math.PI) / 180 }; // on the outside, pointing at the corner
    const ov = Physics.wallOverlap(c, wall, S);
    assert.ok(ov && ov.depth > 0, 'corner inside the car, no overlap reported');
    assert.ok(ov.nx > 0 && ov.ny < 0, 'pushed back out the way it came');
    const far = { x: 6 * K * S, y: -6 * K * S, angle: c.angle };
    assert.strictEqual(Physics.wallOverlap(far, wall, S), null, 'clear of it: nothing');
});

test('nearestOnTrack finds the closest point on the loop', () => {
    const track = { path: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }] };
    const n = Physics.nearestOnTrack(50, -20, track);
    close(n.dist, 20);
    close(n.px, 50);
    close(n.py, 0);
});

test('nearestOnPath: open path does not wrap back to the first point', () => {
    const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
    const open = Physics.nearestOnPath(10, 60, line, false);
    assert.strictEqual(open.dist, 60);
    assert.strictEqual(open.i, 0);
    assert.ok(Math.abs(open.t - 0.1) < 1e-9);
    assert.ok(Physics.nearestOnPath(10, 60, line).dist < 36, 'closed path should use the closing segment');
});

test('crossWall: crossing reports the normal back toward the side the car came from', () => {
    const wall = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    const down = Physics.crossWall(50, 10, 50, -10, wall);
    assert.ok(Math.abs(down.nx) < 1e-9 && Math.abs(down.ny - 1) < 1e-9);
    const up = Physics.crossWall(50, -10, 50, 10, wall);
    assert.ok(Math.abs(up.nx) < 1e-9 && Math.abs(up.ny + 1) < 1e-9);
    assert.strictEqual(Physics.crossWall(50, 10, 50, 5, wall), null, 'same side');
    assert.strictEqual(Physics.crossWall(150, 10, 150, -10, wall), null, 'past the wall end');
    assert.strictEqual(Physics.crossWall(50, 10, 50, -10, []), null, 'no wall');
});

// ---- car hitbox: the 2023 grid's median extents (front wing +3.11 m, rear wing -2.52 m, wheel to wheel +-1.0 m), kept for
// the 2026 cars (racing rules unchanged); the 2026 body drawn (public/models/car26.glb) sits inside it ----
async function carExtents() {
    const K = Physics.CAR_SCALE; // drawn (and collided) at this share
    return { front: 3.11 * K, rear: -2.52 * K, side: 1.0 * K };
}

test('collision box: the 2023 extents, and the 2026 car drawn inside it', async () => {
    const e = await carExtents(), off = Physics.CAR_CENTER_OFFSET_M ?? 0, hl = Physics.CAR_HALF_LENGTH_M;
    assert.ok(Math.abs(off + hl - e.front) < 0.03 && Math.abs(off - hl - e.rear) < 0.03, `box ${(off - hl).toFixed(2)}..${(off + hl).toFixed(2)}`);
    assert.ok(Math.abs(Physics.CAR_HALF_WIDTH_M - e.side) < 0.005, `width ${Physics.CAR_HALF_WIDTH_M}`);
    const G = require('../scripts/cars/glb.cjs').readGlb('public/models/car26.glb'), f = G.nodes.get('Car26').extras, b = G.bounds('Car26');
    const mid = (f.frontZ + f.rearZ) / 2, K = Physics.CAR_SCALE; // body frame: z forward, x the driver's left
    assert.ok((b.max[2] - mid) * K <= off + hl && (b.min[2] - mid) * K >= off - hl, `car ${((b.min[2] - mid) * K).toFixed(2)}..${((b.max[2] - mid) * K).toFixed(2)}`);
    assert.ok(Math.max(-b.min[0], b.max[0]) * K <= Physics.CAR_HALF_WIDTH_M, `car half width ${(Math.max(-b.min[0], b.max[0]) * K).toFixed(2)}`);
});

test('nose-to-tail: cars touch where the wings touch, not before', async () => {
    const S = 6, e = await carExtents(), len = e.front - e.rear;
    const a = { x: 0, y: 0, angle: 0 };
    assert.strictEqual(Physics.carOverlap(a, { x: -(len + 0.05) * S, y: 0, angle: 0 }, S), null, '5 cm gap: no contact');
    assert.ok(Physics.carOverlap(a, { x: -(len - 0.05) * S, y: 0, angle: 0 }, S), '5 cm overlap: contact');
    const wall = [{ x: (e.front - 0.05) * S, y: -50 }, { x: (e.front - 0.05) * S, y: 50 }];
    assert.ok(Physics.wallOverlap(a, wall, S), 'front wing reaches a wall 5 cm inside its tip');
    const back = [{ x: (e.rear - 0.05) * S, y: -50 }, { x: (e.rear - 0.05) * S, y: 50 }];
    assert.strictEqual(Physics.wallOverlap(a, back, S), null, 'nothing sticks out behind the rear wing');
});

test('nearestOnPathHint matches the full search, near the hint and from a stale one', () => {
    const P = Array.from({ length: 60 }, (_, i) => ({ x: i * 10, y: Math.sin(i / 5) * 30 }));
    for (const [x, y, hint] of [[123, 4, 12], [123, 4, 50], [590, -20, 3], [-5, 0, 30], [300, 80, 29]]) {
        const a = Physics.nearestOnPathHint(x, y, P, hint), b = Physics.nearestOnPath(x, y, P, false);
        assert.deepStrictEqual([a.i, a.t, a.dist], [b.i, b.t, b.dist]);
    }
});

const test = require('node:test');
const assert = require('node:assert');
const { C, HELP } = require('../src/game/CarPhysics');
const { SimWorld } = require('../public/js/sim/hk.js');
const GRASS = { mu: C.GRASS_MU, drag: C.GRASS_DRAG, driveG: C.GRASS_DRIVE_G };

// The Havok car (hk.js) on a test pad: flat open ground (or a slope), nothing else. One world per car: same start, same
// inputs, same result
const DT = 1 / 60, S = 6, PAD = { id: 'pad', scale: S, pad: {}, z: null };
function mk(v = 0, extra = {}, pad = PAD) {
    const W = new SimWorld(pad), c = { x: 0, y: 0, angle: 0, vx: v * S, vy: 0, speed: v * S, steer: 0, assist: 'off', ...extra };
    W.add(c);
    W.read(c);
    Object.defineProperty(c, 'world', { value: W });
    return c;
}
// One tick: the inputs on every wheel's surface (grass: all four), as drive.js hands them over
function step(c, input, ground = null, assist = c.assist) {
    c.assist = assist;
    c.world.drive(c, input, ground ? [ground, ground, ground, ground] : null);
    c.world.step(DT);
    c.world.read(c);
}
const kmh = (c) => (c.speed / S) * 3.6;
const FULL = { throttle: 1, brake: 0, steer: 0 };
const BRAKE = { throttle: 0, brake: 1, steer: 0 };
const COAST_LOCK = { throttle: 0, brake: 0, steer: 1 };
const vDir = (c) => Math.atan2(c.vy, c.vx);
const slipAngle = (c) => Math.abs(Math.atan2(-c.vx * Math.sin(c.angle) + c.vy * Math.cos(c.angle), c.vx * Math.cos(c.angle) + c.vy * Math.sin(c.angle)));
// Path radius from how fast the velocity (not the nose) turns, over `seconds` at full lock
// Held once the turn has built up (0.3 s in: a rigid body yaws into it like a real car); the radius at v itself from the
// lateral acceleration measured (v² / a): on the throttle the car gains a few km/h meanwhile, so the path it draws is wider
function pathRadius(v, seconds, input = COAST_LOCK, assist = 'off') {
    const c = mk(v), n = Math.round(seconds / DT);
    for (let i = 0; i < 18; i++) step(c, input, null, assist);
    const d0 = vDir(c), v0 = Math.hypot(c.vx, c.vy) / S;
    for (let i = 0; i < n; i++) step(c, input, null, assist);
    const a = ((v0 + Math.hypot(c.vx, c.vy) / S) / 2) * (Math.abs(vDir(c) - d0) / seconds);
    return (v * v) / a;
}

test('launch: 0-100 km/h in 2.4–3.4 s, 0-200 under 7 s, top speed 320–360 km/h', () => {
    const c = mk();
    let t = 0, t100 = null, t200 = null;
    while (t < 120) {
        step(c, FULL);
        t += DT;
        if (t100 === null && kmh(c) >= 100) t100 = t;
        if (t200 === null && kmh(c) >= 200) t200 = t;
    }
    assert.ok(t100 >= 2.4 && t100 <= 3.4, `0-100 ${t100}`);
    assert.ok(t200 < 7, `0-200 ${t200}`);
    assert.ok(kmh(c) >= 320 && kmh(c) <= 360, `vmax ${kmh(c)}`);
});

test('braking 300→0 km/h stops in 90–140 m and does not roll backwards', () => {
    const c = mk(300 / 3.6);
    for (let i = 0; i < 600 && c.speed > 0; i++) step(c, BRAKE);
    const metres = c.x / S;
    assert.ok(metres >= 90 && metres <= 140, `${metres} m`);
    // stopped: it rocks back on its springs after the nose-dive, then stands (pedals off: the parked brakes hold it)
    for (let i = 0; i < 60; i++) step(c, { throttle: 0, brake: 0, steer: 0 });
    assert.ok(Math.abs(c.speed / S) < 0.05, `still rolling at ${c.speed / S} m/s`);
    assert.ok(metres - c.x / S < 0.05, `rolled back ${(metres - c.x / S).toFixed(3)} m`);
});

// Lateral acceleration (m/s²) holding `input` from v m/s: once the turn has built up (a rigid body takes ~0.2 s to yaw
// into it, as a real car does), over the next 0.2 s
function steadyLat(v, input = COAST_LOCK, opts = {}) {
    const c = mk(v, opts);
    for (let i = 0; i < 18; i++) step(c, input);
    const d0 = vDir(c);
    for (let i = 0; i < 12; i++) step(c, input);
    return { a: (Math.hypot(c.vx, c.vy) / S) * (Math.abs(vDir(c) - d0) / (12 * DT)), v: Math.hypot(c.vx, c.vy) / S, c };
}
test('cornering grip matches assisted μ·(g + downforce/m) within 15%', () => {
    for (const v of [20, 50, 80]) {
        const { a: measured, v: vNow } = steadyLat(v);
        const formula = C.MU * C.LAT_ASSIST * (C.G + (0.5 * C.RHO * C.CLA * vNow * vNow) / C.MASS);
        assert.ok(Math.abs(measured - formula) / formula < 0.15, `v=${v}: ${measured} vs ${formula}`);
    }
});

test('too fast for a 50 m corner: the car runs wide', () => {
    const r = pathRadius(70, 1);
    assert.ok(r > 50, `radius ${r} m`); // can't hold the 50 m corner at 252 km/h
});

test('chicane: full lock at 75 km/h holds a path radius under 25 m (real grip: 2 g, 22 m)', () => {
    const r = pathRadius(75 / 3.6, 0.5, { throttle: 0.3, brake: 0, steer: 1 });
    assert.ok(r < 25, `radius ${r} m`);
});

test('assist never spins: 3 s at full lock from 80 km/h keeps the slide under 17°', () => {
    const c = mk(80 / 3.6);
    let worst = 0;
    for (let i = 0; i < 180; i++) {
        step(c, { throttle: 0.3, brake: 0, steer: 1 });
        worst = Math.max(worst, slipAngle(c));
    }
    assert.ok(worst < (17 * Math.PI) / 180, `slip ${(worst * 180) / Math.PI}°`);
});

test('brake at standstill reverses, capped at 20 km/h', () => {
    const c = mk();
    for (let i = 0; i < 600; i++) step(c, BRAKE);
    assert.ok(kmh(c) < -19 && kmh(c) >= -20.0001, `${kmh(c)} km/h`);
});

test('grass slows the car at least 0.25 g', () => {
    const c = mk(30);
    for (let i = 0; i < 60; i++) step(c, { throttle: 0, brake: 0, steer: 0 }, GRASS);
    assert.ok((30 - c.speed / S) / C.G >= 0.25);
});

test('state stays finite with extreme inputs', () => {
    const c = mk(90);
    for (let i = 0; i < 300; i++) step(c, { throttle: 1, brake: 1, steer: i % 2 ? 1 : -1 });
    assert.ok([c.x, c.y, c.vx, c.vy, c.angle, c.speed].every(Number.isFinite));
});

test('full brake + full steer still turns (ABS keeps grip for steering)', () => {
    const c = mk(150 / 3.6), d0 = vDir(c), h0 = c.angle;
    for (let i = 0; i < 30; i++) step(c, { throttle: 0, brake: 1, steer: 1 });
    const turnedDeg = (Math.abs(c.angle - h0) * 180) / Math.PI;
    const pathDeg = (Math.abs(vDir(c) - d0) * 180) / Math.PI;
    assert.ok(turnedDeg > 8, `nose turned only ${turnedDeg.toFixed(2)}° in 0.5 s while braking`);
    assert.ok(pathDeg > 5, `path turned only ${pathDeg.toFixed(2)}° in 0.5 s while braking`);
});

test('keyboard chicane: full lock at 100 km/h holds a path radius ≤ 40 m (real grip)', () => {
    const r = pathRadius(100 / 3.6, 0.5, { throttle: 0.3, brake: 0, steer: 1 });
    assert.ok(r <= 40, `radius ${r} m`);
});

test('braking into a corner (S + full lock at 130 km/h) still turns tighter than 55 m (real grip)', () => {
    const r = pathRadius(130 / 3.6, 0.5, { throttle: 0, brake: 1, steer: 1 });
    assert.ok(r <= 55, `radius ${r} m`);
});

test('on grass at 60 km/h full lock gets back within a 32 m radius', () => {
    const c = mk(60 / 3.6);
    for (let i = 0; i < 18; i++) step(c, { throttle: 1, brake: 0, steer: 1 }, GRASS);
    const d0 = vDir(c);
    for (let i = 0; i < 30; i++) step(c, { throttle: 1, brake: 0, steer: 1 }, GRASS);
    const r = (Math.hypot(c.vx, c.vy) / S) / (Math.abs(vDir(c) - d0) / 0.5);
    assert.ok(r <= 32, `radius ${r} m`);
});

test('high-speed steering is progressive: a light tap at 290 km/h is well below full-lock rotation', () => {
    const yawRate = (steer) => {
        const c = mk(290 / 3.6);
        for (let i = 0; i < 6; i++) step(c, { throttle: 1, brake: 0, steer });
        return Math.abs(c.angle) / (6 * DT);
    };
    const ratio = yawRate(0.35) / yawRate(1);
    assert.ok(ratio < 0.5, `35% steer gives ${(ratio * 100).toFixed(0)}% of full-lock rotation`);
});

test('grass: a 30 m cut at 150 km/h on full throttle loses more than 20 km/h', () => {
    const c = mk(150 / 3.6);
    while (c.x / S < 30) step(c, FULL, GRASS);
    assert.ok(150 - kmh(c) > 20, `lost ${(150 - kmh(c)).toFixed(1)} km/h`);
});

test('grass: full throttle levels off below 110 km/h, and a stopped car can still drive away', () => {
    const fast = mk(150 / 3.6);
    for (let i = 0; i < 120; i++) step(fast, FULL, GRASS);
    assert.ok(kmh(fast) < 110, `${kmh(fast).toFixed(0)} km/h after 2 s`);
    const stopped = mk(0);
    for (let i = 0; i < 300; i++) step(stopped, FULL, GRASS);
    assert.ok(kmh(stopped) > 20, `${kmh(stopped).toFixed(0)} km/h after 5 s from rest`);
});

test('steering assist: chicane at 100 km/h ≤ 40 m (real grip), hairpin at 60 km/h ≤ 15 m', () => {
    const chicane = pathRadius(100 / 3.6, 0.5, { throttle: 0.3, brake: 0, steer: 1 }, 'steering');
    assert.ok(chicane <= 40, // no extra grip from the steering help; real grip since 2026-10-19 (measured 38.0 m)
        `chicane radius ${chicane} m`);
    const hairpin = pathRadius(60 / 3.6, 0.5, COAST_LOCK, 'steering');
    assert.ok(hairpin <= 15, `hairpin radius ${hairpin} m`); // real grip: 2 g at 60 km/h is a 14 m radius
});

test('steering assist changes nothing above 250 km/h', () => {
    const a = mk(260 / 3.6), b = mk(260 / 3.6);
    const input = { throttle: 1, brake: 0, steer: 0.4 };
    for (let i = 0; i < 30; i++) { step(a, input, null, 'off'); step(b, input, null, 'full'); }
    assert.deepStrictEqual([b.x, b.y, b.angle, b.vx, b.vy], [a.x, a.y, a.angle, a.vx, a.vy]);
});

test('DRS drag cut adds 10–20 km/h of top speed, as in F1', async () => {
    const { DRS_DRAG } = await import('../public/js/sim/drive.js');
    const top = (dragMul) => { const c = mk(80, { dragMul }); for (let i = 0; i < 60 * 40; i++) step(c, FULL); return kmh(c); };
    const gain = top(DRS_DRAG) - top(1);
    assert.ok(gain >= 10 && gain <= 20, `+${gain.toFixed(1)} km/h`);
});

// Hills are the ground itself now: a pad tilted to 10 %, the car coasting up it and down it
test('hills: coasting up a 10% grade loses ~1 m/s more per second than on the flat; downhill gains it', () => {
    const speed = (c) => Math.hypot(c.vx / S, c.vy / S, c.vz); // along the slope
    const coast = (grade) => {
        const c = mk(0, {}, { ...PAD, pad: { grade } }), a = Math.atan(grade);
        c.vx = 50 * Math.cos(a) * S; c.h = undefined; c.vz = 50 * Math.sin(a); // rolling along the slope at 50 m/s
        for (let i = 0; i < 60; i++) step(c, { throttle: 0, brake: 0, steer: 0 });
        return speed(c);
    };
    const flat = coast(0), up = coast(0.1), down = coast(-0.1), g = C.G * Math.sin(Math.atan(0.1));
    assert.ok(Math.abs(flat - up - g) < 0.15, `uphill ${flat - up} m/s`);
    assert.ok(Math.abs(down - flat - g) < 0.15, `downhill ${down - flat} m/s`);
});

test('tyreGrip scales cornering: worn tyres run wide on the same input', () => {
    const run = (tyreGrip) => {
        const car = mk(50, { tyreGrip });
        for (let k = 0; k < 120; k++) step(car, { throttle: 0.4, brake: 0, steer: 1 });
        return Math.abs(car.angle);
    };
    assert.ok(run(0.88) < run(1) - 0.05, 'less grip, less rotation');
    assert.strictEqual(run(undefined), run(1));
});

test('step reports grip use and slip', () => {
    const car = mk(40);
    step(car, { throttle: 0, brake: 0, steer: 0 });
    assert.ok(car.latUse < 0.01 && car.slip < 0.01);
    for (let k = 0; k < 30; k++) step(car, { throttle: 0, brake: 0, steer: 1 });
    assert.ok(car.latUse > 0.5 && car.latUse <= 1);
});

test('the one built-in help: steering on, braking safety net on', () => {
    assert.deepStrictEqual({ ...HELP }, { steer: 1, brake: 1 });
    assert.ok(Object.isFrozen(HELP));
});

test('steering help gives no extra grip: at the grip limit both cars corner alike', () => {
    // Steady full-lock circle at 120 km/h (both cars saturate their grip there), 4 s to settle
    const lat = (assist) => {
        const car = mk(120 / 3.6);
        let a = 0;
        for (let k = 0; k < 240; k++) {
            const before = car.angle;
            step(car, { throttle: 0.6, brake: 0, steer: 1 }, null, assist);
            if (k > 180) a = Math.max(a, Math.abs(car.angle - before) * 60 * (car.speed / 6)); // yaw rate × speed
        }
        return { a, use: car.latUse };
    };
    const on = lat('100,0'), off = lat('0,0');
    assert.ok(on.use > 0.95 && off.use > 0.95, `not at the limit: ${on.use} / ${off.use}`); // past the tyre's peak slip: ~97 % of it
    assert.ok(Math.abs(on.a - off.a) / off.a < 0.01, `on ${on.a.toFixed(2)} vs off ${off.a.toFixed(2)} m/s²`);
});

// Real 2023 F1 figures: ~2 g in slow corners rising to 5-5.5 g at 300 km/h, 5-6 g braking from 300 km/h, 0-100 in 2.6 s
const gOf = (dv) => dv / C.G;
const latG = (kmhNow) => gOf(steadyLat(kmhNow / 3.6).a); // full lock, once the turn has built up: the turn the grip holds
test('real F1 cornering: about 2 g at 80 km/h, 4.5-6 g at 300 km/h', () => {
    const slow = latG(80), fast = latG(300);
    assert.ok(slow >= 1.8 && slow <= 2.6, `80 km/h: ${slow.toFixed(2)} g`);
    assert.ok(fast >= 4.5 && fast <= 6.2, `300 km/h: ${fast.toFixed(2)} g`);
});
test('real F1 braking: 5-6.5 g from 300 km/h, 0-100 km/h in 2.4-2.9 s', () => {
    const c = mk(300 / 3.6), v0 = c.speed / S;
    for (let i = 0; i < 6; i++) step(c, BRAKE);
    const g = gOf((v0 - c.speed / S) / (6 * DT));
    assert.ok(g >= 5 && g <= 6.5, `${g.toFixed(2)} g`);
    const l = mk(); let t = 0;
    while (kmh(l) < 100) { step(l, FULL); t += DT; }
    assert.ok(t >= 2.4 && t <= 2.9, `0-100 ${t.toFixed(2)} s`);
});
// At the true corner limits (lineCalibration.js) the line is a little quicker than real pole: the circuits are twice their real
// width, so the line is straighter
test('real F1 pace: a Monza lap at the limit on the racing line in 1:16-1:25 (2023 pole 1:20.29)', () => {
    const lap = require('../src/game/Track').load('monza').racingLine.lapS;
    assert.ok(lap >= 76 && lap <= 85, `${lap} s`);
});

// Two wheels off the road on one side (a common moment for a keyboard driver): the grass slows the car and takes grip
// from those tyres, but doesn't yank it off. With the grass's drag on those two wheels alone, the car turned 9 degrees
// toward the grass in a second at 216 km/h with the wheel straight and ran 3.8 m wide
test('two wheels on the grass: slowed, not pulled off (under 2 degrees, under 1 m in a second at 216 km/h)', () => {
    const { GRIP } = require('../public/js/sim/surface.js');
    for (const side of [[null, GRIP.grass, null, GRIP.grass], [GRIP.grass, null, GRIP.grass, null]]) {
        const c = mk(60), input = { throttle: 0.6, brake: 0, steer: 0 };
        for (let k = 0; k < 60; k++) { c.world.drive(c, input, side); c.world.step(DT); c.world.read(c); }
        assert.ok(Math.abs(c.angle) < 2 / 57.3, `heading ${(c.angle * 57.3).toFixed(1)} deg`);
        assert.ok(Math.abs(c.y / S) < 1, `ran ${(c.y / S).toFixed(2)} m wide`);
        assert.ok(kmh(c) < 216 - 5, `slowed: ${kmh(c).toFixed(0)} km/h`);
    }
});

// Handling at the limit (Task 2): the car can be overdriven. Throttle at the limit costs, trail-braking rotates, keyboard
// abuse never spins it, high speed stays planted
const { pursue } = require('../src/game/limitControl');
const { CAR } = require('../public/js/sim/hk.js');
const DOWN_K = (0.5 * C.RHO * C.CLA) / C.MASS;
const limitOf = (R) => Math.sqrt((C.LAT_ASSIST * C.MU * C.G) / (1 / R - C.LAT_ASSIST * C.MU * DOWN_K)); // as assist.js safeSpeeds
// Drive a left-hand arc of radius R (m) from its entry at speed v, steering onto it by pure pursuit, until it has turned
// `deg` degrees. pedalsAt(t) gives throttle / brake at t s. Returns the exit speed (m/s) and the most it ran wide (m)
function arc(R, v, pedalsAt, deg = 90) {
    const c = mk(v), cx = 0, cy = R * S; // car at (0, 0) heading +x, the centre on its left
    let t = 0, wide = 0;
    const phi = () => Math.atan2(c.y - cy, c.x - cx) + Math.PI / 2;
    while (phi() < (deg * Math.PI) / 180 && t < 10) {
        const look = Math.max(8, 0.3 * (c.speed / S)) / R, a = phi() - Math.PI / 2 + look;
        const { steer } = pursue(c, cx + R * S * Math.cos(a), cy + R * S * Math.sin(a), S, HELP.steer);
        step(c, { steer, ...pedalsAt(t) });
        t += DT;
        wide = Math.max(wide, Math.hypot(c.x - cx, c.y - cy) / S - R);
    }
    return { exit: c.speed / S, wide };
}
test('throttle at the limit costs: holding full throttle through a 60 m corner at its limit exits slower and wider than lifting for 0.2 s at turn-in', () => {
    const v = limitOf(60), hold = arc(60, v, () => ({ throttle: 1, brake: 0 })), lift = arc(60, v, (t) => ({ throttle: t < 0.2 ? 0 : 1, brake: 0 }));
    assert.ok(lift.exit > hold.exit, `exit: lift ${(lift.exit * 3.6).toFixed(1)} km/h, hold ${(hold.exit * 3.6).toFixed(1)} km/h`);
    assert.ok(hold.wide > lift.wide, `wide: hold ${hold.wide.toFixed(2)} m, lift ${lift.wide.toFixed(2)} m`);
});
// Path radius (m) over 0.5 s of full lock from v: the distance travelled over the angle the velocity turned through
function turnRadius(v, input) {
    const c = mk(v);
    let dist = 0;
    const d0 = vDir(c);
    for (let i = 0; i < 30; i++) { step(c, input); dist += (Math.hypot(c.vx, c.vy) / S) * DT; }
    return dist / Math.abs(vDir(c) - d0);
}
test('trail-braking rotates: 30 % brake held through turn-in at 150 km/h turns tighter than coasting in', () => {
    const brake = turnRadius(150 / 3.6, { throttle: 0, brake: 0.3, steer: 1 }), coast = turnRadius(150 / 3.6, COAST_LOCK);
    assert.ok(brake < coast, `brake ${brake.toFixed(1)} m, coast ${coast.toFixed(1)} m`);
});
test('no spin under keyboard abuse: full lock and full throttle out of a 15 m hairpin keeps the slide under 20 degrees', () => {
    const c = mk(limitOf(15));
    let worst = 0;
    for (let i = 0; i < 180; i++) { step(c, { throttle: 1, brake: 0, steer: 1 }); worst = Math.max(worst, slipAngle(c)); }
    assert.ok(worst < (20 * Math.PI) / 180, `slip ${(worst * 180) / Math.PI} deg`);
});
test('high speed stays planted: full lock tap at 280 km/h keeps the slide under 4 degrees', () => {
    const c = mk(280 / 3.6);
    let worst = 0;
    for (let i = 0; i < 90; i++) { step(c, { throttle: 1, brake: 0, steer: i < 12 ? 1 : 0 }); worst = Math.max(worst, slipAngle(c)); }
    assert.ok(worst < (4 * Math.PI) / 180, `slip ${(worst * 180) / Math.PI} deg`);
});
test('the handling constants are exported for the tests', () => {
    assert.ok(CAR.TRAIL_YAW > 0);
});

// Keyboard play is never punished (spec anti-goal): weaving A/D with W held, or holding a turn with W, gives no big slide and
// no speed sink. Inputs through input.js keyboardStep, as a player's keyboard; ends compared with c9618cf (before Task 2)
async function keyboardRun(fromKmh, pattern) {
    const { keyboardStep } = await import('../public/js/input.js');
    const c = mk(fromKmh / 3.6);
    let inp = { steer: 0, throttle: 0, brake: 0 }, worst = 0;
    for (let i = 0; i < 4 / DT; i++) {
        const side = pattern === 'hold' ? 1 : Math.floor((i * DT) / 0.4) % 2 ? -1 : 1;
        inp = keyboardStep(inp, { up: true, down: false, left: side < 0, right: side > 0 }, DT, 0);
        step(c, inp);
        if (i > 10) worst = Math.max(worst, slipAngle(c));
    }
    return { kmh: kmh(c), slipDeg: (worst * 180) / Math.PI };
}
for (const [from, before] of [[80, 217], [140, 264]]) {
    test(`keyboard weave with W from ${from} km/h: within 10 % of the end speed before Task 2 (${before} km/h), slide under 5 degrees`, async () => {
        const r = await keyboardRun(from, 'weave');
        assert.ok(r.kmh >= before * 0.9, `${r.kmh.toFixed(0)} km/h`);
        assert.ok(r.slipDeg < 5, `slide ${r.slipDeg.toFixed(1)} deg`);
    });
}
for (const [from, before] of [[80, 56], [140, 98], [220, 146]]) {
    test(`holding a turn with W from ${from} km/h exits within 5 % of the speed before Task 2 (${before} km/h)`, async () => {
        const r = await keyboardRun(from, 'hold');
        assert.ok(Math.abs(r.kmh / before - 1) <= 0.05, `${r.kmh.toFixed(0)} km/h`);
    });
}
test('holding a turn with W from 140 km/h keeps the slide under 8 degrees', async () => {
    const r = await keyboardRun(140, 'hold');
    assert.ok(r.slipDeg < 8, `slide ${r.slipDeg.toFixed(1)} deg`);
});

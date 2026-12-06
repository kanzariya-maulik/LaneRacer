const test = require('node:test');
const assert = require('node:assert');
const Assist = require('../src/game/Assist');
const Track = require('../src/game/Track');

const monza = Track.load('monza');
const at = (m) => monza.safeSpeed[monza.cum.findIndex(c => c >= m * monza.scale)];

test('safe speed: flat out on the straight, ~60-110 km/h at the first chicane (real F1: ~80 km/h apex)', () => {
    assert.strictEqual(at(300), Assist.MAX_SAFE);
    let min = Infinity;
    for (let m = 800; m < 1300; m += 10) min = Math.min(min, at(m));
    assert.ok(min * 3.6 > 60 && min * 3.6 < 110, `${(min * 3.6).toFixed(0)} km/h`); // the centreline: tighter than the line
});

test('safe speed: a straight line is flat out', () => {
    const line = Array.from({ length: 20 }, (_, i) => ({ x: i * 60, y: 0 }));
    for (const v of Assist.safeSpeeds(line, 6).slice(3, -3)) assert.strictEqual(v, Assist.MAX_SAFE);
});

test('safe speed: a corner over a crest is slower (the car goes light), a compression is not counted on', () => {
    const arc = Array.from({ length: 40 }, (_, i) => ({ x: Math.cos(i / 10) * 80 * 6, y: Math.sin(i / 10) * 80 * 6 })); // R 80 m
    const flat = Assist.safeSpeeds(arc, 6)[20];
    const crest = Assist.safeSpeeds(arc, 6, arc.map(() => -0.002))[20];
    assert.ok(crest < flat * 0.95, `${(crest * 3.6).toFixed(0)} vs ${(flat * 3.6).toFixed(0)} km/h`);
    assert.strictEqual(Assist.safeSpeeds(arc, 6, arc.map(() => 0.002))[20], flat);
});

const Physics = require('../src/game/Physics');


// Monza's first chicane: its slowest point (the help's limit, m/s) and where it is (m along the lap)
let apexM = 0, apexLimit = Infinity;
monza.helpLimit.forEach((l, i) => { const m = monza.cum[i] / monza.scale; if (m > 800 && m < 1300 && l < apexLimit) { apexLimit = l; apexM = m; } });
// A car on the centreline `before` m ahead of the chicane's slowest point, at `ms` m/s
function carAt(before, ms, extra = {}) {
    const p = Track.pointAt(monza.path, monza.cum, (apexM - before) * monza.scale), v = ms * monza.scale;
    return { car: { x: p.x, y: p.y, angle: p.angle, vx: Math.cos(p.angle) * v, vy: Math.sin(p.angle) * v, speed: v, steer: 0, ...extra }, near: Physics.nearestOnTrack(p.x, p.y, monza) };
}
const FULL = { throttle: 1, brake: 0, steer: 0 };

test('safety net: leaves a driver at or under the corner speed alone (no brake, no lift)', () => {
    const { car, near } = carAt(80, 0.95 * apexLimit);
    assert.strictEqual(Assist.brakeAssist(car, FULL, monza, near), FULL);
});

test('safety net: brakes a car arriving well over the corner speed', () => {
    const { car, near } = carAt(80, 330 / 3.6);
    const out = Assist.brakeAssist(car, FULL, monza, near);
    assert.strictEqual(out.brake, 1);
    assert.strictEqual(out.throttle, 0);
});

test('safety net: never lifts mid-corner at the grip limit', () => {
    const { car, near } = carAt(0, apexLimit, { latUse: 0.99 });
    assert.strictEqual(Assist.brakeAssist(car, FULL, monza, near).throttle, 1);
});

test('safety net leaves the driver alone on a straight and never weakens braking', () => {
    const s0 = monza.cum.findIndex(c => c >= 200 * monza.scale);
    const p = Track.pointAt(monza.path, monza.cum, monza.cum[s0]);
    const v = 150 / 3.6 * monza.scale;
    const car = { x: p.x, y: p.y, angle: p.angle, vx: Math.cos(p.angle) * v, vy: Math.sin(p.angle) * v, speed: v, steer: 0 };
    const near = Physics.nearestOnTrack(car.x, car.y, monza);
    const input = { throttle: 1, brake: 0, steer: 0.2 };
    assert.strictEqual(Assist.brakeAssist(car, input, monza, near), input);
    assert.strictEqual(Assist.brakeAssist(car, { throttle: 0, brake: 1, steer: 0 }, monza, near).brake, 1);
});

test('safety net: no braking on a straight even above 95 % of the speed cap (DRS + tow)', () => {
    const { car, near } = carAt(300, 99);
    const flat = { ...monza, helpLimit: monza.helpLimit.map(() => Assist.MAX_SAFE) };
    assert.strictEqual(Assist.brakeAssist(car, FULL, flat, near), FULL);
});

test('safety net when attacking brakes later (making the corner: help.test.js)', () => {
    const lowest = (extra) => { // lowest speed (km/h) it brakes from, 100 m before the chicane
        for (let kmh = 120; kmh <= 360; kmh += 0.1) { const { car, near } = carAt(100, kmh / 3.6, extra); if (Assist.brakeAssist(car, FULL, monza, near).brake === 1) return kmh; }
        return null;
    };
    assert.ok(lowest({ attack: true }) > lowest({}), `attacking from ${lowest({ attack: true })} km/h, not from ${lowest({})}`);
});

// assist.js runs in the browser too (client prediction): no Node-only globals (a stray process.env froze the boot at 20 %)
test('assist.js reads no Node-only globals', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../public/js/sim/assist.js'), 'utf8');
    assert.ok(!/\bprocess\./.test(src), 'process.* in public/js/sim/assist.js');
});

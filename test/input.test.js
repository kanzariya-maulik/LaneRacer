const { test, before } = require('node:test');
const assert = require('node:assert');

let input;
before(async () => { input = await import('../public/js/input.js'); });

const DT = 1 / 60;
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const hold = (keys, seconds, start = { throttle: 0, brake: 0, steer: 0 }) => {
    let s = start;
    for (let i = 0; i < Math.round(seconds / DT); i++) s = input.keyboardStep(s, keys, DT);
    return s;
};

test('steer held 0.1 s reaches 0.5, full lock by 0.2 s', () => {
    close(hold({ right: true }, 0.1).steer, 0.5);
    close(hold({ left: true }, 0.2).steer, -1);
});

test('releasing steer returns to centre within 0.1 s', () => {
    const s = hold({ right: true }, 0.1);
    close(hold({}, 0.1, s).steer, 0);
});

test('lift off: coast brakes nothing, light brakes 0.3, below 2 m/s nothing', () => {
    close(input.liftOffBrake('coast', 40), 0);
    close(input.liftOffBrake('light', 40), 0.3);
    close(input.liftOffBrake('light', 1.9), 0);
    let s = hold({ up: true }, 0.5);
    for (let i = 0; i < 6; i++) s = input.keyboardStep(s, {}, DT, 0.3);
    close(s.brake, 0.3);                                // W released: brake settles at the lift-off amount
    close(input.keyboardStep(s, { up: true }, DT, 0.3).brake, 0, 1e-9);   // back on W: brake lets go at once
    close(hold({ down: true }, 0.05).brake, 1);         // S is still full brake / reverse
});

test('feel 1.6 reaches full lock faster than feel 0.6', () => {
    const at = (feel) => { let s = { throttle: 0, brake: 0, steer: 0 }; for (let i = 0; i < 12; i++) s = input.keyboardStep(s, { right: true }, DT, 0, feel); return s.steer; };
    assert.ok(at(1.6) > at(0.6));
    close(at(1.6), 1);
    close(input.keyboardStep({ steer: 0, throttle: 0, brake: 0 }, { right: true }, 1, 0, 99).steer, 1);
});

test('gamepad: right stick steers when chosen; two axes and stick right reads 0, not NaN', async () => {
    const { DEFAULTS } = await import('../public/js/controls.js');
    const btns = new Array(8).fill({ value: 0 });
    const right = { ...DEFAULTS, steerStick: 'right' };
    close(input.gamepadInput({ axes: [0, 0, 0.55, 0], buttons: btns }, right).steer, 0.5);
    assert.strictEqual(input.gamepadInput({ axes: [0.9, 0], buttons: btns }, right), null);
    const rt = { axes: [0, 0], buttons: Object.assign([...btns], { 7: { value: 1 } }) };
    assert.strictEqual(input.gamepadInput(rt, right).steer, 0);
    const remap = { ...DEFAULTS, pad: { ...DEFAULTS.pad, accelerate: 5 } };
    close(input.gamepadInput({ axes: [0], buttons: Object.assign([...btns], { 5: { value: 0.5 } }) }, remap).throttle, 0.5);
});

test('throttle ramps in 0.2 s, brake in 0.05 s', () => {
    close(hold({ up: true }, 0.1).throttle, 0.5);
    close(hold({ up: true }, 0.2).throttle, 1);
    close(hold({ down: true }, 0.05).brake, 1);
});

test('gamepad: dead zone and trigger mapping', () => {
    close(input.deadZone(0.05), 0);
    close(input.deadZone(0.55), 0.5);
    close(input.deadZone(-1), -1);
    const pad = { axes: [0.55, 0], buttons: Object.assign(new Array(8).fill({ value: 0 }), { 6: { value: 0.25 }, 7: { value: 0.75 } }) };
    const g = input.gamepadInput(pad);
    close(g.steer, 0.5);
    close(g.throttle, 0.75);
    close(g.brake, 0.25);
});

test('idle pad returns null so the keyboard keeps working', () => {
    const idle = { axes: [0.04, 0], buttons: new Array(8).fill({ value: 0 }) };
    assert.strictEqual(input.gamepadInput(idle), null);
    assert.strictEqual(input.gamepadInput(undefined), null);
});

test('changed() ignores tiny jitter', () => {
    const a = { throttle: 0.5, brake: 0, steer: 0.2 };
    assert.strictEqual(input.changed(a, null), true);
    assert.strictEqual(input.changed(a, { throttle: 0.505, brake: 0, steer: 0.2 }), false);
    assert.strictEqual(input.changed(a, { throttle: 0.6, brake: 0, steer: 0.2 }), true);
});

test('DRS button: keyboard E and gamepad Y, and a press counts as a change', async () => {
    const { keyboardStep, gamepadInput, changed } = input;
    const prev = { throttle: 1, brake: 0, steer: 0, drs: false };
    const next = keyboardStep(prev, { up: true, down: false, left: false, right: false, drs: true }, 1 / 60);
    assert.strictEqual(next.drs, true);
    assert.ok(changed(next, prev));
    const pad = { axes: [0], buttons: Array.from({ length: 8 }, (_, i) => ({ value: i === 7 ? 1 : 0, pressed: i === 3 || i === 7 })) };
    assert.strictEqual(gamepadInput(pad).drs, true);
});

test('gamepad: out-of-range deadZone and curve stay finite and an idle pad is still null', async () => {
    const { DEFAULTS } = await import('../public/js/controls.js');
    const bad = { ...DEFAULTS, deadZone: 1, curve: -1 };
    const btns = new Array(8).fill({ value: 0 });
    assert.ok(Number.isFinite(input.gamepadInput({ axes: [0.9, 0], buttons: btns }, bad).steer));
    assert.strictEqual(input.gamepadInput({ axes: [0, 0], buttons: btns }, bad), null);
});

test('gamepad: a higher stick sensitivity is more responsive near the centre', async () => {
    const { DEFAULTS } = await import('../public/js/controls.js');
    const at = (curve) => input.gamepadInput({ axes: [0.3, 0], buttons: new Array(8).fill({ value: 0 }) }, { ...DEFAULTS, deadZone: 0.02, curve }).steer;
    assert.ok(at(1.6) > at(1) && at(1) > at(0.6), `${at(0.6)} < ${at(1)} < ${at(1.6)}`);
});

// Pure input shaping, shared by game3d.js and the node tests.
import { DEFAULTS, RANGES, clamp } from './controls.js';

export const RATES = { steerIn: 5, steerOut: 8, throttle: 5, brake: 20 }; // units per second
export const DEAD_ZONE = 0.1;

export function approach(cur, target, rate, dt) {
    const stepSize = rate * dt;
    return Math.abs(target - cur) <= stepSize ? target : cur + Math.sign(target - cur) * stepSize;
}

export const LIFT_MIN_MS = 2; // m/s: below this lifting off doesn't brake (a held brake at a stop reverses)
export const LIGHT_BRAKE = 0.3;

// Lift-off setting: 'coast' (nothing) or 'light' (a light brake while off the throttle).
export function liftOffBrake(mode, speedMs) {
    return mode === 'light' && speedMs > LIFT_MIN_MS ? LIGHT_BRAKE : 0;
}

// keys: { up, down, left, right, drs } booleans; liftBrake: brake while neither W nor S is held (liftOffBrake);
// feel scales the steering rates (clamped 0.6 to 1.6)
export function keyboardStep(prev, keys, dt, liftBrake = 0, feel = 1) {
    const f = Math.max(0.6, Math.min(1.6, feel));
    const steerTarget = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    return {
        steer: approach(prev.steer, steerTarget, f * (steerTarget === 0 ? RATES.steerOut : RATES.steerIn), dt),
        throttle: approach(prev.throttle, keys.up ? 1 : 0, RATES.throttle, dt),
        brake: approach(prev.brake, keys.down ? 1 : keys.up ? 0 : liftBrake, RATES.brake, dt),
        drs: !!keys.drs,
    };
}

export function deadZone(v, dz = DEAD_ZONE) {
    const a = Math.abs(v);
    return a < dz ? 0 : (Math.sign(v) * (a - dz)) / (1 - dz);
}

// settings: the controls.js shape (steerStick, deadZone, curve, pad: action -> button). Defaults: left stick, RT, LT, Y.
export function gamepadInput(pad, settings = DEFAULTS) {
    if (!pad) return null;
    const { steerStick = 'left', pad: map = DEFAULTS.pad } = settings;
    const dz = clamp(Number(settings.deadZone ?? DEAD_ZONE) || DEAD_ZONE, RANGES.deadZone);
    const curve = clamp(Number(settings.curve ?? 1) || 1, RANGES.curve);
    const raw = deadZone(pad.axes[steerStick === 'right' ? 2 : 0] || 0, dz);
    const steer = Math.sign(raw) * Math.abs(raw) ** curve;
    const btn = (id) => pad.buttons[map[id]];
    const throttle = btn('accelerate')?.value || 0;
    const brake = btn('brake')?.value || 0;
    const drs = !!btn('drs')?.pressed;
    if (Math.abs(steer) < 0.01 && throttle < 0.05 && brake < 0.05 && !drs) return null; // idle pad doesn't override the keyboard
    return { steer, throttle, brake, drs };
}

export function changed(a, b) {
    return !b
        || Math.abs(a.steer - b.steer) > 0.01
        || Math.abs(a.throttle - b.throttle) > 0.01
        || Math.abs(a.brake - b.brake) > 0.01
        || !!a.drs !== !!b.drs;
}

// Small pure helpers for audio.js: Doppler, throttle guessed from acceleration.
export const SOUND_C = 343; // m/s

// Pitch factor for a source moving away (vRadial > 0) or toward (< 0) the listener
export function doppler(vRadial) {
    const v = Number.isFinite(vRadial) ? vRadial : 0;
    return Math.min(1.25, Math.max(0.8, SOUND_C / Math.max(1, SOUND_C + v)));
}

// Other cars don't send throttle: > +2 m/s² reads as on (> +0.5 near top speed, where drag eats the power),
// < −3 m/s² as off, otherwise the last state holds
export function estimateLoad(prevLoad, accel, dt, speedMs = 0) {
    const a = Number.isFinite(accel) ? accel : 0, prev = Number.isFinite(prevLoad) ? prevLoad : 0;
    const on = speedMs > 60 ? 0.5 : 2;
    const target = a > on ? 1 : a < -3 ? 0 : prev;
    return prev + (target - prev) * Math.min(1, dt * 8);
}

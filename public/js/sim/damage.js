// Car damage from barrier and car hits, ported from LibreCorsa (src/lib/sim/car-damage.ts, its 'full' level): what an
// impact breaks and what the broken parts cost on the road. Judged by the closing speed along the contact normal (m/s)
// at the face of the car it lands on. Shared: the server judges it, the browser's predictor drives with the same costs
// (sent as p.dmg in the meta).
//   - under 2 m/s (wall) / 4 m/s (car): a touch, nothing breaks
//   - up to ~20 m/s: aero parts go a piece at a time (a lost front wing costs ~40 % of the front downforce)
//   - from 6 m/s (wall) / 8 m/s (car) on a corner: bent suspension (that tyre grips less)
//   - from 4 / 6.5 m/s on a corner: a chance of a puncture
//   - one impact at 24 m/s (86 km/h into the hit) or a suspension corner broken through: the car is out
// Wheel order as hk.js WHEELS: FL, FR, RL, RR.
const WALL = { aeroFrom: 2, aeroFull: 20, exp: 1.3, susp: 6, punct: 4, k: 1.25 };
const CAR = { aeroFrom: 4, aeroFull: 24, exp: 1.85, susp: 8, punct: 6.5, k: 1 };
const SUSP_FULL = 22;
export const TERMINAL_MS = 24;

export const newDamage = () => ({ front: 0, rear: 0, left: 0, right: 0, susp: [0, 0, 0, 0], punct: [false, false, false, false], out: false });

// One impact. dir: where on the car it lands, in the car's frame (f: + forward, l: + left), any length.
// Returns a report or null when nothing broke
export function impact(d, speed, f, l, wall, rng = Math.random) {
    const K = wall ? WALL : CAR;
    if (d.out || !(speed > K.aeroFrom)) return null;
    const v = speed * K.k, len = Math.hypot(f, l) || 1, nf = f / len, nl = l / len;
    const zone = Math.abs(nf) >= Math.abs(nl) ? (nf > 0 ? 'front' : 'rear') : nl > 0 ? 'left' : 'right';
    const aero = Math.min(1, Math.max(0, (v - K.aeroFrom) / (K.aeroFull - K.aeroFrom))) ** K.exp;
    if (aero >= 0.02) d[zone] = Math.min(1, d[zone] + aero);
    // the corner nearest the face hit (a square-on nose or tail hit lands between both: no corner)
    const corner = Math.abs(nf) > 0.3 && Math.abs(nl) > 0.3 ? (nf > 0 ? 0 : 2) + (nl > 0 ? 0 : 1) : -1;
    let puncture = false, bent = 0;
    if (corner >= 0) {
        if (v > K.susp) d.susp[corner] = Math.min(1, d.susp[corner] + (bent = Math.min(1, (v - K.susp) / (SUSP_FULL - K.susp))));
        if (!d.punct[corner] && v > K.punct && rng() < Math.min(0.6, (v - K.punct) / 14)) d.punct[corner] = puncture = true;
    }
    if (speed >= TERMINAL_MS || d.susp.some((s) => s >= 1)) d.out = true;
    if (aero < 0.02 && bent === 0 && !puncture && !d.out) return null;
    return { zone, aero, puncture, out: d.out };
}

// What the damage costs: multipliers for hk.js (all 1 on a car as new; null for no damage at all)
export function effects(d) {
    if (!d) return null;
    const side = 0.5 * (d.left + d.right);
    return {
        front: Math.max(0.45, 1 - 0.4 * d.front - 0.12 * side),
        rear: Math.max(0.45, 1 - 0.3 * d.rear - 0.15 * side),
        drag: 1 + 0.06 * d.front + 0.08 * d.rear + 0.05 * side,
        grip: d.susp.map((s, k) => (1 - 0.3 * s) * (d.punct[k] ? 0.45 : 1)),
        power: d.out ? 0 : 1,
    };
}

// For the HUD and the stewards: 0..1 overall
export const overall = (d) => (!d ? 0 : d.out ? 1 : Math.min(1, Math.max(d.front, d.rear, d.left, d.right, ...d.susp) * 0.8 + (d.punct.some(Boolean) ? 0.25 : 0)));

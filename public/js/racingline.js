// Racing line rules on the client. Pure, shared by game3d.js and the node tests.
import { AttackPicker, chooseAttack, racerAt } from './sim/raceline.js';
export const MODES = ['off', 'corners', 'full'];
export const NEAR_M = 250;                 // segments this close ahead react to your speed
const RED_DECEL = 0.6 * 1.6 * 9.81;        // m/s²: more than this to make the corner = brake now (CarPhysics MU 1.6)
const BASE = ['green', 'yellow', 'red'];   // by phase: flat, lift, brake
const BEFORE_M = 30, AFTER_M = 50;         // corners-only: shown around each lift/brake run
const SEARCH_BACK = 5, SEARCH_AHEAD = 30;  // points searched around the last index

export function segmentColor(phase, target, mySpeed, distAhead) {
    if (distAhead === null || distAhead === undefined || distAhead > NEAR_M) return BASE[phase];
    const need = (mySpeed * mySpeed - target * target) / (2 * Math.max(distAhead, 1));
    return need > RED_DECEL ? 'red' : need > 0 ? 'yellow' : 'green';
}

// Metres along the lap from point `from` forward to point `to`
export function aheadM(cum, from, to, scale) {
    const total = cum[cum.length - 1];
    return ((((cum[to] - cum[from]) % total) + total) % total) / scale;
}

export function cornerMask(phase, cum, scale) {
    const n = phase.length, mark = new Array(n).fill(false);
    for (let i = 0; i < n; i++) {
        if (phase[i] === 0) continue;
        for (let k = 0; k < n; k++) { const j = (i - k + n) % n; if (aheadM(cum, j, i, scale) > BEFORE_M) break; mark[j] = true; }
        for (let k = 0; k < n; k++) { const j = (i + k) % n; if (aheadM(cum, i, j, scale) > AFTER_M) break; mark[j] = true; }
    }
    return mark;
}

// Nearest path point, searched near the last one so a crossover can't jump to the other leg;
// a full search if the window's best is further than `far` (stale index after the line was hidden)
export function trackIndex(path, x, y, last, far = Infinity) {
    const n = path.length;
    const from = last === null || last === undefined ? 0 : last - SEARCH_BACK;
    const count = last === null || last === undefined ? n : SEARCH_BACK + SEARCH_AHEAD + 1;
    let best = 0, bd = Infinity;
    for (let k = 0; k < count; k++) {
        const i = (((from + k) % n) + n) % n, d = (path[i].x - x) ** 2 + (path[i].y - y) ** 2;
        if (d < bd) { bd = d; best = i; }
    }
    return bd > far * far && last !== null && last !== undefined ? trackIndex(path, x, y, null) : best;
}

export function nextMode(mode) {
    return MODES[(MODES.indexOf(mode) + 1) % MODES.length];
}

// The dynamic line, as downforce-web's RacingLine.advise and LineView: while following a car in a race, the attack plan for
// the next corner (sim/raceline.js chooseAttack, held 0.5 s by AttackPicker) and the line blended onto its attack line over
// BLEND_S. offset / speed / phase are the line as shown (the fastest line, the attack line's window blended in); inV marks
// the window's points. update() → { moved (offsets changed: redraw the chevrons), text (the callout), plan }
export const BLEND_S = 1;
export function attackLine(t, rl) {
    const n = t.path.length, total = t.cum[n], picker = new AttackPicker();
    const offset = rl.offset.slice(), speed = rl.speed.slice(), phase = rl.phase.slice(), inV = new Uint8Array(n);
    let shown = null, blend = 0;
    const write = () => {
        for (let j = 0; j < n; j++) { offset[j] = rl.offset[j]; speed[j] = rl.speed[j]; phase[j] = rl.phase[j]; inV[j] = 0; }
        if (!shown || blend <= 0) return;
        shown.offset.forEach((o, k) => {
            const j = (shown.from + k) % n;
            offset[j] = rl.offset[j] + (o - rl.offset[j]) * blend;
            speed[j] = shown.speed[k]; phase[j] = shown.phase[k]; inV[j] = 1;
        });
    };
    return {
        offset, speed, phase, inV,
        // car: { x, y, angle, speed (world units/s), drs } at path point i; others: the other cars; on: racing, line shown
        update({ car, i, others, nowS, dt, on }) {
            let rival = null, best = Infinity;
            if (on && car && rl.corners) for (const o of others) {
                const j = trackIndex(t.path, o.x, o.y, null), gap = (((t.cum[j] - t.cum[i]) % total) + total) % total;
                if (gap > 0 && gap < total / 2 && gap < best) { best = gap; rival = racerAt(t, j, o); }
            }
            const plan = picker.update(on && car ? chooseAttack(t, rl, racerAt(t, i, car), rival) : null, nowS), v = plan?.variant || null, was = blend;
            const fresh = !!v && v !== shown; // a new attack line blends in from the fastest line
            if (fresh) { shown = v; blend = 0; }
            blend = v ? Math.min(1, blend + dt / BLEND_S) : Math.max(0, blend - dt / BLEND_S);
            const moved = fresh || blend !== was;
            if (moved) write();
            if (blend === 0 && !v) shown = null;
            return { moved, text: on ? plan?.text || '' : '', plan };
        },
    };
}

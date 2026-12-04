// Client-side prediction for your own car: run the shared simulation on your inputs straight away,
// then reconcile with the server (rewind to its state, replay unacknowledged inputs, blend out the difference).
import { driveCar } from './sim/drive.js';
import { SimWorld } from './sim/hk.js';
import { gripOf } from './sim/tyres.js';
import { slerp, turn } from './netsync.js';

export const STEP_S = 1 / 60;
export const SNAP_M = 5;              // corrections this big snap (reset, teleport)
export const BLEND_TAU_S = 0.033;     // smaller ones decay exponentially: ~100 ms to vanish
export const MAX_PENDING = 120;       // 2 s of unacknowledged inputs at most (tab stall)
export const MAX_UNACKED = 60;        // 1 s with no server answer (results screen, dead link): stop driving alone

const FIN = 16;

// Input cushion: the server reports the fewest spare inputs it held for us over the last half second (-1: it ran dry
// and guessed one, the cause of a correction). Run our 60 Hz steps a touch fast until a spare survives the WiFi jitter,
// a touch slow when more pile up (each spare is a tick of delay in everyone else's view of us). Too small to feel.
export function inputRate(slack) {
    if (slack === undefined || slack === null) return 1;
    if (slack < 0) return 1.04;
    if (slack === 0) return 1.015;
    return slack > 2 ? 0.99 : 1;
}
const lerpAngle = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;

export class Predictor {
    constructor(track, assist = 'off') {
        this.track = track;
        this.assist = assist;             // must match the server's setting for this player, or every tick corrects
        this.car = null;
        this.prev = { x: 0, y: 0, angle: 0, h: undefined, q: null };
        this.pending = [];
        this.off = { x: 0, y: 0, angle: 0 };
        this.lastError = 0;
        this.finished = false;
        this.lastS = -1;                  // newest server packet applied
        this.box = null;                  // this player's pit box (game_init): the stop guide drives into it
        this.rate = 1;                    // step pace from the server's input cushion (inputRate)
        this.world = null;                // Havok: the track and this car alone (other cars: the server's business)
    }

    // Server entry → simulation state
    load(e) {
        const c = this.car;
        c.x = e[1]; c.y = e[2]; c.angle = e[3]; c.speed = e[4]; c.steer = e[5];
        c.inPit = !!(e[6] & 1); c.limiter = !!(e[6] & 2); c.drs = !!(e[6] & 4); c.attack = !!(e[6] & 128); // attack: the braking help's
        c.vx = e[7] ?? Math.cos(e[3]) * e[4]; c.vy = e[8] ?? Math.sin(e[3]) * e[4]; c.tow = e[9] || 0;
        c.wear = e[11] ?? c.wear ?? 0;
        c.gripEvo = this.gripEvo; // qualifying track evolution (quali_clock), undefined in races
        if (c.compound) c.tyreGrip = gripOf(c.compound, c.wear) * (c.gripEvo ?? 1); // predicted grip always from the server's wear
        const code = e[12] || 0; // pit stop (Game.updateStop): 1 guided in, 2 service, 3 held, 4 along the lane, 5 out, 6 quali wait
        c.stop = code && code < 7 ? { phase: ['', 'guide', 'service', 'hold', 'lane', 'out', 'wait'][code], t: e[13] || 0 } : null;
        this.held = code === 7; // 7: a throttle held from the formation lap doesn't drive the car (Game.drive) until it's lifted
        c.lastSafeX = c.x; c.lastSafeY = c.y;
        this.finished = !!(e[6] & FIN);
        // the rigid body as the server has it (Game bodyState): rewinding to anything less corrects every tick
        if (e.length > 15) {
            const [qx, qy, qz] = [e[16], e[17], e[18]];
            c.h = e[15]; c.q = [qx, qy, qz, Math.sqrt(Math.max(0, 1 - qx * qx - qy * qy - qz * qz))]; c.vz = e[19]; c.w = [e[20], e[21], e[22]];
        } else { c.h = c.q = c.w = undefined; c.vz = 0; }
        this.world ||= new SimWorld(this.track);
        this.world.place(c);
    }

    // Compound and wear rate from the server's meta: the predicted car wears and grips exactly like the server's
    setTyres({ compound, wearPerM, dmgFx = null }) {
        this.tyres = { compound, wearPerM, dmgFx };
        if (this.car) Object.assign(this.car, this.tyres);
    }

    // Formation lap phase and grid slot from the server's meta: the predicted car settles, snaps and holds like the server's
    setForm({ form, grid }) {
        this.formState = { form, grid };
        if (this.car) Object.assign(this.car, this.formState);
    }

    reset(e) {
        if (this.car && this.world) this.world.remove(this.car);
        this.car = { assist: this.assist, box: this.box };
        if (this.tyres) Object.assign(this.car, this.tyres);
        if (this.formState) Object.assign(this.car, this.formState);
        this.load(e);
        this.prev = { x: this.car.x, y: this.car.y, angle: this.car.angle, h: this.car.h, q: this.car.q, ox: 0, oy: 0, oa: 0 };
        this.pending = [];
        this.off = { x: 0, y: 0, angle: 0 };
        this.lastS = -1;
    }

    step(input) {
        if (!this.car) return;
        this.prev.x = this.car.x; this.prev.y = this.car.y; this.prev.angle = this.car.angle; this.prev.h = this.car.h; this.prev.q = this.car.q; // read() makes a new q each step
        this.prev.ox = this.off.x; this.prev.oy = this.off.y; this.prev.oa = this.off.angle; // pose() eases the decay across the step
        const k = Math.exp(-STEP_S / BLEND_TAU_S);
        this.off.x *= k; this.off.y *= k; this.off.angle *= k;
        if (this.finished) return;                        // the server parks finished cars
        this.pending.push(input);
        if (this.pending.length > MAX_PENDING) this.pending.splice(0, this.pending.length - MAX_PENDING);
        if (this.pending.length <= MAX_UNACKED) driveCar(this.car, this.unheld(input), this.track, STEP_S, this.world);
    }

    // As the server: while held, the throttle doesn't drive; lifting it ends the hold
    unheld(input) {
        if (!this.held) return input;
        if (input.throttle > 0) return { ...input, throttle: 0 };
        this.held = false;
        return input;
    }

    // s = the packet's server seq: an older packet arriving late (reordered UDP) is ignored — its replay inputs are gone.
    // Keyed on s, not lastSeq: lastSeq legitimately moves back when the server re-aligns a stalled client.
    onServer(e, s = Infinity) {
        if (s !== Infinity && s <= this.lastS) return;
        if (s !== Infinity) this.lastS = s;
        this.rate = inputRate(e[14]);
        if (!this.car) { this.reset(e); this.lastS = s === Infinity ? -1 : s; return; }
        const lastSeq = e[10];
        if (lastSeq !== undefined && lastSeq >= 0) while (this.pending.length && this.pending[0].seq <= lastSeq) this.pending.shift();
        const bx = this.car.x, by = this.car.y, ba = this.car.angle;
        this.load(e);
        if (!this.finished) for (const input of this.pending) driveCar(this.car, this.unheld(input), this.track, STEP_S, this.world);
        const dx = bx - this.car.x, dy = by - this.car.y, err = Math.hypot(dx, dy);
        this.lastError = err;
        // the correction along the car: + the server's car was ahead (drawn as a jump forward), for the glitch log (game3d.js)
        this.lastAlong = -(dx * Math.cos(this.car.angle) + dy * Math.sin(this.car.angle));
        if (err < SNAP_M * this.track.scale) {
            // The whole step (prev too) moves with the correction and the offset makes up for it at every alpha, so the drawn
            // pose does not move at the moment of a correction, whatever alpha the frame draws at (only prev.x was left behind
            // before: each correction showed as a (1 - alpha) share of itself, a twitch on every packet)
            const da = Math.atan2(Math.sin(ba - this.car.angle), Math.cos(ba - this.car.angle)), p = this.prev;
            this.off.x += dx; this.off.y += dy; this.off.angle += da;
            p.x -= dx; p.y -= dy; p.angle -= da; p.ox += dx; p.oy += dy; p.oa += da;
            if (p.q?.length === 4) p.q = turn([...p.q], -da);
        } else {
            this.off.x = this.off.y = this.off.angle = 0;
            Object.assign(this.prev, { x: this.car.x, y: this.car.y, angle: this.car.angle, h: this.car.h, q: this.car.q, ox: 0, oy: 0, oa: 0 });
        }
    }

    // Free the physics world (a new session's predictor replaces this one)
    dispose() {
        this.world?.dispose();
        this.world = null;
        this.car = null;
    }

    // Render pose between the last two steps (alpha 0..1; down to -1 reaches back along the last step, for a frame whose
    // time is before the newest step) plus the decaying correction, itself eased between the two steps (its per-step decay
    // drawn as a stair was a twitch every step); written into out. The body: h and q interpolated the same way (q turned
    // by the heading correction, so it faces out.angle), susp as last stepped
    pose(alpha, out) {
        const c = this.car, p = this.prev, o = this.off;
        const ox = (p.ox ?? o.x) + (o.x - (p.ox ?? o.x)) * alpha, oy = (p.oy ?? o.y) + (o.y - (p.oy ?? o.y)) * alpha;
        const oa = (p.oa ?? o.angle) + (o.angle - (p.oa ?? o.angle)) * alpha;
        out.x = p.x + (c.x - p.x) * alpha + ox;
        out.y = p.y + (c.y - p.y) * alpha + oy;
        out.angle = lerpAngle(p.angle, c.angle, alpha) + oa;
        out.speed = c.speed;
        out.steer = c.steer;
        out.susp = c.susp;
        if (Number.isFinite(c.h) && c.q?.length === 4) {
            const from = Number.isFinite(p.h) && p.q?.length === 4 ? p : c;
            out.h = from.h + (c.h - from.h) * alpha;
            out.q = turn(slerp(from.q, c.q, alpha, Array.isArray(out.q) ? out.q : [0, 0, 0, 1]), oa);
        } else { out.h = undefined; out.q = null; }
        return out;
    }
}

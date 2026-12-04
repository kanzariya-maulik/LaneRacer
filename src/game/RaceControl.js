// Race control (race mode): car damage, incidents and the flags they raise, the Virtual Safety Car, the Safety Car, the
// red flag, blue flags and the stewards' penalties that go with them. Rules as the FIA's (2026 F1 Sporting Regulations
// and the International Sporting Code Appendix H), timings as LibreCorsa's (vsc.ts, blue-flags.ts, mp-flags.ts,
// race-incidents.ts), shortened where a LAN race is a few laps long:
//   - a car stopped, spun or crawling on or beside the road is a hazard. The marshal post before it shows a single
//     yellow (off the road) or double yellow (on the road: slow down, be ready to stop); the post after it green.
//     Overtaking where a yellow is shown: +5 s, unless the car passed is the stricken one or is in the pit lane
//   - a double yellow that lasts VSC_TRIGGER_S deploys the VSC: every driver keeps a positive delta to the VSC
//     reference time (below -0.5 s for 3 s: +5 s), no overtaking; "VSC ending", then green 10 to 15 s later (B5.12.4)
//   - a car out on the racing surface, or two out within 10 s, brings the Safety Car: it leaves the pit exit, picks up
//     the leader and the field queues behind (no overtaking: +5 s), lapped cars are let past it, then "Safety Car in
//     this lap", its lights go out, it pits and the leader sets the pace to the line, where it is green
//   - a crash into the barriers at 33 m/s (the barrier needs repair) or three cars out within 10 s: red flag. Everyone
//     slows down; after RED_S they are put on the grid in race order for a standing restart under the lights
//   - a lapped car with a faster car a lap or more up within 1.2 s / 90 m behind it is shown blue: held up for 6 s a
//     warning, 14 s +5 s (again every 10 s)
// Marshal posts: Appendix H places them so each sees the next and covers its stretch, and before every corner. The
// surveys of where each circuit's posts stand aren't published, so they are placed by that rule: one on the outside of
// every braking zone and more along the straights, no more than POST_GAP_M apart.
const { newDamage, impact, effects } = require('../../public/js/sim/damage.js');
const { C } = require('./CarPhysics');
const Physics = require('./Physics');

const POST_GAP_M = 300, POST_BEFORE_M = 60;     // marshal posts
const STOPPED_MS = 2, SLOW_MS = 12, OFF_M = 1, NEAR_ROAD_M = 10; // a hazard: stopped, or crawling and spun / off
const HAZARD_ON_S = 0.5, HAZARD_OFF_S = 2, START_QUIET_S = 10;
const RECOVER_S = 25;                           // a car out is craned away (back to its garage) after this
const VSC_TRIGGER_S = 6.5, VSC_EARLIEST_S = 15, VSC_MIN_S = 14, VSC_MAX_S = 30, VSC_COOLDOWN_S = 60;
const VSC_SHARE = 0.65, VSC_MIN_MS = 18, VSC_MAX_MS = 60, VSC_GRACE_S = 4, VSC_DELTA0 = 1.2, VSC_MARGIN = 0.5, VSC_HOLD_S = 3;
const SC_SHARE = 0.6, SC_MIN_S = 40, SC_MAX_S = 120, SC_PICKUP_M = 250, SC_GAP_M = 25, SC_CATCH_SHARE = 0.8;
const RED_IMPACT_MS = 33, MULTI_S = 10, RED_S = 20;
const BLUE_S = 1.2, BLUE_M = 90, BLUE_CLEAR_S = 1.8, BLUE_CLEAR_M = 125, BLUE_WARN_S = 6, BLUE_PEN_S = 14, BLUE_REPEAT_S = 10;
const PASS_M = 60, PEN_S = 5;
const WALL_E = 0.25; // the barriers' restitution (hk.js BARRIER)
const CONTACT_REPEAT_S = 0.3; // the same pair touching again this soon is the same impact
const FLAG = { none: 0, yellow: 1, double: 2, green: 3 };

class RaceControl {
    constructor(game) {
        this.g = game;
        const t = game.track;
        this.L = t.cum[t.path.length];
        this.sc = t.scale;
        t.posts ||= RaceControl.posts(t);
        this.posts = t.posts;
        this.postFlags = this.posts.map(() => FLAG.none);
        this.mode = 'green';      // green | vsc | vscEnding | sc | scIn | red | restart
        this.since = 0;           // race time this mode began
        this.lastNeutral = -Infinity;
        this.doubleSince = null;
        this.outs = [];           // race times cars went out (multi-car crashes)
        this.hits = new Map();    // car pair -> last impact time
        this.ahead = new Map();   // car pair -> who was ahead (overtakes)
        this.safetyCar = null;    // { s, v, picked, lightsOff }
        this.vscEndAt = 0;
        this.redAt = 0;
        this.lightsAt = 0;
        this.pending = null;      // a neutralisation asked for this tick: 'vsc' | 'sc' | 'red'
    }

    // Marshal posts along the lap: before each braking zone on its outside, and along the straights. Lap order from the
    // line, numbered as real posts are (Post 1 first after the start)
    static posts(t) {
        const P = t.path, n = P.length, cum = t.cum, L = cum[n], sc = t.scale, ph = t.racingLine?.phase;
        const at = (s) => { s = ((s % L) + L) % L; let i = 0; while (i < n - 1 && cum[i + 1] <= s) i++; return i; };
        const turn = (i) => { // + right, - left over the next 150 m
            const a = P[i], b = P[(i + 5) % n], c = P[at(cum[i] + 150 * sc)];
            return Math.sign((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) || 1;
        };
        const ss = [];
        if (ph) for (let i = 0; i < n; i++) if (ph[i] === 2 && ph[(i - 1 + n) % n] !== 2) ss.push({ s: cum[i] - POST_BEFORE_M * sc, side: -turn(i) }); // outside of the corner
        ss.sort((a, b) => ((a.s % L) + L) % L - ((b.s % L) + L) % L);
        const out = [];
        const add = (s, side) => out.push({ s: ((s % L) + L) % L, side });
        if (!ss.length) for (let s = 0; s < L; s += POST_GAP_M * sc) add(s, 1);
        ss.forEach((p, k) => {
            add(p.s, p.side);
            const next = k + 1 < ss.length ? ss[k + 1].s : ss[0].s + L, gap = (((next - p.s) % L) + L) % L || L;
            const fill = Math.floor(gap / (POST_GAP_M * sc));
            for (let j = 1; j <= fill; j++) add(p.s + (gap * j) / (fill + 1), j % 2 ? 1 : -1);
        });
        const start = t.startS ?? 0;
        out.sort((a, b) => ((a.s - start + L) % L) - ((b.s - start + L) % L));
        return out.map((p, k) => {
            const i = at(p.s), a = P[i], b = P[(i + 1) % n], l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
            const nx = -(b.y - a.y) / l, ny = (b.x - a.x) / l; // the driver's right
            const edge = p.side > 0 ? t.edgeR?.[i] ?? t.width / 2 : t.edgeL?.[i] ?? t.width / 2, wall = p.side > 0 ? t.barrierR?.[i] : t.barrierL?.[i];
            const off = Math.min(edge + 5 * sc, wall ? Math.max(edge + 1.5 * sc, wall - 1 * sc) : Infinity);
            return { n: k + 1, s: p.s, x: a.x + nx * p.side * off, y: a.y + ny * p.side * off, angle: Math.atan2(b.y - a.y, b.x - a.x), side: p.side };
        });
    }

    near(p) { return Physics.nearestOnTrack(p.x, p.y, this.g.track); }
    // Where p is round the lap on the path (world units from path point 0, as the posts, the pit and the Safety Car):
    // Game keeps lapS from the start line
    lapS(p) { return (((p.lapS ?? 0) + (this.g.track.startS ?? 0)) % this.L + this.L) % this.L; }
    // Race distance (world units): laps done and the way round this one
    dist(p) { return (p.lap || 0) * this.L + (((this.lapS(p) - (this.g.track.startS ?? 0)) % this.L) + this.L) % this.L; }
    // The post whose stretch holds lap distance s (index)
    postAt(s) {
        const ps = this.posts;
        let k = ps.length - 1;
        for (let i = 0; i < ps.length; i++) if (((s - ps[i].s) % this.L + this.L) % this.L < ((s - ps[k].s) % this.L + this.L) % this.L) k = i;
        return k;
    }
    on(p) { return !p.finished && !p.inPit && !p.limiter && !p.stop; }
    msg(text, detail = '', kind = 'info', flag = null) {
        this.g.io.emit('race_control', { kind, text, detail, flag, mode: this.mode, at: this.g.time });
        this.g.io.emit('chat_msg', { username: 'RACE CONTROL', color: '#f5c400', msg: detail ? `${text}: ${detail}` : text });
    }
    penalise(p, why, add = PEN_S) {
        p.penalty += add;
        this.g.io.emit('track_limits', { id: p.id, kind: 'rc_penalty', add, why, penalty: p.penalty });
        this.msg(`${p.username}: ${add} second time penalty`, why, 'penalty');
    }
    setMode(mode) { this.mode = mode; this.since = this.g.time; this.sendState(); }
    sendState() {
        const s = this.safetyCar;
        this.g.io.emit('rc_state', { mode: this.mode, posts: this.postFlags, sc: s && { s: s.s, v: s.v, lights: !s.lightsOff } });
    }

    // ---------- damage (Havok's contacts this step) ----------
    damage() {
        if (this.g.settings.damage === false) return;
        const g = this.g, sc = this.sc, now = g.time;
        for (const { a, b, nx, ny } of g.world.contacts) {
            const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`, last = this.hits.get(key);
            this.hits.set(key, now);
            if (last !== undefined && now - last < CONTACT_REPEAT_S) continue;
            const l = Math.hypot(nx, ny) || 1, s = (a.x - b.x) * nx + (a.y - b.y) * ny < 0 ? -1 : 1, ux = (s * nx) / l, uy = (s * ny) / l; // b to a
            const v = (-((a.vx0 ?? a.vx) * ux + (a.vy0 ?? a.vy) * uy) + ((b.vx0 ?? b.vx) * ux + (b.vy0 ?? b.vy) * uy)) / sc;
            this.hit(a, v, -ux, -uy, false);
            this.hit(b, v, ux, uy, false);
        }
        for (const p of Object.values(g.players)) {
            if (!p.hitWall || !p.hitWallN || p.finished) continue;
            const v = p.hitWall / C.MASS / (1 + WALL_E); // the impulse also stops the bounce: the closing speed alone
            let [dx, dy] = p.hitWallN;
            if (dx * (p.vx0 ?? p.vx) + dy * (p.vy0 ?? p.vy) < 0) { dx = -dx; dy = -dy; } // the face moving into the wall
            const r = this.hit(p, v, dx, dy, true);
            if (r?.out && v >= RED_IMPACT_MS) this.pending = 'red';
        }
    }
    // One impact on p, coming from world direction (dx, dy)
    hit(p, v, dx, dy, wall) {
        if (p.finished || p.ghost || p.inPit) return null;
        p.dmg ||= newDamage();
        const c = Math.cos(p.angle), s = Math.sin(p.angle);
        const r = impact(p.dmg, v, dx * c + dy * s, dx * s - dy * c, wall, this.g.rng);
        if (!r) return null;
        p.dmg = { ...p.dmg, susp: [...p.dmg.susp], punct: [...p.dmg.punct] }; // a new object: the meta sends it again
        p.dmgFx = effects(p.dmg);
        const what = r.out ? 'retired' : r.puncture ? 'puncture' : r.aero > 0.3 ? `${r.zone} wing damage`.replace('left wing', 'left side').replace('right wing', 'right side') : 'damage';
        this.g.io.emit('track_limits', { id: p.id, kind: 'damage', what, zone: r.zone });
        if (r.out) this.retire(p, wall ? 'crashed into the barrier' : 'collision damage');
        return r;
    }
    retire(p, why) {
        if (p.retired) return;
        p.retired = true; p.retiredAt = this.g.time;
        this.outs.push(this.g.time);
        this.msg(`Car ${p.rank} ${p.username}`, `stopped, ${why}`, 'retired');
        const recent = this.outs.filter((t) => this.g.time - t <= MULTI_S).length;
        if (recent >= 3) this.pending = 'red';
        else if (!this.pending && (recent >= 2 || this.onRoad(p))) this.pending = 'sc';
    }
    onRoad(p) {
        const near = this.near(p), t = this.g.track, i = near.i ?? 0;
        const half = Math.max(t.edgeR?.[i] ?? t.width / 2, t.edgeL?.[i] ?? t.width / 2);
        return (near.dist ?? 0) < half + OFF_M * this.sc;
    }

    // ---------- every tick, after the cars moved ----------
    update() {
        const g = this.g;
        if (g.frozen && this.mode !== 'restart') return;
        const now = g.time, cars = Object.values(g.players);
        for (const p of cars) if (p.retired && !p.finished && now - p.retiredAt >= RECOVER_S) this.recover(p);
        if (now < START_QUIET_S && this.mode === 'green') { this.updateBlue(cars); return; }
        this.updateHazards(cars);
        this.updateOvertakes(cars);
        this.updateBlue(cars);
        if (this.mode === 'restart') { this.pending = null; return this.restartLights(); } // the grid's own knocks: judged, no neutralisation
        if (this.pending === 'red' && this.mode !== 'red') this.redFlag();
        else if (this.pending === 'sc' && (this.mode === 'green' || this.mode === 'vsc' || this.mode === 'vscEnding')) this.deploySC();
        this.pending = null;
        const doubles = this.postFlags.some((f) => f === FLAG.double);
        this.doubleSince = doubles ? this.doubleSince ?? now : null;
        const clear = !this.hazards.length;
        switch (this.mode) {
            case 'green':
                if (doubles && now - this.doubleSince >= VSC_TRIGGER_S && now >= VSC_EARLIEST_S && now - this.lastNeutral >= VSC_COOLDOWN_S) this.deployVSC();
                break;
            case 'vsc':
                this.vscDeltas(cars);
                if ((clear && now - this.since >= VSC_MIN_S) || now - this.since >= VSC_MAX_S) {
                    this.vscEndAt = now + 10 + 5 * g.rng();
                    this.setMode('vscEnding');
                    this.msg('VSC ending', 'Green flag in 10 to 15 seconds', 'vsc', 'vscEnding');
                }
                break;
            case 'vscEnding':
                this.vscDeltas(cars);
                if (now >= this.vscEndAt) this.green('VSC');
                break;
            case 'sc': case 'scIn': this.driveSC(cars, clear); break;
            case 'red': if (now - this.redAt >= RED_S) this.toGrid(cars); break;
        }
    }

    // Hazards: cars stopped, or crawling spun / off, with a little hysteresis; the posts' flags from them
    updateHazards(cars) {
        const sc = this.sc, t = this.g.track, list = [];
        for (const p of cars) {
            if (p.finished || p.inPit || p.limiter || p.stop) { p.hz = 0; continue; }
            const v = Math.abs(p.speed) / sc, near = this.near(p), i = near.i ?? 0;
            const half = Math.max(t.edgeR?.[i] ?? t.width / 2, t.edgeL?.[i] ?? t.width / 2), off = (near.dist ?? 0) - half;
            const lvl = off > NEAR_ROAD_M * sc ? 0 : v < STOPPED_MS || p.retired ? (off < OFF_M * sc ? 2 : 1) : v < SLOW_MS && (off > OFF_M * sc || this.g.spun(p)) ? 1 : 0;
            p.hzOn = lvl ? (p.hzOn || 0) + this.g.dt : 0;
            p.hzOff = lvl ? 0 : (p.hzOff || 0) + this.g.dt;
            if (lvl && p.hzOn >= HAZARD_ON_S) p.hz = lvl;
            else if (!lvl && p.hzOff >= HAZARD_OFF_S) p.hz = 0;
            if (p.hz) list.push(p);
        }
        this.hazards = list;
        this.flagsFor(list);
    }
    // The posts' flags from the hazards: yellows first (double where it stands, a single a post earlier), then green at
    // the post after each where no yellow is shown (green never hides a yellow)
    flagsFor(list) {
        const flags = this.posts.map(() => FLAG.none), n = flags.length, ks = list.map((p) => this.postAt(this.lapS(p)));
        list.forEach((p, j) => {
            const k = ks[j];
            flags[k] = Math.max(flags[k], p.hz);
            if (p.hz === 2) flags[(k - 1 + n) % n] = Math.max(flags[(k - 1 + n) % n], FLAG.yellow); // warned a post earlier
        });
        if (this.mode === 'green') for (const k of ks) if (!flags[(k + 1) % n]) flags[(k + 1) % n] = FLAG.green; // SC / VSC: their boards instead
        const changed = flags.some((f, k) => f !== this.postFlags[k]);
        if (!changed) return;
        const was = this.postFlags;
        this.postFlags = flags;
        for (let k = 0; k < n; k++) {
            if (flags[k] === FLAG.double && was[k] !== FLAG.double) this.msg('Double yellow flag', `Post ${this.posts[k].n}: slow down, no overtaking, be prepared to stop`, 'yellow', 'double');
            else if (flags[k] === FLAG.yellow && !was[k] && was[(k + 1) % n] !== FLAG.double && flags[(k + 1) % n] !== FLAG.double) this.msg('Yellow flag', `Post ${this.posts[k].n}: slow down, no overtaking`, 'yellow', 'yellow');
        }
        if (!list.length && was.some((f) => f === FLAG.yellow || f === FLAG.double)) this.msg('Track clear', 'Green flag', 'green', 'green');
        this.sendState();
    }
    // The flag a car is driving under (the post at the start of its stretch)
    flagOf(p) { return this.postFlags[this.postAt(this.lapS(p))] || 0; }

    // Overtakes where it's not allowed: under yellow (where the car is), the VSC and the Safety Car
    updateOvertakes(cars) {
        const live = cars.filter((p) => this.on(p) && !p.retired), sc = this.sc;
        const neutral = this.mode === 'vsc' || this.mode === 'vscEnding' || (this.mode === 'sc' && this.safetyCar?.picked) || this.mode === 'scIn';
        for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
            const a = live[i], b = live[j], key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
            const d = this.dist(a) - this.dist(b), near = Math.abs(d) < PASS_M * sc;
            const was = this.ahead.get(key), now = d > 0 ? a.id : b.id;
            this.ahead.set(key, near ? now : null);
            if (!near || !was || was === now) continue;
            const [passer, passed] = now === a.id ? [a, b] : [b, a];
            if (passed.hz || Math.abs(passed.speed) < 0.6 * Math.abs(passer.speed)) continue; // the stricken car, or one far off the pace
            if (passer.blueOk === passed.id || passed.blueFor === passer.id) continue; // the lapped car letting the leader by
            const line = this.mode === 'scIn' && passer.sawGreen; // past the line after the Safety Car went in
            const yellow = Math.max(this.flagOf(passer), this.flagOf(passed));
            let why = null;
            if (neutral && !line && !(this.mode !== 'vsc' && this.safetyCar?.unlap && passer.lapsDown > 0)) why = this.mode.startsWith('vsc') ? 'overtaking under the Virtual Safety Car' : 'overtaking under the Safety Car';
            else if (yellow === FLAG.yellow || yellow === FLAG.double) why = 'overtaking under yellow flags';
            if (why) this.penalise(passer, `${why} (${passed.username})`);
        }
    }

    // Blue flags: a lapped car with a car a lap or more up close behind it on the road
    updateBlue(cars) {
        const sc = this.sc, live = cars.filter((p) => this.on(p) && !p.retired);
        for (const p of live) {
            let lapper = null;
            for (const q of live) {
                if (q === p || q.progress - p.progress < this.g.track.checkpoints.length) continue; // not a lap up (checkpoints: no flicker at the line)
                const gap = ((this.lapS(p) - this.lapS(q)) % this.L + this.L) % this.L; // q behind p on the road
                const v = Math.max(Math.abs(q.speed), 1);
                const show = p.blueFor === q.id ? gap < BLUE_CLEAR_M * sc && gap / v < BLUE_CLEAR_S : gap < BLUE_M * sc && gap / v < BLUE_S;
                if (show && gap < this.L / 2) { lapper = q; break; }
            }
            const id = lapper?.id ?? null;
            if (id !== (p.blueFor ?? null)) {
                p.blueFor = id; p.blueS = 0; p.bluePen = 0;
                if (id && !p.isBot) this.g.io.emit('track_limits', { id: p.id, kind: 'blue', by: lapper.username });
            }
            if (!id || p.isBot) continue;
            p.blueS += this.g.dt;
            if (p.blueS >= BLUE_WARN_S && p.blueS - this.g.dt < BLUE_WARN_S) this.msg(`${p.username}: blue flag warning`, `Let ${lapper.username} through`, 'warning');
            if (p.blueS >= BLUE_PEN_S + p.bluePen * BLUE_REPEAT_S) { p.bluePen++; this.penalise(p, `ignoring blue flags (${lapper.username})`); }
        }
    }

    // ---------- Virtual Safety Car ----------
    deployVSC() {
        this.lastNeutral = this.g.time;
        for (const p of Object.values(this.g.players)) { p.vscDelta = VSC_DELTA0; p.vscLow = 0; p.vscPen = false; }
        this.setMode('vsc');
        this.msg('Virtual Safety Car deployed', 'Keep a positive delta, no overtaking', 'vsc', 'vsc');
    }
    vscRef(p) { // the VSC reference speed where p is (m/s)
        const t = this.g.track, i = this.near(p).i ?? 0, line = t.racingLine?.speed?.[i] ?? 50;
        return Math.min(VSC_MAX_MS, Math.max(VSC_MIN_MS, VSC_SHARE * line));
    }
    vscDeltas(cars) {
        const dt = this.g.dt;
        for (const p of cars) {
            if (!this.on(p) || p.retired) continue;
            p.vscDelta = Math.min(5, (p.vscDelta ?? VSC_DELTA0) + dt * (1 - Math.abs(p.speed) / this.sc / this.vscRef(p)));
            p.vscDelta = Math.round(p.vscDelta * 1000) / 1000;
            if (this.g.time - this.since < VSC_GRACE_S && this.mode === 'vsc') continue;
            p.vscLow = p.vscDelta < -VSC_MARGIN ? p.vscLow + dt : 0;
            if (p.vscLow >= VSC_HOLD_S && !p.vscPen) { p.vscPen = true; this.penalise(p, 'exceeding the VSC delta time'); }
        }
    }
    green(what) {
        this.lastNeutral = this.g.time;
        this.safetyCar = null;
        for (const p of Object.values(this.g.players)) { p.vscDelta = null; p.sawGreen = false; }
        this.setMode('green');
        this.msg('Green flag', `${what} period over, racing resumes`, 'green', 'green');
    }

    // ---------- Safety Car ----------
    deploySC() {
        const t = this.g.track, exitS = t.pit?.exitS ?? null; // lap distance (world units) of the pit exit
        // it leaves the pit exit; with no pit lane, 300 m ahead of the leader
        const leader = Object.values(this.g.players).find((p) => p.rank === 1);
        const s = exitS ?? (this.lapS(leader || {}) + 300 * this.sc);
        this.safetyCar = { s: ((s % this.L) + this.L) % this.L, v: 0, picked: false, lightsOff: false, unlap: false, unlapped: false };
        for (const p of Object.values(this.g.players)) p.vscDelta = null;
        this.lastNeutral = this.g.time;
        this.setMode('sc');
        this.msg('Safety Car deployed', 'No overtaking, close up behind the Safety Car', 'sc', 'sc');
    }
    lineSpeed(s) { const t = this.g.track, i = this.at(s); return t.racingLine?.speed?.[i] ?? 50; }
    at(s) { const c = this.g.track.cum, n = this.g.track.path.length; s = ((s % this.L) + this.L) % this.L; let lo = 0, hi = n - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (c[m] <= s) lo = m; else hi = m - 1; } return lo; }
    driveSC(cars, clear) {
        const S = this.safetyCar, dt = this.g.dt, sc = this.sc, now = this.g.time;
        const leader = cars.filter((p) => !p.retired && !p.finished && !p.hz).sort((a, b) => a.rank - b.rank)[0]; // the first car still going
        const behind = leader ? ((S.s - this.lapS(leader)) % this.L + this.L) % this.L : Infinity; // leader behind the SC (world units)
        if (!S.picked && behind < SC_PICKUP_M * sc) { S.picked = true; this.msg('Safety Car', `${leader.username} is behind the Safety Car`, 'sc', 'sc'); }
        // its pace: slower while it waits for the leader to catch up
        const want = Math.min(60, Math.max(15, (S.picked ? SC_SHARE : 0.4) * this.lineSpeed(S.s)));
        if (!S.gone) S.v += Math.max(-8 * dt, Math.min(5 * dt, want - S.v)); // in the pit lane: parked
        if (this.mode === 'sc') {
            if (clear && S.picked && !S.unlap && now - this.since >= SC_MIN_S / 2 && cars.some((p) => p.lapsDown > 0 && !p.retired && !p.finished)) {
                S.unlap = true;
                this.msg('Lapped cars may now overtake', 'Lapped cars pass the Safety Car and join the back of the queue', 'sc', 'sc');
            }
            // a hazard that never clears (a car stalled for good) is worked round once SC_MAX_S is up
            if ((clear || now - this.since >= SC_MAX_S) && S.picked && now - this.since >= SC_MIN_S) {
                S.lightsOff = true;
                this.setMode('scIn');
                this.msg('Safety Car in this lap', 'The leader sets the pace once it is in; no overtaking before the line', 'sc', 'scIn');
            }
        }
        const t = this.g.track, entry = t.pit?.entryS ?? (t.startS ?? 0) - 200 * sc, prev = S.s;
        S.s = (S.s + S.v * sc * dt) % this.L;
        if (this.mode === 'scIn' && !S.gone && ((entry - prev) % this.L + this.L) % this.L < S.v * sc * dt + 1e-6) { S.gone = true; S.v = 0; this.sendState(); }
        // green: once the leader crosses the line with the Safety Car in
        if (this.mode === 'scIn' && S.gone && leader) {
            for (const p of cars) if (!p.sawGreen && p.lapS != null && p.lapS < 30 * sc) p.sawGreen = true; // just over the line (lapS: from the line)
            if (leader.sawGreen) { this.green('Safety Car'); return; }
        }
        if (this.g.seq % 12 === 0) this.sendState();
    }

    // Bots: the speed race control lets them drive (m/s), and whether they may pass. null: race on
    capFor(p) {
        if (p.retired) return { cap: 0, noPass: true };
        const sc = this.sc, m = this.mode;
        if (m === 'vsc' || m === 'vscEnding') return { cap: this.vscRef(p) * 0.97, noPass: true };
        if (m === 'red') return { cap: 22, noPass: true };
        const y = this.flagOf(p);
        const yellowCap = y === FLAG.double ? 0.6 : y === FLAG.yellow ? 0.85 : 1;
        if (m !== 'sc' && m !== 'scIn') return y === FLAG.yellow || y === FLAG.double ? { cap: yellowCap * this.lineSpeed(this.lapS(p)), noPass: true } : null;
        if (p.sawGreen) return null;
        // the queue: the car ahead on the road (or the Safety Car), SC_GAP_M behind it
        const S = this.safetyCar, mine = this.lapS(p);
        let gap = Infinity, v = 0;
        const lapped = S?.unlap && p.lapsDown > 0;
        if (S && !S.gone && (p.rank === 1 || !S.picked)) {
            const g = ((S.s - mine) % this.L + this.L) % this.L;
            if (p.rank === 1 || g < 300 * sc) { gap = g; v = S.v; }
        }
        if (!lapped) for (const q of Object.values(this.g.players)) {
            if (q === p || !this.on(q) || q.retired || q.hz) continue; // a stricken car is driven round, not queued behind
            const g = ((this.lapS(q) - mine) % this.L + this.L) % this.L;
            if (g > 0 && g < gap) { gap = g; v = Math.abs(q.speed) / sc; }
        }
        const catchUp = SC_CATCH_SHARE * this.lineSpeed(mine);
        if (lapped) return { cap: catchUp, noPass: false };
        if (gap === Infinity || gap > 400 * sc) return { cap: catchUp, noPass: true };
        return { cap: Math.max(0, Math.min(catchUp, v + 0.6 * (gap / sc - SC_GAP_M))), noPass: true };
    }

    // ---------- red flag ----------
    redFlag() {
        this.redAt = this.g.time;
        this.safetyCar = null;
        for (const p of Object.values(this.g.players)) { p.vscDelta = null; p.redRank = p.rank; }
        this.setMode('red');
        this.msg('Red flag', 'Session suspended: slow down, no overtaking. Restart from the grid', 'red', 'red');
    }
    // Everyone onto the grid in the order at the red flag; a standing restart under the lights
    toGrid(cars) {
        const g = this.g, t = g.track, cps = t.checkpoints.length;
        for (const p of cars) if (p.retired && !p.finished) this.recover(p);
        const order = cars.filter((p) => !p.finished).sort((a, b) => (a.redRank ?? a.rank) - (b.redRank ?? b.rank));
        order.forEach((p, k) => {
            const slot = t.startPositions[k % t.startPositions.length];
            Object.assign(p, { x: slot.x, y: slot.y, angle: slot.angle, vx: 0, vy: 0, speed: 0, steer: 0, lastSafeX: slot.x, lastSafeY: slot.y,
                gridX: slot.x, gridY: slot.y, grid: { ...slot }, checkpoint: 0, progress: p.lap * cps, stop: null, boxCall: null, lapS: null,
                jumpStart: false, throttledEarly: false, throttleArmed: undefined, offLimits: false, lapValid: true, drs: false, drsAvailable: false });
            p.passTimes[p.progress] = g.time + k * 1e-3;
            p.lapStart = p.sectorStart = g.time;
            delete p.bot;
        });
        g.frozen = true;
        this.lightsAt = g.clock;
        this.setMode('restart');
        this.msg('Race resumption', 'Standing start: watch the lights', 'red', 'restart');
    }
    restartLights() {
        const g = this.g, t = g.clock - this.lightsAt;
        const n = Math.min(5, Math.floor(t / 1));
        if (n !== this.lit && n >= 1) { this.lit = n; g.io.emit('lights', { count: n }); }
        this.goAt ??= 5.5 + 2 * g.rng();
        if (t >= this.goAt) {
            g.io.emit('lights', { count: 0 });
            g.frozen = false;
            this.lit = 0; this.goAt = undefined;
            this.green('Red flag');
        }
    }

    // A car out: the marshals take it away (back to its garage), its race over
    recover(p) {
        const box = p.box;
        Object.assign(p, { finished: true, dnf: true, finishTime: null, vx: 0, vy: 0, speed: 0, stop: null, hz: 0 });
        if (box) Object.assign(p, { x: box.x, y: box.y, angle: box.angle });
    }
}

RaceControl.FLAG = FLAG;
module.exports = RaceControl;

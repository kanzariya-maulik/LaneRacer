// The racing line, as downforce-web's src/raceLine.ts (its spec: docs/superpowers/specs/2026-11-29-racing-line-design.md):
// the TUM method (Heilmeier et al. 2019), minimum curvature within the usable width, a forward-backward speed profile on
// the car's own grip budget (carphysics.js), then per-corner apex refinement by simulated lap time. Plus the corners, their
// attack variants (inside / switchback / tow) and the attack choice while following a car (downforce-web's src/attack.ts).
// Pure: the server (Track.js, the bots) and the browser (game3d.js) run the same code.
// Solving works on stations every ~2 m along the centreline, in metres. What the game reads is the path-level line
// (pathLine): per centreline point an offset (world units), a speed (m/s) and a phase (0 flat, 1 lift, 2 brake).
// Frame: the game's (x, y); right normal N = (−ty, tx); offsets + = driver's right; curvature + = turning right.
import { C } from './carphysics.js';
import Physics from './physics.js';
import { MAX_SAFE, safeSpeeds } from './assist.js';

// Car centre half a car width inside the white line, as downforce-web (wheels on it), plus 0.8 m: the bots and the line
// follower steer by pure pursuit and stray 0.5-1.5 m, and the braking help must make every corner 1 m either side of the
// line. With the wheels on the line (or on half a kerb, downforce-web's allowance) they ran off out of corners and
// calibration slowed those corners to 0.8 of the grip model; at LanRace's old 0.5 m, 0.8 m off this line ran onto the
// grass along Spa's Kemmel straight (the line hugs the inside of long kinks; the grass starts at the white line there)
export const EDGE_MARGIN_M = Physics.CAR_HALF_WIDTH_M + 0.8;
const CORNER_K = 1 / 300;                       // tighter than R 300 m: a corner
const VMAX = MAX_SAFE;
const DOWN = (0.5 * C.RHO * C.CLA) / C.MASS;    // downforce acceleration per (m/s)²
const wrap = (i, n) => ((i % n) + n) % n;

// ---- Stations ----

// The track's centreline resampled every ~stepM metres by arc length, with its widths and crests (metres)
export function buildStations(t, stepM = 2) {
    const P = t.path, m = P.length, sc = t.scale, cum = t.cum, total = cum[m] / sc;
    const n = Math.max(8, Math.round(total / stepM)), ds = total / n;
    const F = () => new Float64Array(n);
    const st = { x: F(), y: F(), nx: F(), ny: F(), wl: F(), wr: F(), crest: F(), seg: new Int32Array(n), u: F(), stepM: ds, n };
    const vc = t.vcurv || new Array(m).fill(0);
    // Over a crest the car goes light (assist.js safeSpeeds: the most negative vertical curvature over ±2 points)
    const crestP = P.map((_, i) => { let c = 0; for (let d = -2; d <= 2; d++) c = Math.min(c, vc[wrap(i + d, m)] || 0); return c; });
    const lerp = (a, j, u) => a[j] + (a[(j + 1) % m] - a[j]) * u;
    const ox = F(), oy = F(), px = P.map((p) => p.x), py = P.map((p) => p.y);
    for (let k = 0, j = 0; k < n; k++) {
        const s = k * ds * sc;
        while (j < m - 1 && cum[j + 1] <= s) j++;
        const u = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
        st.seg[k] = j; st.u[k] = u;
        ox[k] = st.x[k] = lerp(px, j, u) / sc;
        oy[k] = st.y[k] = lerp(py, j, u) / sc;
        st.wl[k] = lerp(t.edgeL, j, u) / sc; st.wr[k] = lerp(t.edgeR, j, u) / sc;
        st.crest[k] = Math.min(crestP[j], crestP[(j + 1) % m]);
    }
    // Points along chords sit a little inside a curve (a false corner at every 10 m vertex): a light smoothing removes it
    for (let pass = 0; pass < 10; pass++) {
        const ax = Float64Array.from(st.x), ay = Float64Array.from(st.y);
        for (let i = 0; i < n; i++) {
            const p = wrap(i - 1, n), q = (i + 1) % n;
            st.x[i] = 0.5 * ax[i] + 0.25 * (ax[p] + ax[q]);
            st.y[i] = 0.5 * ay[i] + 0.25 * (ay[p] + ay[q]);
        }
    }
    for (let i = 0; i < n; i++) {
        const p = wrap(i - 1, n), q = (i + 1) % n, tx = st.x[q] - st.x[p], ty = st.y[q] - st.y[p], l = Math.hypot(tx, ty) || 1;
        st.nx[i] = -ty / l; st.ny[i] = tx / l;
        const d = (st.x[i] - ox[i]) * st.nx[i] + (st.y[i] - oy[i]) * st.ny[i]; // smoothing moved the centre this far right
        st.wl[i] = Math.max(0, st.wl[i] + d); st.wr[i] = Math.max(0, st.wr[i] - d);
    }
    return st;
}

// Usable offset range at station i (car centre): EDGE_MARGIN_M inside the white lines
export function bounds(st, i) {
    const lo = -st.wl[i] + EDGE_MARGIN_M, hi = st.wr[i] - EDGE_MARGIN_M;
    return lo <= hi ? [lo, hi] : [(lo + hi) / 2, (lo + hi) / 2]; // narrower than a car: its middle
}

function boundArrays(st) {
    const lo = new Float64Array(st.n), hi = new Float64Array(st.n);
    for (let i = 0; i < st.n; i++) [lo[i], hi[i]] = bounds(st, i);
    return [lo, hi];
}

export function stationPoints(st, offset) {
    const x = new Float64Array(st.n), y = new Float64Array(st.n);
    for (let i = 0; i < st.n; i++) { x[i] = st.x[i] + offset[i] * st.nx[i]; y[i] = st.y[i] + offset[i] * st.ny[i]; }
    return { x, y };
}

// Signed curvature (1/m, + right) from the heading change over ±2 stations (±1 amplifies millimetre noise)
export function curvature(st, offset) {
    const { x, y } = stationPoints(st, offset), n = st.n, k = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        const p = wrap(i - 2, n), q = (i + 2) % n;
        let dh = Math.atan2(y[q] - y[i], x[q] - x[i]) - Math.atan2(y[i] - y[p], x[i] - x[p]);
        while (dh > Math.PI) dh -= 2 * Math.PI;
        while (dh < -Math.PI) dh += 2 * Math.PI;
        k[i] = dh / ((Math.hypot(x[i] - x[p], y[i] - y[p]) + Math.hypot(x[q] - x[i], y[q] - y[i])) / 2 || 1);
    }
    return k;
}

// Minimum curvature: damped Gauss-Seidel on the second difference of the line points, clamped to the bounds, coarse to
// fine (neighbours 32, 16 ... 2 m apart): at one spacing alone a change spreads too slowly. idx: the stations it moves
// LanRace's hairpins (Spa's La Source, Monaco) need two guards downforce's Monza never did (both from LanRace's previous
// solver): each second difference weighs w = 1/ds⁵ (|second difference| ≈ κ·ds², so this is Σκ²·ds with tight spots
// weighed more; unweighted, stations bunched on a hairpin's inside look cheap and the line pinches into a tighter apex),
// and the target is met where the station's normal crosses the line's own direction, not projected on the normal (at a
// hairpin the normals converge). With even spacing it is downforce's update exactly.
function smooth(st, o, lo, hi, idx, levels, passes) {
    const n = st.n, px = (i) => st.x[i] + o[i] * st.nx[i], py = (i) => st.y[i] + o[i] * st.ny[i], w = new Float64Array(n);
    for (const h of levels) for (let pass = 0; pass < passes; pass++) {
        const seg = (j) => Math.hypot(px((j + h) % n) - px(j), py((j + h) % n) - py(j));
        for (let j = 0; j < n; j++) w[j] = ((seg(wrap(j - h, n)) + seg(j)) / 2 + 1e-6) ** -5;
        for (const i of idx) {
            const a = wrap(i - 2 * h, n), b = wrap(i - h, n), c = (i + h) % n, d = (i + 2 * h) % n;
            const wa = w[b], wb = w[i], wc = w[c], s = wa + 4 * wb + wc;
            const tx = (-wa * (px(a) - 2 * px(b)) + 2 * wb * (px(b) + px(c)) - wc * (px(d) - 2 * px(c))) / s;
            const ty = (-wa * (py(a) - 2 * py(b)) + 2 * wb * (py(b) + py(c)) - wc * (py(d) - 2 * py(c))) / s;
            const dx = px(c) - px(b), dy = py(c) - py(b), cr = st.nx[i] * dy - st.ny[i] * dx;
            const want = Math.abs(cr) > 0.3 * Math.hypot(dx, dy)
                ? ((tx - st.x[i]) * dy - (ty - st.y[i]) * dx) / cr
                : (tx - st.x[i]) * st.nx[i] + (ty - st.y[i]) * st.ny[i];
            o[i] = Math.min(hi[i], Math.max(lo[i], o[i] + 0.7 * (want - o[i])));
        }
    }
}

export function minCurvature(st, passes = 2000) {
    const o = new Float64Array(st.n), [lo, hi] = boundArrays(st);
    smooth(st, o, lo, hi, Array.from({ length: st.n }, (_, i) => i), [16, 8, 4, 2, 1], passes);
    return o;
}

// ---- Speed profile ----

const dragA = (v, mul = 1) => (0.5 * C.RHO * C.CDA * mul * v * v) / C.MASS + C.ROLL_G * C.G;

// Speed along a line on the car's grip budget (carphysics.js): drive = min(power, TRACTION·grip), braking = all the grip,
// cornering = LAT_ASSIST·grip, combined on the friction circle. The cornering limit holds speed, so its drive balances drag.
// grip: per station, the calibrated corners' multiplier on cornering grip (lineCalibration.js, s²); cap: per station, a
// speed limit (m/s). Forward (drive) and backward (braking) passes, each twice round so the lap wraps.
export function speedProfile(st, offset, { k: kIn = null, grip = null, cap = null } = {}) {
    const n = st.n, ds = st.stepM, k = kIn ?? curvature(st, offset);
    const g = (v, i) => C.MU * Math.max(0.2 * C.G, C.G + (DOWN + st.crest[i]) * v * v);
    const use = (v, i) => (v * v * Math.abs(k[i])) / (C.LAT_ASSIST * g(v, i) * (grip ? grip[i] : 1)); // share cornering takes
    const left = (v, i) => g(v, i) * Math.sqrt(Math.max(0, 1 - use(v, i) ** 2));                     // left for drive/braking
    const holds = (v, i) => use(v, i) ** 2 + (dragA(v) / g(v, i)) ** 2 <= 1;
    const vLat = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        let v = VMAX;
        if (!holds(VMAX, i)) {
            let lo = 0, hi = VMAX;
            for (let it = 0; it < 30; it++) { const mid = (lo + hi) / 2; if (holds(mid, i)) lo = mid; else hi = mid; }
            v = lo;
        }
        vLat[i] = Math.min(v, cap ? cap[i] : Infinity);
    }
    const fwd = new Float64Array(n);
    let v = Math.min(...vLat);
    for (let r = 0; r < 2 * n; r++) {
        const i = r % n;
        v = Math.min(v, vLat[i]);
        fwd[i] = v;
        const a = Math.min(C.POWER / (C.MASS * Math.max(v, 1)), C.TRACTION * g(v, i), left(v, i)) - dragA(v);
        // At the cornering limit the car holds its speed (throttle balances drag); it cannot gain any
        v = Math.max(Math.sqrt(Math.max(0, v * v + 2 * a * ds)), v >= vLat[i] - 1e-9 ? v : 0);
    }
    const speed = Float64Array.from(fwd);
    let w = speed[0];
    for (let r = 2 * n; r > 0; r--) {
        const i = r % n;
        w = Math.min(w, speed[i]);
        speed[i] = w;
        w = Math.sqrt(w * w + 2 * (left(w, i) + dragA(w)) * ds);
    }
    const phase = new Uint8Array(n);
    let lapTime = 0;
    for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        phase[i] = speed[j] < speed[i] - 1e-6 && speed[j] < fwd[j] - 1e-6 ? 2 : speed[i] >= vLat[i] - 0.05 && vLat[i] < VMAX ? 1 : 0;
        lapTime += ds / Math.max((speed[i] + speed[j]) / 2, 0.1);
    }
    return { speed, phase, lapTime };
}

// ---- Corners, apex refinement, attack variants ----

// Corners on a line: runs tighter than R 300 m of one sign; apex = tightest point
export function cornerRuns(k) {
    const n = k.length, runs = [];
    let i = 0;
    while (i < n && Math.abs(k[i]) > CORNER_K) i++; // start on a straight so no run is split by station 0
    for (let c = 0; c < n;) {
        const s = (i + c) % n;
        if (Math.abs(k[s]) <= CORNER_K) { c++; continue; }
        let e = c, apex = s;
        while (e < n && Math.abs(k[(i + e) % n]) > CORNER_K && Math.sign(k[(i + e) % n]) === Math.sign(k[s])) {
            if (Math.abs(k[(i + e) % n]) > Math.abs(k[apex])) apex = (i + e) % n;
            e++;
        }
        runs.push({ from: s, to: (i + e - 1) % n, apex });
        c = e;
    }
    return runs;
}

// Per corner, smooth bumps round the apex; a change is kept only if the simulated lap gets faster
export function refineApexes(st, offset) {
    const o = Float64Array.from(offset), n = st.n, W = 20;
    let best = speedProfile(st, o).lapTime;
    for (let round = 0; round < 3; round++) {
        for (const c of cornerRuns(curvature(st, o))) {
            for (const shift of [-10, 0, 10]) for (const amp of [-1, -0.5, 0.5, 1]) {
                const t = Float64Array.from(o), centre = c.apex + shift;
                for (let d = -W; d <= W; d++) {
                    const i = wrap(centre + d, n), [lo, hi] = bounds(st, i);
                    t[i] = Math.min(hi, Math.max(lo, t[i] + amp * 0.5 * (1 + Math.cos((Math.PI * d) / W))));
                }
                const lt = speedProfile(st, t).lapTime;
                if (lt < best - 1e-6) { best = lt; o.set(t); }
            }
        }
    }
    return o;
}

// Corners that slow the car: { id, name 'T1'.., brake, apex, exit (stations), inside (+1: on the right) }
export function findCorners(st, offset, prof) {
    const n = st.n, k = curvature(st, offset), out = [];
    for (const r of cornerRuns(k)) {
        let b = r.from, steps = 0;
        while (steps < 150 && prof.phase[wrap(b - 1, n)] !== 0) { b = wrap(b - 1, n); steps++; }
        let slows = steps > 0;
        for (let d = 0; !slows && d <= wrap(r.to - r.from, n); d++) slows = prof.phase[(r.from + d) % n] !== 0;
        if (!slows) continue; // a flat-out kink is not a corner to plan a pass for
        out.push({ id: 0, name: '', brake: b, apex: r.apex, exit: r.to, inside: k[r.apex] > 0 ? 1 : -1 });
    }
    out.sort((a, c) => a.brake - c.brake);
    out.forEach((c, i) => { c.id = i; c.name = `T${i + 1}`; });
    return out;
}

const BEFORE_ST = 200, AFTER_ST = 100; // window: 400 m before the braking point, 200 m after the corner
const LANE_M = 0.5;                     // a lane: this far past the track's middle
const PULL_RATE = 20;                   // metres along per metre sideways pulling out of the tow
const span = (from, len, n) => Array.from({ length: len }, (_, d) => (from + d) % n);

// Per corner, its attack lines (station offsets over a window), solved with lane limits:
// inside (held on the inside half from braking to apex), switchback (outside at turn-in, inside at the exit),
// tow (on the fastest line, then out to the inside lane at the latest point that still reaches it by the braking point)
export function attackVariants(st, offset, corners) {
    const n = st.n, out = [], [lo0, hi0] = boundArrays(st);
    for (const c of corners) {
        const from = wrap(c.brake - BEFORE_ST, n), len = wrap(c.exit + AFTER_ST - from, n) + 1;
        if (len >= n - 50) continue; // a window round the whole lap (a tiny circuit): no room for its blends
        const win = span(from, len, n), inner = win.slice(25, -25); // 50 m blends at both ends stay fixed
        const lane = (side, i, lo, hi) => { if (side > 0) lo[i] = Math.min(hi[i], Math.max(lo[i], LANE_M)); else hi[i] = Math.max(lo[i], Math.min(hi[i], -LANE_M)); };
        const solve = (limits) => {
            const o = Float64Array.from(offset), lo = Float64Array.from(lo0), hi = Float64Array.from(hi0);
            limits(lo, hi);
            for (const i of win) o[i] = Math.min(hi[i], Math.max(lo[i], o[i]));
            smooth(st, o, lo, hi, inner, [4, 2, 1], 300);
            return o;
        };
        const brakeToApex = span(c.brake, wrap(c.apex - c.brake, n) + 1, n);
        const inside = solve((lo, hi) => { for (const i of brakeToApex) lane(c.inside, i, lo, hi); });
        const turnIn = span(c.brake, Math.max(1, wrap(c.apex - 5 - c.brake, n)), n), exitLane = span(wrap(c.exit - 10, n), 30, n);
        const switchback = solve((lo, hi) => {
            for (const i of turnIn) lane(-c.inside, i, lo, hi);
            for (const i of exitLane) lane(c.inside, i, lo, hi);
        });
        // Smoothstep pull-out (peak slope 1.5x the mean): a linear ramp has kinks the profile would lift for at 300 km/h
        const tow = Float64Array.from(inside), delta = inside[c.brake] - offset[c.brake];
        const ramp = Math.ceil((Math.abs(delta) * PULL_RATE * 1.5) / st.stepM);
        for (let d = 0; d <= BEFORE_ST - 25; d++) {
            const i = wrap(c.brake - d, n), u = 1 - Math.min(1, d / Math.max(ramp, 1));
            tow[i] = Math.min(hi0[i], Math.max(lo0[i], offset[i] + delta * u * u * (3 - 2 * u))); // on the road where the ramp crosses a corner
        }
        for (const [kind, o] of [['inside', inside], ['switchback', switchback], ['tow', tow]]) {
            out.push({ corner: c.id, kind, from, offset: win.map((i) => +o[i].toFixed(3)) });
        }
    }
    return out;
}

// A fingerprint of what the line is solved from: a stored solve is used only for the same track
export function trackKey(t) {
    let s = t.path.length;
    t.path.forEach((p, i) => { s += p.x * 1e-3 + p.y * 2e-3 + t.edgeL[i] * 3e-3 + t.edgeR[i] * 5e-3 + (t.vcurv?.[i] || 0) * 7; });
    return +s.toFixed(3);
}

// The slow part (seconds): the line's shape, its corners and attack lines, on the grip model. Stored per track by
// scripts/calibrate-lines.mjs (limits.json `line`); pathLine turns it into the game's line in milliseconds
export function solveGeometry(t) {
    const st = buildStations(t), o = refineApexes(st, minCurvature(st));
    const corners = findCorners(st, o, speedProfile(st, o));
    return { key: trackKey(t), stations: st.n, offset: Array.from(o, (v) => +v.toFixed(3)), corners, variants: attackVariants(st, o, corners) };
}

export function geometryFits(t, geom) {
    return !!geom && geom.key === trackKey(t) && Array.isArray(geom.offset) && geom.offset.length === geom.stations;
}

// ---- The game's line (per centreline point) ----

export function pathNormals(P) {
    const n = P.length;
    return P.map((_, i) => {
        const a = P[(i - 1 + n) % n], b = P[(i + 1) % n], l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        return { x: -(b.y - a.y) / l, y: (b.x - a.x) / l };
    });
}

// geom: solveGeometry's; scale: per centreline point, how far each corner's limit is above the grip model (calibrated).
// → { offset, speed, phase, lapS, corners, variants } (what the game reads), limit (the line's corner speeds at the
// calibrated grip), modelLimit (at the model's: the braking help's)
export function pathLine(t, geom, scale = null) {
    const st = buildStations(t), n = st.n, P = t.path, m = P.length, sc = t.scale, N = pathNormals(P), ds = st.stepM;
    if (n !== geom.stations) throw new Error(`racing line: ${geom.stations} stations stored, ${n} built`);
    // Centreline point i sits at station f = cum[i]/sc/ds; its own station: the first at or after it
    const f = P.map((_, i) => t.cum[i] / sc / ds), first = f.map((x) => Math.ceil(x - 1e-9) % n);
    const nearestPt = (k) => (st.u[k] < 0.5 ? st.seg[k] : (st.seg[k] + 1) % m);
    // A station line's offset at each centreline point (world units), measured along that point's own normal
    const project = (o) => P.map((p, i) => {
        const k = Math.floor(f[i]) % n, k2 = (k + 1) % n, u = f[i] - Math.floor(f[i]);
        const x = (st.x[k] + o[k] * st.nx[k]) * (1 - u) + (st.x[k2] + o[k2] * st.nx[k2]) * u;
        const y = (st.y[k] + o[k] * st.ny[k]) * (1 - u) + (st.y[k2] + o[k2] * st.ny[k2]) * u;
        const m = ((x * sc - p.x) * N[i].x + (y * sc - p.y) * N[i].y) / sc; // metres
        // the margin at this point exactly (2 m stations projected onto the 10 m path are a few cm to 0.3 m off at a vertex)
        return Math.round(Math.min(t.edgeR[i] / sc - EDGE_MARGIN_M, Math.max(-t.edgeL[i] / sc + EDGE_MARGIN_M, m)) * sc * 10) / 10;
    });
    const grip = scale ? Float64Array.from(st.seg, (j) => scale[j] ** 2) : null;
    // Corner limits along a line (assist.js safeSpeeds, crests included): the profile never beats them
    const limits = (off) => {
        const L = P.map((p, i) => ({ x: p.x + N[i].x * off[i], y: p.y + N[i].y * off[i] })), base = safeSpeeds(L, sc, t.vcurv);
        const limit = base.map((v, i) => Math.floor(Math.min(MAX_SAFE, v * (scale ? scale[i] : 1)) * 10) / 10);
        const cap = Float64Array.from(st.seg, (j) => Math.min(limit[j], limit[(j + 1) % m])); // a station takes its segment's tighter end
        return { base, limit, cap };
    };
    // Speed: the profile's at the point itself (its first station); the segment's lowest speed made every driver brake
    // ~10 m early. Phase: the one most of the segment's stations have (a tie goes to the stronger). Its first station's
    // alone aliased into one-point blips (Monza's first chicane read 2222221200220110: bots, colours and the coach read
    // them), and its highest marked flat-out points lift or brake
    const segPhase = (prof, i) => {
        const a = first[i], b = i + 1 < first.length ? first[i + 1] : prof.phase.length, c = [0, 0, 0];
        for (let k = a; k < b; k++) c[prof.phase[k]]++;
        return c[2] >= c[1] && c[2] >= c[0] ? 2 : c[1] >= c[0] ? 1 : 0;
    };
    const perPoint = (prof, i) => [Math.floor(prof.speed[first[i]] * 10) / 10, segPhase(prof, i)];
    const o = Float64Array.from(geom.offset), offset = project(o), main = limits(offset);
    const prof = speedProfile(st, o, { grip, cap: main.cap });
    const pp = P.map((_, i) => perPoint(prof, i));
    const corners = geom.corners.map((c) => ({ id: c.id, name: c.name, brake: nearestPt(c.brake), apex: nearestPt(c.apex), exit: nearestPt(c.exit), inside: c.inside }));
    const variants = geom.variants.map((v) => {
        const full = Float64Array.from(o), c = geom.corners[v.corner], len = v.offset.length;
        v.offset.forEach((x, d) => { full[(v.from + d) % n] = x; });
        const off = project(full), pv = speedProfile(st, full, { grip, cap: limits(off).cap });
        // Braking point: the start of a braking run nearest the corner's own (within 60 m), else the corner's own
        let brake = c.brake;
        for (let d = 0; d <= 30; d++) {
            const hit = [wrap(c.brake - d, n), wrap(c.brake + d, n)].find((i) => pv.phase[i] === 2 && pv.phase[wrap(i - 1, n)] !== 2);
            if (hit !== undefined) { brake = hit; break; }
        }
        // The centreline points inside the window: from the first at or after its start to the last before its end
        const a = st.u[v.from] > 1e-9 ? (st.seg[v.from] + 1) % m : st.seg[v.from], b = st.seg[(v.from + len - 1) % n], cnt = wrap(b - a, m) + 1;
        const pts = Array.from({ length: cnt }, (_, d) => (a + d) % m), vp = pts.map((i) => perPoint(pv, i));
        return { corner: v.corner, kind: v.kind, from: a, brake: nearestPt(brake), offset: pts.map((i) => off[i]), speed: vp.map((x) => x[0]), phase: vp.map((x) => x[1]) };
    });
    return {
        offset, speed: pp.map((x) => x[0]), phase: pp.map((x) => x[1]), lapS: Math.round(prof.lapTime * 10) / 10, corners, variants,
        limit: main.limit, modelLimit: main.base.map((v) => Math.floor(v * 10) / 10),
    };
}

// ---- Attack choice (downforce-web's src/attack.ts) ----
// While following a car before a corner, simulate both cars to past it for each option (the fastest line and the
// corner's attack lines): the attacker on the option, with the tow from the gap and sideways offset and DRS if open; the
// defender on the fastest line. Score: alongside between braking and apex (1) plus metres gained by the end / 10.

const CAR_LEN = 5.6, CAR_WIDTH = 2.0, MAX_GAP_M = 80, MAX_GAP_S = 1.5, CORNER_AHEAD_M = 600, DT = 0.05;
const DRS = 0.89; // drive.js DRS_DRAG (not imported: drive.js brings in Havok)
// The game's slipstream (Game.js updateTow): drag cut 10 % right behind, fading out by 40 m, only roughly in line
const TOW_MAX = 0.1, TOW_MIN_M = 5, TOW_RANGE_M = 40, TOW_LAT_M = 3;
export function towAt(aheadM, sideM) {
    if (aheadM < TOW_MIN_M || aheadM > TOW_RANGE_M || sideM > TOW_LAT_M) return 0;
    return TOW_MAX * (1 - (aheadM - TOW_MIN_M) / (TOW_RANGE_M - TOW_MIN_M));
}

const normalsOf = new WeakMap();
const normals = (t) => normalsOf.get(t) || normalsOf.set(t, pathNormals(t.path)).get(t);
const lapLen = (t) => t.cum[t.path.length] / t.scale;
// Metres along the lap from point a forward to point b
const along = (t, a, b) => { const L = t.cum[t.path.length]; return ((((t.cum[b] - t.cum[a]) % L) + L) % L) / t.scale; };
// Centreline point at or before lap metres s
function idxAt(t, s) {
    const n = t.path.length, w = wrap(s * t.scale, t.cum[n]);
    let lo = 0, hi = n - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (t.cum[mid] <= w) lo = mid; else hi = mid - 1; }
    return lo;
}

// A car as the attack choice sees it: i its centreline point, car { x, y, angle, speed (world units/s), drs }
export function racerAt(t, i, car) {
    const P = t.path, n = P.length, N = normals(t)[i], a = P[(i - 1 + n) % n], b = P[(i + 1) % n], l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return {
        i, lateral: ((car.x - P[i].x) * N.x + (car.y - P[i].y) * N.y) / t.scale, speed: Math.abs(car.speed || 0) / t.scale, drs: !!car.drs,
        facing: (Math.cos(car.angle) * (b.x - a.x) + Math.sin(car.angle) * (b.y - a.y)) / l,
    };
}

// Speed cap and lateral (m) at lap metres s on the fastest line or, inside its window, a variant. Only where the line
// lifts or brakes: on flat-out stretches capping would erase exactly the advantage a tow gives
function target(t, rl, v, s) {
    const n = t.path.length, i = idxAt(t, s), flat = rl.phase[i] === 0;
    if (v) { const k = wrap(i - v.from, n); if (k < v.offset.length) return { speed: flat ? Infinity : v.speed[k], lateral: v.offset[k] / t.scale }; }
    return { speed: flat ? Infinity : rl.speed[i], lateral: rl.offset[i] / t.scale };
}

// One time step along the line: full drive up to the target speed (the profile already holds the braking)
function advance(v, tgt, dragMul) {
    const grip = C.MU * (C.G + DOWN * v * v);
    const a = Math.min(C.POWER / (C.MASS * Math.max(v, 1)), C.TRACTION * grip) - dragA(v, dragMul);
    return Math.min(tgt, v + a * DT);
}

function simulate(t, rl, v, me, rival, gapM, brakeS, apexS, endS) {
    let sA = t.cum[me.i] / t.scale, sR = sA + gapM + CAR_LEN, vA = me.speed, vR = rival.speed, alongside = false;
    const start = sR - sA;
    for (let time = 0; time < 30 && sA < endS; time += DT) {
        const a = target(t, rl, v, sA), r = target(t, rl, null, sR);
        const tow = towAt(sR - sA, Math.abs(a.lateral - r.lateral));
        vA = advance(vA, target(t, rl, v, sA + vA * DT).speed, (1 - tow) * (me.drs ? DRS : 1));
        vR = advance(vR, target(t, rl, null, sR + vR * DT).speed, 1);
        sA += vA * DT;
        sR += vR * DT;
        // On the defender's own line the attacker can't drive through it: it lifts and sits behind. On an attack line the
        // driver steps aside as needed, so it keeps its speed edge
        if (!v && Math.abs(a.lateral - r.lateral) < CAR_WIDTH && sA > sR - CAR_LEN - 0.5 && sA < sR + CAR_LEN) { sA = sR - CAR_LEN - 0.5; vA = Math.min(vA, vR); }
        // Alongside from the braking point to the apex: nose level with the defender's rear axle, on another piece of road
        if (sA >= brakeS && sA <= apexS && sA + CAR_LEN / 2 >= sR - 2.0 && Math.abs(a.lateral - r.lateral) >= CAR_WIDTH) alongside = true;
    }
    return { alongside, gainM: start - (sR - sA) };
}

// me, rival: racerAt's. → { variant (null: stay on the line), corner, text, score } or null (no car to attack)
export function chooseAttack(t, rl, me, rival) {
    if (!rival || !rl?.corners || !(me.facing >= 0.5)) return null;
    const L = lapLen(t), gapAlong = along(t, me.i, rival.i);
    if (gapAlong === 0 || gapAlong > L / 2) return null; // level or behind
    const gapM = gapAlong - CAR_LEN;
    if (gapM > MAX_GAP_M || gapM / Math.max(me.speed, 1) > MAX_GAP_S) return null;
    const corner = rl.corners.map((c) => ({ c, d: along(t, me.i, c.brake) })).filter((x) => x.d <= CORNER_AHEAD_M && x.d < L / 2).sort((a, b) => a.d - b.d)[0]?.c;
    if (!corner) return null;
    const s0 = t.cum[me.i] / t.scale, to = (i) => s0 + along(t, me.i, i), endS = to(corner.exit) + 200;
    let best = null, base = 0;
    for (const v of [null, ...rl.variants.filter((x) => x.corner === corner.id)]) {
        const r = simulate(t, rl, v, me, rival, gapM, to(v ? v.brake : corner.brake), to(corner.apex), endS);
        const score = (r.alongside ? 1 : 0) + r.gainM / 10;
        if (!v) base = score;
        if (!best || score > best.score) best = { variant: v, corner, text: '', score };
    }
    if (!best.variant || best.score <= base + 0.05 || best.score < 1) return { variant: null, corner, text: 'Stay in the tow', score: base };
    best.text = describe(t, best.variant, corner);
    return best;
}

function describe(t, v, c) {
    let d = along(t, c.brake, v.brake);
    if (d > lapLen(t) / 2) d -= lapLen(t);
    const m = Math.round(Math.abs(d)), when = m < 5 ? 'brake as normal' : `brake ${m} m ${d >= 0 ? 'later' : 'earlier'}`;
    if (v.kind === 'switchback') return `Switchback at ${c.name}: wide entry, early throttle`;
    if (v.kind === 'tow') return `Tow, then inside for ${c.name}, ${when}`;
    return `Inside for ${c.name}, ${when}`;
}

// Shows a plan only once it has held for 0.5 s; a better one, or one for another corner, replaces it the same way
export class AttackPicker {
    constructor() { this.shown = null; this.pendingKey = ''; this.pendingSince = 0; }

    update(plan, nowS) {
        const keyOf = (p) => (p ? `${p.corner.id}:${p.variant?.kind ?? 'tow-only'}` : 'none');
        const key = keyOf(plan);
        if (key === keyOf(this.shown)) { this.shown = plan; this.pendingKey = ''; return this.shown; }
        if (key !== this.pendingKey) { this.pendingKey = key; this.pendingSince = nowS; }
        if (nowS - this.pendingSince >= 0.5 && (!plan || !this.shown || plan.corner.id !== this.shown.corner.id || plan.score > this.shown.score + 0.05)) {
            this.shown = plan;
            this.pendingKey = '';
        }
        return this.shown;
    }
}

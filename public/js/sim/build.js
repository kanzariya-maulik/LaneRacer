// A circuit as built: surface polygons, kerbs, barriers, features (data/tracks/<id>.build.json, metres in the TUMFTM
// frame: x east, y north). Circuits without researched data get defaultBuild: today's barrier rule as polylines, so all
// of them drive and draw the same way until their real data lands.

const WALL_OFFSET_M = 80 / 6;  // today's barrier: this far past the track edge
const KERB_TURN = 0.05;        // rad per path segment: tighter corners get kerbs (game3d.js today)
const PIT_RUNOFF_M = 2;        // drive.js: the pit lane's barrier this far outside its edge
const GARAGE_DEEP_M = 6;       // past the run-off on the garage side: the garages (pitLayout.js: 5 m deep) and a little behind

const heading = (P, i) => { const n = P.length, a = P[(i - 1 + n) % n], b = P[(i + 1) % n]; return Math.atan2(b.y - a.y, b.x - a.x); };

// Lap distance of point i in metres past the start line
const lapM = (t, i) => { const total = t.cum[t.path.length]; return ((((t.cum[i] - t.startS) % total) + total) % total) / t.scale; };
export const toM = (t, p) => [+(p.x / t.scale).toFixed(2), +(-p.y / t.scale).toFixed(2)]; // world → TUMFTM metres

// Runs of kept items round a loop (a run that wraps the end carries on from the start)
function runs(E, keep) {
    const n = E.length, start = keep.findIndex((k, i) => k && !keep[(i - 1 + n) % n]);
    if (start < 0) return keep[0] ? [E] : [];
    const out = [];
    let run = [];
    for (let k = 0; k <= n; k++) {
        const i = (start + k) % n;
        if (k < n && keep[i]) run.push(E[i]);
        else { if (run.length) out.push(run); run = []; }
    }
    return out;
}

// The area cars may use: within limR / limL (world units from the centreline, per point and side) of the track, of the
// pit lane (its half width + 2 m), or inside any of `polys` (run-off areas: world { x, y } polygons). Signed distance on a
// 1 m grid of points, < 0 inside. Two legs closer than their limits share one area (no island of barrier between them)
function reachField(t, limR, limL, polys = [], cellM = 1) {
    const P = t.path, n = P.length, sc = t.scale, cell = cellM * sc, maxLim = Math.max(...limR, ...limL) + 2 * sc;
    const xs = [...P.map((p) => p.x), ...polys.flat().map((p) => p.x)], ys = [...P.map((p) => p.y), ...polys.flat().map((p) => p.y)];
    const x0 = Math.min(...xs) - maxLim - 2 * cell, y0 = Math.min(...ys) - maxLim - 2 * cell;
    const w = Math.ceil((Math.max(...xs) + maxLim + 2 * cell - x0) / cell) + 1, h = Math.ceil((Math.max(...ys) + maxLim + 2 * cell - y0) / cell) + 1;
    const f = new Float32Array(w * h).fill(Infinity);
    // a capsule round segment a-b: lim(u) on the side the point lies, from the limits at both ends
    const capsule = (a, b, limL2, limR2) => {
        const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey || 1, R = Math.max(limL2[0], limL2[1], limR2[0], limR2[1]);
        const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - R - x0) / cell)), i1 = Math.min(w - 1, Math.ceil((Math.max(a.x, b.x) + R - x0) / cell));
        const j0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - R - y0) / cell)), j1 = Math.min(h - 1, Math.ceil((Math.max(a.y, b.y) + R - y0) / cell));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
            const x = x0 + i * cell, y = y0 + j * cell, u = Math.max(0, Math.min(1, ((x - a.x) * ex + (y - a.y) * ey) / l2));
            const right = -ey * (x - a.x) + ex * (y - a.y) > 0, L = right ? limR2 : limL2; // +lateral = driver's right (y down)
            const v = Math.hypot(x - a.x - u * ex, y - a.y - u * ey) - (L[0] + (L[1] - L[0]) * u);
            if (v < f[j * w + i]) f[j * w + i] = v;
        }
    };
    for (let i = 0; i < n; i++) { const k = (i + 1) % n; capsule(P[i], P[k], [limL[i], limL[k]], [limR[i], limR[k]]); }
    if (t.pit) {
        // The garage side, along the garages: clear to behind them (pitLayout.js stands their fronts on the run-off line, and
        // the barrier ran through the open bays), unless the track itself runs close behind (where the garages are skipped)
        const pit = t.pit, Q = pit.path, r = pit.width / 2 + PIT_RUNOFF_M * sc, rg = r + GARAGE_DEEP_M * sc, s = pit.trackSide;
        const [lo, hi] = pit.garageSpan || [Infinity, -Infinity], pad = 9 * sc, P = t.path;
        const behind = (i) => { // the garage side's limit at lane point i
            if (pit.cum[i] < lo - pad || pit.cum[i] > hi + pad) return r;
            const a = Q[i], b = Q[Math.min(i + 1, Q.length - 1)], h = Math.atan2(b.y - a.y, b.x - a.x) || 0;
            const q = { x: a.x + Math.sin(h) * s * rg, y: a.y - Math.cos(h) * s * rg }; // -trackSide along (-sin, cos)
            const near = P.some((c) => Math.hypot(c.x - q.x, c.y - q.y) < t.width / 2 + WALL_OFFSET_M * sc);
            return near ? r : rg;
        };
        const G = Q.map((_, i) => behind(i));
        // capsule takes [left, right] (+lateral = driver's right): the track is on trackSide, the garages on the other side
        for (let i = 0; i + 1 < Q.length; i++) { const g2 = [G[i], G[i + 1]], r2 = [r, r]; capsule(Q[i], Q[i + 1], s > 0 ? g2 : r2, s > 0 ? r2 : g2); }
    }
    // polygons: minus the distance to their edge inside, plus outside (only near them: the rest is far outside anyway)
    for (const poly of polys) {
        const px = poly.map((p) => p.x), py = poly.map((p) => p.y), m = poly.length;
        const i0 = Math.max(0, Math.floor((Math.min(...px) - x0) / cell) - 2), i1 = Math.min(w - 1, Math.ceil((Math.max(...px) - x0) / cell) + 2);
        const j0 = Math.max(0, Math.floor((Math.min(...py) - y0) / cell) - 2), j1 = Math.min(h - 1, Math.ceil((Math.max(...py) - y0) / cell) + 2);
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
            const x = x0 + i * cell, y = y0 + j * cell;
            let d = Infinity, inside = false;
            for (let k = 0, q = m - 1; k < m; q = k++) {
                const a = poly[q], b = poly[k], ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey || 1, u = Math.max(0, Math.min(1, ((x - a.x) * ex + (y - a.y) * ey) / l2));
                d = Math.min(d, Math.hypot(x - a.x - u * ex, y - a.y - u * ey));
                if ((a.y > y) !== (b.y > y) && x < a.x + ((y - a.y) * ex) / (ey || 1e-12)) inside = !inside;
            }
            const v = inside ? -d : d;
            if (v < f[j * w + i]) f[j * w + i] = v;
        }
    }
    return { f, w, h, x0, y0, cell };
}

// Marching squares: the f = 0 outline as closed polylines (world units), chained through the grid edges they cross
function outline({ f, w, h, x0, y0, cell }) {
    const cross = (i, j, horiz) => { // where f crosses 0 on the grid edge from (i, j) right (horiz) or down
        const a = f[j * w + i], b = horiz ? f[j * w + i + 1] : f[(j + 1) * w + i], u = a / (a - b);
        return horiz ? { x: x0 + (i + u) * cell, y: y0 + j * cell } : { x: x0 + i * cell, y: y0 + (j + u) * cell };
    };
    const next = new Map(), pt = new Map();
    const link = (e1, e2) => { next.set(e1, e2); for (const e of [e1, e2]) if (!pt.has(e)) pt.set(e, cross(...e.split(',').map(Number).slice(0, 2), e.endsWith(',h'))); };
    const E = (i, j, horiz) => `${i},${j},${horiz ? 'h' : 'v'}`;
    for (let j = 0; j + 1 < h; j++) for (let i = 0; i + 1 < w; i++) {
        const a = f[j * w + i] < 0, b = f[j * w + i + 1] < 0, c = f[(j + 1) * w + i + 1] < 0, d = f[(j + 1) * w + i] < 0;
        const top = E(i, j, true), right = E(i + 1, j, false), bottom = E(i, j + 1, true), left = E(i, j, false);
        // inside kept on the left of each piece's direction, so every loop runs the same way round
        const code = (a ? 8 : 0) | (b ? 4 : 0) | (c ? 2 : 0) | (d ? 1 : 0);
        const centre = (f[j * w + i] + f[j * w + i + 1] + f[(j + 1) * w + i + 1] + f[(j + 1) * w + i]) / 4 < 0;
        switch (code) {
            case 1: link(left, bottom); break; case 2: link(bottom, right); break; case 3: link(left, right); break;
            case 4: link(right, top); break; case 6: link(bottom, top); break; case 7: link(left, top); break;
            case 8: link(top, left); break; case 9: link(top, bottom); break; case 11: link(top, right); break;
            case 12: link(right, left); break; case 13: link(right, bottom); break; case 14: link(bottom, left); break;
            case 5: if (centre) { link(left, top); link(right, bottom); } else { link(left, bottom); link(right, top); } break;
            case 10: if (centre) { link(top, right); link(bottom, left); } else { link(top, left); link(bottom, right); } break;
        }
    }
    const loops = [], seen = new Set();
    for (const s0 of next.keys()) {
        if (seen.has(s0)) continue;
        const loop = [];
        for (let e = s0; e !== undefined && !seen.has(e); e = next.get(e)) { seen.add(e); loop.push(pt.get(e)); }
        if (loop.length > 2) loops.push([...loop, loop[0]]);
    }
    return loops;
}

// Douglas-Peucker: drop points within tol of the line through their neighbours
function simplify(P, tol) {
    if (P.length < 3) return P;
    const A0 = P[0], Z = P[P.length - 1];
    if (A0.x === Z.x && A0.y === Z.y) { // a closed loop: its ends coincide, so split it at the point farthest from them
        let m = 1;
        for (let i = 1; i < P.length - 1; i++) if (Math.hypot(P[i].x - A0.x, P[i].y - A0.y) > Math.hypot(P[m].x - A0.x, P[m].y - A0.y)) m = i;
        return [...simplify(P.slice(0, m + 1), tol), ...simplify(P.slice(m), tol).slice(1)];
    }
    const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1;
    const stack = [[0, P.length - 1]];
    while (stack.length) {
        const [a, b] = stack.pop(), A = P[a], Bp = P[b], ex = Bp.x - A.x, ey = Bp.y - A.y, l = Math.hypot(ex, ey) || 1;
        let best = -1, bd = tol;
        for (let i = a + 1; i < b; i++) { const d = Math.abs((P[i].x - A.x) * ey - (P[i].y - A.y) * ex) / l; if (d > bd) { bd = d; best = i; } }
        if (best >= 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
    }
    return P.filter((_, i) => keep[i]);
}

// wallM: metres past the edge (default 13.3; Monaco's circuits.json barrierM 1.5 until its real data)
// The barriers as the outline of the area cars may use (reachField): closed loops of world points, simplified to 10 cm.
// cellM: the field's grid; the outline can stand up to ~0.7 cell in from the barrier line, so walls measured close to the
// white line (a street circuit's, 0.5 m) need a finer one than the 1 m default
export const outlineBarriers = (t, limR, limL, polys, cellM = 1) => outline(reachField(t, limR, limL, polys, cellM)).map((loop) => simplify(loop, 0.1 * t.scale));

// The generated kerbs: where the corner is tight (± 2 points so they don't flicker on and off), both sides, flat red/white
export function generatedKerbs(t) {
    const P = t.path, n = P.length;
    const turn = P.map((_, i) => { let d = heading(P, (i + 1) % n) - heading(P, i); d = Math.atan2(Math.sin(d), Math.cos(d)); return Math.abs(d) > KERB_TURN; });
    const curvy = turn.map((_, i) => [-2, -1, 0, 1, 2].some((d) => turn[(i + d + n) % n]));
    const kerbs = [];
    for (const r of runs(P.map((_, i) => i), curvy)) for (const s of ['R', 'L'])
        kerbs.push({ side: s, fromM: +lapM(t, r[0]).toFixed(1), toM: +lapM(t, (r.at(-1) + 1) % n).toFixed(1), style: 'flat', colors: ['red', 'white'], w: 1.5, src: 'generated' });
    return kerbs;
}

// ---- The circuit by rule, as LibreCorsa builds the circuits it has no scan for (scripts/tracks/build_track.py, reused
// with the LibreCorsa team's permission): every corner found from the road's curvature gets an inside kerb round its apex
// and an outside one from the apex past the exit, run-off on its outside as deep as its approach is fast (gravel at the
// fast ones, paved at the slow), and the barrier there a tyre wall or TecPro; the straights a grass verge and Armco, the
// pit straight concrete with a debris fence. OSM data (scripts/import-build.js) wins wherever it has some.
const CORNER_R_M = 250, CORNER_EDGE_R_M = 600; // a corner: tighter than CORNER_R_M at its apex, from where it's tighter than the edge radius
const KERB_R_M = 200, KERB_MIN_RUN_M = 20, KERB_W_M = 1.5;
const VERGE_M = 12, INSIDE_M = 10, MIN_WALL_M = 1.5;          // barrier past the white line: straights, a corner's inside; never closer than
const ENTRY_LOOK_M = 300, TOP_MS = 92;                         // the approach: the fastest point this far before the corner (at most ~330 km/h)
const GRAVEL_KMH = 140, PAVED_STRIP_M = 3, TAPER_M = 30;       // gravel traps at corners taken faster; a paved strip before them
const PIT_STRAIGHT_M = 250;                                    // concrete and fences this far either side of the line
// Run-off on a corner's outside (m past the white line) for its approach speed: 14 m from 80 km/h, ~65 m from 250, 75 at most
const runoffM = (kmh) => Math.min(75, Math.max(14, 0.3 * kmh - 10));

// Corners: { i0, i1 (path points, its ends), apex, side ('R' a right-hander: its inside is the driver's right), apexKmh, entryKmh }
export function corners(t) {
    const P = t.path, n = P.length, sc = t.scale;
    const ds = (i) => Math.hypot(P[(i + 1) % n].x - P[i].x, P[(i + 1) % n].y - P[i].y) / sc || 1;
    const raw = P.map((_, i) => { let d = heading(P, (i + 1) % n) - heading(P, i); d = Math.atan2(Math.sin(d), Math.cos(d)); return d / ds(i); }); // + = right
    const k = raw.map((_, i) => [-2, -1, 0, 1, 2].reduce((a, d) => a + raw[(i + d + n) % n], 0) / 5); // 1/m over ~50 m
    const out = [];
    for (const r of runs(P.map((_, i) => i), k.map((x) => Math.abs(x) > 1 / CORNER_EDGE_R_M))) {
        // a run can hold a chicane (two corners of opposite sign): split it where the sign flips
        let part = [r[0]];
        const flush = () => {
            const apex = part.reduce((a, i) => (Math.abs(k[i]) > Math.abs(k[a]) ? i : a), part[0]);
            if (Math.abs(k[apex]) > 1 / CORNER_R_M) {
                // speeds as driven: the racing line's (braking and acceleration in it) where the track has one, else the corner limits
                const V = t.racingLine?.speed || t.safeSpeed;
                let entry = 0;
                for (let d = 0, j = part[0]; d < ENTRY_LOOK_M; d += ds(j), j = (j - 1 + n) % n) entry = Math.max(entry, Math.min(TOP_MS, V?.[j] ?? TOP_MS));
                let slow = Infinity;
                for (const i of part) slow = Math.min(slow, V?.[i] ?? 30);
                out.push({ i0: part[0], i1: part.at(-1), apex, side: k[apex] > 0 ? 'R' : 'L', apexKmh: slow * 3.6, entryKmh: entry * 3.6, kMax: Math.abs(k[apex]) });
            }
        };
        for (let q = 1; q < r.length; q++) { if (Math.sign(k[r[q]]) !== Math.sign(k[r[q - 1]])) { flush(); part = []; } part.push(r[q]); }
        flush();
    }
    return out;
}

// Points from a to b round the loop (both included)
const span = (a, b, n) => { const out = []; for (let i = a; ; i = (i + 1) % n) { out.push(i); if (i === b || out.length > n) break; } return out; };
const ahead = (t, i, m) => { // the point m metres on from i (back when m < 0)
    const P = t.path, n = P.length, sc = t.scale, dir = m < 0 ? -1 : 1;
    let j = i, d = 0;
    while (d < Math.abs(m)) { const k = (j + dir + n) % n; d += Math.hypot(P[k].x - P[j].x, P[k].y - P[j].y) / sc; j = k; }
    return j;
};

// The rules for a whole circuit: barrier distance past the white line per point and side (metres), the barrier's kind
// there, run-off bands ({ side, fromM, toM, fromEdgeM, toEdgeM, kind }) and kerbs
export function circuitRules(t, { wallM = null } = {}) {
    const n = t.path.length, C = corners(t), opp = { R: 'L', L: 'R' };
    if (wallM !== null) { // a street circuit (circuits.json barrierM): its walls wallM past the white line all round, no run-off
        const all = () => new Float64Array(n).fill(wallM), concrete = Array.from({ length: n }, () => ({ kind: 'concrete', h: 1, fence: 3 }));
        return { corners: C, past: { R: all(), L: all() }, kind: { R: concrete, L: concrete.slice() }, bands: [], kerbs: circuitRules(t).kerbs, features: pitFeatures(t) };
    }
    const past = { R: new Float64Array(n).fill(VERGE_M), L: new Float64Array(n).fill(VERGE_M) };
    const kind = { R: [], L: [] }, bands = [], kerbs = [];
    const lapLen = t.cum[n] / t.scale, nearLine = (i) => { const m = lapM(t, i); return Math.min(m, lapLen - m) < PIT_STRAIGHT_M; };
    for (const s of ['R', 'L']) for (let i = 0; i < n; i++) kind[s][i] = nearLine(i) ? { kind: 'concrete', h: 1, fence: 3.5 } : { kind: 'armco', h: 1, fence: 3 };
    for (const c of C) {
        const out = opp[c.side], D = runoffM(c.entryKmh), fast = c.apexKmh >= GRAVEL_KMH;
        // the outside: from before the turn-in (cars brake late and run on) to past the exit (they run wide), eased in and out
        const a = ahead(t, c.i0, -TAPER_M), b = ahead(t, c.i1, 50 + TAPER_M), pts = span(a, b, n), len = pts.length;
        const tp = Math.max(1, Math.round(len * (TAPER_M / (TAPER_M * 2 + 50 + 1)))); // points in each taper
        pts.forEach((i, q) => { const w = Math.min(1, (q + 1) / tp, (len - q) / tp); past[out][i] = Math.max(past[out][i], VERGE_M + (D - VERGE_M) * w); if (!nearLine(i)) kind[out][i] = fast ? { kind: 'tecpro', h: 1.2, fence: 3 } : { kind: 'tyres', h: 1, fence: 3 }; });
        for (const i of span(c.i0, c.i1, n)) past[c.side][i] = Math.min(past[c.side][i], INSIDE_M);
        const from = +lapM(t, ahead(t, c.i0, -10)).toFixed(1), to = +lapM(t, ahead(t, c.i1, 40)).toFixed(1), deep = D - 2;
        if (deep > 6) bands.push(Object.assign(fast
            ? [{ side: out, fromM: from, toM: to, fromEdgeM: KERB_W_M, toEdgeM: KERB_W_M + PAVED_STRIP_M, kind: 'asphalt', src: 'rule: paved strip before the trap' },
                { side: out, fromM: from, toM: to, fromEdgeM: KERB_W_M + PAVED_STRIP_M, toEdgeM: deep, kind: 'gravel', src: `rule: gravel trap (${c.entryKmh.toFixed(0)} km/h approach)` }]
            : [{ side: out, fromM: from, toM: to, fromEdgeM: KERB_W_M, toEdgeM: deep, kind: 'asphalt', src: `rule: paved run-off (${c.entryKmh.toFixed(0)} km/h approach)` }], { span: span(ahead(t, c.i0, -10), ahead(t, c.i1, 40), n), side: out }));
        if (c.kMax > 1 / KERB_R_M) { // kerbs: inside round the apex, outside from the apex past the exit (LibreCorsa corner_kerbs)
            const run = (side, i0, i1) => {
                let A = i0, B = i1;
                while (lapDist(t, A, B) < KERB_MIN_RUN_M) { A = (A - 1 + n) % n; B = (B + 1) % n; } // a short run stretched about its middle
                kerbs.push({ side, fromM: +lapM(t, A).toFixed(1), toM: +lapM(t, B).toFixed(1), style: fast ? 'flat' : 'serrated', colors: ['red', 'white'], w: KERB_W_M, src: 'rule: corner kerb' });
            };
            run(c.side, ahead(t, c.apex, -25), ahead(t, c.apex, 15));
            run(out, c.apex, ahead(t, c.i1, 30));
        }
    }
    capAtPitLane(t, past);
    for (const s of ['R', 'L']) for (let i = 0; i < n; i++) past[s][i] = Math.max(MIN_WALL_M, past[s][i]);
    // each corner's bands no deeper than the barrier along them (stopped short of a pit lane above)
    const out = [];
    for (const group of bands) {
        const lim = Math.min(...group.span.map((i) => past[group.side][i])) - 2;
        for (const b of group) if (Math.min(b.toEdgeM, lim) - b.fromEdgeM > 2) out.push({ ...b, toEdgeM: Math.min(b.toEdgeM, lim) });
    }
    return { corners: C, past, kind, bands: out, kerbs, features: pitFeatures(t) };
}
const lapDist = (t, a, b) => { const n = t.path.length, total = t.cum[n]; return ((((t.cum[b] - t.cum[a]) % total) + total) % total) / t.scale; };

// Barrier distances (metres past the white line, per point and side: { R, L }) never across the pit lane: where it runs
// beside the track they stop short of it, and the lane's own barrier (build.js reachField: its half width + 2 m) stands
// where it always did. Spa's entry, off the Bus Stop's deep run-off, lost the wall round its first bend
const PIT_CLEAR_M = 15; // run-off stops this far short of the pit lane (its rays may pass beside the lane, not across it)
export function capAtPitLane(t, past) {
    if (!t.pit) return past;
    const Q = t.pit.path, half = t.pit.width / 2, sc = t.scale, P = t.path, n = P.length;
    const toLane = (x, y) => { let d = Infinity; for (let j = 0; j + 1 < Q.length; j++) { const a = Q[j], b = Q[j + 1], ex = b.x - a.x, ey = b.y - a.y, u = Math.max(0, Math.min(1, ((x - a.x) * ex + (y - a.y) * ey) / (ex * ex + ey * ey || 1))); d = Math.min(d, Math.hypot(x - a.x - u * ex, y - a.y - u * ey)); } return d - half; };
    for (const [s, dir, E] of [['R', 1, t.edgeR], ['L', -1, t.edgeL]]) for (let i = 0; i < n; i++) {
        const a = P[(i - 1 + n) % n], b = P[(i + 1) % n], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = (-(b.y - a.y) / l) * dir, ny = ((b.x - a.x) / l) * dir;
        for (let m = 0; m <= past[s][i]; m += 1) {
            const o = E[i] + m * sc;
            if (toLane(P[i].x + nx * o, P[i].y + ny * o) < PIT_CLEAR_M * sc) { past[s][i] = Math.min(past[s][i], Math.max(MIN_WALL_M, m)); break; }
        }
    }
    return past;
}

// Every pit lane's FIA markings by default (a circuit's hand file replaces any of them with the real ones): the painted gore
// at the entry, SC1 and SC2 across the lane, and the solid exit line on the track for EXIT_LINE_M past the exit
const EXIT_LINE_M = 150;
function pitFeatures(t) {
    if (!t.pit) return [];
    const exitM = ((((t.pit.exitS - t.startS) % t.cum[t.path.length]) + t.cum[t.path.length]) % t.cum[t.path.length]) / t.scale;
    return [
        { type: 'gore', mouth: 'entry', color: '#f2f2f2', src: 'rule: painted pit entry gore (colour unconfirmed)' },
        { type: 'sc', n: 1, mouth: 'entry', src: 'rule: SC1 at the pit entry gore' },
        { type: 'sc', n: 2, mouth: 'exit', src: 'rule: SC2 at the end of the pit exit road' },
        { type: 'line', mouth: 'exit', toM: +((exitM + EXIT_LINE_M) % (t.cum[t.path.length] / t.scale)).toFixed(1), color: '#f2f2f2', src: `rule: pit exit line ${EXIT_LINE_M} m along the track (length unconfirmed)` },
    ];
}

// A strip beside the track: lap metres fromM..toM on side ('R' / 'L', or 0 the whole road), from a to b metres past the
// white line, as a polygon in metres (TUMFTM)
export function bandPoly(t, fromM, toM, side, a = 0, b = 0) {
    const sc = t.scale, P = t.path, np = P.length, total = t.cum[np], STEP = 2.5 * sc, dir = side === 'R' || side === 1 ? 1 : side ? -1 : 0;
    const len = ((((toM - fromM) * sc) % total) + total) % total, outer = [], inner = [];
    for (let d = 0; d <= len + 1e-6; d += Math.min(STEP, len - d || STEP)) {
        const s0 = (t.startS + fromM * sc + d) % total;
        let i = 0; while (t.cum[i + 1] < s0) i++;
        const j = (i + 1) % np, f = (s0 - t.cum[i]) / (t.cum[i + 1] - t.cum[i] || 1), x = P[i].x + (P[j].x - P[i].x) * f, y = P[i].y + (P[j].y - P[i].y) * f;
        const ang = Math.atan2(P[j].y - P[i].y, P[j].x - P[i].x), eR = t.edgeR[i] + (t.edgeR[j] - t.edgeR[i]) * f, eL = t.edgeL[i] + (t.edgeL[j] - t.edgeL[i]) * f;
        const off = (o) => [+((x - Math.sin(ang) * o) / sc).toFixed(2), +(-(y + Math.cos(ang) * o) / sc).toFixed(2)];
        if (dir) { const e = dir > 0 ? eR : eL; outer.push(off(dir * (e + b * sc))); inner.push(off(dir * (e + a * sc))); }
        else { outer.push(off(eR)); inner.push(off(-eL)); }
        if (d >= len) break;
    }
    return [...outer, ...inner.reverse()];
}

// Barrier outline loops cut into pieces of one kind: kindAt(p) → { kind, h, fence, src }; pieces share their end points,
// so every loop stays closed
export function barrierPieces(t, loops, kindAt) {
    const barriers = [];
    for (const loop of loops) {
        const m = loop.length - 1, ks = loop.slice(0, m).map(kindAt), key = (k) => `${k.kind}|${k.h}|${k.fence}|${k.src}`;
        const start = ks.findIndex((k, i) => key(k) !== key(ks[(i - 1 + m) % m]));
        if (start < 0) { barriers.push({ ...ks[0], pts: loop.map((p) => toM(t, p)) }); continue; }
        let piece = [loop[start]];
        for (let k = 1; k <= m; k++) {
            const i = (start + k) % m;
            piece.push(loop[i]);
            if (key(ks[i]) !== key(ks[(i - 1 + m) % m])) { barriers.push({ ...ks[(i - 1 + m) % m], pts: piece.map((p) => toM(t, p)) }); piece = [loop[i]]; }
        }
    }
    return barriers;
}

// The side of the track a world point is on, and its nearest path point (no Physics import: plain search)
function sideOf(t, p) {
    const P = t.path, n = P.length;
    let best = 0, bd = Infinity, bu = 0;
    for (let i = 0; i < n; i++) {
        const a = P[i], b = P[(i + 1) % n], ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey || 1, u = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2));
        const d = Math.hypot(p.x - a.x - u * ex, p.y - a.y - u * ey);
        if (d < bd) { bd = d; best = i; bu = u; }
    }
    const a = P[best], b = P[(best + 1) % n];
    return { i: bu > 0.5 ? (best + 1) % n : best, side: -(b.y - a.y) * (p.x - a.x) + (b.x - a.x) * (p.y - a.y) > 0 ? 'R' : 'L' };
}
export const ruleKindAt = (t, rules) => (p) => { const { i, side } = sideOf(t, p); return { ...rules.kind[side][i], src: 'rule: barrier kind' }; };

export function defaultBuild(t, wallM = null) {
    const sc = t.scale, rules = circuitRules(t);
    if (wallM !== null && wallM !== undefined) { // a street circuit: its walls at the kerb's edge all round (circuits.json barrierM)
        const limR = t.edgeR.map((e) => e + wallM * sc), limL = t.edgeL.map((e) => e + wallM * sc);
        const barriers = outlineBarriers(t, limR, limL).map((loop) => ({ kind: 'concrete', h: 1, fence: 3, pts: loop.map((p) => toM(t, p)), src: 'generated: street walls' }));
        return { id: t.id, asphalt: { tone: 0.6, resurfaced: null, patches: [] }, surfaces: [], kerbs: rules.kerbs, barriers, features: [], sources: [`generated: street walls ${wallM} m past the white line; kerbs by rule`], unconfirmed: ['all'] };
    }
    const surfaces = rules.bands.map((x) => ({ kind: x.kind, poly: bandPoly(t, x.fromM, x.toM, x.side, x.fromEdgeM, x.toEdgeM), src: x.src }));
    const world = (poly) => poly.map(([x, y]) => ({ x: x * sc, y: -y * sc }));
    const limR = t.edgeR.map((e, i) => e + rules.past.R[i] * sc), limL = t.edgeL.map((e, i) => e + rules.past.L[i] * sc);
    const loops = outlineBarriers(t, limR, limL, surfaces.map((x) => world(x.poly)));
    return { id: t.id, asphalt: { tone: 0.6, resurfaced: null, patches: [] }, surfaces, kerbs: rules.kerbs, barriers: barrierPieces(t, loops, ruleKindAt(t, rules)), features: rules.features,
        sources: ['generated: LibreCorsa-style corner rules (run-off by approach speed, kerbs round apexes, barrier kinds by place)'], unconfirmed: ['all'] };
}

// Metres (TUMFTM, y north) → world units (y down the screen), every [x, y] as { x, y }
export function toWorld(b, scale) {
    const pt = ([x, y]) => ({ x: x * scale, y: -y * scale });
    return {
        ...b,
        asphalt: { ...b.asphalt, patches: (b.asphalt?.patches || []).map((p) => ({ ...p, poly: p.poly.map(pt) })) },
        surfaces: b.surfaces.map((s) => ({ ...s, poly: s.poly.map(pt) })),
        barriers: b.barriers.map((w) => ({ ...w, pts: w.pts.map(pt) })),
        features: b.features.map((f) => ({ ...f, ...(f.pts ? { pts: f.pts.map(pt) } : {}), ...(f.at ? { at: pt(f.at) } : {}) })),
    };
}

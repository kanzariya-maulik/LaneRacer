// Deterministic trackside scenery from the circuit's own shape. Pure, shared by game3d.js and the node tests.
import { pathHeights } from './sim/elevation.js';
import { wallIndex, rayToWall } from './sim/walls.js';
import { themeOf } from './themes.js';
const PIT_RUNOFF_M = 2;                 // drive.js: the pit lane's barrier this far outside its edge
const SLOW_MS = 150 / 3.6;              // corners slower than this get gravel, tyre walls, a grandstand
const TEXTS = ['LAN RACE', 'FULL SEND', 'DRS ZONE', 'BOX BOX', 'LIGHTS OUT', 'PUSH PUSH'];

export function seedOf(id) {
    let h = 2166136261;
    for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return h >>> 0;
}

function rng(seed) { // mulberry32
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function heading(path, i) {
    const n = path.length, a = path[(i - 1 + n) % n], b = path[(i + 1) % n];
    return Math.atan2(b.y - a.y, b.x - a.x);
}
const offset = (p, angle, off) => ({ x: p.x - Math.sin(angle) * off, y: p.y + Math.cos(angle) * off });

function distTo(path, x, y, closed = true) {
    let best = Infinity;
    for (let i = 0; i < (closed ? path.length : path.length - 1); i++) {
        const a = path[i], b = path[(i + 1) % path.length];
        const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
        const t = l2 ? Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / l2)) : 0;
        best = Math.min(best, Math.hypot(x - (a.x + t * (b.x - a.x)), y - (a.y + t * (b.y - a.y))));
    }
    return best;
}

// game3d.js: the drawn road follows a smooth curve through the track's points (they're ~10 m apart: corners drawn straight between
// them look faceted): a Catmull-Rom spline sampled every ~2.5 m. Physics keeps the points; at the tightest hairpin the two
// differ by under a metre, inside the run-off the ground is pressed to. up(): any per-point array onto the curve (numbers
// interpolated, flags held across their segment)
export const RENDER_STEP_M = 2.5;
export function smoothPath(path, scale, cum) {
    const n = path.length, K = Math.max(1, Math.round(cum[n] / n / scale / RENDER_STEP_M)), P = (i) => path[((i % n) + n) % n], out = [];
    for (let i = 0; i < n; i++) {
        const a = P(i - 1), b = P(i), c = P(i + 1), d = P(i + 2);
        for (let j = 0; j < K; j++) {
            const s = j / K, s2 = s * s, s3 = s2 * s;
            const f = (u0, u1, u2, u3) => 0.5 * (2 * u1 + (u2 - u0) * s + (2 * u0 - 5 * u1 + 4 * u2 - u3) * s2 + (3 * u1 - u0 - 3 * u2 + u3) * s3);
            out.push({ x: f(a.x, b.x, c.x, d.x), y: f(a.y, b.y, c.y, d.y) });
        }
    }
    const up = (arr) => arr.flatMap((v, i) => Array.from({ length: K }, (_, j) => (typeof v === 'number' ? v + ((arr[(i + 1) % n] - v) * j) / K : v)));
    return { rp: out, up, K };
}

// Offset line E of path (game3d.js offsetPoints) with its loops cut out: a loop = a stretch running backwards against the
// path (folded), between two segments of the line that cross within UNTANGLE_SPAN points; a crossing of two far-apart
// stretches (another leg of the track) is left alone
const FOOTPRINT_STEP_M = 5; // a building's footprint checked every this many metres (the narrowest street is ~8 m)
const UNTANGLE_SPAN = 160; // points: a U-turn's legs (Monaco's Fairmont) only part far enough to cross ~150 m along
export function untangle(path, E) {
    const n = E.length, at = (k) => E[k % n], back = (k) => {
        const a = at(k), b = at(k + 1), p = path[k % n], q = path[(k + 1) % n];
        return (b.x - a.x) * (q.x - p.x) + (b.y - a.y) * (q.y - p.y) < 0;
    };
    for (let i = 0; i < n; i++) {
        if (!back(i + 1)) continue; // only from just before a fold: most points cost one test
        let found = null;
        for (let s = i; s > i - UNTANGLE_SPAN && !found; s--) { // the crossing: a segment before the fold with one after it
            const a = at(s + n), b = at(s + n + 1);
            for (let j = i + 2; j < s + UNTANGLE_SPAN && !found; j++) {
                const c = at(j + n), d = at(j + n + 1), r = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
                if (!r) continue;
                const u = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / r, v = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / r;
                if (u >= 0 && u <= 1 && v >= 0 && v <= 1) found = { s, j, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
            }
        }
        if (!found) continue;
        for (let k = found.s + 1; k <= found.j; k++) E[(k + n) % n] = { x: found.x, y: found.y };
        i = Math.max(i, found.j);
    }
    // what's left steps back without crossing itself (a Z, a few cm, beside a cut): held where the line had got to
    for (let k = 0; k < n; k++) if (back(k)) E[(k + 1) % n] = { ...at(k) };
    return E;
}

// How far from the centreline anything may stand at fraction f along segment i (side +1 right, -1 left): 3 m behind the
// barrier there, interpolated between the segment's ends (at a point between two segments both give the same answer)
export const clearAt = (t, i, side, f = 0) => {
    const B = side > 0 ? t.barrierR : t.barrierL, n = B.length;
    return B[i] + (B[(i + 1) % n] - B[i]) * f + 3 * t.scale;
};

// Spatial index of the centreline, so the ~100,000 nearest-road questions behind the terrain read a handful of segments
// each instead of all ~600: a fine grid (40 m cells: which segments pass through) near the track, and a coarse map
// (200 m: each area's nearest segment and its distance) for the open fields far from it. Built once per track.
const CELL_M = 40, NEAR_RINGS = 6, FAR_CELL_M = 200, FAR_SPREAD = 8, indexes = new WeakMap();
function trackIndex(t) {
    let g = indexes.get(t.path);
    if (g) return g;
    const P = t.path, n = P.length, cell = CELL_M * t.scale, cells = new Map();
    for (let j = 0; j < n; j++) {
        const a = P[j], b = P[(j + 1) % n];
        for (let cx = Math.floor(Math.min(a.x, b.x) / cell); cx <= Math.floor(Math.max(a.x, b.x) / cell); cx++)
            for (let cy = Math.floor(Math.min(a.y, b.y) / cell); cy <= Math.floor(Math.max(a.y, b.y) / cell); cy++) {
                const k = cx * 100003 + cy;
                if (!cells.has(k)) cells.set(k, []);
                cells.get(k).push(j);
            }
    }
    const far = FAR_CELL_M * t.scale, xs = P.map((p) => p.x), ys = P.map((p) => p.y), pad = 3000 * t.scale;
    const fx0 = Math.min(...xs) - pad, fy0 = Math.min(...ys) - pad;
    const fw = Math.ceil((Math.max(...xs) + pad - fx0) / far) + 1, fh = Math.ceil((Math.max(...ys) + pad - fy0) / far) + 1;
    const farNear = new Int32Array(fw * fh), farDist = new Float64Array(fw * fh);
    for (let iy = 0; iy < fh; iy++) for (let ix = 0; ix < fw; ix++) {
        const px = fx0 + ix * far, py = fy0 + iy * far;
        let bd = Infinity, bj = 0;
        for (let j = 0; j < n; j++) { const d = (P[j].x - px) ** 2 + (P[j].y - py) ** 2; if (d < bd) { bd = d; bj = j; } }
        farNear[iy * fw + ix] = bj; farDist[iy * fw + ix] = Math.sqrt(bd);
    }
    g = { cell, cells, n, far, fx0, fy0, fw, fh, farNear, farDist, stamp: new Uint32Array(n), epoch: 0 };
    indexes.set(t.path, g);
    return g;
}

// Nearest centreline point to (x, y) among segments j with accept(j): { d (world units), j, k (0..1 along it) }.
// Near the track: rings of fine cells outwards until nothing unread could be nearer. Far out: the coarse map's
// candidates (the segments around its four surrounding areas' nearest ones). Allocation-free apart from the result.
export function nearestSeg(t, x, y, accept = null) {
    const P = t.path, g = trackIndex(t), { cell, cells, n, stamp } = g, ep = ++g.epoch;
    let bd = Infinity, bj = -1, bk = 0;
    const test = (j) => {
        if (stamp[j] === ep) return;
        stamp[j] = ep;
        if (accept && !accept(j)) return;
        const a = P[j], b = P[(j + 1) % n], ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
        const k = l2 ? Math.max(0, Math.min(1, ((x - a.x) * ex + (y - a.y) * ey) / l2)) : 0, d = Math.hypot(x - a.x - k * ex, y - a.y - k * ey);
        if (d < bd) { bd = d; bj = j; bk = k; }
    };
    const fix = Math.max(0, Math.min(g.fw - 2, Math.floor((x - g.fx0) / g.far))), fiy = Math.max(0, Math.min(g.fh - 2, Math.floor((y - g.fy0) / g.far)));
    const farAway = g.farDist[fiy * g.fw + fix] - 1.5 * g.far > NEAR_RINGS * cell; // no track within reach of the rings
    if (!farAway) {
        const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
        for (let r = 0; r <= NEAR_RINGS; r++) {
            if (bd <= (r - 1) * cell) return { d: bd, j: bj, k: bk }; // everything unread is at least (r - 1) cells away
            for (let ox = -r; ox <= r; ox++) {
                const edge = ox === -r || ox === r;
                for (let oy = -r; oy <= r; oy += edge ? 1 : 2 * r) {
                    const list = cells.get((cx + ox) * 100003 + cy + oy);
                    if (list) for (let q = 0; q < list.length; q++) test(list[q]);
                }
            }
        }
        if (bd <= NEAR_RINGS * cell) return { d: bd, j: bj, k: bk };
    }
    if (accept) return { d: bd, j: bj, k: bk }; // filtered (another stretch of road): only within reach of the rings matters
    for (const k of [fiy * g.fw + fix, fiy * g.fw + fix + 1, (fiy + 1) * g.fw + fix, (fiy + 1) * g.fw + fix + 1])
        for (let s = -FAR_SPREAD; s <= FAR_SPREAD; s++) test((((g.farNear[k] + s) % n) + n) % n);
    return { d: bd, j: bj, k: bk };
}

const SAME_ROAD = 6;  // points (~60 m) either side along the lap count as the same stretch of road
const SAME_ROAD_M = 60, OTHER_ROAD_DETOUR = 3; // run-off: a stretch less than 60 m + 3 x its straight distance on along the lap is this road carrying on
const BANK = 1.5;    // grass bank between two roads at different heights: metres across per metre of height
const FAR_GROUND_M = 300; // beyond this from any road the ground just follows the nearest one
const RUNOFF_REACH_M = 90; // run-off is never further than this past a road's verge (the furthest barriers stand ~60 m out)

// Nearest point of the track to (x, y) on a stretch other than the one around point i, within ~240 m (none: j = -1;
// further away it can't shape the banks here): { d (world units), h (m), j }
function otherRoad(t, x, y, i) {
    const n = t.path.length, best = nearestSeg(t, x, y, (j) => { const g = Math.abs(j - i); return Math.min(g, n - g) > SAME_ROAD; });
    return { ...best, h: best.j >= 0 && t.z ? t.z[best.j] + (t.z[(best.j + 1) % n] - t.z[best.j]) * best.k : 0 };
}

// Is (x, y) on the pit lane's asphalt, or within extra (world units) of it (bounding box first: most points are nowhere
// near)
const pitBoxes = new WeakMap(), PIT_BOX_PAD_M = 3;
export function onPit(t, x, y, extra = 0) {
    const pit = t.pit;
    if (!pit) return false;
    const P = pit.path, r = pit.width / 2 + PIT_BOX_PAD_M * t.scale;
    let box = pitBoxes.get(pit);
    if (!box) {
        const xs = P.map((p) => p.x), ys = P.map((p) => p.y);
        pitBoxes.set(pit, (box = [Math.min(...xs) - r, Math.min(...ys) - r, Math.max(...xs) + r, Math.max(...ys) + r]));
    }
    const [bx0, by0, bx1, by1] = box;
    return x >= bx0 && x <= bx1 && y >= by0 && y <= by1 && distTo(P, x, y, false) < pit.width / 2 + extra;
}

// How far the verge may reach from the centreline at each point on one side (dir 1 / -1), up to the barrier: stops where
// another part of the track is nearer (inside of a hairpin, Suzuka's bridge), so it never lies over other asphalt, at
// the pit lane, and short of a road at another height by room for a grass bank (BANK) so neither road floats over a cliff
const VERGE_FLAT_M = 15;
const PAVED_PROBE_M = 1; // run-off this far past the white line inside the build's asphalt: paved (terrainHeights)
const RUNOFF_SLOPE = 0.1;  // inside the barriers the ground climbs at most this (m per m) away from the white line
const OWN_SEGMENTS = 3;    // a ground point whose nearest centreline segment is further round the lap is another road's
export function vergeReach(t, dir) {
    const P = t.path, edge = dir > 0 ? t.edgeR : t.edgeL, wall = dir > 0 ? t.barrierR : t.barrierL;
    const step = 2 * t.scale, n = P.length;
    const r = P.map((p, i) => {
        // flat out to the barrier, but never more than VERGE_FLAT_M past the white line: deep run-off (LibreCorsa's rule:
        // the road's plane carried on a few metres, then the land as it lies) follows the ground, not a platform cut into a hill
        const half = edge[i], max = Math.min(wall[i], half + VERGE_FLAT_M * t.scale);
        const h = heading(P, i), at = (o) => {
            const q = offset(p, h, dir * o);
            if (nearestSeg(t, q.x, q.y).d < o * 0.95) return false;
            // stops just short of the pit lane: grass never over its asphalt, also halfway to each neighbour (the verge quad
            // spans to them, and a pit lane joining at an angle can pass between two points' rays)
            for (const k of [-1, 1]) {
                const m = P[(i + k + n) % n], hm = heading(P, (i + k + n) % n), qm = offset(m, hm, dir * o);
                if (onPit(t, (q.x + qm.x) / 2, (q.y + qm.y) / 2, 0.5 * t.scale)) return false;
            }
            if (onPit(t, q.x, q.y, 0.5 * t.scale)) return false;
            if (!t.z) return true;
            const other = otherRoad(t, q.x, q.y, i); // both roads stop short, leaving the bank between their verges
            return other.d - o >= BANK * Math.abs(t.z[i] - other.h) * t.scale;
        };
        // the whole width out to o, not just its edge: at a crossing the other road cuts through the middle
        const clear = (o) => { for (let m = half + step / 4; m < o; m += step) if (!at(m)) return false; return at(o); }; // from the edge: a merging pit lane can cover it
        if (clear(max)) return max;
        let lo = half, hi = max;
        for (let k = 0; k < 8; k++) { const m = (lo + hi) / 2; if (clear(m)) lo = m; else hi = m; }
        return lo;
    });
    // Along a bridge's cutting (Suzuka) the lower road's verge ends at the cutting wall: past it the ground stays high (it
    // was lowered behind the wall's ends, leaving it standing free)
    for (const b of t.bridges || []) {
        if (!t.cum || !b.cut || !b.walls) continue;
        const wall = Math.hypot(b.walls[2].pts[0].x - b.cut[0].x, b.walls[2].pts[0].y - b.cut[0].y), total = t.cum[n];
        for (let i = 0; i < n; i++) {
            const d = Math.abs(t.cum[i] - b.lower.s), along = Math.min(d, total - d);
            if (along <= b.under / 2 + 10 * t.scale) r[i] = Math.min(r[i], wall);
        }
    }
    // A quad joins neighbouring points: one short point between long ones would still leave a quad slanting across.
    // Never inside the point's own edge, though (the edges vary point to point: a quad would fold back over the road)
    return r.map((_, i) => Math.max(edge[i], Math.min(r[(i - 2 + n) % n], r[(i - 1 + n) % n], r[i], r[(i + 1) % n], r[(i + 2) % n])));
}

// How far the verge edge's skirt hangs (m) per path point on one side: the grass skirt, or where the ground beside a
// hillside road falls away further (Monaco's Beau Rivage climb above the harbour), a retaining wall down to it; none (0)
// where the verge ends at the pit lane, whose asphalt carries on at the same level.
// ground: (x, y) → m, the ground as drawn (gridSampler); reach: vergeReach(t, dir)
export const SKIRT_M = 3;
export function skirtDepth(t, reach, dir, ground) {
    const P = t.path, n = P.length;
    return P.map((p, i) => {
        if (!t.z) return SKIRT_M;
        const e = offset(p, heading(P, i), dir * reach[i]);
        if (onPit(t, e.x, e.y, 1.5 * t.scale)) return 0;
        // the lowest drawn ground just past the edge: square to this point's heading and to the next segment's (they differ
        // in a hairpin), half a metre to two metres out
        const q = P[(i + 1) % n], seg = Math.atan2(q.y - p.y, q.x - p.x);
        let low = Infinity;
        for (const h of [heading(P, i), seg]) for (const out of [0.5, 1, 2]) {
            const e = offset(p, h, dir * (reach[i] + out * t.scale));
            low = Math.min(low, ground(e.x, e.y));
        }
        return Math.max(SKIRT_M, t.z[i] - low + 0.5);
    });
}

// Height (m) at (x, y) of a terrainHeights grid as three.js draws it: the triangle there (cell corners a (0,0) b (0,1)
// c (1,1) d (1,0), split along b-d)
// segs: cells a side, or [across x, across y] for a grid that isn't square
export function gridSampler(H, x0, y0, w, h, segs) {
    const [sx, sy] = [].concat(segs, segs), N = sx + 1, cw = w / sx, ch = h / sy;
    return (x, y) => {
        const u = Math.max(0, Math.min(sx - 1e-6, (x - x0) / cw)), v = Math.max(0, Math.min(sy - 1e-6, (y - y0) / ch));
        const ix = Math.floor(u), iy = Math.floor(v), fu = u - ix, fv = v - iy;
        const A = H[iy * N + ix], B = H[(iy + 1) * N + ix], C = H[(iy + 1) * N + ix + 1], D = H[iy * N + ix + 1];
        return fu + fv <= 1 ? A * (1 - fu - fv) + D * fu + B * fv : C * (fu + fv - 1) + B * (1 - fu) + D * (1 - fv);
    };
}

// Ground height (m) at (x, y): a road's own height out to its verge edge, then a straight grass bank across to the next
// road's verge edge (two roads at different heights: no cliff, no floating road). reach: { 1: vergeReach(t, 1),
// [-1]: vergeReach(t, -1) }
// Which side of the road (x, y) is on at point j, in vergeReach's dir convention
function sideOf(P, j, x, y) {
    const h = heading(P, j);
    return -Math.sin(h) * (x - P[j].x) + Math.cos(h) * (y - P[j].y) > 0 ? 1 : -1;
}

// On the asphalt, its kerb or its verge (all drawn at road height)? Past them the drawn ground is the terrain grid, which
// can bank down to a lower road (game3d.js puts a car's wheel there on the terrain, not in the air at road height). The
// kerb counts even where the verge stops at the line (a chicane's other leg near): there a wheel on it took the terrain's
// height and the car sank into the kerb or rode up over it
export function onVerge(t, reach, x, y) {
    if (!t.z) return true;
    const { d, j, k } = nearestSeg(t, x, y), side = sideOf(t.path, j, x, y), r = reach[side], n = t.path.length, m = (j + 1) % n;
    const lerp = (A) => A[j] + (A[m] - A[j]) * k, edge = side > 0 ? t.edgeR : t.edgeL;
    return d <= Math.max(lerp(r), lerp(edge) + kerbWidth(t, side > 0 ? 'R' : 'L', j, k));
}
// The kerb's width where it's drawn (trackMesh.js: full width from fromM to toM, by metres past the start line)
function kerbWidth(t, side, j, k) {
    const kerbs = t.build?.kerbs;
    if (!kerbs || !t.cum) return 0;
    const n = t.path.length, total = t.cum[n], at = t.cum[j] + ((j + 1 < n ? t.cum[j + 1] : total) - t.cum[j]) * k;
    const lap = ((((at - (t.startS || 0)) % total) + total) % total) / t.scale;
    const q = kerbs.find((b) => b.side === side && (b.fromM <= b.toM ? lap >= b.fromM && lap < b.toM : lap >= b.fromM || lap < b.toM));
    return q ? q.w * t.scale : 0;
}

export function terrainGround(t, reach) {
    const P = t.path, n = P.length;
    const lerp = (a, j, k) => a[j] + (a[(j + 1) % n] - a[j]) * k;
    const side = (j, x, y) => sideOf(P, j, x, y);
    // is a barrier between (x, y) and the centreline at segment j (fraction k)?
    const index = t.walls?.length ? wallIndex(t.walls, t.scale) : null;
    const walled = index && ((x, y, j, k) => {
        const a = P[j], b = P[(j + 1) % n], px = a.x + (b.x - a.x) * k - x, py = a.y + (b.y - a.y) * k - y, d = Math.hypot(px, py);
        return d > 1e-6 && rayToWall(index, x, y, px / d, py / d, d) < d;
    });
    return (x, y) => {
        if (!t.z) return 0;
        const { d: d1, j: j1, k: k1 } = nearestSeg(t, x, y);
        const h1 = lerp(t.z, j1, k1), e1 = Math.max(0, d1 - lerp(reach[side(j1, x, y)], j1, k1));
        if (e1 === 0) return h1; // on this road's verge
        if (d1 > FAR_GROUND_M * t.scale) return h1; // far out in the fields: banks and cuttings only matter near the roads
        const o = otherRoad(t, x, y, j1);
        if (o.j < 0) return h1;
        const e2 = Math.max(0, o.d - lerp(reach[side(o.j, x, y)], o.j, o.k));
        // Two roads at different heights: the ground stays at the higher one and the lower one runs in a cutting, its
        // grass bank rising BANK across per metre up from its verge edge; beside a bridge the cutting has vertical walls
        // (game3d.js buildBridge) instead, so the bank is 0 wide there
        const [hi, lo, eLo, jLo] = h1 >= o.h ? [h1, o.h, e2, o.j] : [o.h, h1, e1, j1];
        // Run-off: a barrier between here and the higher road, none between here and the lower one, a car on the lower
        // road can reach here: the ground stays at its level and the bank rises behind the barrier (a bank inside the
        // run-off was a ramp: a car leaving the road at speed took off from it over the barrier)
        if (walled && eLo < RUNOFF_REACH_M * t.scale && !walled(x, y, j1, k1)) {
            // in front of the barrier: no bank up to the same road further along a climb (Spa's Raidillon is 8 m higher 70 m
            // on: it counted as another road above, the ground beside rose to it, a ramp in the run-off), nor up to a road
            // behind a barrier. Behind the barriers the hills stay (Interlagos's main straight above the infield)
            const P = t.path, total = t.cum?.[n], d = Math.abs((t.cum?.[o.j] ?? 0) - (t.cum?.[j1] ?? 0));
            const sameRoad = !!t.cum && Math.min(d, total - d) <= OTHER_ROAD_DETOUR * Math.hypot(P[o.j].x - x, P[o.j].y - y) + SAME_ROAD_M * t.scale;
            const [jh, kh] = h1 >= o.h ? [j1, k1] : [o.j, o.k];
            if (h1 < o.h && (sameRoad || walled(x, y, jh, kh))) return h1;
        }
        const near = (t.bridges || []).some((b) => (b.lower.i === jLo || Math.abs(b.lower.i - jLo) <= 6) && Math.hypot(x - b.x, y - b.y) < b.under / 2);
        const bank = near ? 0 : BANK * (hi - lo) * t.scale;
        return eLo >= bank ? hi : lo + ((hi - lo) * eLo) / bank;
    };
}

// How far from the centreline the ground is held at road level, per side and point: the run-off out to the verge edge
// (normally the barrier) and a metre past it, so no grass rises through the run-off or over the barrier's foot.
// reach: { 1: vergeReach(t, 1), [-1]: vergeReach(t, -1) }
export const carveReach = (t, reach) => ({ 1: reach[1].map((r) => r + t.scale), [-1]: reach[-1].map((r) => r + t.scale) });

// Terrain height grid (m) over a rectangle, (segs + 1)² vertices, row-major from (x0, y0): ground(x, y) minus `sink`
// (ground: the nearest road's height, so it sits just under each road's verge and two roads at different heights get a
// bank between them), then pressed down under every road out to `reach` from the centreline (a number, or carveReach's
// per side and point) and under the pit lane and its run-off, so no triangle of it covers a road (the lower one at a
// bridge included), the run-off or the pit lane
export function terrainHeights(t, x0, y0, w, h, segs, ground, sink, reach, drawn = []) {
    const [sx, sy] = [].concat(segs, segs), N = sx + 1, H = new Float64Array(N * (sy + 1)), cw = w / sx, ch = h / sy, P = t.path, n = P.length;
    for (let iy = 0; iy <= sy; iy++) for (let ix = 0; ix < N; ix++) H[iy * N + ix] = ground(x0 + ix * cw, y0 + iy * ch) - sink;
    if (!t.z) return H;
    // Road points every 2 m over the asphalt and kerbs: the triangle under each (three.js PlaneGeometry: cell corners
    // a (0,0), b (0,1), c (1,1), d (1,0), split along b-d) must stay `sink` below it. Where it doesn't, lower that
    // triangle's corners by their share of the excess (least change), so corners away from the road barely move: a
    // whole-cell minimum would drag down the ground beside a neighbouring road at another height
    const step = 2 * t.scale, pts = [];
    const press = (x, y, target) => {
        const u = (x - x0) / cw, v = (y - y0) / ch, ix = Math.floor(u), iy = Math.floor(v);
        if (ix < 0 || iy < 0 || ix >= sx || iy >= sy) return;
        const fu = u - ix, fv = v - iy, A = iy * N + ix, B = (iy + 1) * N + ix, Cc = (iy + 1) * N + ix + 1, D = iy * N + ix + 1;
        const tri = fu + fv <= 1 ? [[A, 1 - fu - fv], [D, fu], [B, fv]] : [[Cc, fu + fv - 1], [B, 1 - fu], [D, 1 - fv]];
        pts.push({ tri, target });
    };
    const out = (dir, i) => (typeof reach === 'number' ? reach : Math.min(reach[dir][i], reach[dir][(i + 1) % n]));
    // Sideways the way game3d draws the verge (offsetPoints): each point's own normal, blended along the segment, so the
    // outside of a bend has no wedge left unpressed between one segment and the next
    const norm = P.map((_, i) => { const h = heading(P, i); return [-Math.sin(h), Math.cos(h)]; });
    for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, a = P[i], b = P[j], len = Math.hypot(b.x - a.x, b.y - a.y) || 1, [ax, ay] = norm[i], [bx, by] = norm[j];
        const lo = -out(-1, i), hi = out(1, i);
        for (let s = 0; s <= len; s += step) for (let l = lo; l <= hi + step / 2; l += step) {
            const f = s / len, ll = Math.min(l, hi);
            press(a.x + ax * ll + (b.x + bx * ll - a.x - ax * ll) * f, a.y + ay * ll + (b.y + by * ll - a.y - ay * ll) * f, t.z[i] + (t.z[j] - t.z[i]) * f - sink);
        }
    }
    // The pit lane (at the height of the road beside it, as game3d draws it) and its run-off out to its barrier
    if (t.pit) {
        const Q = t.pit.path, wide = t.pit.width / 2 + PIT_RUNOFF_M * t.scale, Z = pathHeights(t, Q);
        for (let i = 0; i + 1 < Q.length; i++) {
            const a = Q[i], b = Q[i + 1], len = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
            const ha = Z[i], hb = Z[i + 1];
            for (let s = 0; s <= len; s += step) for (let l = -wide; l <= wide + step / 2; l += step) {
                const f = s / len, ll = Math.min(l, wide);
                press(a.x + (b.x - a.x) * f + nx * ll, a.y + (b.y - a.y) * f + ny * ll, ha + (hb - ha) * f - sink);
            }
        }
    }
    // Inside the barriers the ground never climbs faster than a run-off does (RUNOFF_SLOPE away from the white line; paved
    // run-off, an escape road, not at all): the bank up to a road at another height, a bridge's embankment or the land
    // behind stands past the barrier. Inside it a car running wide drove up a bank and was thrown, or landed on the other
    // road (Monaco's chicane escape road, 31 m under Beau Rivage, rose 4 m before its wall; Suzuka's crossover 4.7 m).
    // Lowers only, and stops where another stretch of the lap is nearer (never under an upper road: it's the one driven on)
    const paved = (t.build?.surfaces || []).filter((x) => x.kind === 'asphalt').map((x) => ({ Q: x.poly, box: boxOf(x.poly) }));
    const onPaved = (x, y) => paved.some(({ Q, box }) => x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY && insidePoly(Q, x, y));
    const near = (j, i) => { const d = Math.abs(j - i); return Math.min(d, n - d) <= OWN_SEGMENTS; };
    if (t.barrierR) for (let i = 0; i < n; i++) for (const [dir, E, W] of [[1, t.edgeR, t.barrierR], [-1, t.edgeL, t.barrierL]]) {
        const [nx, ny] = norm[i], p = P[i], probe = E[i] + PAVED_PROBE_M * t.scale;
        const slope = onPaved(p.x + dir * nx * probe, p.y + dir * ny * probe) ? 0 : RUNOFF_SLOPE;
        for (let l = E[i]; ; l = Math.min(l + step, W[i])) {
            const x = p.x + dir * nx * l, y = p.y + dir * ny * l;
            if (!near(nearestSeg(t, x, y).j, i)) break;
            press(x, y, t.z[i] + (slope * (l - E[i])) / t.scale - sink);
            if (l >= W[i]) break;
        }
    }
    // drawn: points (world units, height in metres) on the surfaces as drawn (sim/ground.js: the smoothed road ribbon and
    // kerbs, which wander off the raw centreline's offsets in a tight bend), kept `sink` under too
    for (const q of drawn) press(q.x, q.y, q.h - sink);
    // Only the corners standing above the target come down, each by the same share of its own height over it (share =
    // excess / their weighted height over it, at most 1): the point lands on the target and no corner goes under it. A
    // triangle reaching from the verge to a bank behind it lowers the bank corner, not the verge (lowering all three by
    // weight dug a trough up to a metre deep beside the road, the wheels dropping into it off the edge)
    for (let pass = 0; pass < 8; pass++) {
        let worst = 0;
        for (const p of pts) {
            let excess = -p.target, over = 0;
            for (const [k, w] of p.tri) { excess += w * H[k]; over += w * Math.max(0, H[k] - p.target); }
            if (excess <= 0 || over <= 0) continue;
            worst = Math.max(worst, excess);
            const share = Math.min(1, excess / over);
            for (const [k] of p.tri) H[k] -= Math.max(0, H[k] - p.target) * share;
        }
        if (worst < 0.01) break;
    }
    return H;
}

// Mean spacing of the centreline's points (Monaco's are 5 m apart, the rest ~10 m): counts per point scale by it
const meanStep = (t) => (t.cum ? t.cum[t.path.length] / t.path.length : 10 * t.scale);

const boxOf = (Q) => ({ minX: Math.min(...Q.map((q) => q.x)), maxX: Math.max(...Q.map((q) => q.x)), minY: Math.min(...Q.map((q) => q.y)), maxY: Math.max(...Q.map((q) => q.y)) });
function insidePoly(Q, x, y) { // even-odd
    let c = false;
    for (let i = 0, j = Q.length - 1; i < Q.length; j = i++) if ((Q[j].y > y) !== (Q[i].y > y) && x < Q[j].x + ((y - Q[j].y) * (Q[i].x - Q[j].x)) / (Q[i].y - Q[j].y)) c = !c;
    return c;
}

export function placeScenery(t, density, seed, theme = themeOf(t.id)) {
    const P = t.path, n = P.length, sc = t.scale, rand = rng(seed);
    // behind the barrier beside it, with a little margin over the tested clearance, and never on run-off, a car park or a
    // service road (the build's gravel, asphalt and painted areas)
    const runoff = (t.build?.surfaces || []).filter((x) => ['gravel', 'asphalt', 'paint'].includes(x.kind)).map((x) => ({ P: x.poly, box: boxOf(x.poly) }));
    const onRunoff = (x, y) => runoff.some(({ P: Q, box }) => x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY && insidePoly(Q, x, y));
    const ok = (x, y) => {
        const { d, j, k } = nearestSeg(t, x, y);
        return d > clearAt(t, j, sideOf(P, j, x, y), k) + 0.5 * sc && !(t.pit && distTo(t.pit.path, x, y, false) <= t.pit.width / 2 + 7 * sc) && !onRunoff(x, y);
    };
    // out from point i before anything fits: past the barrier wherever it stands furthest out round there (it can step out
    // between two points: an escape road)
    const clear = (i, side) => Math.max(clearAt(t, (i - 1 + n) % n, side), clearAt(t, i, side), clearAt(t, (i + 1) % n, side)) + 0.5 * sc;

    // Slow corners: runs of points under SLOW_MS, extended to the exit; side = outside of the turn
    const slowCorners = [];
    for (let i = 0; i < n; i++) {
        if (t.safeSpeed[i] >= SLOW_MS || (t.safeSpeed[(i - 1 + n) % n] < SLOW_MS && i > 0)) continue;
        let j = i;
        while (j - i < n && t.safeSpeed[(j + 1) % n] < SLOW_MS) j++;
        const mid = (i + j) >> 1;
        let d = heading(P, (mid + 1) % n) - heading(P, mid);
        d = Math.atan2(Math.sin(d), Math.cos(d));
        slowCorners.push({ from: (i - 3 + n) % n, to: (j + 5) % n, side: d > 0 ? -1 : 1, apex: mid % n });
    }

    // Grandstands: main straight opposite the pits, plus the outside of the 3 slowest corners
    const grandstands = [];
    const stand = (i, side, back) => {
        const h = heading(P, i);
        for (let extra = 0; extra < 60 * sc; extra += 10 * sc) {
            const q = offset(P[i], h, side * (back + extra));
            const c = Math.cos(h), s = Math.sin(h);
            const fits = [-30, -15, 0, 15, 30].every((a) => [-6, 6].every((d) =>
                ok(q.x + (c * a - s * d) * sc, q.y + (s * a + c * d) * sc)));
            if (fits) return grandstands.push({ x: q.x, y: q.y, angle: h, len: 60 * sc });
        }
    };
    const startIdx = t.cum ? t.cum.findIndex((c) => c >= (t.startS || 0)) : 0;
    const si = Math.max(0, startIdx), ss = t.pit ? t.pit.trackSide : 1;
    stand(si, ss, clear(si, ss) + 8 * sc);
    [...slowCorners].sort((a, b) => t.safeSpeed[a.apex % n] - t.safeSpeed[b.apex % n]).slice(0, 3)
        .forEach((c) => stand(c.apex % n, c.side, clear(c.apex % n, c.side) + 10 * sc));

    // Trees: beyond the barrier, denser further out; kinds and count from the circuit's theme
    const trees = [], kinds = Object.entries(theme.trees);
    const kindAt = (r) => { for (const [k, share] of kinds) if ((r -= share) <= 0) return k; return kinds[0][0]; };
    const want = Math.round(n * 0.6 * density * theme.density * (10 * sc / meanStep(t)));
    for (let k = 0; k < want * 3 && trees.length < want; k++) {
        const i = Math.floor(rand() * n), side = rand() < 0.5 ? -1 : 1;
        const q = offset(P[i], heading(P, i), side * (clear(i, side) + (15 + 105 * Math.sqrt(rand())) * sc));
        if (ok(q.x, q.y)) trees.push({ x: q.x, y: q.y, size: rand() < 0.7 ? 1 : 2, kind: kindAt(rand()) });
    }

    // Buildings: a box footprint (w × d m, along × across) clear of the track and the pit lane
    const buildings = [];
    // the whole footprint, not its corners alone: a 30 m block's corners can all stand clear of a 10 m street through its middle
    const span = (L) => { const k = Math.ceil(L / FOOTPRINT_STEP_M); return Array.from({ length: k + 1 }, (_, j) => -L / 2 + (j * L) / k); };
    const fits = (q, h, w, d) => { const c = Math.cos(h), s = Math.sin(h); return span(w).every((a) => span(d).every((e) => ok(q.x + (c * a - s * e) * sc, q.y + (s * a + c * e) * sc))); };
    const block = (i, side, out, w, d, hgt) => {
        const h = heading(P, i), q = offset(P[i], h, side * out);
        if (fits(q, h, w, d)) buildings.push({ x: q.x, y: q.y, angle: h, w, d, h: hgt, tone: rand() });
    };
    if (theme.city === 2) { // streets lined with buildings, right behind the barriers (Monaco)
        for (let i = 0; i < n; i += 2) for (const side of [-1, 1]) for (const row of [0, 1, 2]) {
            const w = 14 + rand() * 16, d = 12 + rand() * 10;
            block(i, side, clear(i, side) + (6 + d / 2 + row * 26 + rand() * 6) * sc, w, d, 12 + rand() * (row ? 40 : 22));
        }
    } else if (theme.city === 1) { // a skyline past the trees
        const want2 = Math.round(80 * density);
        for (let k = 0; k < want2 * 4 && buildings.length < want2; k++) {
            const i = Math.floor(rand() * n), side = rand() < 0.5 ? -1 : 1;
            block(i, side, clear(i, side) + (260 + rand() * 700) * sc, 20 + rand() * 30, 20 + rand() * 25, 15 + rand() * rand() * 90);
        }
    }

    // Marshal posts behind the barrier every ~300 m, alternating sides
    const posts = [];
    for (let s = 150 * sc, k = 0; t.cum && s < t.cum[n]; s += 300 * sc, k++) {
        const i = Math.max(0, t.cum.findIndex((c) => c >= s)) % n, side = k % 2 ? 1 : -1, h = heading(P, i), q = offset(P[i], h, side * (clear(i, side) + 1 * sc));
        if (ok(q.x, q.y)) posts.push({ x: q.x, y: q.y, angle: h });
    }

    // Floodlight towers (drawn at night) behind the barrier every ~60 m, alternating sides, as round Sakhir
    const floodlights = [];
    for (let s = 30 * sc, k = 0; t.cum && s < t.cum[n]; s += 60 * sc, k++) {
        if (t.tunnels?.some(([a, b]) => s >= a && s <= b)) continue; // Monaco's tunnel has its own lamps
        const i = Math.max(0, t.cum.findIndex((c) => c >= s)) % n, side = k % 2 ? 1 : -1, h = heading(P, i);
        for (const out of [3, 8, 14]) { // just behind the barrier, or a little further back where that's taken
            const q = offset(P[i], h, side * (clear(i, side) + out * sc));
            if (ok(q.x, q.y)) { floodlights.push({ x: q.x, y: q.y, angle: h, side }); break; }
        }
    }

    // 300 / 200 / 100 m boards before the slow corners, on the outside
    const boards = [];
    if (t.cum) for (const c of slowCorners) {
        const entry = t.cum[c.from];
        for (const m of [300, 200, 100]) {
            const s = (((entry - m * sc) % t.cum[n]) + t.cum[n]) % t.cum[n], i = Math.max(0, t.cum.findIndex((x) => x >= s)) % n;
            if (t.safeSpeed[i] < 90) continue; // only on the straight before it
            const h = heading(P, i), q = offset(P[i], h, c.side * (clear(i, c.side) + 0.5 * sc));
            if (ok(q.x, q.y)) boards.push({ x: q.x, y: q.y, angle: h, side: c.side, text: String(m) });
        }
    }

    // The circuit's landmark (Suzuka's Ferris wheel, COTA's tower): behind the main straight on the far side from the pits
    let landmark = null;
    if (theme.landmark) {
        const i = Math.max(0, startIdx), side = t.pit ? -t.pit.trackSide : 1, h = heading(P, i);
        for (let out = 120; out < 600 && !landmark; out += 20) {
            const q = offset(P[i], h, side * (clear(i, side) + out * sc));
            if (fits(q, h, 70, 70)) landmark = { x: q.x, y: q.y, angle: h, kind: theme.landmark };
        }
    }

    // Billboards along flat-out straights, facing the track
    const billboards = [];
    const every = Math.max(10, Math.round(15 / density)); // path points (~10 m each)
    for (let i = 0, k = 0; i < n; i += every, k++) {
        if (t.safeSpeed[i] < 100) continue;
        const side = k % 2 ? 1 : -1, h = heading(P, i);
        const q = offset(P[i], h, side * (clear(i, side) + 1 * sc));
        if (ok(q.x, q.y)) billboards.push({ x: q.x, y: q.y, angle: h, side, text: TEXTS[k % TEXTS.length] });
    }

    return { grandstands, trees, billboards, slowCorners, buildings, posts, floodlights, boards, landmark };
}

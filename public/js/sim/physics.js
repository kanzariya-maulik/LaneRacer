// Collision box: front wing tip +3.11 m to rear wing −2.52 m, wheel to wheel ±1.0 m (the 2023 grid's median, kept so the
// racing is unchanged). The 2026 car drawn sits inside it: +2.89 m to −2.43 m, ±0.94 m (public/models/car26.glb).
// The box's middle sits ahead of the car's origin (between the axles), so it is offset forward.
// Every car is drawn and collides at CAR_SCALE of its real size: real-size cars looked too big beside the track and its
// surroundings (game3d.js scales the models, wheels, drivers and cameras by the same factor)
const CAR_SCALE = 0.8;
const CAR_HALF_LENGTH_M = 2.815 * CAR_SCALE;
const CAR_CENTER_OFFSET_M = 0.295 * CAR_SCALE;
const CAR_HALF_WIDTH_M = 1.0 * CAR_SCALE;
import { C } from './carphysics.js';
const RESTITUTION = 0.3;
const HINT_SPAN = 10; // segments (~100 m) either side of a car's last road point
const HINT_FAR = 180;  // world units (3 pit-lane widths of 10 m at scale 6): a windowed answer farther off than this is a stale hint

class Physics {
    // ponytail: linear scan over all segments; add a grid/spatial index if 20-car ticks get slow
    static getDistanceFromTrack(x, y, track) {
        // Find distance to the closest track segment
        let minDistance = Infinity;
        
        // Track.path is an array of points creating a loop
        const path = track.path;
        
        for (let i = 0; i < path.length; i++) {
            const p1 = path[i];
            const p2 = path[(i + 1) % path.length];
            
            // Distance from point to line segment
            const dist = this.distToSegmentSquared({x, y}, p1, p2);
            if (dist < minDistance) {
                minDistance = dist;
            }
        }
        
        return Math.sqrt(minDistance);
    }

    static distToSegmentSquared(p, v, w) {
        const l2 = this.distSquared(v, w);
        if (l2 === 0) return this.distSquared(p, v);
        let t = ((p.x - v.x) * (w.x - v.x) + (p.y - v.y) * (w.y - v.y)) / l2;
        t = Math.max(0, Math.min(1, t));
        return this.distSquared(p, { x: v.x + t * (w.x - v.x), y: v.y + t * (w.y - v.y) });
    }

    static distSquared(v, w) {
        return (v.x - w.x)*(v.x - w.x) + (v.y - w.y)*(v.y - w.y);
    }

    // Nearest point on a polyline; closed = the last point joins back to the first
    static nearestOnPath(x, y, path, closed = true) {
        const n = closed ? path.length : path.length - 1;
        let best = { d2: Infinity, px: x, py: y, i: 0, t: 0 };
        for (let i = 0; i < n; i++) {
            const v = path[i], w = path[(i + 1) % path.length];
            const l2 = this.distSquared(v, w);
            let t = l2 ? ((x - v.x) * (w.x - v.x) + (y - v.y) * (w.y - v.y)) / l2 : 0;
            t = Math.max(0, Math.min(1, t));
            const px = v.x + t * (w.x - v.x), py = v.y + t * (w.y - v.y);
            const d2 = (x - px) ** 2 + (y - py) ** 2;
            if (d2 < best.d2) best = { d2, px, py, i, t };
        }
        return { dist: Math.sqrt(best.d2), px: best.px, py: best.py, i: best.i, t: best.t };
    }

    // hint: the segment this car was on last tick; then only the ~200 m around it is searched (a car moves ~1.5 m a tick),
    // with the full search as the fallback when it's not there (a reset, a teleport)
    static nearestOnTrack(x, y, track, hint) {
        const P = track.path, n = P.length;
        if (hint === undefined || hint === null || n < 2 * HINT_SPAN) return this.nearestOnPath(x, y, P);
        let bd2 = Infinity, bi = 0, bt = 0, bx = x, by = y;
        for (let k = -HINT_SPAN; k <= HINT_SPAN; k++) {
            const i = (((hint + k) % n) + n) % n, v = P[i], w = P[(i + 1) % n], ex = w.x - v.x, ey = w.y - v.y, l2 = ex * ex + ey * ey;
            const t = l2 ? Math.max(0, Math.min(1, ((x - v.x) * ex + (y - v.y) * ey) / l2)) : 0, px = v.x + t * ex, py = v.y + t * ey;
            const d2 = (x - px) ** 2 + (y - py) ** 2;
            if (d2 < bd2) { bd2 = d2; bi = i; bt = t; bx = px; by = py; }
        }
        if (Math.sqrt(bd2) > track.width * 3) return this.nearestOnPath(x, y, P);
        return { dist: Math.sqrt(bd2), px: bx, py: by, i: bi, t: bt };
    }

    // Nearest point on an open polyline, searching ±HINT_SPAN segments around the last one; full search as the fallback
    static nearestOnPathHint(x, y, path, hint, closed = false) {
        const m = closed ? path.length : path.length - 1;
        if (hint === undefined || hint === null || m < 2 * HINT_SPAN) return this.nearestOnPath(x, y, path, closed);
        let bd2 = Infinity, bi = 0, bt = 0, bx = x, by = y;
        for (let k = Math.max(0, hint - HINT_SPAN); k <= Math.min(m - 1, hint + HINT_SPAN); k++) {
            const v = path[k], w = path[(k + 1) % path.length], ex = w.x - v.x, ey = w.y - v.y, l2 = ex * ex + ey * ey;
            const t = l2 ? Math.max(0, Math.min(1, ((x - v.x) * ex + (y - v.y) * ey) / l2)) : 0, px = v.x + t * ex, py = v.y + t * ey;
            const d2 = (x - px) ** 2 + (y - py) ** 2;
            if (d2 < bd2) { bd2 = d2; bi = k; bt = t; bx = px; by = py; }
        }
        if (bi === Math.max(0, hint - HINT_SPAN) || bi === Math.min(m - 1, hint + HINT_SPAN)) return this.nearestOnPath(x, y, path, closed); // at the window's edge: may be outside it
        if (bd2 > HINT_FAR * HINT_FAR) return this.nearestOnPath(x, y, path, closed); // far off the window: a reset or teleport
        return { dist: Math.sqrt(bd2), px: bx, py: by, i: bi, t: bt };
    }

    // First wall segment the move a→b crosses; n points back to a's side
    static crossWall(ax, ay, bx, by, wall) {
        for (let i = 0; i + 1 < wall.length; i++) {
            const p = wall[i], q = wall[i + 1];
            const ex = q.x - p.x, ey = q.y - p.y;
            const sa = ex * (ay - p.y) - ey * (ax - p.x);
            const sb = ex * (by - p.y) - ey * (bx - p.x);
            if (sa === 0 || sa * sb > 0) continue;
            const fx = bx - ax, fy = by - ay;
            if ((fx * (p.y - ay) - fy * (p.x - ax)) * (fx * (q.y - ay) - fy * (q.x - ax)) > 0) continue;
            const k = (sa > 0 ? 1 : -1) / (Math.hypot(ex, ey) || 1);
            return { nx: -ey * k, ny: ex * k };
        }
        return null;
    }

    // Barrier response: n points from the barrier back toward the car. Speed loss scales with how square-on the hit is:
    // head-on keeps WALL_KEEP, a graze keeps almost all
    static bounce(p, nx, ny) {
        const vn = -(p.vx * nx + p.vy * ny); // speed into the barrier
        const v = Math.hypot(p.vx, p.vy);
        if (vn > 0) { p.vx += vn * nx; p.vy += vn * ny; }
        const impact = v > 0 ? Math.max(0, vn) / v : 0;
        const keep = 1 - (1 - C.WALL_KEEP) * impact;
        p.vx *= keep;
        p.vy *= keep;
        p.speed = p.vx * Math.cos(p.angle) + p.vy * Math.sin(p.angle);
    }

    // How far the car's box reaches from its origin along unit normal n (rectangle support distance, box offset forward)
    static carReach(car, nx, ny, scale) {
        const fx = Math.cos(car.angle), fy = Math.sin(car.angle), along = fx * nx + fy * ny;
        return scale * (CAR_HALF_LENGTH_M * Math.abs(along) + CAR_HALF_WIDTH_M * Math.abs(-fy * nx + fx * ny) + CAR_CENTER_OFFSET_M * along);
    }

    // Car rectangle against segment i of a wall polyline: how deep it pokes through and the way out (n from wall to car),
    // or null. Past either end of the segment the neighbouring segment answers: only the polyline's own two ends act as
    // points (a joint judged from both sides pushed the car out diagonally, 35° off square on a graze)
    // joinedStart / joinedEnd: the polyline carries on in another one there (a barrier split where its kind changes)
    // next: past a joined end, the point just after the joint on the barrier carrying on (walls.js), or null
    static segOverlap(car, wall, i, scale, joinedStart = false, joinedEnd = false, next = null) {
        const a = wall[i], b = wall[i + 1], ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
        if (!l2) return null;
        const raw = ((car.x - a.x) * ex + (car.y - a.y) * ey) / l2;
        if (raw < 0 && (i > 0 || joinedStart)) return null;
        if (raw > 1 && (i + 2 < wall.length || joinedEnd)) { // past the joint with the next segment: its own unless the car is
            const c = i + 2 < wall.length ? wall[i + 2] : next; // before that one too (the corner's outside: neither covered it)
            if (!c) return null;
            const fx = c.x - b.x, fy = c.y - b.y;
            if ((car.x - b.x) * fx + (car.y - b.y) * fy >= 0) return null;
        }
        const t = Math.max(0, Math.min(1, raw));
        const dx = car.x - (a.x + t * ex), dy = car.y - (a.y + t * ey), d = Math.hypot(dx, dy);
        if (d < 1e-9) return null;
        const nx = dx / d, ny = dy / d, depth = this.carReach(car, -nx, -ny, scale) - d; // box reach toward the wall
        return depth > 0 ? { nx, ny, depth } : null;
    }

    // Car rectangle against a wall polyline: deepest poke-through and the way out (n from wall to car)
    static wallOverlap(car, wall, scale) {
        let best = null;
        for (let i = 0; i + 1 < wall.length; i++) {
            const o = this.segOverlap(car, wall, i, scale);
            if (o && (!best || o.depth > best.depth)) best = o;
        }
        return best;
    }

    // Separating-axis test for two oriented car rectangles; normal points from b to a
    static carOverlap(a, b, scale) {
        const hl = CAR_HALF_LENGTH_M * scale, hw = CAR_HALF_WIDTH_M * scale, off = CAR_CENTER_OFFSET_M * scale;
        const dx = a.x + Math.cos(a.angle) * off - (b.x + Math.cos(b.angle) * off);
        const dy = a.y + Math.sin(a.angle) * off - (b.y + Math.sin(b.angle) * off); // between box centres
        const reach = 2 * Math.hypot(hl, hw); // ~6 m: further apart can't touch
        if (dx * dx + dy * dy > reach * reach) return null;
        const radius = (c, n) => {
            const fx = Math.cos(c.angle), fy = Math.sin(c.angle);
            return hl * Math.abs(fx * n.x + fy * n.y) + hw * Math.abs(-fy * n.x + fx * n.y);
        };
        let best = null;
        for (const c of [a, b]) {
            const fx = Math.cos(c.angle), fy = Math.sin(c.angle);
            for (const n of [{ x: fx, y: fy }, { x: -fy, y: fx }]) {
                const dist = dx * n.x + dy * n.y;
                const depth = radius(a, n) + radius(b, n) - Math.abs(dist);
                if (depth <= 0) return null;
                if (!best || depth < best.depth) {
                    const s = dist < 0 ? -1 : 1;
                    best = { nx: n.x * s, ny: n.y * s, depth };
                }
            }
        }
        return best;
    }

    static resolveCarCollision(a, b, scale) {
        const hit = this.carOverlap(a, b, scale);
        if (!hit) return false;
        const { nx, ny, depth } = hit;
        a.x += (nx * depth) / 2; a.y += (ny * depth) / 2;
        b.x -= (nx * depth) / 2; b.y -= (ny * depth) / 2;
        const vRel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
        if (vRel < 0) { // closing: equal masses swap part of their speed along the normal
            const j = (-(1 + RESTITUTION) * vRel) / 2;
            a.vx += j * nx; a.vy += j * ny;
            b.vx -= j * nx; b.vy -= j * ny;
        }
        for (const c of [a, b]) c.speed = c.vx * Math.cos(c.angle) + c.vy * Math.sin(c.angle); // read before the next step
        return true;
    }
}

Physics.CAR_SCALE = CAR_SCALE;
Physics.CAR_HALF_LENGTH_M = CAR_HALF_LENGTH_M;
Physics.CAR_HALF_WIDTH_M = CAR_HALF_WIDTH_M;
Physics.CAR_CENTER_OFFSET_M = CAR_CENTER_OFFSET_M;

export default Physics;

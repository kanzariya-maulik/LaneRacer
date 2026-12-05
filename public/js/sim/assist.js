// Driving help that needs the track: corner speed maps and the braking help
import { C } from './carphysics.js';

const DOWN = (0.5 * C.RHO * C.CLA) / C.MASS; // downforce acceleration per (m/s)², in m/s² / (m/s)²
const MAX_SAFE = 100;                         // m/s (360 km/h): flat out
const SPAN = 2;                               // points each side (~20 m) for the corner radius

// Highest speed (m/s) the car's cornering grip holds at each centreline point.
// vcurv (optional, 1/m, Track's road shape): over a crest the car goes light (load 1 + vcurv·v²/g, as in carphysics),
// so a corner there is taken slower; a compression's extra grip isn't counted on
function safeSpeeds(path, scale, vcurv) {
    const n = path.length, A = C.LAT_ASSIST * C.MU;
    return path.map((_, i) => {
        const a = path[(i - SPAN + n) % n], b = path[i], c = path[(i + SPAN) % n];
        const ab = Math.hypot(b.x - a.x, b.y - a.y) / scale;
        const bc = Math.hypot(c.x - b.x, c.y - b.y) / scale;
        const ca = Math.hypot(a.x - c.x, a.y - c.y) / scale;
        const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / (scale * scale);
        const curvature = area2 > 1e-9 ? (2 * area2) / (ab * bc * ca) : 0; // 1/R = 4·area/(abc)
        // v²/R = A·(g + DOWN·v²)  →  v² = A·g / (1/R − A·DOWN)
        let crest = 0; // most negative vertical curvature over the same span
        if (vcurv) for (let d = -SPAN; d <= SPAN; d++) crest = Math.min(crest, vcurv[(i + d + n) % n] || 0);
        // v²/R = A·(g·load + DOWN·v²), load = 1 + crest·v²/g  →  v² = A·g / (1/R − A·(DOWN + crest))
        const k = curvature - A * (DOWN + crest);
        return k > 0 ? Math.min(MAX_SAFE, Math.sqrt((A * C.G) / k)) : MAX_SAFE;
    });
}

// 1/R (1/m) of the centreline at each point, over the same span as safeSpeeds; cached on the track (server and client
// both have the path)
function curvatureOf(track) {
    if (track._kappa) return track._kappa;
    const { path, scale } = track, n = path.length;
    return (track._kappa = Float64Array.from(path, (_, i) => {
        const a = path[(i - SPAN + n) % n], b = path[i], c = path[(i + SPAN) % n];
        const ab = Math.hypot(b.x - a.x, b.y - a.y) / scale, bc = Math.hypot(c.x - b.x, c.y - b.y) / scale, ca = Math.hypot(a.x - c.x, a.y - c.y) / scale;
        const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / (scale * scale);
        return area2 > 1e-9 ? (2 * area2) / (ab * bc * ca) : 0;
    }));
}

// The braking safety net, the one help every player's car has. It never touches a driver who can still make the next
// corner: it engages only when the braking the corner needs (to reach AIM x its limit speed) is over `trigger` of the
// braking grip the tyres have now (`margin` of the grip is planned with: all of it). Then it brakes flat out and cuts the
// throttle, never less brake than the driver's, and never lifts or eases otherwise. A driver who never brakes still gets
// round (test/help.test.js) but is slower than one who brakes at the limit.
// Attacking (car.attack: a car just ahead, the driver beside it, set by the server): later braking: it engages only when the corner
// needs all of the braking grip
const NET = { trigger: 0.9, margin: 1.0, aim: 1.0 }; // aim: the share of the corner's limit speed it brakes down to
const LOOK_EXTRA_M = 30;
const PTS = []; // brakeAssist's scratch points, reused (one call at a time)

// Stateless (client prediction runs it too). Worn tyres: lower targets, less braking
function brakeAssist(car, input, track, near) {
    const { path, cum, scale } = track, model = track.helpLimit || track.lineLimit;
    const v = car.speed / scale;
    if (v < 5 || input.brake >= 1) return input;
    const margin = NET.margin, trigger = car.attack ? 1 : NET.trigger; // attacking: engages only when the corner needs all the grip
    const tyre = car.tyreGrip ?? 1, mu = C.MU * tyre, corner = NET.aim * Math.sqrt(tyre);
    const reach = (v * v) / (2 * margin * mu * C.G) + LOOK_EXTRA_M;
    const n = path.length, total = cum[n];
    const here = cum[near.i] + near.t * (cum[near.i + 1] - cum[near.i]);
    const pts = PTS, kappa = curvatureOf(track); // the points within the braking reach: { d (m ahead), s (target), full (limit), k (1/R) }
    let used = 0
    for (let k = 1; k <= n; k++) {
        const j = (near.i + k) % n;
        const d = ((((cum[j] - here) % total) + total) % total) / scale;
        if (d > reach) break;
        // a straight (or a bend taken flat): no target (DRS and tow can beat the cap), but its bend still takes grip
        const full = model[j] >= MAX_SAFE ? Infinity : model[j], s = full * corner;
        const P = pts[used] ||= {};
        P.d = d; P.s = s; P.full = full; P.k = kappa[j]; P.gr = track.grade?.[j] || 0; P.vc = Math.min(0, track.vcurv?.[j] || 0);
        used++;
    }
    // Backward from the furthest: the most speed each point may carry and still make every later one, braking with what
    // cornering leaves of the tyres (friction circle). Cornering at speed E uses share u of the grip: E²/R of it, and at
    // least (E / limit)² at a corner; the brakes get √(1 − u²). Downforce fades as the car slows: judged at the slower end.
    // Each point's own slope: downhill (grade < 0) gravity eats into the braking, uphill it helps; over a crest (vcurv < 0)
    // the car goes light, a compression's extra grip isn't counted on. Here (lat set) the car's own grade
    const decel = (E, P, lat = -1) => {
        const g = mu * Math.max(0.2 * C.G, C.G + (DOWN + P.vc) * E * E), u = Math.min(1, Math.max(lat, (E / P.full) ** 2, (E * E * P.k) / g));
        return Math.max(0.5, margin * g * Math.sqrt(1 - u * u) + C.G * (lat >= 0 ? car.grade || 0 : P.gr));
    };
    let E = Infinity;
    for (let q = used - 1; q >= 0; q--) {
        const P = pts[q], N = pts[q + 1];
        E = q === used - 1 || !Number.isFinite(E) ? P.s : Math.min(P.s, Math.sqrt(E * E + 2 * decel(E, N) * (N.d - P.d)));
        P.E = E;
    }
    if (used && Number.isFinite(pts[0].E)) { // from here to the first: brake when the car carries more than the tyres (here:
        // already cornering, the car has that much less to brake with) let it shed by the first point, by the trigger
        const N = pts[0], need = (v * v - N.E * N.E) / (2 * Math.max(N.d, 1)), grip = decel(N.E, N, car.latUse || 0);
        if (need > trigger * grip) return { throttle: 0, brake: 1, steer: input.steer }; // only ever more brake than the driver's
    }
    return input;
}

export { DOWN, MAX_SAFE, NET, safeSpeeds, brakeAssist };

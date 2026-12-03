// The racing line on the server: downforce-web's dynamic racing line (public/js/sim/raceline.js, shared with the browser).
// The slow solve (its shape, corners and attack lines) is stored per track (data/tracks/<id>.limits.json `line`,
// scripts/calibrate-lines.mjs); a track without a stored solve that fits its shape is solved here (1-3 s) once.
// Also the path helpers the bots and the line follower steer with.
const { C } = require('./CarPhysics');
const RL = require('../../public/js/sim/raceline.js');

// Unit normals, same convention as offsetPoints in game3d.js: (x − ty·o, y + tx·o)
const normals = RL.pathNormals;

function linePoints(P, offset) {
    const N = normals(P);
    return P.map((p, i) => ({ x: p.x + N[i].x * offset[i], y: p.y + N[i].y * offset[i] }));
}

// 1/R from the circle through points i−2, i, i+2 (metres)
function curvatures(L, scale) {
    const n = L.length;
    return L.map((_, i) => {
        const a = L[(i - 2 + n) % n], b = L[i], c = L[(i + 2) % n];
        const ab = Math.hypot(b.x - a.x, b.y - a.y) / scale, bc = Math.hypot(c.x - b.x, c.y - b.y) / scale, ca = Math.hypot(a.x - c.x, a.y - c.y) / scale;
        const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / (scale * scale);
        return area2 > 1e-9 ? (2 * area2) / (ab * bc * ca) : 0;
    });
}

// The bots' own corner speeds off the line (bots/driver.js): cornering grip with a little slack for steering corrections
const LINE_GRIP = 0.98, DOWN = (0.5 * C.RHO * C.CLA) / C.MASS, MAX_SAFE = 100;
const latMax = (v) => LINE_GRIP * C.LAT_ASSIST * C.MU * (C.G + DOWN * v * v);
function cornerSpeed(k, g2 = 1) {
    if (k * MAX_SAFE * MAX_SAFE <= latMax(MAX_SAFE) * g2) return MAX_SAFE;
    let lo = 0, hi = MAX_SAFE;
    for (let it = 0; it < 40; it++) { const m = (lo + hi) / 2; if (m * m * k <= latMax(m) * g2) lo = m; else hi = m; }
    return lo;
}

// The solve for a track: the stored one when it fits the track's shape, else solved now (once per track object)
const solved = new WeakMap();
function geometry(t, stored = null) {
    if (RL.geometryFits(t, stored)) return stored;
    if (!solved.has(t)) solved.set(t, RL.solveGeometry(t));
    return solved.get(t);
}

// scale: per path point, how far each corner's limit is above the grip model (lineCalibration.js; default 1).
// → { offset, speed, phase, lapS, corners, variants, limit, modelLimit } (raceline.js pathLine)
function compute(t, scale = null, stored = null) {
    return RL.pathLine(t, geometry(t, stored), scale);
}

module.exports = { compute, geometry, linePoints, curvatures, latMax, cornerSpeed };

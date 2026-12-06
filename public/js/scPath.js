// The Safety Car as the browser draws it (render/raceControl.js), without Babylon so the tests run it. Where it is: along
// the racing line, the line's offset and the sideways direction blended between the centreline's points (stepping at
// each point it jinked up to a metre). Which way it faces: the line from LOOK_M behind to LOOK_M ahead (one segment's
// heading turned it in jerks at every point). Where it has got to: the server's reports (every 12 ticks, already a
// little old on arrival) eased onto over EASE_S; jumping to each one shook it back and forth five times a second.
const LOOK_M = 3, EASE_S = 0.35, SNAP_M = 30;
const normals = new WeakMap();

// Each centreline point's sideways unit vector: the mean of its two segments' (world units)
function pointNormals(t) {
    let N = normals.get(t.path);
    if (N) return N;
    const P = t.path, n = P.length;
    N = P.map((_, i) => {
        const a = P[(i - 1 + n) % n], b = P[(i + 1) % n], l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        return [-(b.y - a.y) / l, (b.x - a.x) / l];
    });
    normals.set(t.path, N);
    return N;
}

// The racing line at lap distance s (world units, any value: it wraps): { x, y, seg }
function lineAt(t, s) {
    const P = t.path, n = P.length, L = t.cum[n], c = t.cum, o = t.racingLine?.offset, N = pointNormals(t);
    s = ((s % L) + L) % L;
    let lo = 0, hi = n - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (c[m] <= s) lo = m; else hi = m - 1; }
    const j = (lo + 1) % n, f = (s - c[lo]) / ((c[lo + 1] ?? L) - c[lo] || 1), a = P[lo], b = P[j];
    const off = o ? o[lo] + ((o[j] ?? o[lo]) - o[lo]) * f : 0;
    const nx = N[lo][0] + (N[j][0] - N[lo][0]) * f, ny = N[lo][1] + (N[j][1] - N[lo][1]) * f, nl = Math.hypot(nx, ny) || 1;
    return { x: a.x + (b.x - a.x) * f + (nx / nl) * off, y: a.y + (b.y - a.y) * f + (ny / nl) * off, seg: lo };
}

// Its pose at lap distance s: { x, y, ang (world heading, rad), seg (the centreline point behind it) }
export function scPose(t, s) {
    const p = lineAt(t, s), d = LOOK_M * t.scale, a = lineAt(t, s - d), b = lineAt(t, s + d);
    return { x: p.x, y: p.y, seg: p.seg, ang: Math.atan2(b.y - a.y, b.x - a.x) };
}

// One frame of where it has got to. st: the last frame's ({ s, rep, err }) or null; rep: the newest report ({ s, v });
// sc: world units per metre; L: the lap length (world units). Returns st (a new one for null)
export function scFollow(st, rep, dt, sc, L) {
    if (!st) return { s: rep.s, rep, err: 0 };
    if (rep !== st.rep) { // a new report: the gap to it is closed over EASE_S, unless it is far off (a restart, the pit lane)
        let e = (((rep.s - st.s) % L) + L) % L;
        if (e > L / 2) e -= L;
        st.rep = rep;
        if (Math.abs(e) > SNAP_M * sc) { st.s = rep.s; st.err = 0; return st; }
        st.err = e;
    }
    st.s += rep.v * sc * dt; // it drives on at the reported speed
    const take = st.err * Math.min(1, dt / EASE_S);
    st.s += take;
    st.err -= take;
    return st;
}

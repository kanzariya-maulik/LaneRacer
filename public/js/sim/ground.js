// The ground around a circuit: ONE height grid, shared by the physics (hk.js collider) and the renderer, so a wheel and
// the grass it is drawn on always agree. The grid is the verge: at the height of the nearest road out to its barrier,
// banking between roads at different heights (scenery.js terrainGround), pressed SINK_M under every road, kerb and pit
// lane (terrainHeights). The road, lines, kerbs and pit lane lie on it as ribbons (trackMesh.js). No separate verge
// ribbons, no sunk terrain, no skirts: nothing to leave a hole between.
// World units in x / y (t.scale per metre), heights in metres.
import { vergeReach, terrainGround, terrainHeights, gridSampler, carveReach, nearestSeg } from '../scenery.js';
import Physics from './physics.js';
import { buildTrackGeometry } from '../trackMesh.js';

export const CELL_M = 4;      // grid spacing: fine enough that the grass follows the road edge (roads are 10-15 m wide)
export const MARGIN_M = 300;  // ground beyond the circuit's outermost point (the renderer hangs a skirt off its edge)
export const SINK_M = 0.01;   // under a road the ground sits this far below the asphalt (never poking through it; the road draws over it, zOffset)

const cache = new WeakMap();

// Points on the road, kerbs and pit lane as drawn (trackMesh.js): every vertex, edge midpoint and triangle centre, so the
// ground stays under the ribbons themselves and not only under the raw centreline's offsets
function drawnPoints(t) {
    const G = buildTrackGeometry(t), sc = t.scale, out = [];
    for (const m of [G.road, ...G.kerbs, ...(G.pit ? [G.pit.lane, G.pit.apron] : [])]) {
        const P = m.position, I = m.index, pt = (ws) => {
            let x = 0, h = 0, z = 0;
            for (const [v, f] of ws) { x += P[v * 3] * f; h += P[v * 3 + 1] * f; z += P[v * 3 + 2] * f; }
            out.push({ x, y: z, h: h / sc });
        };
        for (let v = 0; v < P.length / 3; v++) pt([[v, 1]]);
        for (let k = 0; k < I.length; k += 3) {
            const [a, b, c] = [I[k], I[k + 1], I[k + 2]];
            pt([[a, 1 / 3], [b, 1 / 3], [c, 1 / 3]]); pt([[a, 0.5], [b, 0.5]]); pt([[b, 0.5], [c, 0.5]]); pt([[a, 0.5], [c, 0.5]]);
        }
    }
    return out;
}

export function groundGrid(t) {
    return cache.get(t) || adoptGrid(t, gridData(t));
}

// The grid's numbers alone (no functions): what a worker computes and posts back (js/groundWorker.js, the lobby's prebuild)
export function gridData(t) {
    const sc = t.scale, P = t.path;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const q of [...P, ...(t.pit?.path || [])]) { minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x); minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y); }
    const cell = CELL_M * sc, pad = MARGIN_M * sc;
    // square: Havok's heightfield (hk.js) takes N x N samples
    const sx = Math.ceil((Math.max(maxX - minX, maxY - minY) + 2 * pad) / cell), sy = sx;
    const w = sx * cell, h = sy * cell, x0 = (minX + maxX - w) / 2, y0 = (minY + maxY - h) / 2;
    const reach = { 1: vergeReach(t, 1), [-1]: vergeReach(t, -1) };
    const H = terrainHeights(t, x0, y0, w, h, [sx, sy], terrainGround(t, reach), SINK_M, carveReach(t, reach), t.z ? drawnPoints(t) : []);
    if (!t.z) H.fill(-SINK_M);
    // ...in Havok's order (Babylon PhysicsShapeHeightField, centred on its body): row 0 at the far +z edge, x along a row.
    // Its cells split along the same diagonal as gridSampler and groundTriangles, so physics, sampling and pixels agree
    const N = sx + 1, havok = new Float32Array(N * N);
    for (let r = 0; r < N; r++) for (let ix = 0; ix < N; ix++) havok[r * N + ix] = H[(N - 1 - r) * N + ix];
    return { x0, y0, w, h, sx, sy, cell, H, reach, havok };
}

// gridData's numbers become t's grid (its sampler added), as if groundGrid had computed them
export function adoptGrid(t, d) {
    const g = { ...d, at: gridSampler(d.H, d.x0, d.y0, d.w, d.h, [d.sx, d.sy]) };
    cache.set(t, g);
    return g;
}

// The grid as triangles (positions in world units: x, height, z = the game's y), split as gridSampler interpolates:
// cell corners a (0,0) b (0,1) c (1,1) d (1,0), triangles a-b-d and b-c-d, wound to face up (+y) in a right-handed
// frame. keep(cx, cy): which cells to include (the physics takes only the band a car can reach)
export function groundTriangles(t, keep = null) {
    const g = groundGrid(t), { sx, sy, cell, x0, y0, H } = g, N = sx + 1, sc = t.scale;
    const position = new Float32Array(N * (sy + 1) * 3);
    for (let iy = 0, k = 0; iy <= sy; iy++) for (let ix = 0; ix < N; ix++, k += 3) {
        position[k] = x0 + ix * cell; position[k + 1] = H[iy * N + ix] * sc; position[k + 2] = y0 + iy * cell;
    }
    const index = [];
    for (let cy = 0; cy < sy; cy++) for (let cx = 0; cx < sx; cx++) {
        if (keep && !keep(cx, cy)) continue;
        const a = cy * N + cx, b = a + N, c = b + 1, d = a + 1;
        index.push(a, b, d, b, c, d);
    }
    return { position, index: new Uint32Array(index) };
}

// Cells within reachM of the centreline or the pit lane (the physics collider's band)
export function nearTrack(t, reachM) {
    const g = groundGrid(t), r = reachM * t.scale + g.cell;
    return (cx, cy) => {
        const x = g.x0 + (cx + 0.5) * g.cell, y = g.y0 + (cy + 0.5) * g.cell;
        return nearestSeg(t, x, y).d < r || (!!t.pit && Physics.nearestOnPath(x, y, t.pit.path, false).dist < r);
    };
}

// A circuit's world in Babylon: the ground (sim/ground.js, the very grid the physics drives on) with the land beyond
// it, the road, its lines and kerbs (trackMesh.js), painted run-off and FIA markings, the racing line's chevrons and
// the rubber laid on the road, plus the scenery, pit and barrier modules. game3d.js builds one per session's track.
//
// API: buildWorld(ctx) → { root, racingLine, rubber, dispose() }
//   ctx = { scene, stage, t, sc, roadY(x, y, angle?, hint?), pitY(x, y), heights(path), groundY(x, y), tex, Q, night,
//           theme, land, teams }
//   racingLine: RacingLine or null (chevrons: setMode(mode, mask), colour(fn)), rubber: { setLevel(v), upload() } or null
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { Material } from '@babylonjs/core/Materials/material.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture.js';
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import { Constants } from '@babylonjs/core/Engines/constants.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import earcut from 'earcut';
import { groundGrid, groundTriangles } from '../sim/ground.js';
import { buildTrackGeometry, LAYER_Y } from '../trackMesh.js';
import { prepareTrack } from '../sim/drive.js';
import { smoothPath, placeScenery, seedOf } from '../scenery.js';
import { markings } from '../markings.js';
import { rubberProfile, SkidLayer } from '../rubber.js';
import { asphaltMaterial, groundMaterial, kerbMaterial, paintMaterial } from './trackMaterials.js';
import { buildBarriers } from './barriers.js';
import { buildScenery, buildTunnels, buildBridge, buildMedians } from './scenery.js';
import { buildPit, startLine, gridBoxes } from './pit.js';

const KERB_COLORS = { red: '#d62828', white: '#f2f2f2', green: '#1f8a3b', yellow: '#facc15', blue: '#1e5bd8', black: '#1b1b1b' };
const FAR_LAND_M = 20000; // the land beyond the grid reaches the horizon (the fog hides its end)

// A mesh from flat arrays (world units), normals computed as the triangles are wound (counter-clockwise from the front,
// right-handed, as trackMesh.js and ground.js build them). A right-handed scene's new Mesh expects clockwise fronts
// (Babylon's own builders), so the mesh is told its data's winding
function meshFrom(scene, name, parent, { position, index, uv = null, uv2 = null, color = null }, material) {
    const mesh = new Mesh(name, scene, parent), vd = new VertexData();
    mesh.sideOrientation = Material.CounterClockWiseSideOrientation;
    vd.positions = position; vd.indices = index;
    if (uv) vd.uvs = uv;
    if (uv2) vd.uvs2 = uv2;
    if (color) vd.colors = color;
    vd.normals = new Float32Array(position.length);
    VertexData.ComputeNormals(position, index, vd.normals, { useRightHandedSystem: true });
    vd.applyToMesh(mesh);
    mesh.material = material;
    mesh.receiveShadows = true;
    mesh.isPickable = false;
    mesh.freezeWorldMatrix();
    return mesh;
}

// The ground grid as drawn: every cell (Low: every other vertex, the same diagonal), a skirt from its edge down to the far
// land, and the far land itself
function buildGround(ctx, root, surfaceMat, landMat) {
    const { scene, t, sc, Q } = ctx, g = groundGrid(t), step = Q.scenery < 0.5 ? 2 : 1;
    const full = groundTriangles(t), N = g.sx + 1;
    let position = full.position, index = full.index;
    if (step > 1) { // every other vertex (cells twice the size, split along the same diagonal)
        const M = Math.floor(g.sx / step) + 1, pos = new Float32Array(M * M * 3), idx = [];
        for (let iy = 0; iy < M; iy++) for (let ix = 0; ix < M; ix++) pos.set(full.position.subarray(((iy * step) * N + ix * step) * 3, ((iy * step) * N + ix * step) * 3 + 3), (iy * M + ix) * 3);
        for (let cy = 0; cy + 1 < M; cy++) for (let cx = 0; cx + 1 < M; cx++) { const a = cy * M + cx, b = a + M; idx.push(a, b, a + 1, b, b + 1, a + 1); }
        position = pos; index = new Uint32Array(idx);
    }
    meshFrom(scene, 'ground', root, { position, index }, surfaceMat);
    // The skirt: the grid's edge straight down to the far land (low: under the lowest ground anywhere)
    let low = Infinity;
    for (const h of g.H) low = Math.min(low, h);
    low = (low - 2) * sc;
    const edge = [];
    for (let i = 0; i < g.sx; i++) edge.push([i, 0]);
    for (let i = 0; i < g.sy; i++) edge.push([g.sx, i]);
    for (let i = g.sx; i > 0; i--) edge.push([i, g.sy]);
    for (let i = g.sy; i > 0; i--) edge.push([0, i]);
    const sp = [], si = [];
    edge.forEach(([ix, iy], k) => {
        const [jx, jy] = edge[(k + 1) % edge.length], b = sp.length / 3;
        for (const [x, y] of [[ix, iy], [jx, jy]]) { const v = (y * N + x) * 3; sp.push(full.position[v], full.position[v + 1], full.position[v + 2], full.position[v], low, full.position[v + 2]); }
        si.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    });
    const skirt = meshFrom(scene, 'ground skirt', root, { position: new Float32Array(sp), index: new Uint32Array(si) }, landMat);
    skirt.material.backFaceCulling = false;
    const far = MeshBuilder.CreateGround('far land', { width: FAR_LAND_M * sc, height: FAR_LAND_M * sc, subdivisions: 1 }, scene);
    far.position.set(g.x0 + g.w / 2, low, g.y0 + g.h / 2);
    far.material = landMat;
    far.receiveShadows = false;
    far.parent = root;
    far.freezeWorldMatrix();
}

// Kerb stripes: one texel per colour along v (trackMesh.js: v = metres along the kerb), so each stripe is 1 m
const kerbStripes = new Map();
function kerbStripesOf(scene, colors = ['red', 'white']) {
    const key = `${scene.uid}|${colors.join()}`;
    // the last world's teardown disposes its materials' textures (dispose below): a disposed one never becomes ready
    if (!kerbStripes.get(key)?.texture.getInternalTexture()) {
        const data = new Uint8Array(colors.flatMap((c) => [...Color3.FromHexString(KERB_COLORS[c] || c).asArray().map((v) => Math.round(v * 255)), 255]));
        const texture = RawTexture.CreateRGBATexture(data, 1, colors.length, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
        texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE;
        texture.gammaSpace = true;
        kerbStripes.set(key, { texture, count: colors.length });
    }
    return kerbStripes.get(key);
}

// Painted run-off and the FIA markings: each polygon triangulated (earcut) at the road's height plus its layer
function buildPaint(ctx, root, t) {
    const { scene, tex, sc, roadY } = ctx, marks = markings(t), mats = new Map();
    for (const sf of [...(t.build.surfaces || []).filter((s) => s.kind === 'paint'), ...marks.paint]) {
        const P = sf.poly, flat = P.flatMap((q) => [q.x, q.y]), tri = earcut(flat);
        if (!tri.length) continue; // no area (bad data): skipped, not the whole world
        const y = LAYER_Y.mark, position = new Float32Array(P.flatMap((q) => [q.x, roadY(q.x, q.y) + y, q.y]));
        const a = P[tri[0]], b = P[tri[1]], c = P[tri[2]], up = (b.y - a.y) * (c.x - a.x) - (b.x - a.x) * (c.y - a.y) > 0;
        const index = new Uint32Array(tri.length);
        for (let i = 0; i < tri.length; i += 3) { index[i] = tri[i]; index[i + 1] = up ? tri[i + 1] : tri[i + 2]; index[i + 2] = up ? tri[i + 2] : tri[i + 1]; } // wound to face up
        const colour = sf.paint?.[0] || '#e6e6e0';
        if (!mats.has(colour)) { const m = paintMaterial(scene, tex, sc, colour, 0.1); m.zOffset = -2; mats.set(colour, m); }
        meshFrom(scene, 'paint', root, { position, index }, mats.get(colour));
    }
    for (const b of marks.solids) { // bollards, bumps and polystyrene blocks: plain boxes standing on the ground
        const m = MeshBuilder.CreateBox('marking', { width: b.len * sc, height: b.h * sc, depth: b.w * sc }, scene);
        m.position.set(b.x, roadY(b.x, b.y) + (b.h / 2) * sc, b.y);
        m.rotation.y = -b.angle; // our angle runs from +x toward +z
        const mat = new PBRMaterial('marking', scene);
        Object.assign(mat, { albedoColor: Color3.FromHexString(b.color).toLinearSpace(), metallic: 0, roughness: 0.7 });
        m.material = mat;
        m.receiveShadows = true;
        m.parent = root;
        m.freezeWorldMatrix();
        ctx.stage.castShadows(m);
    }
}

// The racing line: chevrons every few metres along the line, coloured per segment (game3d.js decides the colours from the
// coach's view of the car's speed), hidden where the mode says so by collapsing them. setOffsets moves them onto another
// line (an attack line blended in, raceline.js)
const CHEV_PITCH_M = 3, CHEV_LEN_M = 1.6, CHEV_HALF_W_M = 0.6;
export class RacingLine {
    constructor(ctx, root, t) {
        const { scene, sc, heights } = ctx, rl = t.racingLine, P = t.path, n = P.length;
        const N = P.map((p, i) => {
            const a = P[(i - 1 + n) % n], b = P[(i + 1) % n], len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
            return { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
        });
        const L = P.map((p, i) => ({ x: p.x + N[i].x * rl.offset[i], y: p.y + N[i].y * rl.offset[i] }));
        // chevrons per path segment (from the line itself, kept when it moves): seg[i] is segment i's first chevron
        const seg = new Int32Array(n + 1);
        for (let i = 0; i < n; i++) seg[i + 1] = seg[i] + Math.max(1, Math.round(Math.hypot(L[(i + 1) % n].x - L[i].x, L[(i + 1) % n].y - L[i].y) / sc / CHEV_PITCH_M));
        const count = seg[n], frac = new Float32Array(count);
        for (let i = 0; i < n; i++) for (let j = 0, k = seg[i + 1] - seg[i]; j < k; j++) frac[seg[i] + j] = (j + 0.5) / k;
        Object.assign(this, { P, N, H: heights(P), sc, full: new Float32Array(count * 36), col: new Float32Array(count * 48), seg, frac, n, rl, show: () => true });
        this.place(rl.offset);
        this.pos = this.full.slice();
        const mesh = (this.mesh = new Mesh('racing line', scene, root));
        mesh.setVerticesData(VertexBuffer.PositionKind, this.pos, true);
        mesh.setVerticesData(VertexBuffer.ColorKind, this.col, true);
        mesh.setIndices(Array.from({ length: count * 12 }, (_, i) => i));
        mesh.hasVertexAlpha = true;
        mesh.alwaysSelectAsActiveMesh = true; // hidden chevrons collapse to the origin, so the bounds mean nothing
        const mat = new StandardMaterial('racing line', scene);
        Object.assign(mat, { disableLighting: true, emissiveColor: Color3.White(), backFaceCulling: false, disableDepthWrite: true, zOffset: -3 });
        mat.fogEnabled = false;
        mesh.material = mat;
        mesh.isPickable = false;
    }

    // Chevron positions for the line at these offsets (world units per path point)
    place(offset) {
        const { P, N, H, n, seg, full: pos, sc } = this, y = LAYER_Y.line + 0.1, w = CHEV_HALF_W_M * sc, cl = CHEV_LEN_M * sc;
        const L = P.map((p, i) => ({ x: p.x + N[i].x * offset[i], y: p.y + N[i].y * offset[i] }));
        for (let i = 0; i < n; i++) {
            const a = L[i], b = L[(i + 1) % n], len = Math.hypot(b.x - a.x, b.y - a.y) || 1, k = seg[i + 1] - seg[i];
            const tx = (b.x - a.x) / len, ty = (b.y - a.y) / len, h0 = H[i], h1 = H[(i + 1) % n];
            for (let j = 0; j < k; j++) {
                const c = seg[i] + j, f0 = (j + 0.5) / k - cl / len / 2;
                const at = (f, sd) => { const d = (f0 + (f * cl) / len) * len; return { x: a.x + tx * d - ty * w * sd, y: a.y + ty * d + tx * w * sd, h: h0 + (h1 - h0) * (d / len) }; };
                const BL = at(0, 1), BR = at(0, -1), NOTCH = at(0.35, 0), FL = at(0.6, 1), FR = at(0.6, -1), TIP = at(1, 0);
                [BL, FL, NOTCH, FL, TIP, NOTCH, TIP, FR, NOTCH, FR, BR, NOTCH].forEach((p, v) => { const q = c * 36 + v * 3; pos[q] = p.x; pos[q + 1] = y + p.h; pos[q + 2] = p.y; });
            }
        }
    }

    // The chevrons onto the line at these offsets (an attack line blending in, or back)
    setOffsets(offset) {
        this.place(offset);
        this.setMode(this.show);
    }

    // show(i): segment i drawn (full, corners only, ...); rewritten only when the mode changes
    setMode(show) {
        this.show = show;
        for (let i = 0; i < this.n; i++) {
            const on = show(i);
            for (let k = this.seg[i] * 36; k < this.seg[i + 1] * 36; k++) this.pos[k] = on ? this.full[k] : 0;
        }
        this.mesh.updateVerticesData(VertexBuffer.PositionKind, this.pos);
    }

    // rgba(i, f) → [r, g, b, a] for chevron at share f along segment i
    colour(rgba) {
        for (let i = 0; i < this.n; i++) for (let k = this.seg[i]; k < this.seg[i + 1]; k++) {
            const [r, g, b, a] = rgba(i, this.frac[k]);
            for (let q = k * 48; q < k * 48 + 48; q += 4) { this.col[q] = r; this.col[q + 1] = g; this.col[q + 2] = b; this.col[q + 3] = a; }
        }
        this.mesh.updateVerticesData(VertexBuffer.ColorKind, this.col);
    }

    set visible(v) { this.mesh.setEnabled(v); }
    get visible() { return this.mesh.isEnabled(); }
}

// The racing line rubbered in and skid marks (rubber.js): the profile per lap metre and the skid layer as textures the
// asphalt material reads; lap is trackMesh.js's lap metres per smooth-curve point
function rubberInputs(scene, t, lap) {
    const prof = rubberProfile(t), lapM = t.cum[t.path.length] / t.scale, bins = Math.ceil(lapM), data = new Float32Array(bins * 4);
    const order = lap.map((m, k) => k).sort((a, b) => lap[a] - lap[b]);
    for (let b = 0, q = 0; b < bins; b++) { // each metre: the smooth-curve point at or just before it
        while (q + 1 < order.length && lap[order[q + 1]] <= b + 0.5) q++;
        data[b * 4] = prof[order[q] * 2]; data[b * 4 + 1] = prof[order[q] * 2 + 1];
    }
    const profile = RawTexture.CreateRGBATexture(data, bins, 1, scene, false, false, Texture.LINEAR_LINEAR, Constants.TEXTURETYPE_FLOAT);
    profile.wrapU = Texture.WRAP_ADDRESSMODE;
    const layer = new SkidLayer(t);
    const skids = new RawTexture(layer.data, layer.width, layer.height, Constants.TEXTUREFORMAT_R, scene, false, false, Texture.BILINEAR_SAMPLINGMODE, Constants.TEXTURETYPE_UNSIGNED_BYTE);
    return { profile, lapM, level: 0.15, skids, layer };
}

export function buildWorld(ctx) {
    const { scene, t, sc, tex, Q, night, theme, land } = ctx, root = new TransformNode(`world ${t.id}`, scene);
    const sandy = theme.land === 'desert', stripeDir = t.start.angle;
    // The ground: surface kinds from the grid the physics feels (prepareTrack), the land beyond without them
    const surfaceMat = groundMaterial(scene, tex, t.build, sc, prepareTrack(t).grid, { base: sandy ? 'sand' : 'grass', target: sandy ? null : land.verge, stripeDir }); // floodlit at night: the circuit's ground takes the full light
    const landMat = groundMaterial(scene, tex, t.build, sc, null, { base: sandy ? 'sand' : theme.land === 'city' ? 'concrete' : 'grass', target: sandy || theme.land === 'city' ? null : land.ground[0], dim: night ? 0.12 : 1, stripeDir }); // beyond the circuit at night: moonlight (LibreCorsa's floor, ~0.05 of the key)
    buildGround(ctx, root, surfaceMat, landMat);
    // The road, its lines and kerbs: seamless ribbons along the smooth curve (trackMesh.js), uv in metres, uv2 = lap and
    // lateral metres (the rubber, the asphalt patches)
    const G = buildTrackGeometry(t), rubber = Q.tyreMarks ? rubberInputs(scene, t, G.lap) : null;
    const roadMat = asphaltMaterial(scene, tex, t.build, sc, { rubber });
    roadMat.zOffset = -1; // the ground sits only SINK_M (1 cm) under it
    meshFrom(scene, 'road', root, { position: G.road.position, index: G.road.index, uv: G.road.uv, uv2: G.road.track }, roadMat);
    const lineMat = paintMaterial(scene, tex, sc);
    lineMat.zOffset = -2;
    for (const l of [G.lines.R, G.lines.L]) meshFrom(scene, 'line', root, { position: l.position, index: l.index, uv: l.uv, uv2: l.track }, lineMat);
    for (const kb of G.kerbs) {
        const m = kerbMaterial(scene, tex, kerbStripesOf(scene, kb.colors), sc);
        m.zOffset = -1;
        meshFrom(scene, 'kerb', root, { position: kb.position, index: kb.index, uv: kb.uv, uv2: kb.track }, m);
    }
    buildPaint(ctx, root, t);
    // Barriers as built, where the physics has them, standing on the ground
    buildBarriers(scene, t.build.barriers, tex, sc, { ground: ctx.groundY, road: (x, y) => ctx.roadY(x, y) }).parent = root;
    buildMedians(ctx).parent = root;
    if (t.tunnels?.length) { const { rp, up } = smoothPath(t.path, sc, t.cum); buildTunnels(ctx, rp, up, G.lap).parent = root; }
    buildScenery(ctx, placeScenery(t, Q.scenery, seedOf(t.id))).parent = root;
    startLine(ctx).parent = root;
    gridBoxes(ctx).parent = root;
    if (t.gridLine) { // the white start line across the real track, ahead of pole (the grid sits past the timing line)
        const gl = t.gridLine, m = MeshBuilder.CreatePlane('grid line', { width: 0.4 * sc, height: t.width }, scene);
        m.rotation.set(Math.PI / 2, -gl.angle, 0);
        m.position.set(gl.x, ctx.roadY(gl.x, gl.y, gl.angle) + LAYER_Y.line, gl.y);
        m.material = lineMat;
        m.parent = root;
    }
    let pit = null;
    if (t.pit) pit = buildPit(ctx, t.pit, G.pit, { lane: asphaltMaterial(scene, tex, t.build, sc, { pit: true }), apron: asphaltMaterial(scene, tex, t.build, sc) });
    if (pit) pit.root.parent = root;
    for (const b of t.bridges || []) buildBridge(ctx, b).parent = root;
    const racingLine = t.racingLine ? new RacingLine(ctx, root, t) : null;
    let uploaded = 0;
    return {
        root, racingLine, pit, roadMat,
        rubber: rubber && {
            layer: rubber.layer,
            setLevel: (v) => { roadMat.rubberLevel = v; },
            // the skid marks onto the GPU at most twice a second (a 1-2 MB texture)
            upload(now) { if (rubber.layer.dirty && now - uploaded > 500) { rubber.skids.update(rubber.layer.data); rubber.layer.dirty = false; uploaded = now; } },
        },
        dispose() { root.dispose(false, true); },
    };
}

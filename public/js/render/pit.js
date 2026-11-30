// The pit lane and the grid drawn (pitLayout.js says where every garage, box and stand goes): the lane and its apron in
// the track's asphalt, its paint as one vertex-coloured mesh, garages, boxes, marks and stands as thin instances (one
// draw call a kind), team names and box codes as one text atlas each. Also the per-frame pieces: your own box and grid
// slot outlined, and the pit crews at the cars that are stopping.
//
// ctx: { scene, stage, t (track), sc (world units a metre), roadY(x, y, angle?, hint?), pitY(x, y), heights(path),
//        tex (trackMaterials.js loadTrackTextures), teams? ({ [teamId]: { name, chatColor } }, teams.json) }; heights in world units, coordinates (x, height, z) =
//        (game x, height, game y) in a right-handed scene, so a three.js rotation.y = r is the same rotation here.
//
//   startLine(ctx)                 -> Mesh       the chequered timing line
//   gridBoxes(ctx)                 -> TransformNode   grid slot bars and numbers (t.startPositions)
//   buildPit(ctx, pit, G, mats?)   -> { root, entryGuide }   G = buildTrackGeometry(t).pit; mats: { lane, apron }
//                                     (default: trackMaterials.js asphaltMaterial); entryGuide: the blue "box, box"
//                                     stripe, off until the caller enables it (setEnabled) near the entry
//   boxRing(ctx)                   -> { update({ box, name, color, show }), dispose() }   your box: pulsing outline + sign
//   gridRing(ctx)                  -> { update(slot | null, color, held), dispose() }     your grid slot, formation lap
//   createCrews(ctx)               -> { update(dt, gameState, meId, drawn(id)), dispose() }   at most CREWS crews
//
// Every builder parents to one node; node.dispose(false, true) frees its meshes, materials and textures.
import { Material } from '@babylonjs/core/Materials/material.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import '@babylonjs/core/Meshes/thinInstanceMesh.js'; // Babylon 9 is tree-shaken: without it thinInstanceSetBuffer is a silent stub
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { pitLayout, tMarks, wallStands, crew17, side, BOX_M, COMPOUND_COLORS } from '../pitLayout.js';
import { LAYER_Y } from '../trackMesh.js';
import { untangle } from '../scenery.js';
import { asphaltMaterial } from './trackMaterials.js';
import Physics from '../sim/physics.js';

// Paint heights over the surface it lies on (world units, trackMesh.js LAYER_Y): the lane is drawn at LAYER_Y.lane, the
// road at LAYER_Y.road; a material zOffset keeps the millimetre-apart layers from fighting in the distance
const Y = { concrete: LAYER_Y.kerb, paint: LAYER_Y.mark, line: LAYER_Y.line, top: LAYER_Y.line + 0.02 };
// sim/drive.js PIT_WORK_LANE_M (not imported: drive.js pulls in the Havok world); keep the two equal
const PIT_WORK_LANE_M = 5;
const CREWS = 4, CREW_EASE = 6, STEP_BACK_M = 0.5, GO_BOARD_S = 1, OLD_TYRE_OUT_M = 1, MID_SERVICE_MS = 1000;

// Rotation that turns a plane's +z normal to face against heading a (toward an approaching car)
const facing = (a) => Math.atan2(-Math.cos(a), -Math.sin(a));
const lin = (c) => (c instanceof Color3 ? c : Color3.FromHexString(c).toLinearSpace());
const teamColor = (ctx, id) => ctx.teams?.[id]?.chatColor || '#888888';

const pbr = (scene, name, color, more = {}) => {
    const m = new PBRMaterial(name, scene);
    Object.assign(m, { albedoColor: lin(color), metallic: 0, roughness: 0.85, ...more });
    return m;
};
// Unlit (lit panels, the outlines you steer by): the emissive colour times any vertex or instance colour
const unlit = (scene, name, color = '#ffffff', more = {}) => {
    const m = new StandardMaterial(name, scene);
    Object.assign(m, { disableLighting: true, diffuseColor: Color3.Black(), specularColor: Color3.Black(), emissiveColor: lin(color), ...more });
    return m;
};

// A canvas drawn once into a texture (sRGB, as the canvas is)
function canvasTex(scene, name, w, h, draw, { nearest = false, alpha = false } = {}) {
    const t = new DynamicTexture(name, { width: Math.ceil(w), height: Math.ceil(h) }, scene, !nearest, nearest ? Texture.NEAREST_SAMPLINGMODE : Texture.TRILINEAR_SAMPLINGMODE);
    draw(t.getContext());
    t.update(true);
    t.hasAlpha = alpha;
    return t;
}

const textMat = (scene, name, tex, clear) => {
    const m = pbr(scene, name, '#ffffff', { albedoTexture: tex, roughness: 0.7, backFaceCulling: false, twoSidedLighting: true });
    if (clear) Object.assign(m, { useAlphaFromAlbedoTexture: true, transparencyMode: PBRMaterial.PBRMATERIAL_ALPHABLEND, zOffset: -3 });
    return m;
};

// Many text quads, one texture atlas, one draw call; items: { text, x, y (height), z, rotY, flat, bg }. A quad faces +z
// (its text reads from +z) before flat (laid face up) and rotY turn it
function atlasPlanes(ctx, name, items, w, h, bg, fg = '#fff') {
    const cell = 64, cols = Math.min(8, items.length), rows = Math.ceil(items.length / cols), aspect = w / h, clear = /rgba\(.*,\s*0\)/.test(bg);
    const tex = canvasTex(ctx.scene, name, cols * cell * aspect, rows * cell, (g) => items.forEach((it, i) => {
        const cx = (i % cols) * cell * aspect, cy = Math.floor(i / cols) * cell;
        g.clearRect(cx, cy, cell * aspect, cell);
        g.fillStyle = it.bg || bg; g.fillRect(cx, cy, cell * aspect, cell);
        g.fillStyle = fg; g.font = `bold ${cell * 0.6}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(it.text, cx + (cell * aspect) / 2, cy + cell / 2, cell * aspect * 0.9);
    }), { alpha: clear });
    const positions = [], uvs = [], indices = [], normals = [], v = new Vector3(), n = new Vector3();
    items.forEach((it, i) => {
        const M = Matrix.RotationY(it.rotY ?? 0), u0 = (i % cols) / cols, v1 = 1 - Math.floor(i / cols) / rows, du = 1 / cols, dv = 1 / rows;
        if (it.flat) M.copyFrom(Matrix.RotationX(-Math.PI / 2).multiply(M)); // row vectors: lay it down, then turn it
        M.setTranslationFromFloats(it.x ?? 0, it.y ?? 0, it.z ?? 0);
        const base = positions.length / 3;
        for (const [qx, qy] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
            Vector3.TransformCoordinatesFromFloatsToRef(qx * w, qy * h, 0, M, v);
            positions.push(v.x, v.y, v.z);
            uvs.push(u0 + (qx + 0.5) * du, v1 - dv + (qy + 0.5) * dv);
            Vector3.TransformNormalFromFloatsToRef(0, 0, 1, M, n);
            normals.push(n.x, n.y, n.z);
        }
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    });
    const mesh = new Mesh(name, ctx.scene);
    mesh.sideOrientation = Material.CounterClockWiseSideOrientation;
    Object.assign(new VertexData(), { positions, uvs, indices, normals }).applyToMesh(mesh);
    mesh.material = textMat(ctx.scene, name, tex, clear);
    mesh.receiveShadows = true;
    return mesh;
}
// One sign: a one-item atlas, placed and turned by the caller
const textPlane = (ctx, text, w, h, bg, fg) => atlasPlanes(ctx, text, [{ text }], w, h, bg, fg);

// A flat w x d quad lying face up, centred at (x, 0, z) in its own frame (w along x)
function bar(scene, w, d, x = 0, z = 0) {
    const q = MeshBuilder.CreateGround('bar', { width: w, height: d }, scene);
    q.bakeTransformIntoVertices(Matrix.Translation(x, 0, z));
    return q;
}
const box = (scene, w, h, d, x, y, z) => { const b = MeshBuilder.CreateBox('box', { width: w, height: h, depth: d }, scene); b.bakeTransformIntoVertices(Matrix.Translation(x, y, z)); return b; };
const merge = (name, parts) => { const m = Mesh.MergeMeshes(parts, true, true); m.name = name; return m; };
// Four bars outlining an L x W rectangle, lw wide
const outline = (scene, name, L, W, lw) => merge(name, [bar(scene, L, lw, 0, W / 2), bar(scene, L, lw, 0, -W / 2), bar(scene, lw, W, L / 2, 0), bar(scene, lw, W, -L / 2, 0)]);

// Many copies of one mesh as thin instances; p: { x, y (height), z, angle (about +y), sx, sy, sz, color }
function instanced(mesh, material, placements, parent) {
    const n = placements.length, m = new Float32Array(n * 16), c = placements.some((p) => p.color) ? new Float32Array(n * 4) : null;
    const S = new Vector3(), q = new Quaternion(), T = new Vector3(), M = new Matrix();
    placements.forEach((p, i) => {
        Quaternion.RotationAxisToRef(Vector3.UpReadOnly, p.angle ?? 0, q);
        Matrix.ComposeToRef(S.set(p.sx ?? 1, p.sy ?? 1, p.sz ?? 1), q, T.set(p.x, p.y ?? 0, p.z), M);
        M.copyToArray(m, i * 16);
        if (c) { const k = lin(p.color || '#ffffff'); c.set([k.r, k.g, k.b, 1], i * 4); }
    });
    mesh.thinInstanceSetBuffer('matrix', m, 16, true);
    if (c) mesh.thinInstanceSetBuffer('color', c, 4, true);
    Object.assign(mesh, { material, parent, receiveShadows: true });
    mesh.freezeWorldMatrix();
    return mesh;
}

// Offset every path point sideways (+ = left of travel, the server's Track.lateral); loops on the inside of a tight bend
// are folded to their crossing (scenery.js untangle). offset: one number or one per point
function offsetPoints(path, offset) {
    const n = path.length;
    return untangle(path, path.map((p, i) => {
        const a = path[(i - 1 + n) % n], b = path[(i + 1) % n], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, o = typeof offset === 'number' ? offset : offset[i];
        return { x: p.x - ((b.y - a.y) / l) * o, y: p.y + ((b.x - a.x) / l) * o };
    }));
}

// Flat bands between two sideways offsets of a path, on segments where keep(i), gathered into one vertex-coloured mesh
class Paint {
    constructor(ctx) { this.ctx = ctx; this.positions = []; this.colors = []; this.indices = []; }
    strip(path, from, to, y, keep, color) {
        const a = offsetPoints(path, from), b = offsetPoints(path, to), H = this.ctx.heights(path), c = lin(color), P = this.positions;
        for (let i = 0; i + 1 < path.length; i++) {
            if (!keep(i)) continue;
            const j = i + 1, k = P.length / 3, yi = y + H[i], yj = y + H[j];
            P.push(a[i].x, yi, a[i].y, b[i].x, yi, b[i].y, b[j].x, yj, b[j].y, a[j].x, yj, a[j].y);
            for (let q = 0; q < 4; q++) this.colors.push(c.r, c.g, c.b, 1);
            this.indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
        }
        return this;
    }
    mesh(name, parent) {
        const m = new Mesh(name, this.ctx.scene, parent), normals = this.positions.map((_, i) => (i % 3 === 1 ? 1 : 0)); // flat paint: straight up
        Object.assign(new VertexData(), { positions: this.positions, colors: this.colors, indices: this.indices, normals }).applyToMesh(m);
        m.material = pbr(this.ctx.scene, name, '#ffffff', { roughness: 0.7, backFaceCulling: false, zOffset: -2 }); // a strip's side depends on its offsets' order
        m.receiveShadows = true;
        m.freezeWorldMatrix();
        return m;
    }
}

// A trackMesh.js ribbon ({ position, uv, track, index }) as a mesh; track (lap, lateral metres) goes to uv2 for asphaltMaterial
function ribbon(scene, name, r, material, parent) {
    const m = new Mesh(name, scene, parent), normals = [];
    m.sideOrientation = Material.CounterClockWiseSideOrientation;
    VertexData.ComputeNormals(r.position, r.index, normals, { useRightHandedSystem: true }); // three.js winding: counter-clockwise front
    Object.assign(new VertexData(), { positions: r.position, indices: r.index, uvs: r.uv, uvs2: r.track, normals }).applyToMesh(m);
    Object.assign(m, { material, receiveShadows: true });
    m.freezeWorldMatrix();
    return m;
}

// The chequered timing line across the road at t.start
export function startLine(ctx) {
    const { scene, t, sc } = ctx, st = t.start;
    const tex = canvasTex(scene, 'start line', 16, 128, (g) => {
        for (let r = 0; r < 16; r++) for (let k = 0; k < 2; k++) { g.fillStyle = (r + k) % 2 ? '#111' : '#fff'; g.fillRect(k * 8, r * 8, 8, 8); }
    }, { nearest: true });
    const m = MeshBuilder.CreateGround('start line', { width: 2 * sc, height: t.width }, scene);
    m.material = pbr(scene, 'start line', '#ffffff', { albedoTexture: tex, roughness: 0.7, zOffset: -2 });
    m.position.set(st.x, Y.line + ctx.roadY(st.x, st.y, st.angle), st.y);
    m.rotation.y = -st.angle;
    m.receiveShadows = true;
    m.freezeWorldMatrix();
    return m;
}

// Grid slots: a white bar ahead of each car and its number (t.startPositions)
export function gridBoxes(ctx) {
    const { scene, t, sc } = ctx, root = new TransformNode('grid', scene), bars = [], nums = [];
    t.startPositions.forEach((g, i) => {
        const fx = Math.cos(g.angle), fy = Math.sin(g.angle), h = ctx.roadY(g.x, g.y, g.angle); // on the road (the original asked the pit lane)
        bars.push({ x: g.x + fx * 3 * sc, y: Y.line + h, z: g.y + fy * 3 * sc, angle: -g.angle });
        nums.push({ text: String(i + 1), x: g.x + fx * 4.6 * sc, y: Y.top + h, z: g.y + fy * 4.6 * sc, rotY: facing(g.angle), flat: true });
    });
    if (bars.length) {
        instanced(bar(scene, 0.4 * sc, 2.6 * sc), pbr(scene, 'grid bar', '#f2f2f2', { roughness: 0.7, zOffset: -2 }), bars, root).name = 'grid bars';
        atlasPlanes(ctx, 'grid numbers', nums, 1.6 * sc, 1.6 * sc, 'rgba(0,0,0,0)').parent = root;
    }
    return root;
}

// The pit lane: surfaces, paint, wall, boards, garages, boxes, stands. G = buildTrackGeometry(t).pit
export function buildPit(ctx, pit, G, mats = {}) {
    const { scene, t, sc, pitY, stage } = ctx, root = new TransformNode('pit', scene);
    const n = pit.path.length, ph = pit.width / 2, s = pit.trackSide, line = 0.3 * sc;
    const W = pit.widthAt, half = W.map((w) => w / 2), neg = (A) => A.map((v) => -v);
    const inner = (i) => i >= 1 && i <= n - 3; // end segments would use wrapped normals
    // The lane (its own width, 0 where it joins the road edge) and the apron to the road edge in the track's asphalt
    ribbon(scene, 'pit lane', G.lane, mats.lane || asphaltMaterial(scene, ctx.tex, t.build, sc, { pit: true }), root);
    ribbon(scene, 'pit apron', G.apron, mats.apron || asphaltMaterial(scene, ctx.tex, t.build, sc), root);
    // Pit wall on the track side, a solid box (the barriers behind the lane are track.walls)
    stage?.castShadows(ribbon(scene, 'pit wall', G.wall, pbr(scene, 'pit wall', '#9aa0a6', { roughness: 0.9 }), root));

    const paint = new Paint(ctx), lay = pitLayout(t);
    // White edges: the outer one all along; the track-side one too, except where the lane runs on the track's edge
    // (Track.js pit.onEdge): there the track's own line is the one line between them
    const edgeLine = (sd) => (i) => inner(i) && W[i] > line && !(sd === s && pit.onEdge?.[i]);
    paint.strip(pit.path, half.map((h) => h - line), half, Y.line, edgeLine(1), '#f2f2f2');
    paint.strip(pit.path, neg(half), half.map((h) => -h + line), Y.line, edgeLine(-1), '#f2f2f2');
    // Fast lane | working lane (white: PIT_WORK_LANE_M from the garage edge, as drive.js steers), the concrete working lane
    // from the garage edge to that line, and the garage-row edge (yellow)
    const onSpan = (i) => inner(i) && i >= lay.split.i0 && i < lay.split.i1, work = PIT_WORK_LANE_M * sc;
    const div = half.map((h) => -s * (h - work)); // the line's centre, + = the lane's left
    paint.strip(pit.path, div.map((d) => d - line / 2), div.map((d) => d + line / 2), Y.line, onSpan, '#f2f2f2');
    const wFrom = half.map((h, i) => (s > 0 ? -(h - 2 * line) : div[i] + line / 2)), wTo = half.map((h, i) => (s > 0 ? div[i] - line / 2 : h - 2 * line));
    paint.strip(pit.path, wFrom, wTo, Y.concrete, onSpan, '#8a8f96');
    const yA = half.map((h) => -s * (h - line)), yB = half.map((h) => -s * (h - 2 * line));
    paint.strip(pit.path, s > 0 ? yA : yB, s > 0 ? yB : yA, Y.line, onSpan, '#ffd400');
    paint.mesh('pit paint', root);
    // "Box, box": a blue stripe down the entry road to the limiter line, lit while your stop is called and the entry is near
    const limI = Math.max(2, pit.cum.findIndex((c) => c >= pit.limStart));
    const entryGuide = new Paint(ctx).strip(pit.path, half.map(() => -0.5 * sc), half.map(() => 0.5 * sc), Y.top, (i) => inner(i) && i < limI, '#3b82f6').mesh('pit entry guide', root);
    entryGuide.setEnabled(false);

    // Boards beside the lane and the limiter lines across it
    const at = (s0) => {
        const i = Math.max(1, pit.cum.findIndex((c) => c >= s0)), a = pit.path[i - 1], b = pit.path[i];
        return { x: b.x, y: b.y, angle: Math.atan2(b.y - a.y, b.x - a.x) };
    };
    const board = (s0, text, bg) => {
        const p = at(s0), b = side(p, p.angle, -s * (ph + 1 * sc)), m = textPlane(ctx, text, 3 * sc, 1.5 * sc, bg);
        m.position.set(b.x, 2 * sc + pitY(b.x, b.y), b.y);
        m.rotation.y = facing(p.angle);
        m.parent = root;
        m.freezeWorldMatrix();
    };
    board(pit.limStart, `PIT LIMIT ${pit.limitKmh || 80}`, '#1e5bd8');
    board(pit.limEnd, 'END LIMIT', '#1e5bd8');
    board(pit.cum[n - 3], 'PIT OUT', '#2a9d3f');
    instanced(bar(scene, 0.5 * sc, pit.width), pbr(scene, 'limit line', '#f2f2f2', { roughness: 0.7, zOffset: -2 }),
        [pit.limStart, pit.limEnd].map((s0) => { const p = at(s0); return { x: p.x, y: Y.line + pitY(p.x, p.y), z: p.y, angle: -p.angle }; }), root).name = 'limit lines';

    // Garages, canopy, boxes, their marks and the team stands on the pit wall
    const bays = [], signs = [], roofs = [], paintBox = [], outlines = [], codes = [];
    for (const g of lay.garages) {
        if (g.skip) continue;
        const h = pitY(g.x, g.y), info = ctx.teams?.[g.teamId] || { name: g.teamId };
        // Bay frame: x along the lane, +z away from it. Local +z turned by th is (sin th, cos th) = the lane's left normal
        // when th = -angle (garages on the left, trackSide < 0); on the right (trackSide > 0) th = PI - angle
        bays.push({ x: g.front.x, y: h, z: g.front.y, angle: s > 0 ? Math.PI - g.angle : -g.angle, color: teamColor(ctx, g.teamId) });
        const f = side(g.front, g.angle, s * 0.1 * sc);
        signs.push({ text: String(info.name).toUpperCase(), x: f.x, y: 6.4 * sc + h, z: f.y, rotY: s > 0 ? -g.angle : Math.PI - g.angle, bg: teamColor(ctx, g.teamId) });
    }
    for (const c of lay.canopy) roofs.push({ x: c.x, y: pitY(c.x, c.y) + 5.6 * sc, z: c.y, angle: -c.angle });
    for (const b of lay.boxes) {
        const h = pitY(b.x, b.y);
        paintBox.push({ x: b.x, y: Y.paint + h, z: b.y, angle: -b.angle, color: lin(teamColor(ctx, b.teamId)).scale(0.75) });
        outlines.push({ x: b.x, y: Y.line + h, z: b.y, angle: -b.angle });
        codes.push({ text: b.code, x: b.codeAt.x, y: Y.top + h, z: b.codeAt.y, rotY: facing(b.angle), flat: true });
    }
    const plain = bays.map((b) => ({ ...b, color: undefined }));
    const add = (name, make, mat, list) => (list.length ? Object.assign(instanced(make(), mat, list, root), { name }) : (mat.dispose(), null));
    const bayMesh = add('garages', () => merge('garages', [
        box(scene, 18 * sc, 6 * sc, 0.4 * sc, 0, 3 * sc, 4.8 * sc),            // back wall
        box(scene, 0.4 * sc, 6 * sc, 5 * sc, -8.8 * sc, 3 * sc, 2.5 * sc),      // side walls
        box(scene, 0.4 * sc, 6 * sc, 5 * sc, 8.8 * sc, 3 * sc, 2.5 * sc),
        box(scene, 18 * sc, 0.4 * sc, 5 * sc, 0, 6 * sc, 2.5 * sc),             // roof
    ]), pbr(scene, 'garage', '#2b2f36'), plain);
    if (bayMesh) stage?.castShadows(bayMesh);
    add('garage floors', () => box(scene, 17.2 * sc, 0.05 * sc, 4.6 * sc, 0, 0.03 * sc, 2.5 * sc), pbr(scene, 'garage floor', '#b9bec4', { roughness: 0.6 }), plain);
    // the lit back panel in team colour, facing the lane
    add('garage panels', () => { const p = MeshBuilder.CreatePlane('panel', { width: 16 * sc, height: 4.5 * sc, sideOrientation: Mesh.DOUBLESIDE }, scene); p.bakeTransformIntoVertices(Matrix.Translation(0, 2.6 * sc, 4.55 * sc)); return p; }, unlit(scene, 'garage panel'), bays);
    add('tyre stacks', () => merge('tyre stacks', [-6, -3.6, -1.2, 1.2, 3.6, 6].map((x) => {
        const c = MeshBuilder.CreateCylinder('stack', { diameter: 0.66 * sc, height: 1.2 * sc, tessellation: 10 }, scene);
        c.bakeTransformIntoVertices(Matrix.Translation(x * sc, 0.6 * sc, 3.8 * sc));
        return c;
    })), pbr(scene, 'tyre stack', '#151515', { roughness: 0.92 }), plain);
    const canopy = add('canopy', () => MeshBuilder.CreateBox('canopy', { width: 18 * sc, height: 0.2 * sc, depth: 1.5 * sc }, scene), pbr(scene, 'canopy', '#f2f2f2'), roofs);
    if (canopy) stage?.castShadows(canopy);
    add('boxes', () => bar(scene, BOX_M.len * sc, BOX_M.wide * sc), pbr(scene, 'box paint', '#ffffff', { roughness: 0.7, zOffset: -1 }), paintBox);
    // Car outline: four thin bars (5.4 x 2 m); T marks where the wheels stop, stems toward the car centre
    add('box outlines', () => outline(scene, 'box outlines', 5.4 * sc, 2 * sc, 0.15 * sc), pbr(scene, 'box line', '#f2f2f2', { roughness: 0.7, zOffset: -2 }), outlines);
    add('t marks', () => merge('t marks', [bar(scene, 0.12 * sc, 0.7 * sc), bar(scene, 0.5 * sc, 0.12 * sc, 0.3 * sc, 0)]), pbr(scene, 't mark', '#f2f2f2', { roughness: 0.7, zOffset: -2 }),
        lay.boxes.flatMap((b) => tMarks(b, sc).map((m, k) => ({ x: m.x, y: Y.line + pitY(m.x, m.y), z: m.y, angle: -m.angle + (k < 2 ? Math.PI : 0) }))));
    const stands = add('pit wall stands', () => merge('stands', [
        box(scene, 4 * sc, 1.1 * sc, 1.6 * sc, 0, 0.55 * sc, 0),                 // desk
        box(scene, 4.6 * sc, 0.15 * sc, 2.2 * sc, 0, 2.6 * sc, 0),               // roof
        box(scene, 0.12 * sc, 2.6 * sc, 0.12 * sc, -2.1 * sc, 1.3 * sc, 0),
        box(scene, 0.12 * sc, 2.6 * sc, 0.12 * sc, 2.1 * sc, 1.3 * sc, 0),
    ]), pbr(scene, 'stand', '#ffffff'), wallStands(t).map((w) => ({ x: w.x, y: pitY(w.x, w.y), z: w.y, angle: -w.angle, color: teamColor(ctx, w.teamId) })));
    if (stands) stage?.castShadows(stands);
    if (signs.length) atlasPlanes(ctx, 'garage signs', signs, 17 * sc, 1.6 * sc, '#888888').parent = root;
    if (codes.length) atlasPlanes(ctx, 'box codes', codes, 1.6 * sc, 1.2 * sc, 'rgba(0,0,0,0)').parent = root;
    for (const m of root.getChildMeshes()) m.freezeWorldMatrix();
    return { root, entryGuide };
}

// Your own box: a pulsing outline and a "BOX · NAME" sign, shown while `show` (the caller: from 500 m before the entry
// until you leave the lane). Rebuilt when the box changes
export function boxRing(ctx) {
    const { scene, sc } = ctx;
    let cur = null;
    const dispose = () => { cur?.root.dispose(false, true); cur = null; };
    return {
        update({ box, name = '', color = '#888888', show = false } = {}) {
            if (cur && cur.box !== box) dispose();
            if (!box) return;
            if (!cur) {
                const root = new TransformNode('box ring', scene), h = ctx.pitY(box.x, box.y);
                const ring = outline(scene, 'box ring', (BOX_M.len + 0.6) * sc, (BOX_M.wide + 0.6) * sc, 0.3 * sc);
                Object.assign(ring, { parent: root, material: unlit(scene, 'box ring', '#ffffff', { zOffset: -4 }) });
                ring.position.set(box.x, Y.top + 0.01 + h, box.y);
                ring.rotation.y = -box.angle;
                const sign = textPlane(ctx, `BOX · ${name.toUpperCase()}`, 6 * sc, 1.4 * sc, color);
                sign.parent = root;
                sign.position.set(box.x, 7 * sc + h, box.y);
                sign.rotation.y = facing(box.angle);
                cur = { root, ring, box };
            }
            cur.root.setEnabled(!!show);
            if (show) cur.ring.material.alpha = 0.55 + 0.45 * Math.sin(performance.now() / 180);
        },
        dispose,
    };
}

// Formation lap: your own grid slot outlined in your team colour once you're back at the grid (Game.updateFormation).
// slot: me.grid while forming up (null hides it); held: steady instead of pulsing
export function gridRing(ctx) {
    const { scene, sc } = ctx;
    let cur = null;
    const dispose = () => { cur?.mesh.dispose(false, true); cur = null; };
    return {
        update(slot, color = '#f4f5f7', held = false) {
            const key = slot && `${slot.x},${slot.y},${color}`;
            if (cur && cur.key !== key) dispose();
            if (!slot) return;
            if (!cur) {
                const mesh = outline(scene, 'grid ring', 6.4 * sc, 2.8 * sc, 0.25 * sc);
                mesh.material = unlit(scene, 'grid ring', color, { zOffset: -4 });
                mesh.position.set(slot.x, Y.top + 0.01 + ctx.roadY(slot.x, slot.y, slot.angle), slot.y);
                mesh.rotation.y = -slot.angle;
                cur = { mesh, key };
            }
            cur.mesh.material.alpha = held ? 1 : 0.6 + 0.4 * Math.sin(performance.now() / 180);
        },
        dispose,
    };
}

// ---------- pit crews: 17 people, tyres and a lollipop board at every car that is stopping (at most CREWS at once) ----------
function humanMesh(scene, sc) {
    const b = (w, h, d, x, y, z) => box(scene, w * sc, h * sc, d * sc, x * sc, y * sc, z * sc);
    const head = MeshBuilder.CreateSphere('head', { diameter: 0.3 * sc, segments: 6 }, scene);
    head.bakeTransformIntoVertices(Matrix.Translation(0, 1.68 * sc, 0));
    return merge('crew', [b(0.14, 0.8, 0.16, -0.1, 0.4, 0), b(0.14, 0.8, 0.16, 0.1, 0.4, 0), // legs
        b(0.42, 0.62, 0.24, 0, 1.12, 0), b(0.11, 0.6, 0.12, -0.28, 1.12, 0.05), b(0.11, 0.6, 0.12, 0.28, 1.12, 0.05), head]); // torso, arms, helmet
}

function newCrew(ctx, parent) {
    const { scene, sc } = ctx, root = new TransformNode('crew', scene);
    root.parent = parent;
    const people = humanMesh(scene, sc), tyres = MeshBuilder.CreateTorus('crew tyres', { diameter: 0.6 * sc, thickness: 0.24 * sc, tessellation: 10 }, scene);
    const ident = (n) => { const a = new Float32Array(n * 16); for (let i = 0; i < n; i++) Matrix.IdentityReadOnly.copyToArray(a, i * 16); return a; };
    const mats = { people: ident(17), tyres: ident(8) }, tc = new Float32Array(8 * 4);
    const dark = lin('#222222');
    for (let k = 0; k < 8; k++) tc.set([dark.r, dark.g, dark.b, 1], k * 4); // old tyres dark; the new ones' band colour is set per car
    people.thinInstanceSetBuffer('matrix', mats.people, 16, false);
    tyres.thinInstanceSetBuffer('matrix', mats.tyres, 16, false);
    tyres.thinInstanceSetBuffer('color', tc, 4, false);
    Object.assign(people, { parent: root, material: pbr(scene, 'crew', '#888888', { roughness: 0.7 }), receiveShadows: true, alwaysSelectAsActiveMesh: true });
    Object.assign(tyres, { parent: root, material: pbr(scene, 'crew tyre', '#ffffff', { roughness: 0.9 }), receiveShadows: true, alwaysSelectAsActiveMesh: true });
    ctx.stage?.castShadows(people);
    // Lollipop: group yawed to the box heading (local +x = forward); the mast tilts so the pole lowers forward; each board
    // hangs from a node that undoes the mast's lean, so it stays upright facing the arriving car
    const group = new TransformNode('lollipop', scene), mast = new TransformNode('mast', scene);
    group.parent = root; mast.parent = group;
    const pole = MeshBuilder.CreateCylinder('pole', { diameter: 0.06 * sc, height: 2.2 * sc }, scene);
    Object.assign(pole, { parent: mast, material: pbr(scene, 'pole', '#dddddd', { metallic: 0.5, roughness: 0.4 }) });
    pole.position.y = 1.1 * sc;
    const board = (text, bg) => {
        const hang = new TransformNode(text, scene), m = textPlane(ctx, text, 0.9 * sc, 0.9 * sc, bg);
        hang.parent = mast; hang.position.y = 2.3 * sc; m.parent = hang;
        return { hang, m };
    };
    const brake = board('BRAKE', '#e10600'), go = board('GO', '#2a9d3f');
    root.setEnabled(false);
    const pos = Array.from({ length: 17 }, () => ({ x: 0, y: 0 })), tpos = Array.from({ length: 8 }, () => ({ x: 0, y: 0 }));
    return { id: null, root, people, tyres, mats, tc, group, mast, brake, go, pos, tpos, spotsFor: null, spots: null, phase: '', outAt: -1, goUntil: 0, fresh: true, serviceAt: 0, served: false, marks: null, compound: null };
}

const lerpTo = (p, x, y, k) => { p.x += (x - p.x) * k; p.y += (y - p.y) * k; };

// gameState: { [id]: { box, inPit, stopPhase, teamId, compound } }; meId: your car; drawn(id): whether that car is drawn
export function createCrews(ctx) {
    const { scene, sc } = ctx, root = new TransformNode('pit crews', scene), crews = [], wanted = [];
    const garage = -(ctx.t.pit?.trackSide || 1), carScale = sc * Physics.CAR_SCALE; // crews stand round the (smaller) drawn car
    const T = { m: new Matrix(), q: new Quaternion(), v: new Vector3(), one: new Vector3(1, 1, 1), zero: Vector3.Zero() };
    const compoundColor = Object.fromEntries(Object.entries(COMPOUND_COLORS).map(([c, hex]) => [c, lin(hex)]));

    // Who needs a crew, best first: you, then cars in a stop (guide/service/hold/lane/out), then cars merely in the lane
    // or parked in quali; cars already holding a crew first in each pass, so a new stopper never takes one mid-stop
    function pick(gs, meId, drawn) {
        wanted.length = 0;
        const stopping = (p) => p.stopPhase && p.stopPhase !== 'wait';
        for (let pass = 0; pass < 3 && wanted.length < CREWS; pass++) for (let held = 1; held >= 0; held--) for (const id in gs) {
            const p = gs[id];
            if (!p.box || !drawn(id) || (!p.inPit && !p.stopPhase) || crews.some((c) => c.id === id) !== !!held) continue;
            const mine = id === meId;
            if ((pass === 0 && mine) || (pass === 1 && !mine && stopping(p)) || (pass === 2 && !mine && !stopping(p))) if (wanted.length < CREWS) wanted.push(id);
        }
    }
    // Crews are keyed by car id: cars already holding one keep it, free ones go to new stoppers, those of cars gone are freed
    function assign() {
        for (const c of crews) if (c.id !== null && !wanted.includes(c.id)) c.id = null;
        for (const id of wanted) {
            if (crews.some((c) => c.id === id)) continue;
            let free = crews.find((c) => c.id === null);
            if (!free && crews.length < CREWS) crews.push((free = newCrew(ctx, root)));
            if (free) Object.assign(free, { id, spots: null, phase: '', outAt: -1, goUntil: 0, served: false });
        }
    }

    function update(dt, gs, meId, drawn = () => true) {
        if (!gs || !ctx.t.pit) { for (const c of crews) c.root.setEnabled(false); return; }
        pick(gs, meId, drawn);
        assign();
        const now = performance.now(), k = 1 - Math.exp(-CREW_EASE * dt);
        for (const c of crews) {
            c.root.setEnabled(c.id !== null);
            if (c.id === null) continue;
            const p = gs[c.id], box = p.box, phase = p.stopPhase || '', h = ctx.pitY(box.x, box.y);
            if (!c.spots || c.spotsFor !== box) {
                c.spots = crew17(box, carScale, ctx.t.pit.trackSide); c.spotsFor = box; c.marks = tMarks(box, sc);
                c.people.material.albedoColor = lin(teamColor(ctx, p.teamId));
                c.group.position.set(c.spots[16].idle.x, h, c.spots[16].idle.y); c.group.rotation.y = -box.angle;
                const lean = Math.asin(-garage * 1.6 / 2.3); // the man stands off the car's line: the board hangs over the box centre line
                c.mast.rotation.x = lean;
                for (const b of [c.brake, c.go]) { b.hang.rotation.x = -lean; b.m.rotation.y = facing(box.angle) + box.angle; } // net yaw = facing()
                c.fresh = true;
            }
            if (compoundColor[p.compound] !== c.compound) {
                c.compound = compoundColor[p.compound];
                const col = c.compound || compoundColor.M;
                for (let j = 4; j < 8; j++) c.tc.set([col.r, col.g, col.b, 1], j * 4);
                c.tyres.thinInstanceBufferUpdated('color');
            }
            if (phase !== c.phase) {
                if (phase === 'service') { c.serviceAt = now; c.served = true; }
                if (phase === 'lane') c.served = false;
                if (phase === 'out' && c.phase) { c.outAt = now; c.goUntil = now + GO_BOARD_S * 1000; } else if (phase !== 'out') c.outAt = -1;
                c.phase = phase;
            }
            const working = phase === 'service' || phase === 'hold', released = phase === 'out' && c.outAt >= 0;
            const mid = phase === 'hold' || phase === 'out' || (phase === 'service' && now - c.serviceAt > MID_SERVICE_MS);
            const ox = -Math.sin(box.angle) * garage * STEP_BACK_M * sc, oy = Math.cos(box.angle) * garage * STEP_BACK_M * sc, kk = c.fresh ? 1 : k;
            for (let i = 0; i < 17; i++) {
                const s = c.spots[i], jack = s.role === 'jackF' || s.role === 'jackR', q = c.pos[i];
                const tgt = phase === 'service' || (phase === 'hold' && !jack) ? s.work : s.idle;
                lerpTo(q, tgt.x + (released ? ox : 0), tgt.y + (released ? oy : 0), kk);
                Quaternion.RotationAxisToRef(Vector3.UpReadOnly, -s.angle + Math.PI / 2, T.q);
                Matrix.ComposeToRef(T.one, T.q, T.v.set(q.x, h, q.y), T.m);
                T.m.copyToArray(c.mats.people, i * 16);
            }
            // Tyres: old ones come off the car at the wheels and go 1 m outward with the off-men from mid-service; new ones
            // ride with the on-men, then sit at the wheels. crew17's order is gun, off, on per wheel (FL, FR, RL, RR)
            T.q.copyFromFloats(0, 0, 0, 1);
            const oldOn = working || phase === 'out'; // before the stop the old tyres are still on the car (hidden in it)
            for (let w = 0; w < 4; w++) {
                const mark = c.marks[w], off = c.pos[w * 3 + 1], on = c.pos[w * 3 + 2], sg = w % 2 ? -1 : 1, oldT = c.tpos[w], newT = c.tpos[w + 4];
                if (mid) lerpTo(oldT, off.x - Math.sin(box.angle) * sg * OLD_TYRE_OUT_M * sc, off.y + Math.cos(box.angle) * sg * OLD_TYRE_OUT_M * sc, kk);
                else { oldT.x = mark.x; oldT.y = mark.y; }
                lerpTo(newT, mid ? mark.x : on.x, mid ? mark.y : on.y, kk);
                Matrix.ComposeToRef(oldOn ? T.one : T.zero, T.q, T.v.set(oldT.x, h + 0.3 * sc, oldT.y), T.m);
                T.m.copyToArray(c.mats.tyres, w * 16);
                Matrix.ComposeToRef(T.one, T.q, T.v.set(newT.x, h + 0.3 * sc, newT.y), T.m);
                T.m.copyToArray(c.mats.tyres, (w + 4) * 16);
            }
            c.people.thinInstanceBufferUpdated('matrix');
            c.tyres.thinInstanceBufferUpdated('matrix');
            if (c.fresh) for (const m of [c.people, c.tyres]) m.thinInstanceRefreshBoundingInfo(); // for the shadow casters' culling
            // Lollipop: red BRAKE while the car arrives, lowered during the service, green GO for 1 s after release
            const goOn = now < c.goUntil;
            c.mast.rotation.z = working ? -Math.PI / 2.2 : 0;
            c.brake.hang.setEnabled(!goOn && (phase === 'lane' || phase === 'guide' || phase === 'wait' || (!phase && !c.served)));
            c.go.hang.setEnabled(goOn);
            c.fresh = false;
        }
    }
    return { update, crews, dispose: () => { root.dispose(false, true); crews.length = 0; } };
}

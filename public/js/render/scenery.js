// Everything around the circuit drawn in Babylon: trees, grandstands, buildings, marshal posts, boards, floodlights, the
// landmark, mountains and sea (from scenery.js placeScenery), Monaco's tunnel, Suzuka's bridge and the medians between
// parallel roads. Repeated things are thin instances (one draw call a kind, a matrix and a colour per copy); one-off
// shapes are merged vertex data. Nothing here moves: world matrices and materials are frozen once built.
//
// Coordinates as the rest of the renderer: (x, height, z) = (game x, height, game y) in world units, right-handed scene.
// A three.js rotation.y = r is the same rotation here (Matrix.RotationY(r) takes +x to (cos r, 0, -sin r) in both).
//
// API. ctx = { scene, stage (stage.js), t (track), sc (world units a metre), roadY(x, y, angle?, hint?), heights(path)
// (per point road height; must know the smoothed centreline rp), groundY(x, y) (all heights in world units), Q (quality.js
// LEVELS entry), night (bool), theme (themes.js THEMES entry) }. tex and land are not needed here.
//   buildScenery(ctx, scen)       scen = placeScenery(t, Q.scenery, seedOf(t.id))
//   buildTunnels(ctx, rp, up, lap) rp, up = smoothPath(...); lap = buildTrackGeometry(t).lap
//   buildBridge(ctx, b)           b: one of t.bridges
//   buildMedians(ctx)             t.medians
// Each returns a TransformNode root: root.dispose(false, true) frees its meshes, materials and canvas textures.
// Helpers: offsetPoints(path, offset), wall(ctx, path, offset, height, keep, colorAt, bottom, opts),
// strip(ctx, path, from, to, y, keep, colorAt, opts), meshOf(ctx, name, positions, opts), solid(hex), freeze(root).
import { Material } from '@babylonjs/core/Materials/material.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import '@babylonjs/core/Meshes/thinInstanceMesh.js'; // Babylon 9 is tree-shaken: without it thinInstanceSetBuffer is a silent stub
import '@babylonjs/core/Meshes/instancedMesh.js'; // (createInstance: the lamp halos)
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial.js';
import { Effect } from '@babylonjs/core/Materials/effect.js';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Constants } from '@babylonjs/core/Engines/constants.js';
import { untangle } from '../scenery.js';
import { nightOf } from '../themes.js';
import { LAYER_Y } from '../trackMesh.js';

const lin = (hex) => Color3.FromHexString(hex).toLinearSpace();
export const solid = (hex) => { const c = lin(hex); return () => c; };
const alternate = (h1, h2) => { const a = lin(h1), b = lin(h2); return (i) => (i % 2 ? a : b); };

const pbr = (scene, name, hex, more = {}) => {
    const m = new PBRMaterial(name, scene);
    Object.assign(m, { albedoColor: lin(hex), metallic: 0, roughness: 1, ...more });
    return m;
};

// The scenery never moves: every world matrix worked out once (parents before children), every material compiled once
export function freeze(root) {
    for (const n of [root, ...root.getDescendants(false)]) n.freezeWorldMatrix();
    for (const m of root.getChildMeshes(false)) m.material?.freeze();
    return root;
}

// A canvas painted once into a texture (windows, the crowd, board text). In sRGB like any photo
function canvasTex(scene, name, w, h, paint) {
    const tex = new DynamicTexture(name, { width: w, height: h }, scene, true);
    paint(tex.getContext());
    tex.update();
    return tex;
}
const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const windowsTexture = (scene) => canvasTex(scene, 'windows', 64, 128, (g) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 64, 128);
    g.fillStyle = '#5d6a78';
    for (let y = 6; y < 124; y += 12) for (let x = 5; x < 60; x += 12) g.fillRect(x, y, 7, 7);
});
// Night: the same window grid, a share of them lit warm (an emissive map: lit windows glow, the rest stay dark)
const litWindowsTexture = (scene, share) => canvasTex(scene, 'lit windows', 64, 128, (g) => {
    const rnd = rng(11);
    g.fillStyle = '#000000'; g.fillRect(0, 0, 64, 128);
    for (let y = 6; y < 124; y += 12) for (let x = 5; x < 60; x += 12) {
        if (rnd() >= share) continue;
        g.fillStyle = ['#ffd9a0', '#ffe9c4', '#cfe0ff'][Math.floor(rnd() * 3)];
        g.fillRect(x, y, 7, 7);
    }
});
const crowdTexture = (scene) => canvasTex(scene, 'crowd', 256, 64, (g) => {
    g.fillStyle = '#2a2f38'; g.fillRect(0, 0, 256, 64);
    const cols = ['#e63946', '#f1faee', '#ffd166', '#118ab2', '#ef476f', '#06d6a0', '#ff8c42', '#ffffff'], rnd = rng(3);
    for (let y = 1; y < 64; y += 3) for (let x = 1; x < 256; x += 3) if (rnd() < 0.85) { g.fillStyle = cols[Math.floor(rnd() * cols.length)]; g.fillRect(x, y, 2, 2); }
});

// Many copies of one mesh in one draw call. items: { x, y (height), z, angle (about +y), sx, sy, sz, color (hex) }
const S = new Vector3(), T = new Vector3(), q = new Quaternion(), M = new Matrix(), UP = Vector3.Up();
function thin(mesh, items) {
    const m = new Float32Array(items.length * 16), c = items[0].color ? new Float32Array(items.length * 4) : null;
    items.forEach((p, i) => {
        S.set(p.sx ?? 1, p.sy ?? 1, p.sz ?? 1);
        Quaternion.RotationAxisToRef(UP, p.angle ?? 0, q);
        T.set(p.x, p.y ?? 0, p.z);
        Matrix.ComposeToRef(S, q, T, M);
        M.copyToArray(m, i * 16);
        if (c) { const k = lin(p.color); c.set([k.r, k.g, k.b, 1], i * 4); }
    });
    mesh.thinInstanceSetBuffer('matrix', m, 16, true);
    if (c) mesh.thinInstanceSetBuffer('color', c, 4, true);
    return mesh;
}

// LibreCorsa's lamp glow (venue-night-lighting.ts glowSprite: white at the centre, 0.8 at 18 %, 0.22 at 45 %, none at the
// edge, in sRGB) for the masts' halos; instanced billboards, so the world matrix comes per instance
Effect.ShadersStore.lampGlowVertexShader = `precision highp float;
attribute vec3 position; attribute vec2 uv;
#include<instancesDeclaration>
uniform mat4 viewProjection; varying vec2 vUV;
void main(void) {
#include<instancesVertex>
    vUV = uv; gl_Position = viewProjection * finalWorld * vec4(position, 1.0);
}`;
Effect.ShadersStore.lampGlowFragmentShader = `precision highp float;
varying vec2 vUV; uniform vec3 color;
void main(void) {
    float r = length(vUV - 0.5) * 2.0;
    float a = r < 0.18 ? mix(1.0, 0.8, r / 0.18) : r < 0.45 ? mix(0.8, 0.22, (r - 0.18) / 0.27) : mix(0.22, 0.0, clamp((r - 0.45) / 0.55, 0.0, 1.0));
    gl_FragColor = vec4(color * pow(a, 2.2), 1.0);
}`;

// Many text planes, one canvas atlas, one mesh. items: { text, x, y (height), z, rotY, bg }
function atlasPlanes(scene, name, items, w, h, bg, fg = '#fff') {
    const cell = 64, cols = 8, rows = Math.ceil(items.length / cols), aspect = w / h, cw = cell * aspect;
    const tex = canvasTex(scene, name, Math.ceil(cols * cw), rows * cell, (g) => items.forEach((it, i) => {
        const x = (i % cols) * cw, y = Math.floor(i / cols) * cell;
        g.fillStyle = it.bg || bg; g.fillRect(x, y, cw, cell);
        g.fillStyle = fg; g.font = `bold ${cell * 0.6}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(it.text, x + cw / 2, y + cell / 2, cw * 0.9);
    }));
    const positions = [], uvs = [], indices = [];
    items.forEach((it, i) => {
        const c = Math.cos(it.rotY), s = Math.sin(it.rotY), u0 = (i % cols) / cols, v0 = 1 - (Math.floor(i / cols) + 1) / rows;
        for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { // a plane facing +z, turned about +y, moved into place
            const lx = (u - 0.5) * w;
            positions.push(it.x + c * lx, it.y + (v - 0.5) * h, it.z - s * lx);
            uvs.push(u0 + u / cols, v0 + v / rows);
        }
        indices.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    });
    return meshOf({ scene }, name, positions, { uvs, indices, material: pbr(scene, name, '#ffffff', { albedoTexture: tex, roughness: 0.6 }) });
}

// A mesh from triangle soup (three.js style: counter-clockwise from the front, normals worked out right-handed).
// opts: col (one Color3 a vertex), color (hex, when no col), uvs, indices (else 0..n), alpha, emissive (hex), material
export function meshOf(ctx, name, positions, opts = {}) {
    const { scene } = ctx, mesh = new Mesh(name, scene), vd = new VertexData();
    mesh.sideOrientation = Material.CounterClockWiseSideOrientation; // a right-handed scene's Mesh expects clockwise fronts
    vd.positions = positions;
    vd.indices = opts.indices || Array.from({ length: positions.length / 3 }, (_, i) => i);
    if (opts.uvs) vd.uvs = opts.uvs;
    if (opts.col) vd.colors = opts.col.flatMap((c) => [c.r, c.g, c.b, 1]);
    vd.normals = [];
    VertexData.ComputeNormals(positions, vd.indices, vd.normals, { useRightHandedSystem: true });
    vd.applyToMesh(mesh);
    const m = opts.material || pbr(scene, name, opts.color || '#ffffff', { roughness: 0.9 });
    m.backFaceCulling = false;
    m.twoSidedLighting = true; // walls and slabs are seen from both sides
    if (opts.alpha !== undefined) { m.alpha = opts.alpha; m.disableDepthWrite = true; }
    if (opts.emissive) m.emissiveColor = lin(opts.emissive);
    mesh.material = m;
    mesh.receiveShadows = true;
    return mesh;
}

// Offset every path point sideways (positive = left of travel in screen space); offset: one number or one per point.
// On the inside of a bend tighter than the offset the line folds back on itself in a loop; untangle (scenery.js) moves
// the loop's points to where it crosses itself, so nothing drawn from them lies across the road
export function offsetPoints(path, offset) {
    const n = path.length;
    return untangle(path, path.map((p, i) => {
        const prev = path[(i - 1 + n) % n], next = path[(i + 1) % n];
        let dx = next.x - prev.x, dy = next.y - prev.y;
        const len = Math.hypot(dx, dy) || 1;
        dx /= len; dy /= len;
        const o = typeof offset === 'number' ? offset : offset[i];
        return { x: p.x - dy * o, y: p.y + dx * o };
    }));
}

// Vertical wall at one sideways offset, on segments where keep(i); height and bottom (over the road): one or per point
export function wall(ctx, path, offset, height, keep, colorAt, bottom = 0, opts = {}) {
    const a = offsetPoints(path, offset), H = ctx.heights(path), pos = [], col = [];
    for (let i = 0; i < path.length; i++) {
        if (!keep(i)) continue;
        const j = (i + 1) % path.length;
        const c = colorAt(i), hi = H[i] + (bottom[i] ?? bottom), hj = H[j] + (bottom[j] ?? bottom), di = height[i] ?? height, dj = height[j] ?? height;
        pos.push(a[i].x, hi, a[i].y, a[j].x, hj, a[j].y, a[j].x, hj + dj, a[j].y,
                 a[i].x, hi, a[i].y, a[j].x, hj + dj, a[j].y, a[i].x, hi + di, a[i].y);
        for (let k = 0; k < 6; k++) col.push(c);
    }
    return pos.length ? meshOf(ctx, opts.name || 'wall', pos, { ...opts, col }) : null;
}

// Flat band between two sideways offsets, y over the road, on segments where keep(i)
export function strip(ctx, path, from, to, y, keep, colorAt, opts = {}) {
    const a = offsetPoints(path, from), b = offsetPoints(path, to), H = ctx.heights(path), pos = [], col = [];
    for (let i = 0; i < path.length; i++) {
        if (!keep(i)) continue;
        const j = (i + 1) % path.length, c = colorAt(i), yi = y + H[i], yj = y + H[j];
        pos.push(a[i].x, yi, a[i].y, b[i].x, yi, b[i].y, b[j].x, yj, b[j].y,
                 a[i].x, yi, a[i].y, b[j].x, yj, b[j].y, a[j].x, yj, a[j].y);
        for (let k = 0; k < 6; k++) col.push(c);
    }
    return pos.length ? meshOf(ctx, opts.name || 'strip', pos, { ...opts, col }) : null;
}

const add = (root, ...meshes) => { for (const m of meshes) if (m) m.parent = root; };

// Everything around the track, from scenery.js's placements, in the circuit's style (themes.js): one draw per kind
const PALETTES = {
    leaf: ['#2f6b2a', '#3a7a2f', '#2a5f27', '#457f33'], broad: ['#3f7d2c', '#4c8a33', '#5a9438', '#36702a', '#6a9a3a'],
    town: ['#f2e6cf', '#e8cfa8', '#f0d9c4', '#e9b9a0', '#f7f1e3', '#d9c3a5', '#c9a27e'], sky: ['#9aa3ab', '#b8bec4', '#7f8a96', '#c9ccd0', '#8fa3b8', '#a8b5c2'],
};
export function buildScenery(ctx, scen) {
    const { scene, stage, t, sc, groundY, Q, night, theme } = ctx, root = new TransformNode('scenery', scene);
    const hi = Q.scenery >= 1, seg = (lo, high) => (hi ? high : lo); // high: rounder trees and hills
    const pick = (list, x, y) => list[Math.abs(Math.floor(x * 0.37 + y * 0.61)) % list.length];
    // One thin-instanced kind: make(name) builds the source mesh, mat() its material (only built when there are items)
    const kind = (name, make, mat, items, cast = true) => {
        if (!items.length) return null;
        const mesh = thin(make(name), items);
        mesh.material = mat();
        mesh.parent = root;
        mesh.receiveShadows = true;
        if (cast) stage?.castShadows(mesh);
        return mesh;
    };
    const cyl = (top, bottom, height, tess) => (name) => MeshBuilder.CreateCylinder(name, { diameterTop: top * sc, diameterBottom: bottom * sc, height: height * sc, tessellation: tess }, scene);
    const box = (w, h, d) => (name) => MeshBuilder.CreateBox(name, { width: w, height: h, depth: d, wrap: true }, scene);

    // Trees: pine (cone), broadleaf (round crown), palm (tall trunk, flat crown); greens vary tree to tree
    const TR = { pine: [[], []], broad: [[], []], palm: [[], []] };
    for (const tr of scen.trees) {
        const k = tr.size === 2 ? 1.5 : 1, h = groundY(tr.x, tr.y), [trunks, crowns] = TR[tr.kind] || TR.pine, s = { sx: k, sy: k, sz: k };
        if (tr.kind === 'palm') {
            trunks.push({ x: tr.x, y: 5 * sc * k + h, z: tr.y, ...s });
            crowns.push({ x: tr.x, y: 10.2 * sc * k + h, z: tr.y, angle: tr.x, ...s, color: pick(PALETTES.leaf, tr.x, tr.y) });
        } else if (tr.kind === 'broad') {
            trunks.push({ x: tr.x, y: 2.2 * sc * k + h, z: tr.y, ...s });
            crowns.push({ x: tr.x, y: 6.8 * sc * k + h, z: tr.y, angle: tr.y, sx: k, sy: k * 0.85, sz: k, color: pick(PALETTES.broad, tr.x, tr.y) });
        } else {
            trunks.push({ x: tr.x, y: 2 * sc * k + h, z: tr.y, ...s });
            crowns.push({ x: tr.x, y: 7 * sc * k + h, z: tr.y, ...s, color: pick(PALETTES.leaf, tr.x, tr.y) });
        }
    }
    const bark = () => pbr(scene, 'bark', '#5b3a1e'), leaves = () => pbr(scene, 'leaves', '#ffffff');
    kind('pine trunks', cyl(0.8, 1, 4, seg(5, 8)), bark, TR.pine[0]);
    kind('pines', cyl(0, 6, 9, seg(7, 14)), leaves, TR.pine[1]);
    kind('broadleaf trunks', cyl(0.9, 1.2, 4.4, seg(5, 8)), bark, TR.broad[0]);
    kind('broadleaves', (name) => MeshBuilder.CreateIcoSphere(name, { radius: 4.2 * sc, subdivisions: seg(1, 2), flat: true }, scene), leaves, TR.broad[1]);
    kind('palm trunks', cyl(0.5, 0.8, 10, seg(5, 8)), () => pbr(scene, 'palm bark', '#8a6a48'), TR.palm[0]);
    kind('palms', cyl(0, 8, 1.6, seg(8, 16)), leaves, TR.palm[1]);

    // Buildings: a unit box each, scaled; windows tinted by the building's colour; sunk 6 m so slopes don't lift them
    const town = theme.city === 2;
    kind('buildings', box(1, 1, 1), () => {
        const m = pbr(scene, 'buildings', '#ffffff', { albedoTexture: windowsTexture(scene), roughness: 0.8 });
        if (night) { m.emissiveTexture = litWindowsTexture(scene, nightOf(t.id).windows); m.emissiveColor = Color3.White(); }
        return m;
    }, scen.buildings.map((b) => ({
        x: b.x, y: groundY(b.x, b.y) + ((b.h - 6) / 2) * sc, z: b.y, angle: -b.angle, sx: b.w * sc, sy: (b.h + 6) * sc, sz: b.d * sc,
        color: ((list) => list[Math.floor(b.tone * list.length) % list.length])(town ? PALETTES.town : PALETTES.sky), // (sky has 6: a % 7 index left one in 7 uncoloured, and the world build threw)
    })));

    // Grandstands: the stand, and its seat deck full of people
    const at = (p, y, angle = -p.angle) => ({ x: p.x, y: y + groundY(p.x, p.y), z: p.y, angle });
    kind('grandstands', box(60 * sc, 8 * sc, 12 * sc), () => pbr(scene, 'grandstand', '#9aa0a6'), scen.grandstands.map((s) => at(s, 4 * sc)));
    kind('crowd', box(58 * sc, 0.6 * sc, 10 * sc), () => pbr(scene, 'crowd', '#ffffff', { albedoTexture: crowdTexture(scene) }), scen.grandstands.map((s) => at(s, 8.2 * sc)));

    // Billboards on the straights, and the 300 / 200 / 100 m boards before the slow corners: one atlas each, the front
    // (not the mirrored back) toward the track
    const facing = (b, y, bg) => ({ text: b.text, x: b.x, y: y + groundY(b.x, b.y), z: b.y, rotY: b.side > 0 ? Math.PI - b.angle : -b.angle, bg });
    if (scen.billboards.length) add(root, atlasPlanes(scene, 'billboards', scen.billboards.map((b) => facing(b, 2.5 * sc, ['#d62828', '#1e5bd8', '#2a9d3f', '#111827'][b.text.length % 4])), 12 * sc, 3 * sc, '#111827'));
    if (scen.boards.length) add(root, atlasPlanes(scene, 'distance boards', scen.boards.map((b) => facing(b, 1.6 * sc, '#1b2a4a')), 1.6 * sc, 1.2 * sc, '#1b2a4a'));

    // Marshal posts: small orange huts behind the barrier
    kind('marshal posts', box(2.2 * sc, 2.6 * sc, 2.2 * sc), () => pbr(scene, 'marshal post', '#f08a24'), scen.posts.map((p) => at(p, 1.3 * sc)));

    // Night: floodlight masts behind the barrier, as LibreCorsa's (venue-night-lighting.ts, reused with the LibreCorsa
    // team's permission): a slim six-sided pole, a bar of lamps across its head tilted 32° down at the road (a dark body
    // whose lamps glow LAMP_COLOR at 9, so they bloom), and a 5.5 m additive glow round each head. The masts light
    // nothing themselves: the floodlit key light (stage.js) is all of them, shadowed
    if (night && scen.floodlights.length) {
        const MAST_M = 24, LAMP = '#fff4e2', toward = (f) => ({ x: f.side * Math.sin(f.angle), z: -f.side * Math.cos(f.angle) });
        const base = (f) => ({ x: f.x, y: groundY(f.x, f.y), z: f.y });
        kind('floodlight masts', (name) => {
            const m = MeshBuilder.CreateCylinder(name, { diameterTop: 0.22 * sc, diameterBottom: 0.34 * sc, height: MAST_M * sc, tessellation: 6 }, scene);
            m.bakeTransformIntoVertices(Matrix.Translation(0, (MAST_M / 2) * sc, 0));
            return m;
        }, () => pbr(scene, 'floodlight mast', '#3a3d44', { roughness: 0.6, metallic: 0.4 }), scen.floodlights.map(base), false);
        const heads = scen.floodlights.map((f) => {
            const o = base(f), d = toward(f);
            return { x: o.x + d.x * 0.25 * sc, y: o.y + MAST_M * sc, z: o.z + d.z * 0.25 * sc, angle: Math.atan2(d.x, d.z), d };
        });
        kind('floodlight lamps', (name) => {
            const m = MeshBuilder.CreateBox(name, { width: 1.9 * sc, height: 0.5 * sc, depth: 0.16 * sc }, scene);
            m.bakeTransformIntoVertices(Matrix.RotationX(0.56)); // its face (+z) 32° down
            return m;
        }, () => pbr(scene, 'floodlight lamps', '#1b1c20', { roughness: 0.5, emissiveColor: lin(LAMP), emissiveIntensity: 9 }), heads, false);
        // the halo: one billboard square per head, LibreCorsa's PointsMaterial (lamp colour x its glow sprite x 0.55, added
        // to what is behind it), the sprite's radial stops worked out in the shader
        const halo = MeshBuilder.CreatePlane('floodlight glow', { size: 5.5 * sc }, scene);
        halo.billboardMode = Mesh.BILLBOARDMODE_ALL;
        halo.isPickable = false;
        halo.parent = root;
        const hm = new ShaderMaterial('floodlight glow', scene, { vertex: 'lampGlow', fragment: 'lampGlow' }, { attributes: ['position', 'uv'], uniforms: ['worldViewProjection', 'world', 'viewProjection', 'color'], needAlphaBlending: true });
        const lc = lin(LAMP);
        hm.setColor3('color', lc.scale(0.55));
        Object.assign(hm, { alphaMode: Constants.ALPHA_ONEONE, disableDepthWrite: true, backFaceCulling: false });
        halo.material = hm;
        heads.forEach((h, i) => {
            const at = new Vector3(h.x + h.d.x * 0.2 * sc, h.y - 0.1 * sc, h.z + h.d.z * 0.2 * sc);
            const h2 = i === 0 ? halo : halo.createInstance(`glow ${i}`);
            h2.position = at;
            h2.billboardMode = Mesh.BILLBOARDMODE_ALL;
        });
    }

    if (scen.landmark) buildLandmark(ctx, scen.landmark).parent = root;

    // Far off: mountains ringing the horizon (Spa, Spielberg, Monaco), the sea under it all (coast and river circuits)
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of t.path) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
    const cx = (minX + maxX) / 2, cz = (minY + maxY) / 2, R = Math.max(maxX - minX, maxY - minY) / 2 + 5000;
    const low = Math.min(...(t.z || [0])) * sc;
    if (theme.mountains) {
        const peaks = [];
        for (let k = 0; k < 28; k++) {
            // the whole base 600 m+ past the track's extent, so no slope reaches it; within the fog's reach so they show
            const a = (k / 28) * Math.PI * 2, hgt = (220 + ((k * 53) % 9) * 45) * sc, r = R - 5000 + 600 * sc + hgt * 1.2 + ((k * 37) % 10) * 60 * sc;
            peaks.push({ x: cx + Math.cos(a) * r, y: low + hgt / 2, z: cz + Math.sin(a) * r, sx: hgt * 1.2, sy: hgt, sz: hgt * 1.2, angle: a, color: (night ? ['#141b26', '#18202b', '#1c2430'] : ['#6f8a6a', '#7a8f7c', '#8796a0'])[k % 3] }); // night: silhouettes
        }
        kind('mountains', (name) => MeshBuilder.CreateCylinder(name, { diameterTop: 0, diameterBottom: 2, height: 1, tessellation: seg(6, 16) }, scene), () => pbr(scene, 'mountains', '#ffffff'), peaks, false);
    }
    if (theme.sea) {
        const sea = MeshBuilder.CreateGround('sea', { width: R * 8, height: R * 8 }, scene);
        sea.position.set(cx, low - 2 * sc, cz);
        sea.material = pbr(scene, 'sea', '#2f6f9a', { roughness: 0.35, metallic: 0.1 });
        sea.receiveShadows = true;
        sea.parent = root;
    }
    return freeze(root);
}

// Suzuka's Ferris wheel and COTA's observation tower: the steel merged into one mesh, the wheel's cabins thin instances
function buildLandmark(ctx, l) {
    const { scene, stage, sc: s, groundY } = ctx, g = new TransformNode('landmark', scene), parts = [];
    const steel = pbr(scene, 'landmark steel', '#e8e8e8', { roughness: 0.6, metallic: 0.3 });
    const cyl = (top, bottom, height, tessellation) => MeshBuilder.CreateCylinder('part', { diameterTop: top, diameterBottom: bottom, height, tessellation }, scene);
    if (l.kind === 'wheel') {
        const R = 28 * s, hub = R + 6 * s;
        const ring = MeshBuilder.CreateTorus('ring', { diameter: 2 * R, thickness: 1.2 * s, tessellation: 48 }, scene);
        ring.rotation.x = Math.PI / 2; // Babylon's torus lies flat; the wheel stands in the x-y plane
        ring.position.y = hub;
        parts.push(ring);
        for (let k = 0; k < 8; k++) {
            const spoke = cyl(0.5 * s, 0.5 * s, 2 * R, 4);
            spoke.position.y = hub; spoke.rotation.z = (k / 8) * Math.PI;
            parts.push(spoke);
        }
        for (const d of [-1, 1]) {
            const leg = cyl(1.2 * s, 1.8 * s, R + 8 * s, 6);
            leg.position.set(d * R * 0.35, hub / 2, 0); leg.rotation.z = d * 0.33;
            parts.push(leg);
        }
        const cabins = [];
        for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; cabins.push({ x: Math.cos(a) * R, y: hub + Math.sin(a) * R - 2 * s, z: 0, color: ['#e63946', '#ffd166', '#118ab2', '#06d6a0'][k % 4] }); }
        const cab = thin(MeshBuilder.CreateBox('wheel cabins', { size: 2.5 * s }, scene), cabins);
        cab.material = pbr(scene, 'cabins', '#ffffff', { roughness: 0.6 });
        cab.receiveShadows = true;
        cab.parent = g;
        stage?.castShadows(cab);
    } else { // COTA: a slim tower with a red canopy fanning down from its top
        const tower = cyl(4 * s, 6 * s, 77 * s, 8);
        tower.position.y = 38.5 * s;
        const deck = cyl(16 * s, 16 * s, 3 * s, 12);
        deck.position.y = 72 * s;
        parts.push(tower, deck);
        const veil = MeshBuilder.CreateCylinder('canopy', { diameterTop: 0, diameterBottom: 60 * s, height: 75 * s, tessellation: 18, cap: Mesh.NO_CAP, sideOrientation: Mesh.DOUBLESIDE }, scene);
        veil.position.y = 38 * s;
        veil.material = pbr(scene, 'canopy', '#d62828', { alpha: 0.55, roughness: 0.7 });
        veil.parent = g;
    }
    const frame = Mesh.MergeMeshes(parts, true, true);
    frame.name = 'landmark frame';
    frame.material = steel;
    frame.receiveShadows = true;
    frame.parent = g;
    stage?.castShadows(frame);
    g.position.set(l.x, groundY(l.x, l.y), l.y);
    g.rotation.y = -l.angle;
    return g;
}

// Monaco's tunnel (OSM tunnel=yes, Track.js t.tunnels): concrete side walls on the barrier line (where cars stop), a
// roof slab that shades the road, portal faces at both ends and a strip of lamps along the roof
const TUNNEL_ROOF_M = 6.5, TUNNEL_SLAB_M = 2;
export function buildTunnels(ctx, rp, up, lap) {
    const { scene, stage, t, sc } = ctx, root = new TransformNode('tunnels', scene), m = rp.length, total = t.cum[t.path.length], H = ctx.heights(rp);
    const roof = TUNNEL_ROOF_M * sc, top = roof + TUNNEL_SLAB_M * sc;
    // walls where the physics barrier is (at most 8 m past the white line), along the smooth curve like the road
    const ER = up(t.edgeR), EL = up(t.edgeL), R = up(t.barrierR).map((b, k) => Math.min(b, ER[k] + 8 * sc)), L = up(t.barrierL).map((b, k) => -Math.min(b, EL[k] + 8 * sc));
    const inside = lap.map((l) => { const c = (l * sc + t.startS) % total; return t.tunnels.some(([a, b]) => c >= a && c <= b); });
    const keep = (k) => inside[k] && inside[(k + 1) % m];
    const concrete = solid('#9d988d'), slab = solid('#76726a');
    add(root, wall(ctx, rp, R, top, keep, concrete, 0, { name: 'tunnel wall' }), wall(ctx, rp, L, top, keep, concrete, 0, { name: 'tunnel wall' }));
    const under = strip(ctx, rp, L, R, roof, keep, slab, { name: 'tunnel roof' });
    if (under) stage?.castShadows(under);
    add(root, under, strip(ctx, rp, L, R, top, keep, slab, { name: 'tunnel top' }));
    // one lamp every 10 m (4 points of the 2.5 m curve)
    add(root, strip(ctx, rp, -0.25 * sc, 0.25 * sc, roof - 0.05 * sc, (k) => keep(k) && k % 4 === 0, solid('#fff1c4'), { name: 'tunnel lamps', emissive: '#ffe7a8' }));
    // Portals: the slab's end faces above each mouth
    const PL = offsetPoints(rp, L), PR = offsetPoints(rp, R), pos = [];
    for (let k = 0; k < m; k++) {
        if (inside[k] === inside[(k - 1 + m) % m]) continue; // a mouth: the first point inside, or the first past the end
        const y0 = H[k] + roof, y1 = H[k] + top;
        pos.push(PL[k].x, y0, PL[k].y, PR[k].x, y0, PR[k].y, PR[k].x, y1, PR[k].y, PL[k].x, y0, PL[k].y, PR[k].x, y1, PR[k].y, PL[k].x, y1, PL[k].y);
    }
    if (pos.length) add(root, meshOf(ctx, 'tunnel portals', pos, { color: '#76726a' }));
    return freeze(root);
}

// Suzuka's overpass, as in the photos, all from the server's bridge geometry (Track.js buildBridges): a skew concrete deck
// whose ends rest on the cutting walls, parapets with a blue band and a light catch fence along its sides, the lower
// road's cutting lined with concrete walls that follow its curve, and grass along the top of each wall joining it to the
// ground. The physics stops cars at the same parapets and walls.
const DECK_M = 1.2, BERM_M = 16;
export function buildBridge(ctx, b) {
    const { scene, stage, sc, groundY } = ctx, root = new TransformNode('bridge', scene);
    const deck = DECK_M * sc, top = b.upper.h * sc; // deck top: at the road height, just under the asphalt (LAYER_Y.road)
    const solidMesh = (name, pos, color, opts = {}) => {
        const mesh = meshOf(ctx, name, pos, { color, ...opts });
        mesh.parent = root;
        if (opts.alpha === undefined) stage?.castShadows(mesh);
    };
    const quad = (pos, a, b2, c, d) => pos.push(a.x, a.h, a.y, b2.x, b2.h, b2.y, c.x, c.h, c.y, a.x, a.h, a.y, c.x, c.h, c.y, d.x, d.h, d.y);
    const at = (p, h) => ({ x: p.x, y: p.y, h });

    // Deck: the parallelogram between the upper road's edges and the walls, 1.2 m deep
    const C = b.corners, slab = [];
    quad(slab, at(C[0], top), at(C[1], top), at(C[2], top), at(C[3], top));
    quad(slab, at(C[0], top - deck), at(C[1], top - deck), at(C[2], top - deck), at(C[3], top - deck));
    for (let k = 0; k < 4; k++) { const p = C[k], q2 = C[(k + 1) % 4]; quad(slab, at(p, top - deck), at(q2, top - deck), at(q2, top), at(p, top)); }
    solidMesh('bridge deck', slab, '#c9c4ba');

    // Parapets along both sides of the deck: concrete, a blue band, a light catch fence above
    const parapet = [], band = [], fence = [];
    for (const [p, q2] of [[C[0], C[1]], [C[3], C[2]]]) {
        quad(parapet, at(p, top), at(q2, top), at(q2, top + 0.8 * sc), at(p, top + 0.8 * sc));
        quad(band, at(p, top + 0.8 * sc), at(q2, top + 0.8 * sc), at(q2, top + 1.1 * sc), at(p, top + 1.1 * sc));
        quad(fence, at(p, top + 1.1 * sc), at(q2, top + 1.1 * sc), at(q2, top + 3 * sc), at(p, top + 3 * sc));
    }
    solidMesh('bridge parapets', parapet, '#d9d6cf');
    solidMesh('bridge band', band, '#1e5bd8');
    solidMesh('bridge fence', fence, '#9aa3ad', { alpha: 0.15 });

    // Cutting walls along the lower road, from below it up to the ground just outside (into the deck under the bridge),
    // and a grass strip from each wall's top out to the ground, so nothing shows between them
    const walls = [], berm = [];
    for (const [w, side] of [[b.walls[2], 1], [b.walls[3], -1]]) {
        const outer = w.pts.map((p, k) => {
            const a = b.cut[k].angle, o = side * BERM_M * sc;
            return { x: p.x - Math.sin(a) * o, y: p.y + Math.cos(a) * o };
        });
        const tops = w.pts.map((p, k) => {
            const a = b.cut[k].angle, o = side * 2 * sc, low = b.cut[k].h * sc;
            return Math.max(low + 0.5 * sc, groundY(p.x - Math.sin(a) * o, p.y + Math.cos(a) * o));
        });
        for (let k = 0; k + 1 < w.pts.length; k++) {
            const p = w.pts[k], q2 = w.pts[k + 1], lp = b.cut[k].h * sc - sc, lq = b.cut[k + 1].h * sc - sc;
            quad(walls, at(p, lp), at(q2, lq), at(q2, tops[k + 1]), at(p, tops[k]));
            quad(berm, at(p, tops[k] - 0.1 * sc), at(q2, tops[k + 1] - 0.1 * sc),
                at(outer[k + 1], groundY(outer[k + 1].x, outer[k + 1].y)), at(outer[k], groundY(outer[k].x, outer[k].y)));
        }
    }
    solidMesh('cutting walls', walls, '#c9c4ba');
    solidMesh('cutting banks', berm, '#5f9e35');
    return freeze(root);
}

// Medians (Track.js t.medians): concrete from the lower road up to the higher one (a retaining wall where they differ),
// the red and white barrier and its catch fence on top, as the run-off barriers
export function buildMedians(ctx) {
    const { scene, t, sc, Q, stage } = ctx, root = new TransformNode('medians', scene);
    for (const md of t.medians || []) {
        const H = ctx.heights(md), keep = (i) => i < md.length - 1;
        const lo = md.map((p, i) => p.lo * sc - H[i] - 0.3 * sc), hi = md.map((p, i) => p.hi * sc - H[i] + LAYER_Y.road);
        const base = wall(ctx, md, 0, hi.map((v, i) => v - lo[i]), keep, solid('#a29d92'), lo, { name: 'median' });
        const barrier = wall(ctx, md, 0, 1 * sc, keep, alternate('#d62828', '#f2f2f2'), hi, { name: 'median barrier' });
        for (const m of [base, barrier]) if (m) stage?.castShadows(m);
        add(root, base, barrier);
        if (Q.scenery >= 0.5) add(root, wall(ctx, md, 0, 3 * sc, keep, solid('#9aa3ad'), hi.map((v) => v + 1 * sc), { name: 'median fence', alpha: 0.22 })); // the bridge parapets' catch-fence grey
    }
    return freeze(root);
}

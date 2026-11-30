// The procedural F1 car in Babylon, from carShape.js's surfaces: the body (one Geometry per detail level, shared by every
// car), the wheel's tyre and cover as instance sources (every car's wheels are instances of them: one draw each), team
// liveries painted off the main thread (livery-worker.js) into raw textures, and the cockpit's steering wheel.
// Model frame: metres, x forward, y up, z the driver's right (carShape.js's car frame turned y up: views.js toThree).
import { Material } from '@babylonjs/core/Materials/material.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import '@babylonjs/core/Meshes/instancedMesh.js'; // createInstance, registerInstancedBuffer
import { Geometry } from '@babylonjs/core/Meshes/geometry.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture.js';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { bodyArrays, WHEELS, WHEEL_RADIUS, ATLAS, paintLivery } from '../carShape.js';
import { WHEEL_POS, toThree } from '../views.js';
export { WHEELS, WHEEL_RADIUS };

const perScene = new WeakMap();
const cache = (scene) => {
    if (!perScene.has(scene)) perScene.set(scene, { bodies: {}, wheels: {}, liveries: {} });
    return perScene.get(scene);
};

const toVertexData = ({ pos, nrm, uv, idx, col }) => {
    const vd = new VertexData();
    vd.positions = pos; vd.normals = nrm; vd.indices = idx;
    if (uv) vd.uvs = uv;
    if (col) vd.colors = col;
    return vd;
};

// The body's triangles at a detail level ('low' | 'mid' | 'high'), once per scene; meshes take it with applyToMesh
export function bodyGeometry(scene, detail) {
    const c = cache(scene);
    return (c.bodies[detail] ||= new Geometry(`car body ${detail}`, scene, toVertexData(bodyArrays(detail))));
}

// Lathe round the axle (z): profile [radius, axial]; colour(radius) per vertex (RGBA)
function lathe(profile, segs, colour) {
    const pos = [], nrm = [], col = [], idx = [], m = profile.length;
    for (let i = 0; i <= segs; i++) {
        const a = (2 * Math.PI * i) / segs, c = Math.cos(a), s = Math.sin(a);
        profile.forEach(([r, z], j) => {
            pos.push(r * c, r * s, z);
            const p = profile[Math.max(0, j - 1)], q = profile[Math.min(m - 1, j + 1)], dr = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dr, dz) || 1;
            nrm.push((-dz / l) * c, (-dz / l) * s, dr / l); // the profile's outward side (it runs round the tyre clockwise)
            col.push(...colour(r), 1);
        });
    }
    for (let i = 0; i < segs; i++) for (let j = 0; j < m - 1; j++) { const a = i * m + j, b = a + m; idx.push(a, b + 1, b, a, a + 1, b + 1); }
    return toVertexData({ pos, nrm, idx, col });
}

// Tyre at unit width (a wheel's scaling.z makes it 305 / 405 mm): flat tread, rounded shoulders, sidewall with the Pirelli
// compound band (white in the vertex colours, tinted per car by the instance colour); the wheel cover a shallow dish.
// Hidden sources: each car's wheels are instances of them (Babylon draws all of a source's instances in one call)
export function wheelSources(scene, segs = 36) {
    const c = cache(scene);
    if (c.wheels[segs]) return c.wheels[segs];
    const R = WHEEL_RADIUS, sh = 0.075, prof = [];
    const side = (z) => [0.262, 0.27, 0.281, 0.282, 0.298, 0.299, 0.31, R - sh].map((r) => [r, z]); // band: crisp edges
    prof.push(...side(0.5));
    for (let k = 1; k <= 6; k++) { const a = (Math.PI / 2) * (k / 6); prof.push([R - sh + sh * Math.sin(a), 0.5 - 0.12 * (1 - Math.cos(a))]); }
    for (let k = 0; k <= 6; k++) { const a = (Math.PI / 2) * (k / 6); prof.push([R - sh + sh * Math.cos(a), -0.5 + 0.12 * (1 - Math.sin(a))]); }
    prof.push(...side(-0.5).reverse());
    const source = (name, vd, material) => {
        const m = new Mesh(name, scene);
        m.sideOrientation = Material.CounterClockWiseSideOrientation; // lathed counter-clockwise, as three.js wound it
        vd.applyToMesh(m);
        Object.assign(m, { material, isVisible: false, isPickable: false, receiveShadows: true });
        return m;
    };
    const tyreMat = new PBRMaterial('tyre', scene);
    Object.assign(tyreMat, { albedoColor: Color3.White(), metallic: 0, roughness: 0.85 });
    Object.assign(tyreMat.sheen, { isEnabled: true, intensity: 0.2, roughness: 0.8 });
    const coverMat = new PBRMaterial('rim', scene);
    Object.assign(coverMat, { albedoColor: Color3.White(), metallic: 0.9, roughness: 0.3 });
    const tyre = source('tyre', lathe(prof, segs, (r) => (r >= 0.2815 && r <= 0.2985 ? [1, 1, 1] : [0.02, 0.02, 0.022])), tyreMat);
    tyre.registerInstancedBuffer(VertexBuffer.ColorKind, 4); // the compound band's colour, per wheel
    tyre.instancedBuffers.color = new Color4(1, 1, 1, 1);
    const cover = source('wheel cover', lathe([[0.262, -0.52], [0.24, -0.5], [0.04, -0.47], [0, -0.47], [0, 0.47], [0.04, 0.47], [0.24, 0.5], [0.262, 0.52]], segs, () => [0.11, 0.11, 0.12]), coverMat);
    return (c.wheels[segs] = { tyre, cover });
}

// Team liveries, painted in a worker (in place where there is none: node tests) into a raw texture per team and scene;
// until it is painted the car shows plain grey
let worker = null;
const waiting = new Map(); // teamId → [RawTexture] to fill when the worker answers
function paint(teamId, tex) {
    if (typeof Worker === 'undefined') { tex.update(paintLivery(teamId, ATLAS)); return; }
    if (!worker) {
        // from the page, not this module: the game runs bundled (dist/game3d.js), carview.html straight from js/; the worker
        // imports carShape.js alone, so it stays an unbundled module either way
        worker = new Worker(new URL('js/livery-worker.js', document.baseURI), { type: 'module' });
        worker.onmessage = ({ data: d }) => {
            const px = new Uint8Array(d.pixels);
            for (const t of waiting.get(d.teamId) || []) if (!t.isDisposed?.()) t.update(px);
            waiting.delete(d.teamId);
        };
    }
    if (!waiting.has(teamId)) { waiting.set(teamId, []); worker.postMessage({ teamId, size: ATLAS }); }
    waiting.get(teamId).push(tex);
}
export function liveryTexture(scene, teamId, anisotropy = 4) {
    const c = cache(scene);
    if (c.liveries[teamId]) return c.liveries[teamId];
    const tex = RawTexture.CreateRGBATexture(new Uint8Array(ATLAS * ATLAS * 4).fill(140), ATLAS, ATLAS, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    tex.name = `livery ${teamId}`;
    tex.anisotropicFilteringLevel = anisotropy;
    tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    paint(teamId, tex);
    return (c.liveries[teamId] = tex);
}

// The team's paint on the procedural body: clear-coated, its livery as the albedo (one material per team and scene)
export function liveryMaterial(scene, teamId, anisotropy) {
    const c = cache(scene), key = `paint ${teamId}`;
    if (c[key]) return c[key];
    const m = new PBRMaterial(key, scene);
    Object.assign(m, { albedoTexture: liveryTexture(scene, teamId, anisotropy), albedoColor: Color3.White(), metallic: 0.1, roughness: 0.35 });
    Object.assign(m.clearCoat, { isEnabled: true, intensity: 1, roughness: 0.08 });
    return (c[key] = m);
}

// The steering wheel, cockpit view only (one, on the car the camera follows): an F1 rim with grips, a display, two gloves.
// Model frame. spin turns about the column: +x = clockwise from the driver = right
export function buildSteeringWheel(scene, glove = '#e10600') {
    const root = new TransformNode('steeringWheel', scene), spin = new TransformNode('steering spin', scene);
    root.position.set(...toThree(WHEEL_POS));
    root.rotation.z = -0.5; // top leaning forward: the face looks up at the driver's eyes, like the column in a real F1 car
    spin.parent = root;
    const pbr = (name, hex, roughness, metallic = 0) => Object.assign(new PBRMaterial(name, scene), { albedoColor: Color3.FromHexString(hex).toLinearSpace(), roughness, metallic });
    const carbon = pbr('wheel carbon', '#1a1a1e', 0.45, 0.3), rubber = pbr('wheel grip', '#0c0c0e', 0.95), gloveMat = pbr('glove', glove, 0.8);
    const part = (m, material, at) => { m.material = material; m.parent = spin; if (at) m.position.set(...at); m.isPickable = false; m.receiveShadows = true; return m; };
    part(MeshBuilder.CreateBox('rim', { width: 0.03, height: 0.12, depth: 0.2 }, scene), carbon);
    for (const s of [1, -1]) {
        part(MeshBuilder.CreateCylinder('grip', { diameter: 0.048, height: 0.13, tessellation: 12 }, scene), rubber, [-0.005, -0.005, 0.12 * s]);
        part(MeshBuilder.CreateSphere('glove', { diameter: 0.064, segments: 8 }, scene), gloveMat, [-0.03, 0, 0.125 * s]).scaling.y = 1.35;
    }
    const tex = new DynamicTexture('wheel display', { width: 256, height: 128 }, scene, false);
    const screen = new StandardMaterial('wheel display', scene);
    Object.assign(screen, { emissiveTexture: tex, disableLighting: true, backFaceCulling: false });
    // The plane faces -z; turned -90° about y its back faces the driver (-x) with the text the right way round
    const display = part(MeshBuilder.CreatePlane('wheelDisplay', { width: 0.1, height: 0.05 }, scene), screen, [-0.016, 0.01, 0]);
    display.rotation.y = -Math.PI / 2;
    const ctx = tex.getContext();
    const REV = ['#22c55e', '#22c55e', '#22c55e', '#22c55e', '#22c55e', '#ef4444', '#ef4444', '#ef4444', '#ef4444', '#ef4444', '#3b82f6', '#3b82f6', '#3b82f6', '#3b82f6', '#3b82f6'];
    function draw({ gear, kmh, lit, drs }) {
        ctx.fillStyle = '#05070a'; ctx.fillRect(0, 0, 256, 128);
        REV.forEach((c, i) => { ctx.fillStyle = i < lit ? c : '#1f2937'; ctx.fillRect(8 + i * 16, 6, 12, 12); });
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = '900 72px sans-serif'; ctx.fillText(gear || 'N', 128, 76);
        ctx.font = '800 26px sans-serif'; ctx.textAlign = 'left'; ctx.fillText(kmh, 10, 76);
        ctx.fillStyle = drs ? '#22c55e' : '#1f2937'; ctx.fillRect(196, 62, 52, 28);
        ctx.fillStyle = drs ? '#05070a' : '#6b7280'; ctx.font = '800 18px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('DRS', 222, 77);
        tex.update();
    }
    draw({ gear: 'N', kmh: '0', lit: 0, drs: false });
    return { root, spin, setGlove: (c) => gloveMat.albedoColor.copyFrom(Color3.FromHexString(c).toLinearSpace()), draw };
}

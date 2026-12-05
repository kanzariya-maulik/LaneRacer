// Builds the 2026 body from one of the owner's 22 sources (cars/*.glb: one geometry, src26.py --check) into
// scripts/build/cars26/body_full.glb + atlas.json, for simplify26.mjs. docs/superpowers/specs/2026-12-05-2026-grid-own-models-design.md
//
// The body frame is the one render/cars.js turns into the car frame: glTF y up, z forward, x the driver's left. The
// source is y up with its nose at -x and its left at +z, so body (x, y, z) = source (z, y, -x).
// Nothing is resampled: the livery panels' UV islands are moved by whole texels into one 8192 x 4096 sheet (atlas.json says
// where each block of source pixels goes; liveries26.mjs copies them 1:1), so every sticker keeps its place.
//   node scripts/cars/build26.mjs [source.glb]
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, dedup, join, prune, transformMesh, transformPrimitive } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
export const STAGE = path.join(ROOT, 'scripts/build/cars26');
const SRC = process.argv[2] || path.join(ROOT, 'cars/Mclaren 2026 Norris.glb');

// The lossless sheet: the islands' bounding blocks need ~23M texels at the source's own scale (their painted area is
// 13.6M), more than 4096 x 4096 holds, so the master is 8192 x 4096 (the game scales it down for cars further away)
export const ATLAS_W = 8192, ATLAS_H = 4096, GUTTER = 8;
// source material index -> livery panel (src26.py LIVERY_MATERIALS)
const LIVERY = new Map([[4, 'body'], [37, 'engine'], [38, 'engine_rear'], [54, 'frontWing'], [55, 'halo'], [58, 'mirrorL'], [59, 'mirrorR'], [64, 'nose'], [99, 'rearWing'], [102, 'sidepods']]);
// how far each flap turns in straight mode (radians, trailing edge down to a flatter wing); tuned by eye (plan Task 9)
const OPEN_RAD = { Aero_RearTop: 0.52, Aero_RearMid: 0.26, Aero_FrontUpper_L: 0.24, Aero_FrontUpper_R: 0.24, Aero_FrontLower_L: 0.17, Aero_FrontLower_R: 0.17 };
// the cockpit markers the game's views were framed with (render/carModels.js MARKERS): car frame, x forward, y left, z up
const MARKERS = { eye: [0.44, 0, 0.74], head: [0.05, 0, 0.8], wheelPos: [0.44, 0, 0.52] };
const CORNER_MESHES = ['wheels', 'precision_2026_forged_magnesium_rim', 'precision_2026_wheel_hub_steel', 'precision_2026_centre_lock_anodised_alloy'];
const LIGHTS = ['Rear_rain_light_LEDs', 'Rear_endplate_red_lens_1', 'Rear_endplate_red_lens_-1'];
const BAND_PUSH_M = 0.0004; // the lettering overlay sits this far out of the sidewall (no z-fighting at any distance)

const R = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1]; // source -> body, column-major
const translate = ([x, y, z]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1]; // moves a point at p to the origin

function mul(a, b) { // column-major 4x4
    const o = new Array(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return o;
}

// ---- small geometry helpers over indexed primitives
const positions = (p) => p.getAttribute('POSITION').getArray();
const indices = (p) => p.getIndices().getArray();
function faceCentroids(p) {
    const P = positions(p), I = indices(p), n = I.length / 3, C = new Float32Array(n * 3);
    for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) C[f * 3 + k] = (P[I[f * 3] * 3 + k] + P[I[f * 3 + 1] * 3 + k] + P[I[f * 3 + 2] * 3 + k]) / 3;
    return C;
}
function bounds(P, pick = null) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < P.length / 3; v++) {
        if (pick && !pick(v)) continue;
        for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[v * 3 + k]); hi[k] = Math.max(hi[k], P[v * 3 + k]); }
    }
    return { lo, hi, mid: lo.map((v, k) => (v + hi[k]) / 2), size: lo.map((v, k) => hi[k] - v) };
}
// A new primitive with only the given faces (vertices compacted, every attribute kept)
function subset(doc, p, faces) {
    const I = indices(p), map = new Map(), order = [];
    const out = new Uint32Array(faces.length * 3);
    faces.forEach((f, i) => { for (let k = 0; k < 3; k++) { const v = I[f * 3 + k]; if (!map.has(v)) { map.set(v, order.length); order.push(v); } out[i * 3 + k] = map.get(v); } });
    const q = doc.createPrimitive().setMaterial(p.getMaterial()).setMode(p.getMode());
    const buffer = doc.getRoot().listBuffers()[0];
    for (const s of p.listSemantics()) {
        const a = p.getAttribute(s), e = a.getElementSize(), src = a.getArray(), dst = new src.constructor(order.length * e);
        order.forEach((v, i) => { for (let k = 0; k < e; k++) dst[i * e + k] = src[v * e + k]; });
        q.setAttribute(s, doc.createAccessor().setType(a.getType()).setArray(dst).setNormalized(a.getNormalized()).setBuffer(buffer));
    }
    q.setIndices(doc.createAccessor().setType('SCALAR').setArray(out).setBuffer(buffer));
    return q;
}
// Connected pieces by position (UV seams do not split a piece): an array piece id per face
function pieces(p) {
    const P = positions(p), I = indices(p), key = new Map(), weldId = new Int32Array(P.length / 3);
    for (let v = 0; v < weldId.length; v++) {
        const k = `${Math.round(P[v * 3] * 1e5)},${Math.round(P[v * 3 + 1] * 1e5)},${Math.round(P[v * 3 + 2] * 1e5)}`;
        if (!key.has(k)) key.set(k, key.size);
        weldId[v] = key.get(k);
    }
    const parent = new Int32Array(key.size).map((_, i) => i);
    const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    for (let f = 0; f < I.length / 3; f++) { const a = find(weldId[I[f * 3]]); parent[find(weldId[I[f * 3 + 1]])] = a; parent[find(weldId[I[f * 3 + 2]])] = a; }
    return Array.from({ length: I.length / 3 }, (_, f) => find(weldId[I[f * 3]]));
}
// Faces grouped by a key function of the face index
function groupFaces(n, keyOf) {
    const g = new Map();
    for (let f = 0; f < n; f++) { const k = keyOf(f); if (k === null) continue; if (!g.has(k)) g.set(k, []); g.get(k).push(f); }
    return g;
}

// ---- the livery atlas: islands (index-connected, so a UV seam starts a new one) -> pixel blocks -> one sheet
function islandsOf(p) {
    const I = indices(p), n = p.getAttribute('POSITION').getCount(), parent = new Int32Array(n).map((_, i) => i);
    const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    for (let f = 0; f < I.length / 3; f++) { const a = find(I[f * 3]); parent[find(I[f * 3 + 1])] = a; parent[find(I[f * 3 + 2])] = a; }
    return Array.from({ length: n }, (_, v) => find(v));
}
// Pixel rectangles [x0, y0, x1, y1) that hold each island with half the gutter of source margin, merged while they touch
function blocksFor(uv, island, srcSize) {
    const m = GUTTER / 2, rect = new Map();
    for (let v = 0; v < island.length; v++) {
        const x = uv[v * 2] * srcSize, y = uv[v * 2 + 1] * srcSize, r = rect.get(island[v]) || [Infinity, Infinity, -Infinity, -Infinity];
        rect.set(island[v], [Math.min(r[0], x), Math.min(r[1], y), Math.max(r[2], x), Math.max(r[3], y)]);
    }
    let blocks = [...rect.entries()].map(([id, r]) => ({ ids: [id], r: [Math.floor(r[0]) - m, Math.floor(r[1]) - m, Math.ceil(r[2]) + m, Math.ceil(r[3]) + m] }));
    for (let merged = true; merged;) { // union blocks that overlap (their pixels are shared): they move as one
        merged = false;
        for (let i = 0; i < blocks.length && !merged; i++) for (let k = i + 1; k < blocks.length; k++) {
            const a = blocks[i].r, b = blocks[k].r;
            if (a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]) {
                blocks[i] = { ids: [...blocks[i].ids, ...blocks[k].ids], r: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] };
                blocks.splice(k, 1);
                merged = true;
                break;
            }
        }
    }
    return blocks;
}
// Shelf packing, tallest first, whole pixels. Returns false when the blocks do not fit the sheet
export function pack(blocks, W, H) {
    const order = [...blocks].sort((a, b) => (b.h - a.h) || (b.w - a.w));
    let x = 0, y = 0, shelf = 0;
    for (const b of order) {
        if (b.w > W) return false;
        if (x + b.w > W) { x = 0; y += shelf; shelf = 0; }
        if (y + b.h > H) return false;
        b.dst = [x, y];
        x += b.w;
        shelf = Math.max(shelf, b.h);
    }
    return true;
}

// ---- the tyre's lettering, where the compound colour shows (Pirelli prints it there): faces that touch it
async function letteringMask(texture) {
    const { data, info } = await sharp(Buffer.from(texture.getImage())).greyscale().raw().toBuffer({ resolveWithObject: true });
    const W = info.width, H = info.height, S = new Uint32Array((W + 1) * (H + 1)); // integral image of bright texels
    for (let y = 0; y < H; y++) for (let x = 0, row = 0; x < W; x++) { row += data[y * W + x] > 150 ? 1 : 0; S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + row; }
    const any = (x0, y0, x1, y1) => {
        [x0, x1] = [Math.max(0, Math.floor(x0)), Math.min(W, Math.ceil(x1))];
        [y0, y1] = [Math.max(0, Math.floor(y0)), Math.min(H, Math.ceil(y1))];
        return x1 > x0 && y1 > y0 && S[y1 * (W + 1) + x1] - S[y0 * (W + 1) + x1] - S[y1 * (W + 1) + x0] + S[y0 * (W + 1) + x0] > 0;
    };
    const png = await sharp(data, { raw: { width: W, height: H, channels: 1 } }) // white lettering, alpha = lettering
        .joinChannel(Buffer.from(data.map((v) => (v > 150 ? 255 : 0))), { raw: { width: W, height: H, channels: 1 } })
        .toColourspace('b-w').png().toBuffer();
    return { any, W, H, png };
}

async function main() {
    await MeshoptDecoder.ready;
    await MeshoptEncoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
    const doc = await io.read(SRC);
    const root = doc.getRoot(), scene = root.getDefaultScene() || root.listScenes()[0];
    const srcMaterials = root.listMaterials(); // file order: the indices above
    await doc.transform(weld());

    // every mesh into the body frame, its node's transform baked in (meshes are not shared between nodes)
    const parts = new Map(); // name -> primitives (body frame)
    for (const node of root.listNodes()) {
        const mesh = node.getMesh();
        if (!mesh) continue;
        if (mesh.listParents().filter((p) => p.propertyType === 'Node').length > 1) throw new Error(`${mesh.getName()}: shared mesh`);
        transformMesh(mesh, mul(R, node.getWorldMatrix()));
        parts.set(node.getName(), mesh.listPrimitives());
    }
    const take = (name) => { const p = parts.get(name); if (!p) throw new Error(`source: no ${name}`); parts.delete(name); return p; };

    // Livery: one material for all ten panels, its UVs into the sheet
    // its textures are each car's sheets, set at load (render/carModels.js); a white placeholder in the file keeps its
    // UVs in use for every tool (prune drops texture coordinates no texture reads)
    const placeholder = doc.createTexture('livery placeholder').setMimeType('image/png')
        .setImage(await sharp({ create: { width: 4, height: 4, channels: 3, background: '#ffffff' } }).png().toBuffer());
    const livery = srcMaterials[4].clone().setName('Livery_Primary').setBaseColorTexture(placeholder).setMetallicRoughnessTexture(null);
    const blocks = [], moves = []; // moves: per panel primitive, its islands' block offsets
    for (const prims of parts.values()) for (const p of prims) {
        const i = srcMaterials.indexOf(p.getMaterial());
        if (!LIVERY.has(i)) continue;
        const srcSize = p.getMaterial().getBaseColorTexture().getSize()[0];
        const uv = p.getAttribute('TEXCOORD_0').getArray(), island = islandsOf(p);
        for (const b of blocksFor(uv, island, srcSize)) {
            const block = { material: i, panel: LIVERY.get(i), srcSize, src: b.r, w: b.r[2] - b.r[0], h: b.r[3] - b.r[1] };
            blocks.push(block);
            moves.push({ p, uv, island, ids: new Set(b.ids), block });
        }
    }
    if (!pack(blocks, ATLAS_W, ATLAS_H)) {
        const used = blocks.reduce((s, b) => s + b.w * b.h, 0);
        throw new Error(`livery blocks do not fit ${ATLAS_W} x ${ATLAS_H} at 1:1: ${(used / 1e6).toFixed(1)}M texels in blocks (${(100 * used / ATLAS_W / ATLAS_H).toFixed(0)}% of the sheet)`);
    }
    for (const { p, uv, island, ids, block } of moves) {
        const out = p.getAttribute('TEXCOORD_0'), arr = out.getArray().slice(), dx = block.dst[0] - block.src[0], dy = block.dst[1] - block.src[1];
        for (let v = 0; v < island.length; v++) if (ids.has(island[v])) {
            arr[v * 2] = (uv[v * 2] * block.srcSize + dx) / ATLAS_W;
            arr[v * 2 + 1] = (uv[v * 2 + 1] * block.srcSize + dy) / ATLAS_H;
        }
        out.setArray(arr);
    }
    for (const prims of parts.values()) for (const p of prims) if (LIVERY.has(srcMaterials.indexOf(p.getMaterial()))) p.setMaterial(livery);

    // Lights: the rain light and both endplate lenses share one material the game switches on and off
    const light = srcMaterials.find((m) => m.getName() === 'Red LED internals').clone().setName('Light_Rear').setEmissiveFactor([1, 0.03, 0.02]);
    for (const n of LIGHTS) for (const p of parts.get(n)) p.setMaterial(light);

    const nodeAt = (name, at, prims, extras) => { // a pivot at `at` carrying its primitives, moved to be relative to it
        const mesh = doc.createMesh(name);
        for (const p of prims) { transformPrimitive(p, translate(at)); mesh.addPrimitive(p); }
        const n = doc.createNode(name).setTranslation(at).setMesh(prims.length ? mesh : null);
        if (extras) n.setExtras(extras);
        return n;
    };
    const car = doc.createNode('Car26');

    // Wheels: each corner's tyre, rim, hub and centre lock spin; its brake ducts steer with it
    const side = (c) => `${c[2] > 0 ? 'F' : 'R'}${c[0] > 0 ? 'L' : 'R'}`;
    const corner = { FL: [], FR: [], RL: [], RR: [] }, tyres = { FL: [], FR: [], RL: [], RR: [] }, ducts = { FL: [], FR: [], RL: [], RR: [] };
    for (const name of CORNER_MESHES) for (const p of take(name)) {
        const C = faceCentroids(p);
        for (const [c, faces] of groupFaces(C.length / 3, (f) => side([C[f * 3], C[f * 3 + 1], C[f * 3 + 2]]))) {
            const q = subset(doc, p, faces);
            corner[c].push(q);
            if (name === 'wheels') tyres[c].push(q);
        }
    }
    for (const name of [...parts.keys()].filter((n) => /^Brake_duct_/.test(n))) for (const p of take(name)) ducts[side(bounds(positions(p)).mid)].push(p);
    // the lettering overlay (Tyre_Band), its own material the game tints per compound
    const tyreTex = tyres.FL[0].getMaterial().getBaseColorTexture();
    const mask = await letteringMask(tyreTex);
    const band = doc.createMaterial('Tyre_Band').setBaseColorFactor([1, 1, 1, 1]).setAlphaMode('MASK').setAlphaCutoff(0.5)
        .setRoughnessFactor(0.6).setMetallicFactor(0).setDoubleSided(false)
        .setBaseColorTexture(doc.createTexture('tyre lettering').setMimeType('image/png').setImage(mask.png));
    const frame = { wheelW: {} };
    let radius = 0, front = 0, rear = 0;
    for (const c of Object.keys(corner)) {
        const tb = tyres[c].map((p) => bounds(positions(p)));
        const lo = [0, 1, 2].map((k) => Math.min(...tb.map((b) => b.lo[k]))), hi = [0, 1, 2].map((k) => Math.max(...tb.map((b) => b.hi[k])));
        const at = lo.map((v, k) => (v + hi[k]) / 2);
        radius += (hi[1] - lo[1]) / 8;
        if (c[0] === 'F') front += at[2] / 2; else rear += at[2] / 2;
        frame.wheelW[c[0] === 'F' ? 'front' : 'rear'] = +(hi[0] - lo[0]).toFixed(4);
        const bands = tyres[c].map((p) => { // faces whose UVs touch the lettering, pushed out along their normals
            const uv = p.getAttribute('TEXCOORD_0').getArray(), I = indices(p), faces = [];
            for (let f = 0; f < I.length / 3; f++) {
                const us = [0, 1, 2].map((k) => uv[I[f * 3 + k] * 2] * mask.W), vs = [0, 1, 2].map((k) => uv[I[f * 3 + k] * 2 + 1] * mask.H);
                if (mask.any(Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs))) faces.push(f);
            }
            const q = subset(doc, p, faces).setMaterial(band), P = q.getAttribute('POSITION').getArray().slice(), N = q.getAttribute('NORMAL').getArray();
            for (let k = 0; k < P.length; k++) P[k] += N[k] * BAND_PUSH_M;
            q.getAttribute('POSITION').setArray(P);
            return q;
        }).filter((q) => q.getIndices().getCount() > 0);
        const spin = nodeAt(`Spin_${c}`, at, [...corner[c], ...bands]);
        spin.setTranslation([0, 0, 0]);
        const cornerNode = nodeAt(`Corner_${c}`, at, ducts[c]);
        cornerNode.addChild(spin);
        car.addChild(cornerNode);
    }
    // radius: each corner added its tyre height / 8, so the four together give the mean radius
    Object.assign(frame, { frontZ: +front.toFixed(4), rearZ: +rear.toFixed(4), groundY: 0, wheelR: +radius.toFixed(4), ...MARKERS });

    // Aero: the rear wing's top and middle flaps, the front wing's two flaps a side, each on its leading edge
    const leadingEdge = (prims) => { // the frontmost line of the flap (max z), at its mean height, centred across
        const all = prims.flatMap((p) => Array.from(positions(p)));
        const b = bounds(Float32Array.from(all));
        let y = 0, n = 0;
        for (let v = 0; v < all.length / 3; v++) if (all[v * 3 + 2] > b.hi[2] - 0.005) { y += all[v * 3 + 1]; n++; }
        return [b.mid[0], y / n, b.hi[2]];
    };
    const aero = {};
    for (const [name, rule] of [['rearWing', (b) => (b.size[0] < 0.3 ? null : b.hi[2] > -2.0 ? null : b.hi[2] > -2.257 ? 'Aero_RearMid' : 'Aero_RearTop')],
        ['frontWing', (b) => (b.size[0] > 0.6 && b.size[0] < 1.0 && Math.abs(b.mid[0]) > 0.3 ? `Aero_Front${b.hi[2] > 2.45 ? 'Lower' : 'Upper'}_${b.mid[0] > 0 ? 'L' : 'R'}` : null)]]) {
        const keep = [];
        for (const p of take(name)) {
            const id = pieces(p), P = positions(p), I = indices(p), byPiece = groupFaces(id.length, (f) => id[f]);
            const rest = [];
            for (const faces of byPiece.values()) {
                const vs = new Set(faces.flatMap((f) => [I[f * 3], I[f * 3 + 1], I[f * 3 + 2]])), b = bounds(P, (v) => vs.has(v)), g = rule(b);
                if (g) (aero[g] ||= []).push(subset(doc, p, faces)); else rest.push(...faces);
            }
            if (rest.length) keep.push(subset(doc, p, rest));
        }
        parts.set(name, keep);
    }
    const hinge = bounds(Float32Array.from(['Rear_flap_hinge_1', 'Rear_flap_hinge_-1'].flatMap((n) => parts.get(n).flatMap((p) => Array.from(positions(p)))))).mid;
    for (const name of Object.keys(OPEN_RAD)) {
        if (!aero[name]) throw new Error(`no ${name} found in the wings`);
        car.addChild(nodeAt(name, name === 'Aero_RearTop' ? [0, hinge[1], hinge[2]] : leadingEdge(aero[name]), aero[name], { openRad: OPEN_RAD[name] }));
    }

    // Steering wheel: every Steering_* part turns about the column's axis, through the wheel's face
    const wheelParts = [...parts.keys()].filter((n) => /^Steering_/.test(n));
    const col = Array.from(positions(parts.get('Steering_column')[0])), cb = bounds(Float32Array.from(col));
    const ends = [0, 1].map((e) => { // the column's two ends: its points nearest the back and the front of its box
        const pts = []; for (let v = 0; v < col.length / 3; v++) if (Math.abs(col[v * 3 + 2] - (e ? cb.hi[2] : cb.lo[2])) < 0.01) pts.push([col[v * 3], col[v * 3 + 1], col[v * 3 + 2]]);
        return [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length);
    });
    const ax = ends[0].map((v, k) => v - ends[1][k]), len = Math.hypot(...ax); // toward the driver (backward)
    const face = bounds(positions(parts.get('Steering_carbon_face')[0])).mid;
    car.addChild(nodeAt('SteeringWheel', face, wheelParts.flatMap(take), { axis: ax.map((v) => +(v / len).toFixed(5)) }));

    // Everything else is the static body: one mesh, identical materials merged, primitives joined per material
    const body = doc.createMesh('Body_Static');
    for (const prims of parts.values()) for (const p of prims) body.addPrimitive(p);
    car.addChild(doc.createNode('Body_Static').setMesh(body));
    for (const n of scene.listChildren()) scene.removeChild(n);
    for (const n of root.listNodes()) if (n !== car && !car.listChildren().includes(n) && !n.listParents().some((p) => p.propertyType === 'Node')) n.dispose();
    car.setExtras(frame);
    scene.addChild(car);
    await doc.transform(prune({ keepAttributes: true }), dedup({ keepUniqueNames: true }), join({ keepNamed: true }), prune({ keepAttributes: true }));

    fs.mkdirSync(STAGE, { recursive: true });
    await io.write(path.join(STAGE, 'body_full.glb'), doc);
    const atlas = { size: [ATLAS_W, ATLAS_H], gutter: GUTTER, islands: blocks.map((b) => ({ material: b.material, panel: b.panel, srcSize: b.srcSize, srcRect: [b.src[0], b.src[1], b.w, b.h], dstXY: b.dst })) };
    fs.writeFileSync(path.join(STAGE, 'atlas.json'), JSON.stringify(atlas));
    const used = blocks.reduce((s, b) => s + b.w * b.h, 0);
    console.log(`[build26] ${blocks.length} livery blocks, ${(100 * used / ATLAS_W / ATLAS_H).toFixed(0)}% of the sheet; frame ${JSON.stringify(frame)}`);
}

if (process.argv[1] === new URL(import.meta.url).pathname) main().catch((e) => { console.error(e); process.exit(1); });

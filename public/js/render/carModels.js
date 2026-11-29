// The real cars (scripts/cars/build.py: one GLB per team, two LODs, wheels and the driver's eye as marker nodes) and the
// shared parts (tyres per compound, helmet), loaded into Babylon asset containers: each file parsed once per scene, every
// car then instantiated from it (its meshes share the container's geometry). A team whose GLB is missing or broken keeps
// the procedural car (render/carModel.js).
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader.js';
import { MeshoptCompression } from '@babylonjs/core/Meshes/Compression/meshoptCompression.js';
import '@babylonjs/loaders/glTF/glTFFileLoader.js'; // registers the .glb loader
import '@babylonjs/loaders/glTF/2.0/index.js';      // glTF 2 and its extensions (meshopt, quantization, webp, extras)

// The cars are meshopt-compressed. Babylon's own decoder, served from node_modules (server.js): LAN play has no internet
MeshoptCompression.Configuration = { decoder: { url: '/vendor/@babylonjs/core/assets/meshopt/meshopt_decoder.js' } };

const WHEEL_NAMES = ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR'];

// The file's bytes alone, fetched once per page (no main-thread cost while it downloads); parsing is separate (parseModel)
const files = new Map();
export function fetchModel(url) {
    if (!files.has(url)) files.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.arrayBuffer(); }));
    return files.get(url);
}
// Geometry and texture decode into a container of `scene` (nothing drawn until instantiated)
export const parseModel = async (scene, url) => LoadAssetContainerAsync(new Uint8Array(await fetchModel(url)), scene, { pluginExtension: '.glb', name: url });

// Per scene (the race and the showroom each load their own): teamId → Promise<CarAsset | null>, and the settled values
const perScene = new WeakMap();
const of = (scene) => {
    if (!perScene.has(scene)) perScene.set(scene, { teams: new Map(), loaded: new Map(), failed: new Set(), parts: null, partsDone: undefined });
    return perScene.get(scene);
};

const nodeIn = (container, name) => container.transformNodes.find((n) => n.name === name) || container.meshes.find((m) => m.name === name) || null;
// glTF y up (x forward, z the driver's right) → carShape.js's car frame (x forward, y left, z up), as views.js reads markers
const pos = (n) => (n ? [n.position.x, -n.position.z, n.position.y] : null);

function toAsset(container) {
    const near = nodeIn(container, 'lod_near'), far = nodeIn(container, 'lod_far');
    if (!near?.getTotalVertices?.() || !far?.getTotalVertices?.()) return null;
    const wheels = {};
    for (const name of WHEEL_NAMES) {
        const w = nodeIn(container, name), x = w?.metadata?.gltf?.extras;
        if (!w || !x?.radius) return null;
        wheels[name] = { pos: pos(w), radius: x.radius, width: x.width };
    }
    return { container, wheels, eye: pos(nodeIn(container, 'eye')), wheelPos: pos(nodeIn(container, 'wheel_pos')), head: pos(nodeIn(container, 'head')) };
}

export function loadTeamCar(scene, teamId) {
    const s = of(scene);
    if (!s.teams.has(teamId)) s.teams.set(teamId, parseModel(scene, `models/cars/${teamId}.glb`).then(toAsset).catch((e) => { console.warn(`car model ${teamId}`, e); return null; }).then((a) => {
        if (a) s.loaded.set(teamId, a); else s.failed.add(teamId);
        return a;
    }));
    return s.teams.get(teamId);
}
export const preloadTeams = (scene, teamIds) => Promise.all(teamIds.map((id) => loadTeamCar(scene, id))).then(() => {});
// Settled state, for frame code: the asset (or undefined while loading / null when it failed)
export const teamAsset = (scene, teamId) => of(scene).loaded.get(teamId) ?? (of(scene).failed.has(teamId) ? null : undefined);
export const loadedTeams = (scene) => of(scene).loaded;
export const failedTeams = (scene) => of(scene).failed;

// Tyres per compound and the rim (tyre.glb) as instance sources in the scene, and the helmet file kept as a container
// (each car instantiates its driver from it). null when either file is missing
export function loadParts(scene) {
    const s = of(scene);
    s.parts ||= Promise.all([parseModel(scene, 'models/tyre.glb'), parseModel(scene, 'models/helmet.glb')]).then(([t, helmet]) => {
        if (!nodeIn(helmet, 'helmet') || !nodeIn(helmet, 'shoulders')) return null;
        t.addAllToScene();
        const tyres = {};
        for (const [k, name] of [['S', 'tyre_S'], ['M', 'tyre_M'], ['H', 'tyre_H'], ['rim', 'rim']]) {
            const m = nodeIn(t, name);
            if (!m?.getTotalVertices?.()) return null;
            m.setParent(null);
            m.isVisible = false; // a source: only its instances (one per wheel) are drawn
            m.isPickable = false;
            m.receiveShadows = true;
            tyres[k] = m;
        }
        // The GLB's rubber is glossy in places (its roughness map) and its rim a black mirror (roughness 0): under the sky
        // reflections both read as white chrome speckle. Rubber is matte (~0.9), a painted rim satin
        for (const k of ['S', 'M', 'H']) Object.assign(tyres[k].material, { metallicTexture: null, roughness: 0.9 });
        tyres.rim.material.roughness = 0.45;
        t.meshes.find((m) => m.name === '__root__')?.dispose(); // the glTF root, emptied
        return { tyres, helmet };
    }).catch((e) => { console.warn('car parts', e); return null; }).then((p) => (s.partsDone = p));
    return s.parts;
}
// Settled: the parts, null when they failed, undefined while loading or not asked for
export const partsOf = (scene) => of(scene).partsDone;

// Low quality draws the far model only
export const detailFor = (level) => (level === 'low' ? 'far' : 'near');

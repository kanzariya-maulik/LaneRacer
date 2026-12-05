// The real car: ONE shared body for every car (models/car26.glb and its far level car26_lod1.glb: the owner's own 2026
// car, scripts/cars/build26.mjs + simplify26.mjs), painted per driver with that car's own livery sheet
// (scripts/cars/liveries26.mjs: models/liveries26/<key>_<level>.webp, colour, and <key>_mr_<level>.webp, metal /
// roughness; key = team and driver number, carKey). Each file is parsed once per scene into a Babylon asset container
// and every car is instantiated from it (its meshes share the container's geometry). Plus the shared parts (the helmet).
// A failed body keeps the procedural car (render/carModel.js); a car whose sheet is missing drives the body in its
// team's plain colour.
//
// Sheet levels: near 2896 x 1448 (the full model, Medium and up), far 1448 x 724 (the far level, and everything on Low),
// and the player's own car 8192 x 4096 on High / Ultra (lossless: the owner's pixels 1:1; upgradeLivery swaps it in
// when it arrives, no shader rebuild; only where the GPU takes 8192 px textures). Metal / roughness at half those sizes.
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader.js';
import { MeshoptCompression } from '@babylonjs/core/Meshes/Compression/meshoptCompression.js';
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import '@babylonjs/loaders/glTF/glTFFileLoader.js'; // registers the .glb loader
import '@babylonjs/loaders/glTF/2.0/index.js';      // glTF 2 and its extensions (meshopt, quantization, webp, extras)
import TEAMS from '../../teams.json' with { type: 'json' };

// The cars are meshopt-compressed. Babylon's own decoder, served from node_modules (server.js): LAN play has no internet
MeshoptCompression.Configuration = { decoder: { url: '/vendor/@babylonjs/core/assets/meshopt/meshopt_decoder.js' } };

export const BODY_URL = 'models/car26.glb', LOD_URL = 'models/car26_lod1.glb', HELMET_URL = 'models/helmet.glb';
export const liveryUrl = (key, level) => `models/liveries26/${key}_${level}.webp`;
export const mrUrl = (key, level) => `models/liveries26/${key}_mr_${level}.webp`;
const OWN_PX = 8192; // the own sheet's width: GPUs that cannot take it keep the near sheet
// A car's key: its team and the number of the driver in its seat (Game.seatOf: 0 or 1; teams.json lists the drivers)
export function carKey(teamId, seat = 0) {
    const d = TEAMS.find((t) => t.id === teamId)?.drivers;
    return d ? `${teamId}-${d[Math.min(d.length - 1, Math.max(0, seat | 0))].number}` : `${teamId}-${(seat | 0) + 1}`;
}
const teamOf = (key) => key.slice(0, key.lastIndexOf('-'));
// The cars on the grid (gameState: id -> { teamId, seat }), each once: a lone driver needs only their own seat's sheet
export const gridKeys = (gameState) => [...new Set(Object.values(gameState || {}).filter((p) => p?.teamId).map((p) => carKey(p.teamId, p.seat)))];
// Everything a race with these cars downloads (fetched early, bytes only)
export const carFiles = (keys) => [BODY_URL, LOD_URL, HELMET_URL, ...keys.flatMap((k) => [liveryUrl(k, 'far'), liveryUrl(k, 'near')]), ...keys.flatMap((k) => [mrUrl(k, 'far'), mrUrl(k, 'near')])];
// Every node cars.js realBody reads
const NEEDED = [...['FL', 'FR', 'RL', 'RR'].flatMap((c) => [`Corner_${c}`, `Spin_${c}`]), 'Aero_RearTop'];

// The file's bytes alone, fetched once per page (no main-thread cost while it downloads); parsing is separate (parseModel)
const files = new Map();
export function fetchModel(url) {
    if (!files.has(url)) files.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.arrayBuffer(); }));
    return files.get(url);
}
// Geometry and texture decode into a container of `scene` (nothing drawn until instantiated)
export const parseModel = async (scene, url) => LoadAssetContainerAsync(new Uint8Array(await fetchModel(url)), scene, { pluginExtension: '.glb', name: url });

// A livery image as a texture of `scene`, resolved once it is on the GPU (null when the file is missing or broken).
// glTF UVs: not flipped; mipmapped, trilinear (anisotropy set by the car that draws it, cars.js). Named data:<url>:
// Babylon decodes the given buffer only for a data: name; under the plain url it fetched the file a second time
function liveryTexture(scene, url) {
    return fetchModel(url).then((buffer) => new Promise((resolve) => {
        const t = new Texture(`data:${url}`, scene, { buffer: new Uint8Array(buffer), noMipmap: false, invertY: false, samplingMode: Texture.TRILINEAR_SAMPLINGMODE, mimeType: 'image/webp',
            onLoad: () => resolve(t), onError: () => { t.dispose(); resolve(null); } });
    })).catch(() => null);
}

// Per scene (the race and the showroom each load their own)
const perScene = new WeakMap();
const of = (scene) => {
    if (!perScene.has(scene)) perScene.set(scene, { body: null, bodyDone: undefined, cars: new Map(), loaded: new Map(), failed: new Set(), parts: null, partsDone: undefined, bands: new Map() });
    return perScene.get(scene);
};

// The two containers and the body's frame (the root Car26's glTF extras: axles, ground, wheel radius, the cockpit
// markers), once per scene: { full, lod, frame } or null
function loadBody(scene) {
    const s = of(scene);
    s.body ||= Promise.all([parseModel(scene, BODY_URL), parseModel(scene, LOD_URL)]).then(([full, lod]) => {
        const has = (c, n) => c.meshes.some((m) => m.name === n) || c.transformNodes.some((m) => m.name === n);
        for (const c of [full, lod]) for (const n of NEEDED) if (!has(c, n)) throw new Error(`car body: no ${n}`);
        for (const c of [full, lod]) if (!c.materials.some((m) => m.name === 'Livery_Primary')) throw new Error('car body: no Livery_Primary');
        const root = [...full.transformNodes, ...full.meshes].find((n) => n.name === 'Car26'), frame = root?.metadata?.gltf?.extras;
        if (!(frame?.wheelR > 0 && Number.isFinite(frame.frontZ) && Number.isFinite(frame.rearZ) && frame.eye)) throw new Error('car body: no frame on Car26');
        return { full, lod, frame: { ...frame, midZ: (frame.frontZ + frame.rearZ) / 2 } };
    }).catch((e) => { console.warn('car body', e); return null; }).then((b) => (s.bodyDone = b));
    return s.body;
}

// The car's paint: the container's Livery_Primary (the owner's own finish, clearcoat included on the near model) with the
// car's sheets; Cadillac's clearcoat is the satin one (roughness 0.4, the others 0.17 as built). No sheet: the team's
// plain colour. One per level, shared by the car's copies
function paint(container, key, level, colour, mr) {
    const m = container.materials.find((x) => x.name === 'Livery_Primary').clone(`livery ${key} ${level}`), team = TEAMS.find((t) => t.id === teamOf(key));
    m.albedoTexture = colour;
    m.albedoColor = colour ? Color3.White() : Color3.FromHexString(team?.chatColor || '#888888').toLinearSpace();
    if (mr) setMr(m, mr);
    else Object.assign(m, { metallic: 0, roughness: 0.4 }); // the file's factors (1, 1) only scale the sheet: alone, dark metal
    if (m.clearCoat?.isEnabled && teamOf(key) === 'cadillac') m.clearCoat.roughness = 0.4;
    m.environmentIntensity = 0.6; // the game's blue sky in the owner's gloss turned black panels navy (Task 9 renders)
    return m;
}
// glTF metal / roughness: roughness in green, metal in blue
function setMr(m, tex) {
    Object.assign(m, { metallicTexture: tex, useRoughnessFromMetallicTextureAlpha: false, useRoughnessFromMetallicTextureGreen: true, useMetallnessFromMetallicTextureBlue: true });
}

export function loadCar(scene, key) {
    const s = of(scene);
    if (!s.cars.has(key)) s.cars.set(key, loadBody(scene).then(async (body) => {
        if (!body) return null;
        const [far, near, mrFar, mrNear] = await Promise.all([liveryUrl(key, 'far'), liveryUrl(key, 'near'), mrUrl(key, 'far'), mrUrl(key, 'near')].map((u) => liveryTexture(scene, u)));
        if (!far || !near) console.warn(`livery ${key}: missing, plain paint`);
        const f = body.frame;
        return { container: body.full, lod: body.lod, key, teamId: teamOf(key), frame: f, eye: f.eye, head: f.head, wheelPos: f.wheelPos,
            paint: { near: paint(body.full, key, 'near', near || far, mrNear || mrFar), far: paint(body.lod, key, 'far', far || near, mrFar || mrNear) } };
    }).catch((e) => { console.warn(`car model ${key}`, e); return null; }).then((a) => {
        if (a) s.loaded.set(key, a); else s.failed.add(key);
        return a;
    }));
    return s.cars.get(key);
}
// Settled state, for frame code: the asset (or undefined while loading / null when it failed)
export const carAsset = (scene, key) => of(scene).loaded.get(key) ?? (of(scene).failed.has(key) ? null : undefined);

// The player's own car close up (High / Ultra, the showroom): the 8192 px sheets replace the near ones in the car's near
// paint once decoded (the same sampler slots: no shader rebuild mid-race). Once per car and scene; never on a GPU whose
// textures stop short of 8192 px (the near sheet stays)
export function upgradeLivery(scene, asset) {
    if (!asset || asset.upgrading) return;
    const fits = scene.getEngine().getCaps().maxTextureSize >= OWN_PX;
    asset.upgrading = (fits ? Promise.all([liveryTexture(scene, liveryUrl(asset.key, 'own')), liveryTexture(scene, mrUrl(asset.key, 'own'))]) : Promise.resolve([null, null])).then(([t, mr]) => {
        asset.sharp = true; // settled: swapped in below, or no own sheet (the near one stays)
        const m = asset.paint.near, keep = new Set([asset.paint.far.albedoTexture, asset.paint.far.metallicTexture]);
        if (t) {
            const old = m.albedoTexture;
            t.anisotropicFilteringLevel = old?.anisotropicFilteringLevel || 16;
            m.albedoTexture = t;
            if (old && !keep.has(old)) old.dispose();
        }
        if (t && mr) {
            const old = m.metallicTexture;
            setMr(m, mr);
            if (old && !keep.has(old)) old.dispose();
        } else mr?.dispose();
    });
}

// The tyre's compound band (Pirelli sidewall colour), one material per compound and scene, from the body's Tyre_Band
export function bandMaterial(scene, base, compound, color) {
    const s = of(scene);
    if (!s.bands.has(compound)) {
        const m = base.clone(`tyre band ${compound}`);
        m.albedoColor = color;
        s.bands.set(compound, m);
    }
    return s.bands.get(compound);
}

// The helmet file kept as a container (each car instantiates its driver from it). null when it is missing
export function loadParts(scene) {
    const s = of(scene);
    s.parts ||= parseModel(scene, HELMET_URL).then((helmet) => {
        const has = (n) => helmet.meshes.some((m) => m.name === n) || helmet.transformNodes.some((m) => m.name === n);
        if (!has('helmet') || !has('shoulders')) return null;
        return { helmet };
    }).catch((e) => { console.warn('car parts', e); return null; }).then((p) => (s.partsDone = p));
    return s.parts;
}
// Settled: the parts, null when they failed, undefined while loading or not asked for
export const partsOf = (scene) => of(scene).partsDone;

// Low quality draws the far model only (other players' cars; your own keeps the full one, as downforce-web)
export const detailFor = (level) => (level === 'low' ? 'far' : 'near');

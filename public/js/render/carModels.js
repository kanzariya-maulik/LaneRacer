// The real car: ONE shared body for every team (models/f1car.glb and its far LOD f1car_lod1.glb: Redgrund's McLaren MCL60,
// CC-BY-4.0, rebuilt at real size by the downforce-web project with its own wheels, a separate DRS flap and the rain
// light), painted per team with the team's own LanRace livery baked onto the body's UVs (scripts/cars/bake_liveries.py:
// models/liveries/<team>_<px>.webp). Each file is parsed once per scene into a Babylon asset container and every car is
// instantiated from it (its meshes share the container's geometry). Plus the shared parts (the helmet). A failed body
// keeps the procedural car (render/carModel.js); a team whose livery is missing drives the body in its plain paint.
//
// Livery sizes: near 2048 px (the full model, Medium and up), far 1024 px (the far LOD, and everything on Low), and the
// player's own team 4096 px on High / Ultra (upgradeLivery: swapped in when it arrives, no shader rebuild).
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader.js';
import { MeshoptCompression } from '@babylonjs/core/Meshes/Compression/meshoptCompression.js';
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import '@babylonjs/loaders/glTF/glTFFileLoader.js'; // registers the .glb loader
import '@babylonjs/loaders/glTF/2.0/index.js';      // glTF 2 and its extensions (meshopt, quantization, webp, extras)

// The cars are meshopt-compressed. Babylon's own decoder, served from node_modules (server.js): LAN play has no internet
MeshoptCompression.Configuration = { decoder: { url: '/vendor/@babylonjs/core/assets/meshopt/meshopt_decoder.js' } };

export const BODY_URL = 'models/f1car.glb', LOD_URL = 'models/f1car_lod1.glb', HELMET_URL = 'models/helmet.glb';
export const LIVERY_PX = { far: 1024, near: 2048, own: 4096 };
export const liveryUrl = (teamId, px) => `models/liveries/${teamId}_${px}.webp`;
// Everything a race with these teams downloads (fetched early, bytes only)
export const carFiles = (teamIds) => [BODY_URL, LOD_URL, HELMET_URL, ...teamIds.flatMap((id) => [liveryUrl(id, LIVERY_PX.far), liveryUrl(id, LIVERY_PX.near)])];

// The body's frame: glTF y up, z forward, x the driver's LEFT, ground at y = -GROUND, axles at z = FRONT_Z / REAR_Z.
// Markers in carShape.js's car frame (x forward from the wheelbase's middle, y left, z up, metres), as views.js reads them
export const BODY = { FRONT_Z: 2.161, REAR_Z: -1.435, GROUND: 0.03 / 0.62, WHEEL_R: 0.36 };
BODY.MID_Z = (BODY.FRONT_Z + BODY.REAR_Z) / 2;
// eye: the driver's eyes (views.js puts the cockpit camera over the halo bar from here, the T-cam on the airbox);
// head: the helmet's centre; wheelPos: the steering wheel's hub (downforce-web's Steer node). The eye is the old
// per-team models' own (0.44 m ahead of mid-wheelbase, 0.74 m up): T-cam and cockpit framed as before the shared body
const MARKERS = { eye: [0.44, 0, 0.74], head: [0.05, 0, 0.8], wheelPos: [0.44, 0, 0.52] };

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
    if (!perScene.has(scene)) perScene.set(scene, { body: null, bodyDone: undefined, teams: new Map(), loaded: new Map(), failed: new Set(), parts: null, partsDone: undefined, bands: new Map() });
    return perScene.get(scene);
};

// The two containers, once per scene: { full, lod } or null
function loadBody(scene) {
    const s = of(scene);
    s.body ||= Promise.all([parseModel(scene, BODY_URL), parseModel(scene, LOD_URL)]).then(([full, lod]) => {
        const has = (c, n) => c.meshes.some((m) => m.name === n) || c.transformNodes.some((m) => m.name === n);
        for (const c of [full, lod]) for (const n of [...['FL', 'FR', 'RL', 'RR'].flatMap((c) => [`Corner_${c}`, `Spin_${c}`]), 'DRS_Flap']) { // all cars.js realBody reads
            if (!has(c, n)) throw new Error(`car body: no ${n}`);
        }
        if (!full.materials.some((m) => m.name === 'Livery_Primary')) throw new Error('car body: no Livery_Primary');
        return { full, lod };
    }).catch((e) => { console.warn('car body', e); return null; }).then((b) => (s.bodyDone = b));
    return s.body;
}

// The team's body paint: the container's Livery_Primary with the team's livery, satin (the same finish LanRace's own
// models were tuned to: roughness 0.4, no metal, softened sky reflections). One per size, shared by the team's cars
function paint(full, teamId, size, tex) {
    const base = full.materials.find((m) => m.name === 'Livery_Primary');
    const m = base.clone(`livery ${teamId} ${size}`);
    Object.assign(m, { albedoColor: Color3.White(), albedoTexture: tex, roughness: 0.4, metallic: 0, environmentIntensity: 0.6 });
    return m;
}

export function loadTeamCar(scene, teamId) {
    const s = of(scene);
    if (!s.teams.has(teamId)) s.teams.set(teamId, loadBody(scene).then(async (body) => {
        if (!body) return null;
        const [far, near] = await Promise.all([liveryTexture(scene, liveryUrl(teamId, LIVERY_PX.far)), liveryTexture(scene, liveryUrl(teamId, LIVERY_PX.near))]);
        if (!far || !near) console.warn(`livery ${teamId}: missing, plain paint`);
        return { container: body.full, lod: body.lod, teamId, paint: { near: paint(body.full, teamId, 'near', near || far), far: paint(body.full, teamId, 'far', far || near) }, ...MARKERS };
    }).catch((e) => { console.warn(`car model ${teamId}`, e); return null; }).then((a) => {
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

// The player's own team close up (High / Ultra, the showroom): the 4096 px livery replaces the 2048 one in the team's
// near paint once it is decoded (the same sampler slot: no shader rebuild mid-race). Once per team and scene
export function upgradeLivery(scene, asset) {
    if (!asset || asset.upgrading) return;
    asset.upgrading = liveryTexture(scene, liveryUrl(asset.teamId, LIVERY_PX.own)).then((t) => {
        asset.sharp = true; // settled: swapped in below, or no 4096 file (the 2048 stays)
        if (!t) return;
        const m = asset.paint.near, old = m.albedoTexture;
        t.anisotropicFilteringLevel = old?.anisotropicFilteringLevel || 16;
        m.albedoTexture = t;
        if (old && old !== asset.paint.far.albedoTexture) old.dispose();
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

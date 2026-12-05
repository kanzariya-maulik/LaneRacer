// The cars drawn: each a TransformNode hierarchy posed from the physics' rigid body, its body the shared real car in the
// car's own livery (render/carModels.js) or, without it, the procedural car (render/carModel.js); wheels on their
// suspension, steered and spinning; the wing flaps opening with DRS (2026 active aero) and the steering wheel turning;
// sparks when the plank touches (render/carFx.js); a name tag; real shadows or, on Low, a blob under the car. Plus the
// lobby's showroom and readiness.
//
// ctx = { scene, stage, sc, Q, night }: stage (render/stage.js) for shadows; sc world units per metre; Q a quality level
// (quality.js LEVELS[level], or ctx.level names it); ground(x, y, angle): the road height (world units), for sparks
//
//   makeCar(ctx, id, teamId, { seat = 0, name, color, compound = 'M', blob = !Q.shadows }) → car
//       seat: the driver's seat in the team (Game.seatOf), which picks the car's livery sheet (carModels.js carKey);
//       name: the tag's text (none: no tag, e.g. your own car); color: the tag's team tick
//       car = { id, teamId, seat, key, root, model, wheels, meshes, driver, tag, asset, parts, ghost, compound }
//       root: world units, posed by updateCar; model: car metres (x forward, y up, z right), drawn at Physics.CAR_SCALE;
//       driver: the helmet's node (hide it for the cockpit view); asset: the glTF markers (eye, wheelPos, head, wheels:
//       car frame, as views.js eyeFor / wheelPosFor read them) or null for the procedural car
//   updateCar(ctx, car, pose, dt)
//       pose = { x, y, h, q, angle, speed, steer, susp, lift, drs, limiter, inPit }: x, y, h world units (h: the body origin's height,
//       on the ground at rest); q the body's quaternion [x, y, z, w] (sim/hk.js read(); without it: level, heading
//       angle); speed world units/s; steer front wheel angle (rad, + right); susp four compressions (m, -1 = in the air)
//       FL FR RL RR; lift: extra height (world units, the pit jacks); drs: the wing flaps open; limiter, inPit: the rear lights
//       steady (so does ctx.neutral: the Safety Car or VSC out). With ctx.ground(x, y, angle)
//       (the road's height, world units) cars without springs in their pose still spark when they bottom
//   setGhost(car, on)          see-through (start ghosting, quali): mesh.visibility, the team's materials untouched
//   setCompound(ctx, car, c)   'S' | 'M' | 'H': the tyres' sidewall band colour
//   dropCar(car)               dispose it (the shared geometry and team materials stay)
//   isStale(ctx, car)          its car's model or the helmet arrived after it was built: drop and remake it
//   preloadCars(ctx, keys)     parse the body, the cars' sheets and the parts into ctx.scene (fetchModel downloads
//                              the bytes alone, without parsing: call it early, carFiles(keys) lists them)
//   carsReady(ctx, keys)       every car's model in (or known missing) and the parts settled (keys: carKey, gridKeys)
//   compileCars(ctx, cars)     every car's shaders compiled, solid and ghost, then the scene ready (whenReadyAsync)
//   buildShowroom(ctx) / showroomCar(ctx, teamId) / renderShowroom(ctx, dt, view = window.lobbyView): the lobby's
//       backdrop, its own scene on ctx.stage.engine; renderShowroom draws a frame (Low: only when something changed)
import { Material } from '@babylonjs/core/Materials/material.js';
import { Scene } from '@babylonjs/core/scene.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import '@babylonjs/core/Meshes/instancedMesh.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture.js';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import { outputPass, linearPipeline } from './stage.js';
import { Vector3, Quaternion } from '@babylonjs/core/Maths/math.vector.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { SpotLight } from '@babylonjs/core/Lights/spotLight.js';
import { ReflectionProbe } from '@babylonjs/core/Probes/reflectionProbe.js';
import { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture.js';
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline.js';
import '@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent.js';
import { bodyGeometry, wheelSources, liveryMaterial, WHEELS, WHEEL_RADIUS } from './carModel.js';
import { loadCar, loadParts, carAsset, carKey, partsOf, upgradeLivery, bandMaterial, fetchModel, liveryUrl } from './carModels.js';
import { makeSparks, sparkGlow, sparkSpeed, bottoming, sparkIntensity, SPARK_RATE, SPARK_MS } from './carFx.js';
import { frontSteer, toThree } from '../views.js';
import { LEVELS } from '../quality.js';
import { COMPOUND_COLORS } from '../pitLayout.js';
import { CAR } from '../sim/hk.js';
import { C as CAR_PHYSICS } from '../sim/carphysics.js';
import Physics from '../sim/physics.js';
export { fetchModel, carFiles, carKey, gridKeys } from './carModels.js';
export { buildSteeringWheel } from './carModel.js';

const CAR_SCALE = Physics.CAR_SCALE; // every car drawn this much under real size (models, wheels, drivers)
const CAR_DETAIL = { low: 'low', medium: 'mid', high: 'high', ultra: 'high' }, CAR_LOD_M = 45; // lighter body past 45 m
const CORNERS = ['FL', 'FR', 'RL', 'RR'];  // sim/hk.js wheel order
// 2026 active aero, driven by DRS (looks only): every wing flap flattens to its own angle (the body's Aero_* pivots, extras
// openRad) in a quarter second, and snaps back as fast
const DRS_RATE = 4, AERO_PIVOT = /^Aero_(RearTop|RearMid|FrontUpper_[LR]|FrontLower_[LR])$/; // the pivots, not their meshes
const STEER_TURN = (Math.PI / 2) / CAR_PHYSICS.MAX_STEER; // the steering wheel a quarter turn at full front-wheel lock (views.js wheelAngle)
// 2026 rear lights (the rain light and the endplate lights): no brake lights; they flash while the car harvests energy
// (braking or lifting: slowing faster than HARVEST_DECEL m/s2, plus a short tail) and stay on steady on the pit limiter,
// in the pit and under the Safety Car / VSC. Every flashing car blinks together (one shared material)
const HARVEST_DECEL = 4, HARVEST_TAIL_S = 0.4, LIGHT_HZ = 4;
const UPGRADE_M = 15; // your own car this close to the camera (chase, onboard, the showroom): its team's sharpest livery
// Where the skid blocks spark, in the car frame (x forward from mid-wheelbase, y up): the plank's front and rear
const SPARK_AT = [[0.363, 0.016], [-1.331, 0.016]];
const WHEEL_SEGS = { low: 24, mid: 36, high: 48 };
const WHEELS_GONE_M = 300;                 // wheels unreadable this far: not drawn
const TAG_FULL_M = 40, TAG_GONE_M = 120;   // name tags fade out between these camera distances
const GHOST = 0.5;
// A wheel's compression at static rest (sim/hk.js: the springs carry a quarter of the car each): the model's own wheel
// height is that pose, so a wheel is drawn (compression - this) higher in the body
const REST_COMP = CAR.REST + CAR.WHEEL_R - CAR.ANCHOR_Y;
// The models' near-mirror paint (roughness 0.1-0.2) showed the sky as navy blobs on dark cars by day, and by night
// mirrored the black sky: a black shape under the floodlights. Satin, lit by the sun or the floodlight key (as LibreCorsa's
// cars under its venue key)

const linear = (hex) => Color3.FromHexString(hex).toLinearSpace();
const levelOf = (ctx) => ctx.level || Object.keys(LEVELS).find((k) => LEVELS[k] === ctx.Q) || 'medium';

const teamInfo = {};
if (typeof window !== 'undefined') fetch('teams.json').then((r) => r.json()).then((list) => { for (const t of list) teamInfo[t.id] = t; }).catch(() => {});
const teamColor = (teamId) => teamInfo[teamId]?.chatColor || '#888888';

const perScene = new WeakMap();
const cache = (scene) => {
    if (!perScene.has(scene)) perScene.set(scene, {});
    return perScene.get(scene);
};

// ---------- one car ----------
export function makeCar(ctx, id, teamId, { seat = 0, name = null, color = '#888888', compound = 'M', blob = !ctx.Q?.shadows } = {}) {
    const { scene, sc } = ctx, level = levelOf(ctx);
    const root = new TransformNode(`car ${id}`, scene);
    root.rotationQuaternion = Quaternion.Identity();
    const key = carKey(teamId, seat), asset = carAsset(scene, key) || null;
    const car = { id, teamId, seat, key, root, asset, parts: partsOf(scene) || null, ghost: false, compound: null, wheels: [], spins: [], tyreNodes: [], tyres: [], bands: [], rest: [], radius: [], meshes: [], driver: null, tag: null, segs: WHEEL_SEGS[CAR_DETAIL[level]],
        near: null, far: null, flaps: [], steeringWheel: null, drs: 0, lights: [], light: null, lastSpeed: null, harvest: 0, sc, sparkAt: [], sparks: null, glow: null };
    // your own car (no tag) and the showroom's: the full model even on Low, the sharpest livery on High / Ultra
    car.model = asset ? realBody(ctx, car, level, !name) : proceduralBody(ctx, car, level);
    car.model.parent = root;
    car.model.scaling.setAll(sc * CAR_SCALE);
    for (const m of car.meshes) Object.assign(m, { receiveShadows: true, isPickable: false });
    setCompound(ctx, car, compound);
    if (name) car.tag = nameTag(scene, root, name, color, sc);
    if (blob) blobShadow(scene, 5.6 * CAR_SCALE * sc, 2.3 * CAR_SCALE * sc).parent = root; // a contact shadow keeps the car on the road
    else ctx.stage?.castShadows(root);
    return car;
}

function proceduralBody(ctx, car, level) {
    const { scene, sc } = ctx, detail = CAR_DETAIL[level] || 'mid', model = new TransformNode('model', scene);
    const paint = liveryMaterial(scene, car.teamId, ctx.Q?.anisotropy);
    const mesh = (name, d) => { const m = new Mesh(name, scene, model); m.sideOrientation = Material.CounterClockWiseSideOrientation; bodyGeometry(scene, d).applyToMesh(m); m.material = paint; car.meshes.push(m); return m; };
    const body = mesh('body', detail);
    if (detail !== 'low') body.addLODLevel(CAR_LOD_M * sc, mesh('body far', 'low')); // only the few cars near you need every curve
    for (const [name, [x, y, w]] of Object.entries(WHEELS)) addWheel(scene, car, model, name, toThree([x, y, WHEEL_RADIUS]), WHEEL_RADIUS, w);
    return model;
}

// The shared real car in the car's own livery: the full model (near) and the far LOD, each instantiated from its container
// (geometry shared by every car), turned from the body's frame (z forward, x left) into the car frame (x forward, z
// right) with its ground at 0 and the wheelbase's middle at the origin. The near model is drawn within CAR_LOD_M of the
// camera, the far one beyond (Low: the far one only, except your own car). The wheels are the body's own (rim, cover and
// nut on the outside of both sides), the driver LanRace's helmet in team colours (near only)
function realBody(ctx, car, level, own) {
    const { scene, sc } = ctx, a = car.asset, low = level === 'low';
    const model = new TransformNode('model', scene);
    car.upgrade = own && !low; // the own 8192 px sheet once it is close to the camera (updateCar)
    const aniso = low ? 4 : 16; // the livery's lettering stays sharp along the car's flanks at grazing angles
    for (const p of [a.paint.near, a.paint.far]) if (p.albedoTexture && p.albedoTexture.anisotropicFilteringLevel < aniso) p.albedoTexture.anisotropicFilteringLevel = aniso;
    const sets = own || !low ? [['near', a.container], ['far', a.lod]] : [['far', a.lod]];
    for (const [k, container] of sets) {
        const made = container.instantiateModelsToScene((n) => n, false, { doNotInstantiate: true });
        const top = new TransformNode(k, scene), root = made.rootNodes[0];
        top.parent = model;
        root.parent = top;
        root.rotationQuaternion = null;
        root.rotation.set(0, Math.PI / 2, 0); // (x, y, z) → (z, y, -x)
        root.position.set(-a.frame.midZ, -a.frame.groundY, 0);
        const find = (n) => root.getDescendants(false, (d) => d.name === n)[0];
        const livery = low ? a.paint.far : a.paint[k];
        for (const m of root.getChildMeshes(false)) {
            if (m.material?.name === 'Livery_Primary') m.material = livery;
            if (m.material?.name === 'Tyre_Band') car.bands.push(m);
            if (m.material?.name === 'Light_Rear') car.lights.push(m);
            if (m.getTotalVertices() > 0) car.meshes.push(m);
        }
        CORNERS.forEach((c, i) => {
            const w = find(`Corner_${c}`), spin = find(`Spin_${c}`);
            for (const n of [w, spin]) { n.rotationQuaternion = null; n.rotation.setAll(0); } // Euler: simpler to steer and spin
            car.wheels.push(w); car.spins.push(spin); car.rest.push(w.position.y); car.radius.push(a.frame.wheelR);
        });
        for (const node of root.getDescendants(false, (d) => AERO_PIVOT.test(d.name))) { // the far level: the rear top only
            node.rotationQuaternion = null;
            car.flaps.push({ node, openRad: node.metadata?.gltf?.extras?.openRad || 0 });
        }
        const wheel = k === 'near' && find('SteeringWheel'), axis = wheel?.metadata?.gltf?.extras?.axis;
        if (axis) car.steeringWheel = { node: wheel, axis: new Vector3(...axis).normalize(), rest: (wheel.rotationQuaternion || Quaternion.Identity()).clone() };
        car[k] = top;
    }
    car.far.setEnabled(!car.near);
    for (const [i, [x, y]] of SPARK_AT.entries()) { // on the model (always enabled: an emitter's world matrix must update)
        const n = new TransformNode(`spark ${i}`, scene);
        n.parent = model;
        n.position.set(x, y, 0);
        car.sparkAt.push(n);
    }
    if (car.parts && car.near) car.driver = driver(ctx, car, car.near);
    return model;
}

// The helmet and shoulders, from the parts' container, in the team's colour; not drawn past the LOD distance
function driver(ctx, car, model) {
    const { scene, sc } = ctx, c = cache(scene), node = new TransformNode('driver', scene);
    node.parent = model;
    node.position.set(...toThree(car.asset.head));
    const made = car.parts.helmet.instantiateModelsToScene((n) => n, false, { doNotInstantiate: true }), top = made.rootNodes[0];
    // their own transforms under the head marker (setParent kept their world place: the car's origin, inside the floor)
    for (const n of ['helmet', 'shoulders']) { const m = top.getDescendants(false, (d) => d.name === n)[0]; if (m) m.parent = node; }
    top.dispose();
    c.paint ||= new Map();
    for (const m of node.getChildMeshes(false)) {
        const k = `${car.teamId} ${m.material?.name}`;
        if (m.material && (m.material.name === 'helmet_paint' || m.material.name === 'suit')) {
            if (!c.paint.has(k)) { const t = m.material.clone(`${m.material.name} ${car.teamId}`); t.albedoColor = linear(teamColor(car.teamId)); c.paint.set(k, t); }
            m.material = c.paint.get(k);
        }
        m.addLODLevel(CAR_LOD_M * sc, null);
        car.meshes.push(m);
    }
    return node;
}

// The procedural car's wheel: its node (steer about y, then spin about z) at the hub, and inside it the tyre's frame:
// 0.36 m radius and unit width scaled to this wheel's
function addWheel(scene, car, model, name, pos, radius, width, node = null) {
    const w = node || new TransformNode(name, scene);
    w.parent = model;
    w.position.set(...pos);
    w.rotationQuaternion = null; // glTF nodes come with one; the Euler angles are simpler to steer and spin
    w.rotation.setAll(0);
    const t = new TransformNode('tyre', scene);
    t.parent = w;
    t.scaling.set(radius / WHEEL_RADIUS, radius / WHEEL_RADIUS, width);
    car.wheels.push(w); car.tyreNodes.push(t); car.rest.push(pos[1]); car.radius.push(radius);
}

// The tyres' compound band: the real car's Tyre_Band material per compound (shared by every car on it); the procedural
// car's tyres are instances of its shared sources (one draw per source for every car's wheels), the band per instance
export function setCompound(ctx, car, compound = 'M') {
    if (compound === car.compound) return;
    car.compound = compound;
    const scene = car.root.getScene(), band = linear(COMPOUND_COLORS[compound] || COMPOUND_COLORS.M);
    if (car.asset) {
        for (const m of car.bands) m.material = bandMaterial(scene, car.bands[0].material, compound, band);
        return;
    }
    for (const i of car.tyres) i.dispose();
    car.tyres = [];
    const proc = wheelSources(scene, car.segs), sources = [proc.tyre, proc.cover];
    for (const s of sources) if (!s.getLODLevels().length) s.addLODLevel(WHEELS_GONE_M * ctx.sc, null);
    for (const t of car.tyreNodes) for (const s of sources) {
        const i = s.createInstance(s.name);
        i.parent = t;
        i.isPickable = false;
        if (s === proc.tyre) i.instancedBuffers.color = new Color4(band.r, band.g, band.b, 1);
        car.tyres.push(i);
        if (car.root.isEnabled() && ctx.Q?.shadows) ctx.stage?.castShadows(i);
    }
}

const yaw = new Quaternion(), turnQ = new Quaternion(), UP = Vector3.Up();
export function updateCar(ctx, car, pose, dt) {
    const r = car.root, sc = ctx.sc;
    r.position.set(pose.x, (Number.isFinite(pose.h) ? pose.h : r.position.y) + (pose.lift || 0), pose.y);
    if (pose.q?.length === 4) r.rotationQuaternion.set(pose.q[0], pose.q[1], pose.q[2], pose.q[3]);
    else r.rotationQuaternion.copyFrom(Quaternion.RotationAxisToRef(UP, -(pose.angle || 0), yaw));
    const [steerL, steerR] = frontSteer(pose.steer || 0); // anti-Ackermann: the inner wheel turns less
    car.wheels.forEach((w, i) => {
        const k = i & 3, c = pose.susp?.[k], roll = ((pose.speed || 0) / (car.radius[k] * CAR_SCALE * sc)) * dt;
        // on its spring: compressed above rest, hanging at full droop in the air (-1)
        w.position.y = car.rest[k] + (c === undefined ? 0 : (Math.max(0, c) - REST_COMP) / CAR_SCALE);
        // the real car's spin node turns about the body's x (the driver's left): forward is +x there, -z in the car frame
        if (car.spins[i]) car.spins[i].rotation.x = (car.spins[i].rotation.x + roll) % (2 * Math.PI);
        else w.rotation.z = (w.rotation.z - roll) % (2 * Math.PI);
        if (k < 2) w.rotation.y = -(k ? steerR : steerL); // + steer turns toward +z (right): a -y rotation
    });
    const cam = r.getScene().activeCamera, m = cam ? Vector3.Distance(cam.globalPosition, r.position) / sc : 0;
    if (car.upgrade && cam && m < UPGRADE_M) { car.upgrade = false; upgradeLivery(r.getScene(), car.asset); }
    if (car.near && car.far) { // the full model near the camera, the far LOD beyond
        const near = m < CAR_LOD_M;
        if (car.near.isEnabled() !== near) { car.near.setEnabled(near); car.far.setEnabled(!near); }
    }
    if (car.flaps.length) { // DRS: each flap flattens about its pivot (the body's frame: a pitch about x), eased, never past
        const want = pose.drs ? 1 : 0;
        car.drs += Math.sign(want - car.drs) * Math.min(Math.abs(want - car.drs), dt * DRS_RATE);
        for (const f of car.flaps) f.node.rotation.x = -f.openRad * car.drs;
    }
    if (car.lights.length) {
        const state = lightState(car, pose, dt, !!ctx.neutral), mats = lightMaterials(r.getScene(), car.lights[0].material);
        if (state === 'flash') mats.flash.emissiveColor = Math.floor((performance.now() / 1000) * LIGHT_HZ * 2) % 2 ? mats.lit : Color3.Black();
        if (state !== car.light) { car.light = state; for (const m of car.lights) m.material = mats[state]; }
    }
    if (car.steeringWheel) { // about the column, + steer (right) clockwise to the driver: a - turn, as the front wheels' -y
        const w = car.steeringWheel;
        Quaternion.RotationAxisToRef(w.axis, -(pose.steer || 0) * STEER_TURN, turnQ).multiplyToRef(w.rest, w.node.rotationQuaternion ||= new Quaternion());
    }
    if (car.sparkAt.length) {
        const speedMs = (pose.speed || 0) / sc; // world units/s → m/s
        const squat = Math.abs(speedMs) <= SPARK_MS ? 0 : bottoming(pose.susp?.length === 4 ? { comps: pose.susp, restComp: REST_COMP }
            : { clearance: ctx.ground && Number.isFinite(pose.h) ? (pose.h - ctx.ground(pose.x, pose.y, pose.angle)) / sc : null });
        const k = sparkIntensity(squat, speedMs);
        if (k && !car.sparks) fitSparks(ctx, car);
        if (car.sparks) for (const p of car.sparks) { p.emitRate = k * SPARK_RATE[levelOf(ctx) === 'low' ? 'low' : 'full']; if (k) sparkSpeed(p, (pose.speed || 0) / (sc * CAR_SCALE)); }
        if (car.glow) car.glow.visibility = ctx.night ? k * (0.55 + 0.45 * Math.random()) : 0; // a flicker
    }
    if (car.tag) {
        const fade = Math.min(1, Math.max(0, (TAG_GONE_M - m) / (TAG_GONE_M - TAG_FULL_M)));
        car.tag.setEnabled(!!cam && fade > 0);
        car.tag.visibility = fade;
    }
}

// The rear lights' state from this pose and the last: 'on' (neutralised, the limiter, the pit), 'flash' (harvesting),
// 'off'. Exported for tests
export function lightState(car, pose, dt, neutral) {
    const v = (pose.speed || 0) / (car.sc || 1), decel = car.lastSpeed === null || !(dt > 0) ? 0 : (car.lastSpeed - v) / dt;
    car.lastSpeed = v;
    car.harvest = decel > HARVEST_DECEL ? HARVEST_TAIL_S : Math.max(0, car.harvest - dt);
    if (neutral || pose.limiter || pose.inPit) return 'on';
    return car.harvest > 0 ? 'flash' : 'off';
}
// The three light materials, once per scene, from the body's Light_Rear (its emissive red is the lit colour)
function lightMaterials(scene, base) {
    const c = cache(scene);
    if (!c.lights) {
        const make = (k, on) => { const m = base.clone(`light ${k}`); m.emissiveColor = on ? base.emissiveColor.clone() : Color3.Black(); return m; };
        c.lights = { off: make('off', false), on: make('on', true), flash: make('flash', true), lit: base.emissiveColor.clone() };
    }
    return c.lights;
}

// The skid blocks' sprays and (not on Low) the road's glow at night (render/carFx.js)
function fitSparks(ctx, car) {
    const low = levelOf(ctx) === 'low';
    car.sparks = car.sparkAt.map((n) => makeSparks(n, ctx.sc, low));
    if (!low) car.glow = sparkGlow(car.sparkAt[car.sparkAt.length - 1], ctx.sc);
}

// Per mesh, not per material: Babylon compiles the see-through variant for these meshes only, and the team's other cars
// keep their solid paint (the wheels stay solid, as instances share their source's)
export function setGhost(car, on) {
    if (car.ghost === on) return;
    car.ghost = on;
    for (const m of car.meshes) m.visibility = on ? GHOST : 1;
}

export function dropCar(car) {
    if (!car) return;
    car.tag?.material.dispose(true, true); // its own texture; everything else is shared
    for (const p of car.sparks || []) p.dispose(false); // the spark texture is shared
    car.root.dispose(false, false);
}

export const isStale = (ctx, car) => car.asset !== (carAsset(ctx.scene, car.key) || null) || car.parts !== (partsOf(ctx.scene) || null);

// F1 broadcast tag: a dark plate, the team tick, the name in wide caps, sized to the name; drawn over everything (its own
// rendering group) and always facing the camera
function nameTag(scene, root, text, color, sc) {
    const tex = new DynamicTexture('name tag', { width: 256, height: 64 }, scene, true);
    tex.hasAlpha = true;
    const g = tex.getContext();
    g.clearRect(0, 0, 256, 64);
    g.font = '700 26px Saira, Outfit, Arial';
    const name = text.toUpperCase(), w = Math.min(232, g.measureText(name).width + 34), x = 128 - w / 2;
    g.fillStyle = 'rgba(9,11,15,0.78)';
    g.fillRect(x, 14, w, 36);
    g.fillStyle = color;
    g.fillRect(x + 8, 20, 4, 24);
    g.fillStyle = '#f4f5f7';
    g.textBaseline = 'middle';
    g.fillText(name, x + 20, 33, w - 26);
    tex.update();
    const mat = new StandardMaterial('name tag', scene);
    Object.assign(mat, { diffuseTexture: tex, useAlphaFromDiffuseTexture: true, emissiveColor: Color3.White(), disableLighting: true, fogEnabled: false, backFaceCulling: false });
    const tag = MeshBuilder.CreatePlane('name tag', { width: 2.5 * sc, height: 0.6 * sc }, scene);
    Object.assign(tag, { material: mat, billboardMode: Mesh.BILLBOARDMODE_ALL, renderingGroupId: 1, isPickable: false, parent: root });
    tag.position.y = 2.0 * sc;
    return tag;
}

// A soft dark patch on the ground under the car (a little forward of the axle midpoint): Low has no sun shadows
function blobShadow(scene, length, width, strength = 1) {
    const c = cache(scene);
    if (!c.blob) {
        const N = 64, px = new Uint8Array(N * N * 4);
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
            const r = Math.hypot(i + 0.5 - N / 2, j + 0.5 - N / 2) / (N / 2), t = Math.min(1, Math.max(0, (r - 0.125) / 0.875));
            px[(j * N + i) * 4 + 3] = 255 * (r < 0.125 ? 0.7 : t < 0.55 ? 0.7 - (0.25 * t) / 0.55 : 0.45 * (1 - (t - 0.55) / 0.45));
        }
        c.blob = RawTexture.CreateRGBATexture(px, N, N, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
        c.blob.wrapU = c.blob.wrapV = Texture.CLAMP_ADDRESSMODE;
        c.blobMats = {};
    }
    const mat = (c.blobMats[strength] ||= Object.assign(new StandardMaterial(`blob shadow ${strength}`, scene), {
        diffuseColor: Color3.Black(), specularColor: Color3.Black(), disableLighting: true, opacityTexture: c.blob, alpha: strength,
        disableDepthWrite: true, zOffset: -2,
    }));
    const m = MeshBuilder.CreateGround('blob shadow', { width: length, height: width }, scene);
    Object.assign(m, { material: mat, isPickable: false });
    m.position.set(0.2 * (length / 5.6 / CAR_SCALE), 0.02 * (length / 5.6 / CAR_SCALE), 0); // just over the road
    return m;
}

// ---------- models and readiness ----------
export const preloadCars = (ctx, keys) => Promise.all([loadParts(ctx.scene), ...keys.map((k) => loadCar(ctx.scene, k))]).then(() => {});
export const carsReady = (ctx, keys) => partsOf(ctx.scene) !== undefined && keys.every((k) => carAsset(ctx.scene, k) !== undefined);

// Nothing compiles mid-race: every car mesh's shader built, solid and see-through (setGhost), then whatever else the scene
// still waits for (shadow maps, the track). Babylon compiles in parallel where the browser can, so nothing freezes meanwhile
export async function compileCars(ctx, cars) {
    const list = [...cars], meshes = list.flatMap((c) => c.meshes);
    const tyres = new Set(list.flatMap((c) => c.tyres.map((i) => i.sourceMesh)));
    const compile = () => Promise.all([...meshes.map((m) => m.material?.forceCompilationAsync(m)), ...[...tyres].map((s) => s.material?.forceCompilationAsync(s, { useInstances: true }))]);
    try {
        for (const m of meshes) m.visibility = GHOST;
        await compile();
    } finally {
        for (const c of list) for (const m of c.meshes) m.visibility = c.ghost ? GHOST : 1;
    }
    await compile();
    // the sparks' shaders too (one car's: every car's systems share them), so the first bottoming doesn't build it mid-race
    const first = list.find((c) => c.sparkAt.length && !c.sparks);
    if (first) fitSparks(ctx, first);
    await first?.glow?.material.forceCompilationAsync(first.glow); // and the night glow's (dark until then: never drawn)
    await ctx.scene.whenReadyAsync();
}

// ---------- lobby showroom ----------
// The lobby's backdrop, as the F1 games' menus: the selected team's real car on a dark studio floor, studio reflections
// on the paint, team-colour rim lights and a light ring under it, turning slowly. Its own scene in car metres (it loads
// its own copy of the team's model: the bytes are fetched once). Low: a still frame, redrawn on changes
const SHOW_BG = '#06080b', SHOW_FRAME = { garage: { x: 0.15, y: 0.1, dist: 9.6, h: 1.45 }, paddock: { x: 0, y: 0.02, dist: 15.5, h: 2.6 } };
// The garage's grade: the race's output (stage.js outputPass), at the exposure the studio rig was lit for
const SHOW_GRADE = { exposure: 1.3, contrast: 0.12, saturation: 0.18 };

export function buildShowroom(ctx) {
    const scene = new Scene(ctx.stage.engine), bg = Color3.FromHexString(SHOW_BG);
    scene.useRightHandedSystem = true;
    scene.skipPointerMovePicking = true;
    scene.clearColor = new Color4(bg.r, bg.g, bg.b, 1);
    Object.assign(scene, { fogMode: Scene.FOGMODE_LINEAR, fogStart: 12, fogEnd: 30, fogColor: bg, ambientColor: Color3.Black() });
    // Tone mapped as the race is (stage.js outputPass: AgX and LibreCorsa's grade), so a livery looks the same in the garage
    // as on the track; the exposure the studio rig was lit for
    const pbr = (name, hex, roughness, metallic) => Object.assign(new PBRMaterial(name, scene), { albedoColor: linear(hex), roughness, metallic });
    const glow = (name, color, alpha = 1) => Object.assign(new StandardMaterial(name, scene), { emissiveColor: color, disableLighting: true, backFaceCulling: false, alpha, fogEnabled: false });
    // Matte: glossy, the floor mirrored the glowing turntable edge as a beam
    const floor = MeshBuilder.CreateDisc('floor', { radius: 40, tessellation: 96 }, scene);
    floor.rotation.x = Math.PI / 2;
    floor.material = pbr('floor', '#0c0e12', 0.5, 0);
    // The turntable: a low dark disc, its edge a band of team-colour light; the car stands on it
    const table = MeshBuilder.CreateCylinder('turntable', { diameterTop: 5.8, diameterBottom: 5.9, height: 0.07, tessellation: 96 }, scene);
    table.position.y = 0.035;
    table.material = pbr('turntable', '#15181d', 0.42, 0.35);
    for (const m of [floor, table]) m.receiveShadows = true;
    // The backdrop: a dome in the fog's colour, tone mapped like the floor that fades into it (the clear colour isn't: a
    // hard line where the floor met it)
    const dome = MeshBuilder.CreateSphere('backdrop', { diameter: 90, segments: 16, sideOrientation: Mesh.BACKSIDE }, scene);
    dome.material = Object.assign(new StandardMaterial('backdrop', scene), { emissiveColor: bg, disableLighting: true });
    const shadow = blobShadow(scene, 5.6 * 1.15, 2.3 * 1.15, 0.95); // a bit wider for the studio's soft key
    shadow.position.set(0.15, 0.072, 0);
    const ring = MeshBuilder.CreateCylinder('ring', { diameter: 5.904, height: 0.025, tessellation: 160, cap: Mesh.NO_CAP }, scene);
    ring.position.y = 0.045;
    ring.material = glow('ring', Color3.White(), 0.85);
    ring.material.disableDepthWrite = true;
    // Overhead light strips: the studio rig, seen at the top of the frame and caught in the paint
    const strips = [-2.2, 0, 2.2].map((z) => {
        const s = MeshBuilder.CreatePlane('light strip', { width: 9, height: 0.32, sideOrientation: Mesh.DOUBLESIDE }, scene);
        s.rotation.x = Math.PI / 2;
        s.position.set(0.4, 6.4, z);
        s.material = glow('light strip', new Color3(2.4, 2.4, 2.4));
        return s;
    });
    // The studio as the paint's reflections (image-based light): drawn once into a cube, like the race's sky. The light
    // strips alone: the floor and turntable sample this very cube (their PBR environment), which WebGPU rejects as a
    // texture read and written in one pass, and their near-black adds nothing to the paint
    const probe = new ReflectionProbe('studio', 128, scene, true, true);
    probe.position.set(0, 1, 0);
    probe.renderList.push(...strips);
    probe.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
    scene.environmentTexture = probe.cubeTexture;
    scene.environmentIntensity = 0.5;
    const spot = (name, at, to, angle, soft, intensity) => {
        const l = new SpotLight(name, at, to.subtract(at).normalize(), angle, 1, scene);
        Object.assign(l, { innerAngle: angle * (1 - soft), intensity });
        return l;
    };
    // a brighter key clipped white liveries (the Suzuka car) to flat white
    spot('key', new Vector3(2, 9, 5), new Vector3(0, 0.4, 0), 1.1, 0.65, 300);
    spot('front fill', new Vector3(1, 3.5, 11), new Vector3(0, 0.6, 0), 0.9, 0.9, 260); // from the camera's side: the flank the key misses
    const hemi = new HemisphericLight('studio fill', Vector3.Up(), scene);
    Object.assign(hemi, { diffuse: linear('#9fb3c8'), groundColor: linear('#1a1c20'), intensity: 0.7 });
    const rims = [-1, 1].map((z) => spot('rim', new Vector3(-4.5, 1.6, 4 * z), new Vector3(0.8, 0.7, 0), 1.0, 0.8, 240)); // team colour, from behind
    const cam = new FreeCamera('showroom', new Vector3(0, 1, 10), scene);
    Object.assign(cam, { fov: (26 * Math.PI) / 180, minZ: 0.1, maxZ: 100 });
    cam.inputs.clear();
    outputPass(scene, cam, () => SHOW_GRADE);
    // Shift the car across (and up) the screen without turning the camera: an off-centre projection (three's
    // setViewOffset). Clip x gains offset × w, w being ±z: row 2 of Babylon's row-major projection. Applied on every
    // recompute (the post chain's passes recompute it mid-frame)
    cam.onProjectionMatrixChangedObservable.add(() => {
        const P = cam.getProjectionMatrix(), a = P.m, show = ctx.show;
        P.setRowFromFloats(2, a[8] + 2 * show.x * a[11], a[9] + 2 * show.y * a[11], a[10], a[11]);
    });
    const showCtx = { scene, stage: null, sc: 1 / CAR_SCALE, Q: ctx.Q, level: levelOf(ctx), night: true }; // car metres; the paint as modelled
    return (ctx.show = { scene, cam, ring, rims, ctx: showCtx, car: null, teamId: undefined, parts: undefined, post: null, postKey: '', yaw: -0.6, x: 0.15, y: 0.1, dist: 9.6, h: 1.45, w: 0, hgt: 0, dirty: true, flash: 0 });
}

// The team's seat-1 car on the turntable; the empty studio while its model loads (renderShowroom asks again), the procedural
// car when it has none
export function showroomCar(ctx, teamId) {
    const show = ctx.show || buildShowroom(ctx), sctx = show.ctx;
    dropCar(show.car);
    show.car = null;
    if (!teamId) return null;
    loadParts(sctx.scene);
    const key = carKey(teamId);
    if (carAsset(sctx.scene, key) === undefined) {
        loadCar(sctx.scene, key);
        if (levelOf(sctx) !== 'low') fetchModel(liveryUrl(key, 'own')).catch(() => {}); // its own sheet downloads meanwhile
        return null;
    }
    const car = (show.car = makeCar(sctx, 'showroom', teamId, { blob: false }));
    updateCar(sctx, car, { x: 0, y: 0, h: 0.07, angle: show.yaw, speed: 0 }, 0);
    return car;
}

// The garage car drawn in its final livery (the own sheet swapped in where it gets one, cars within UPGRADE_M): the boot
// screen waits for this, not the race scene's copy, so the garage never sharpens after it has gone
export const showroomSharp = (ctx) => { const c = ctx.show?.car; return !!c && !c.upgrade && (!c.asset?.upgrading || !!c.asset.sharp); };

export function renderShowroom(ctx, dt, view = (typeof window !== 'undefined' && window.lobbyView) || {}) {
    const show = ctx.show || buildShowroom(ctx), sctx = show.ctx, team = view.team ?? null, still = levelOf(ctx) === 'low';
    const parts = partsOf(sctx.scene) ?? null, want = team && carAsset(sctx.scene, carKey(team)) !== undefined;
    if (team !== show.teamId || (want && !show.car) || (show.car && show.parts !== parts)) {
        show.teamId = team;
        showroomCar(ctx, team);
        show.parts = show.car ? parts : undefined;
        const c = linear(teamColor(team));
        show.ring.material.emissiveColor = c;
        for (const r of show.rims) r.diffuse = c;
        show.flash = 1; show.dirty = true;
    }
    // Framing per step: the garage keeps the car right of the team list; the race lobby centres it, further back
    const f = SHOW_FRAME[view.step] || SHOW_FRAME.garage, k = 1 - Math.exp(-dt * 3.2);
    const moving = Math.abs(f.x - show.x) + Math.abs(f.y - show.y) + Math.abs(f.dist - show.dist) + Math.abs(f.h - show.h) > 0.002;
    show.x += (f.x - show.x) * k; show.y += (f.y - show.y) * k; show.dist += (f.dist - show.dist) * k; show.h += (f.h - show.h) * k;
    const hold = still || view.step === 'paddock'; // the race lobby's setup panel covers it: framed once, then held
    if (!hold) show.yaw += dt * 0.16;
    if (show.car) Quaternion.RotationAxisToRef(UP, show.yaw, show.car.root.rotationQuaternion);
    show.flash = Math.max(0, show.flash - dt * 1.6);
    show.ring.material.alpha = 0.55 + 0.45 * show.flash;
    const engine = sctx.scene.getEngine(), w = engine.getRenderWidth(), h = engine.getRenderHeight();
    if (w !== show.w || h !== show.hgt) { show.w = w; show.hgt = h; show.dirty = true; }
    if (hold && !show.dirty && !moving && show.flash === 0) return; // Low, or behind the race setup: nothing changed, the last frame stays up
    show.dirty = false;
    const cam = show.cam;
    cam.position.set(Math.cos(0.42) * show.dist, show.h, Math.sin(0.42) * show.dist);
    cam.setTarget(new Vector3(0, 0.55, 0));
    cam.getProjectionMatrix(true); // the offset follows show.x / show.y (buildShowroom)
    const fx = still ? '' : 'bloom vignette fxaa';
    if (fx !== show.postKey) {
        show.post?.dispose();
        show.post = null;
        show.postKey = fx;
        if (fx) {
            const p = (show.post = new DefaultRenderingPipeline('showroom', true, sctx.scene, [cam]));
            Object.assign(p, { bloomEnabled: true, bloomThreshold: 1.1, bloomWeight: 0.4, bloomKernel: 64, bloomScale: 0.5, fxaaEnabled: true });
            linearPipeline(sctx.scene, p);
        }
    }
    sctx.scene.render();
}

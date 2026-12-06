// The cars' physics: Babylon.js Physics V2 on Havok, shared by the server (authoritative, NullEngine) and the browser
// (its own car's predictor, also a headless scene: the simulation steps at a fixed 60 Hz whatever the frame rate, and
// the predictor rewinds and replays it). SI units inside: metres, kg, seconds. The game's 2D state stays in world
// units (t.scale per metre): read() writes p.x, p.y, p.angle, p.speed, p.vx, p.vy back after every step, so lap
// timing, pits, stewards and bots read what they always did.
// Frames: Babylon (x, up, z) = (p.x, height, p.y) / scale, right-handed like the renderer's scene. Car body: +X forward,
// +Y up, +Z the driver's right; a heading a (forward = (cos a, sin a)) is a rotation of -a about +Y.
// The car is a rigid body on four raycast wheels (suspension springs, slip-angle tyres in a friction circle, aero):
// the standard racing-game vehicle on a rigid-body engine; Havok does the rest (barriers, kerbs, hills, other cars).
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { Logger } from '@babylonjs/core/Misc/logger.js';
import { Vector3, Quaternion } from '@babylonjs/core/Maths/math.vector.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import { HavokPlugin } from '@babylonjs/core/Physics/v2/Plugins/havokPlugin.js';
import { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody.js';
import { PhysicsShapeBox, PhysicsShapeMesh, PhysicsShapeHeightField, PhysicsShapeContainer } from '@babylonjs/core/Physics/v2/physicsShape.js';
import { PhysicsMotionType, PhysicsPrestepType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin.js';
import { PhysicsMaterialCombineMode } from '@babylonjs/core/Physics/v2/physicsMaterial.js';
import { PhysicsRaycastResult } from '@babylonjs/core/Physics/physicsRaycastResult.js';
import '@babylonjs/core/Physics/joinedPhysicsEngineComponent.js';
import '@babylonjs/core/Physics/v2/physicsEngineComponent.js';
import { C, HELP } from './carphysics.js';
import { groundGrid } from './ground.js';
import { PLOUGH_FULL_MS } from './surface.js';
import { buildTrackGeometry } from '../trackMesh.js';
import { heightAt } from './elevation.js';
import Physics from './physics.js';
import { markings } from '../markings.js';

let HK = null, engine = null;
// Every world gets its own Havok: one instance shared by every world in a process carried state from the worlds built
// before (the same inputs then drove 65 cm apart after a few other worlds had run). The WASM is compiled once here; a
// world instantiates it synchronously (newHavok: 2 MB, within the browsers' limit for that on the main thread)
let wasmModule = null, factory = null;
// Load Havok's WASM once (await before building any SimWorld). Node reads the file; the browser fetches it
export async function initHavok() {
    if (HK) return HK;
    const { default: HavokPhysics } = await import('@babylonjs/havok');
    if (typeof window === 'undefined' && typeof process !== 'undefined' && process.versions?.node) {
        const [{ readFileSync }, { createRequire }] = await Promise.all([import('node:fs'), import('node:module')]);
        wasmModule = await WebAssembly.compile(readFileSync(createRequire(import.meta.url).resolve('@babylonjs/havok/lib/esm/HavokPhysics.wasm')));
    } else {
        const url = '/vendor/havok/lib/esm/HavokPhysics.wasm'; // served as application/wasm, else compiled from its bytes
        wasmModule = await WebAssembly.compileStreaming(fetch(url)).catch(async () => WebAssembly.compile(await (await fetch(url)).arrayBuffer()));
    }
    factory = HavokPhysics;
    HK = wasmModule; // ready: each world instantiates its own (SimWorld)
    return HK;
}
// A fresh Havok instance, ready at once: the factory fills the object it's given while it instantiates synchronously
function newHavok() {
    const hk = { instantiateWasm(imports, receive) { const inst = new WebAssembly.Instance(wasmModule, imports); receive(inst, wasmModule); return inst.exports; } };
    factory(hk);
    if (typeof hk.HP_World_Create !== 'function') throw new Error('Havok did not instantiate synchronously');
    return hk;
}
export const havokReady = () => !!HK;

// ---- the car (metres; Physics.CAR_* as everything else draws and judges it) ----
export const CAR = {
    HALF: [Physics.CAR_HALF_LENGTH_M, 0.2, Physics.CAR_HALF_WIDTH_M - 0.05], // chassis box half extents
    BOX_AT: [Physics.CAR_CENTER_OFFSET_M, 0.33, 0],                        // its centre in the body frame
    COM: [-0.18, 0.25, 0],                                                 // centre of mass: low, 45/55 front/rear
    INERTIA: [0.19, 1.38, 1.25],                                           // per kg (Babylon / Havok): roll, yaw, pitch
    WHEEL_X: C.WHEELBASE / 2,                                              // axles either side of the origin (the wheelbase the
                                                                           // pit guide, formation and bots plan their arcs with)
    WHEEL_Z: 0.64,                                                         // wheel centres either side
    WHEEL_R: 0.36 * Physics.CAR_SCALE,
    REST: 0.15,                                                            // suspension travel above static
    K: 100000,                                                             // N/m a corner (F1: stiff)
    DAMP: 5000,                                                            // N s/m a corner
    BUMP_K: 1.5e6,                                                         // past full travel
    FRONT_AERO: 0.45,                                                      // share of downforce on the front axle
    TYRE_B: 18, TYRE_C: 1.3,                                               // lateral force curve: sin(C atan(B slip)), peak ~8°
    SLIP_V: 2,                                                             // m/s: slip angles measured against at least this speed
    YAW_GAIN: 8,                                                           // 1/s: stability help, yaw rate error removed per second
    // Overdriving at the limit (tuned with test/help.test.js: holding full throttle costs at least 3 % a lap on monza, monaco,
    // silverstone, and still makes every corner). Wheelspin: rear drive past what cornering leaves, while the car's turn uses
    // over SPIN_FROM of its grip or the rear has already stepped out past SPIN_HOLD rad, scrubs speed (SPIN_SCRUB of the
    // tyre's grip at full excess) and costs the rear SPIN_GRIP of its cornering grip. It eases off as the slide reaches
    // SPIN_SLIDE rad (a small, catchable step-out, never a spin), and fades in over SPIN_KMH[0-1] and out over SPIN_KMH[2-3]
    SPIN_FROM: 0.9, SPIN_HOLD: 0.04, SPIN_SCRUB: 1.5, SPIN_GRIP: 0.6, SPIN_SLIDE: 0.25, SPIN_KMH: [30, 50, 140, 180],
    // The stability help: SLIDE_ALLOW rad more slide before it catches under throttle at the limit; TRAIL_YAW: share of extra
    // yaw rate it allows braking and steering (trail-braking rotates). Both fade out over FADE_KMH: high speed stays planted
    SLIDE_ALLOW: 0.06, TRAIL_YAW: 0.3, FADE_KMH: [180, 220],
};
// Share of the cornering grip the car's turn uses (speed x yaw rate over the grip's acceleration): body state only, so a
// rewound car replays exactly. v m/s, yaw rad/s, mu the tyres' grip (C.MU x tyreGrip)
export const turnUse = (v, yaw, mu) => (Math.abs(yaw) * v) / (mu * (C.G + (0.5 * C.RHO * C.CLA * v * v) / C.MASS));
const overdrive = (v) => Math.max(0, Math.min(1, (CAR.FADE_KMH[1] - v * 3.6) / (CAR.FADE_KMH[1] - CAR.FADE_KMH[0])));
CAR.PEAK_SLIP = Math.tan(Math.PI / (2 * CAR.TYRE_C)) / CAR.TYRE_B;
// Spring anchor height: at rest on flat ground the body origin sits at ground level
CAR.ANCHOR_Y = CAR.REST + CAR.WHEEL_R - (C.MASS * C.G) / 4 / CAR.K;
// ...and nose up this much (rad): the rear springs carry more of the weight (COM behind the middle), so sink further
const COM = Vector3.FromArray(CAR.COM), AXLE_F = new Vector3(CAR.WHEEL_X, CAR.COM[1], 0), AXLE_R = new Vector3(-CAR.WHEEL_X, CAR.COM[1], 0);
CAR.REST_PITCH = Math.atan(((C.MASS * C.G * (-2 * CAR.COM[0])) / C.WHEELBASE / 2 / CAR.K) / C.WHEELBASE);
const REST_V = 0.03, REST_W = 0.03; // m/s, rad/s: slower than this with no pedals and four wheels down, a car is parked
const STILL_MS = 0.05;              // m/s: slower than this the car is stopping or standing (the brake pedal reverses once standing)
// LOCK_MARGIN: full lock at speed is this much past the kinematic angle of the tightest turn grip allows (a 45/55 car
// understeers: 2 g at 75 km/h, while a 35 % tap at 290 km/h still turns the car under half as fast as full lock).
// TYRE_PEAK: a tyre's peak cornering grip over C.MU, the whole car's: four tyres never peak at once in a turn (the
// front just past it, the rear just short), so the car corners at C.MU, the grip the racing line, the braking help and
// the bots plan with. Drive and brakes use C.MU itself: in a straight line the loaded tyres do all reach their peak
export const TUNE = { LOCK_MARGIN: 1.2, TYRE_PEAK: 1.07 };
export const SUBSTEPS = 3; // 180 Hz: stiff springs and tyres stay stable at F1 speeds (spring ωh 0.12, tyre decay 0.73 a substep)

// front left, front right, rear left, rear right (drive.js wheelSpots: same order)
const WHEELS = [[1, -1], [1, 1], [-1, -1], [-1, 1]].map(([f, s]) => ({ local: new Vector3(f * CAR.WHEEL_X, CAR.ANCHOR_Y, s * CAR.WHEEL_Z), front: f > 0 }));
// Collision filter bits: ghosts (start ghosting, contact off, the pit lane) pass through cars, never the circuit
const GROUND = 1, WALL = 2, CARS = 4, GHOST = 8, RAY = 16;
// A car nobody drives this tick (finished, parked): on its springs, brakes held
const PARKED = { input: { throttle: 0, brake: 0, steer: 0 }, grounds: null, assist: { steer: 0, brake: 0 }, grip: C.MU, dragMul: 1, fx: null };
const ASPHALT = { friction: 0.9, restitution: 0.05, frictionCombine: PhysicsMaterialCombineMode.MINIMUM, restitutionCombine: PhysicsMaterialCombineMode.MINIMUM };
// Barriers: cars glance off (low friction), a little bounce (most of the speed into it is lost)
const BARRIER = { friction: 0.3, restitution: 0.25, frictionCombine: PhysicsMaterialCombineMode.MINIMUM, restitutionCombine: PhysicsMaterialCombineMode.MAXIMUM };
const BODYWORK = { friction: 0.25, restitution: 0.15, frictionCombine: PhysicsMaterialCombineMode.MINIMUM, restitutionCombine: PhysicsMaterialCombineMode.MAXIMUM };

const yawQ = (a) => Quaternion.RotationAxis(Vector3.Up(), -a);
const WALL_M = 0.6, SLAB_M = 3, WALL_TOP_M = 3; // barrier thickness, depth behind a one-sided barrier, height (catch fence)
const PIECE_M = 10; // a barrier's physics boxes are at most this long, each standing on the ground under it
// Scratch vectors for forces() (thousands of substep calls a second: no garbage), and its body-frame constants
const SCRATCH = Object.fromEntries(['v', 'w', 'fwd', 'up', 'right', 'com', 'imp', 'at', 'anchor', 'down', 'n', 'hd', 'tmp', 'wl', 'pv'].map((k) => [k, new Vector3()]));
const AXIS_X = new Vector3(1, 0, 0), AXIS_Y = new Vector3(0, 1, 0), AXIS_Z = new Vector3(0, 0, 1);
const pedals = (ctl) => !!ctl && ((ctl.input.throttle || 0) > 0 || (ctl.input.brake || 0) > 0);

// What a world needs from the circuit, worked out once per track (plain arrays: every world makes its own shapes)
const trackData = new WeakMap();
export function circuit(t) {
    let d = trackData.get(t);
    if (d) return d;
    if (t.pad) { trackData.set(t, (d = { pad: true })); return d; } // a test pad: flat open ground, nothing else
    const sc = t.scale, g = groundGrid(t), N = g.sx + 1, size = (g.sx * g.cell) / sc;
    // Road, kerbs, pit lane and apron: the drawn ribbons themselves (trackMesh.js), so a wheel rides what is drawn
    const G = buildTrackGeometry(t), parts = [G.road, ...G.kerbs];
    if (G.pit) parts.push(G.pit.lane, G.pit.apron);
    const positions = [], indices = [];
    for (const m of parts) {
        const base = positions.length / 3;
        for (let k = 0; k < m.position.length; k++) positions.push(m.position[k] / sc);
        for (let k = 0; k < m.index.length; k++) indices.push(m.index[k] + base);
    }
    // Barriers, the pit wall and the bridge walls: a box per segment, standing on the ground (a bridge's on its level).
    // A barrier with the circuit on one side only is a deep slab behind its face (SLAB_M): a car arriving at 300 km/h
    // moves 0.35 m a substep, and in a thin box Havok could part them upward and launch it over the top. With the
    // circuit on both sides (the pit wall, a median between two legs) it is a wall of its own thickness
    const boxes = [], groundM = (q) => g.at(q.x, q.y), wide = (o) => (Physics.nearestOnTrack(o.x, o.y, t).dist);
    const box = (a, b, lo, hi, oneSided = true) => {
        const dx = (b.x - a.x) / sc, dy = (b.y - a.y) / sc, len = Math.hypot(dx, dy);
        if (len < 0.05) return;
        let nx = -dy / len, ny = dx / len, deep = WALL_M; // the segment's left; turned to point away from the circuit
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, probe = (k) => ({ x: m.x + nx * k * sc, y: m.y + ny * k * sc });
        if (oneSided) {
            const dl = wide(probe(SLAB_M)), dr = wide(probe(-SLAB_M)), d0 = wide(m);
            if (dl < d0 && dr < d0) oneSided = false; // circuit both sides: a median
            else { if (dl < dr) { nx = -nx; ny = -ny; } deep = SLAB_M; }
        }
        const off = oneSided ? (deep - WALL_M) / 2 + WALL_M / 2 : 0; // the face stays on the barrier line
        boxes.push({ at: [m.x / sc + nx * off, (lo + hi) / 2, m.y / sc + ny * off], yaw: Math.atan2(dy, dx), size: [len + WALL_M, hi - lo, deep] });
    };
    // A barrier on the ground: a box per piece of at most PIECE_M, from the lowest ground under it to the highest. One box
    // per segment took only its ends' heights, and a long straight barrier (Monza's Serraglio: 460 m in one segment)
    // floated 2 m over the dip in its middle, where cars drove under it
    const at = (a, b, f) => ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
    for (const w of t.walls || []) {
        const lvl = w.level ? t.z?.[w.level.i] ?? 0 : null;
        for (let i = 0; i + 1 < w.pts.length; i++) {
            const a = w.pts[i], b = w.pts[i + 1];
            if (a.lo !== undefined || a.hi !== undefined || lvl !== null) {
                box(a, b, (a.lo ?? lvl ?? Math.min(groundM(a), groundM(b))) - 1, (a.hi ?? lvl ?? Math.max(groundM(a), groundM(b))) + WALL_TOP_M, !w.level);
                continue;
            }
            const pieces = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / sc / PIECE_M));
            for (let k = 0; k < pieces; k++) {
                const p = at(a, b, k / pieces), q = at(a, b, (k + 1) / pieces), m = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / sc);
                const hs = Array.from({ length: m + 1 }, (_, f) => groundM(at(p, q, f / m))); // every metre: banks behind barriers step
                box(p, q, Math.min(...hs) - 3, Math.max(...hs) + WALL_TOP_M, true); // deep: the ground can step between samples
            }
        }
    }
    const W = t.pit?.wall || [];
    for (let i = 0; i + 1 < W.length; i++) { const h = heightAt(t, W[i].x, W[i].y, 0).h; box(W[i], W[i + 1], h - 1, h + WALL_TOP_M, false); }
    // Medians between two legs at different heights (Monaco's Fairmont): from the lower road to above the higher (heights m)
    for (const md of t.medians || []) for (let i = 0; i + 1 < md.length; i++) {
        const a = md[i], b = md[i + 1];
        box(a, b, Math.min(a.lo, b.lo) - 1, Math.max(a.hi, b.hi) + WALL_TOP_M, false);
    }
    for (const b of t.bridges || []) for (const w of b.walls || []) {
        const h = t.z ? t.z[w.i] : 0;
        for (let i = 0; i + 1 < w.pts.length; i++) box(w.pts[i], w.pts[i + 1], h - 1, h + WALL_TOP_M, false);
    }
    // FIA markings that stand up (markings.js solids, as drawn): the polystyrene blocks on an escape road (a car that misses
    // the corner weaves round them, losing what it would gain) and the rumble bumps (the wheels ride them). Bollards bend
    for (const q of markings(t).solids) if (q.feature === 'blocks' || q.feature === 'bumps') {
        const h = heightAt(t, q.x, q.y, 0).h;
        boxes.push({ at: [q.x / sc, h + q.h / 2, q.y / sc], yaw: q.angle, size: [q.len, q.h, q.w] });
    }
    d = { heights: g.havok, N, size, centre: [g.x0 / sc + size / 2, 0, g.y0 / sc + size / 2], positions, indices, boxes };
    trackData.set(t, d);
    return d;
}

// Full lock (rad of wheel) at forward speed vf (m/s) on tyres of grip mu: the speed-sensitive lock, plus the steering
// help's extra at low speed, capped where it just reaches the grip limit (keyboard taps stay proportional; a near-neutral
// car reaches its limit at about the kinematic angle L / R, its slip angles front and rear cancelling). The one formula:
// the car steers with it and every controller that plans a wheel angle (bots, the pit guide) divides by it
export function steerLock(vf, mu = C.MU, steerHelp = 0) {
    const v = Math.abs(vf), aMax = mu * (C.G + (0.5 * C.RHO * C.CLA * v * v) / C.MASS);
    const kHelp = steerHelp * Math.max(0, Math.min(1, (C.ASSIST_OFF_KMH - v * 3.6) / (C.ASSIST_OFF_KMH - C.ASSIST_FULL_KMH)));
    return Math.min(((1 + C.ASSIST_STEER * kHelp) * C.MAX_STEER) / (1 + v / C.STEER_FADE), Math.atan((TUNE.LOCK_MARGIN * C.WHEELBASE * aMax) / Math.max(v * v, 1)));
}

// One physics world: the circuit and the cars in it (the server's whole grid, or the browser's own car alone)
export class SimWorld {
    constructor(t) {
        if (!HK) throw new Error('initHavok() first');
        if (!engine) {
            const level = Logger.LogLevels;
            Logger.LogLevels = Logger.WarningLogLevel | Logger.ErrorLogLevel; // no engine banner in the server log
            engine = new NullEngine();
            Logger.LogLevels = level;
        }
        this.t = t;
        this.sc = t.scale;
        this.scene = new Scene(engine);
        // never rendered: off the engine's list, so a world dropped without dispose() (a tool's or test's car) is collected
        // with its Havok instance (each has its own, ~30 MB)
        engine.scenes.splice(engine.scenes.indexOf(this.scene), 1);
        // several hits a ray: Babylon sorts them, so a wheel stands on the nearest (the road ribbon, not the ground under it)
        this.plugin = new HavokPlugin(true, newHavok(), { maxQueryCollectorHits: 4 });
        this.scene.enablePhysics(new Vector3(0, -C.G, 0), this.plugin);
        this.physics = this.scene.getPhysicsEngine();
        this.physics.setVelocityLimits(200, 40);
        const d = circuit(t);
        const fixed = (name, shape, at = Vector3.Zero(), rotation = null) => {
            const node = new TransformNode(name, this.scene);
            node.position.copyFrom(at);
            if (rotation) node.rotationQuaternion = rotation;
            const body = new PhysicsBody(node, PhysicsMotionType.STATIC, false, this.scene);
            body.shape = shape;
            return body;
        };
        this.cars = new Map();      // player object → { body, node, shape, wheels, ctl, ghost, last, parked, wallHit }
        this.byBody = new Map();    // body → player object (collision events)
        this.contacts = [];         // this step's car-to-car hits: { a, b, nx, ny, impulse } (Game's stewards)
        this.hit = new PhysicsRaycastResult();
        this.rayQuery = { membership: RAY, collideWith: GROUND };
        this.listen();
        if (d.pad) { // 40 km of flat ground through the origin, tilted to t.pad.grade (rise per metre along +x)
            const pad = new PhysicsShapeBox(new Vector3(0, -0.5, 0), Quaternion.Identity(), new Vector3(40000, 1, 40000), this.scene);
            pad.material = ASPHALT;
            pad.filterMembershipMask = GROUND;
            fixed('pad', pad, Vector3.Zero(), Quaternion.RotationAxis(new Vector3(0, 0, 1), Math.atan(t.pad.grade || 0)));
            return;
        }
        const ground = new PhysicsShapeHeightField(d.size, d.size, d.N, d.N, d.heights, this.scene);
        ground.material = ASPHALT;
        ground.filterMembershipMask = GROUND;
        fixed('ground', ground, Vector3.FromArray(d.centre));
        const roadMesh = new Mesh('road', this.scene);
        Object.assign(new VertexData(), { positions: d.positions, indices: d.indices }).applyToMesh(roadMesh);
        const road = new PhysicsShapeMesh(roadMesh, this.scene);
        road.material = ASPHALT;
        road.filterMembershipMask = GROUND;
        fixed('road', road);
        roadMesh.dispose(); // the shape keeps its own copy
        const walls = new PhysicsShapeContainer(this.scene);
        for (const b of d.boxes) walls.addChild(new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), Vector3.FromArray(b.size), this.scene), Vector3.FromArray(b.at), yawQ(b.yaw));
        walls.material = BARRIER;
        walls.filterMembershipMask = WALL;
        this.wallBody = fixed('walls', walls);
    }

    listen() {
        this.plugin.onCollisionObservable.add((e) => {
            const a = this.byBody.get(e.collider), b = this.byBody.get(e.collidedAgainst);
            for (const p of [a, b]) if (p && this.cars.get(p).parked) this.wake(p); // a parked car hit is pushed
            if (a && b) this.contacts.push({ a, b, nx: e.normal.x, ny: e.normal.z, impulse: e.impulse });
            const car = a ?? b, other = a ? e.collidedAgainst : e.collider;
            if (car && other === this.wallBody) { // N s into the barriers this step, and which way (the damage's face)
                const c = this.cars.get(car), k = e.impulse || 0;
                c.wallHit += k; c.wallNx += e.normal.x * k; c.wallNy += e.normal.z * k;
            }
            for (const p of [a, b]) if (p) this.cars.get(p).touch++; // contacts with anything at all (a resting one reports no impulse)
        });
    }

    // Where a downward ray for the ground under (x, y) starts: a little above the road it's on (not the deck of a
    // bridge over it); a test pad's slope can be anywhere
    // (the car's own road when it's a car: its heading and last road keep it on its level at a bridge)
    castTop(x, y, p = null) { return this.t.pad ? 2000 : heightAt(this.t, x, y, p?.angle ?? 0, p?.roadI).h + 3; }

    // Ground height (m) under a world point: cast down from a little above the road it's on
    groundBelow(x, y) {
        const X = x / this.sc, Z = y / this.sc, top = this.castTop(x, y), r = this.hit;
        this.physics.raycastToRef(new Vector3(X, top, Z), new Vector3(X, top - (this.t.pad ? 4000 : 60), Z), r, this.rayQuery);
        return r.hasHit ? r.hitPointWorld.y : this.t.pad ? 0 : groundGrid(this.t).at(x, y);
    }

    add(p, ghost = false) {
        if (this.cars.has(p)) return this.cars.get(p);
        const node = new TransformNode('car', this.scene);
        node.rotationQuaternion = Quaternion.Identity();
        const body = new PhysicsBody(node, PhysicsMotionType.DYNAMIC, false, this.scene);
        const shape = new PhysicsShapeBox(Vector3.FromArray(CAR.BOX_AT), Quaternion.Identity(), Vector3.FromArray(CAR.HALF).scale(2), this.scene);
        shape.material = BODYWORK;
        body.shape = shape;
        body.setMassProperties({ mass: C.MASS, centerOfMass: Vector3.FromArray(CAR.COM), inertia: Vector3.FromArray(CAR.INERTIA), inertiaOrientation: Quaternion.Identity() });
        body.setPrestepType(PhysicsPrestepType.TELEPORT); // place(): the game moves it outright
        body.setCollisionCallbackEnabled(true);
        const car = { body, node, shape, ghost: null, ctl: null, last: null, parked: false, wallHit: 0, wallNx: 0, wallNy: 0, touch: 0, wheels: WHEELS.map(() => ({ comp: 0, on: false })),
            contact: WHEELS.map(() => ({ on: false, Fz: 0, n: new Vector3(), at: new Vector3() })) };
        this.cars.set(p, car);
        this.byBody.set(body, p);
        this.setGhost(p, ghost);
        this.place(p);
        return car;
    }

    remove(p) {
        const car = this.cars.get(p);
        if (!car) return;
        this.byBody.delete(car.body);
        car.body.dispose(); car.shape.dispose(); car.node.dispose();
        this.cars.delete(p);
    }

    // Ghosts pass through other cars (start ghosting, contact off, the pit lane), never the circuit
    setGhost(p, on) {
        const car = this.cars.get(p);
        if (!car) { this.add(p, on); return; }
        if (car.ghost === on) return;
        car.ghost = on;
        car.shape.filterMembershipMask = on ? GHOST : CARS;
        car.shape.filterCollideMask = on ? GROUND | WALL : GROUND | WALL | CARS;
    }

    // Body from the game state (spawn, a teleport, the pit guide's snap, the predictor's rewind): the full rigid body
    // when the state carries it (p.h, p.q, p.vz, p.w: read(), the fast packet), else standing on the ground with the
    // 2D velocity
    place(p) {
        const car = this.cars.get(p) || this.add(p), sc = this.sc, { node, body } = car;
        if (car.parked) this.wake(p);
        if (Number.isFinite(p.h) && p.q?.length === 4) {
            node.position.set(p.x / sc, p.h / sc, p.y / sc);
            // unit length: Havok rejects a transform whose quaternion is a hair off (a packet's, x y z as int16 and w rebuilt:
            // |q| ~1 + 8e-6) and leaves the body where it was; a rewind then replayed from the predicted pose ahead, the car
            // drawn jumping forward and pulled back by the next packet
            node.rotationQuaternion.set(p.q[0], p.q[1], p.q[2], p.q[3]).normalize();
        } else this.restPose(p, node);
        this.plugin.setPhysicsBodyTransformation(body, node); // now, not at the next step: this substep's wheels cast from here
        const v = new Vector3((p.vx || 0) / sc, p.vz || 0, (p.vy || 0) / sc), w = p.w?.length === 3 ? Vector3.FromArray(p.w) : Vector3.Zero();
        body.setLinearVelocity(v);
        body.setAngularVelocity(w);
        car.last = { x: p.x, y: p.y, angle: p.angle, vx: p.vx, vy: p.vy, h: p.h };
        // put down at rest it stays exactly there, unless it was put down touching another car (the solver parts them)
        if (v.length() < REST_V && w.length() < REST_W && !this.touching(p)) this.park(p);
    }

    // Another car (one it can hit) within reach of this one's body
    touching(p) {
        const car = this.cars.get(p);
        if (car.ghost) return false;
        for (const [o, oc] of this.cars) if (o !== p && !oc.ghost && Physics.carOverlap(p, o, this.sc)) return true;
        return false;
    }

    // Standing at rest on the ground under (p.x, p.y): square to the surface, on its springs' static compression
    restPose(p, node) {
        const sc = this.sc, X = p.x / sc, Z = p.y / sc, r = this.hit, top = this.castTop(p.x, p.y, p);
        this.physics.raycastToRef(new Vector3(X, top, Z), new Vector3(X, top - (this.t.pad ? 4000 : 60), Z), r, this.rayQuery);
        const h = r.hasHit ? r.hitPointWorld.y : this.t.pad ? 0 : groundGrid(this.t).at(p.x, p.y), n = r.hasHit ? r.hitNormalWorld.clone() : Vector3.Up();
        const yaw = yawQ(p.angle || 0), tilt = Quaternion.FromUnitVectorsToRef(Vector3.Up(), n.normalize(), new Quaternion());
        node.position.set(X, h, Z);
        node.rotationQuaternion.copyFrom(tilt.multiply(yaw).multiply(Quaternion.RotationAxis(new Vector3(0, 0, 1), CAR.REST_PITCH)));
    }

    // Parked: a car at rest with its brakes on is a solid object (kinematic) holding its exact pose, as Havok puts a
    // body to sleep; the pedals or a hit wake it
    park(p) {
        const car = this.cars.get(p);
        if (car.parked) return;
        car.parked = true;
        car.body.setLinearVelocity(Vector3.Zero());
        car.body.setAngularVelocity(Vector3.Zero());
        car.body.setMotionType(PhysicsMotionType.ANIMATED);
    }
    wake(p) {
        const car = this.cars.get(p);
        if (!car.parked) return;
        car.parked = false;
        car.body.setMotionType(PhysicsMotionType.DYNAMIC);
    }

    // Follow the game: a car whose state was written since the last read (a teleport, a grid reset, a velocity scaled
    // by the pit guide) is placed from it. A new position without a new height drops the old height and tilt
    sync(p) {
        const car = this.cars.get(p);
        if (!car) return this.add(p);
        const L = car.last, moved = p.x !== L.x || p.y !== L.y || p.angle !== L.angle;
        if (moved && p.h === L.h) { p.h = p.q = p.w = undefined; p.vz = 0; }
        if (moved || p.vx !== L.vx || p.vy !== L.vy || p.h !== L.h) this.place(p);
        return car;
    }

    // Held still (a parked, serviced or gridded car): on its spot, upright, no motion
    hold(p) {
        this.sync(p);
        p.h = p.q = p.w = undefined; p.vz = 0; p.vx = p.vy = 0;
        this.place(p);
        this.read(p);
        p.vx = p.vy = p.speed = 0;
        const L = this.cars.get(p).last;
        L.vx = L.vy = 0;
    }

    // This tick's controls: input after the helps, the surface under each wheel ({ mu, drag, driveG } or null = asphalt)
    drive(p, input, grounds) {
        const car = this.sync(p);
        car.ctl = { input, grounds, assist: HELP, grip: C.MU * (p.tyreGrip ?? 1), dragMul: p.dragMul ?? 1, fx: p.dmgFx || null }; // fx: damage costs (damage.js)
        PARKED.grip = C.MU;
    }

    step(dt) {
        const h = dt / SUBSTEPS, bodies = this.physics.getBodies();
        this.contacts.length = 0;
        for (const car of this.cars.values()) car.wallHit = car.wallNx = car.wallNy = car.touch = 0;
        for (const [p, car] of this.cars) {
            if (car.parked && pedals(car.ctl)) this.wake(p);
            // standing: not rolling forward as the tick starts (a tick that starts rolling ends stopped at most)
            car.standing = car.parked || Vector3.Dot(car.body.getLinearVelocity(), new Vector3(1, 0, 0).applyRotationQuaternion(car.node.rotationQuaternion)) <= 1e-3;
        }
        for (let s = 0; s < SUBSTEPS; s++) {
            for (const [p, car] of this.cars) if (!car.parked) this.forces(p, car, h, car.ctl || PARKED);
            this.plugin.executeStep(h, bodies);
        }
        for (const [p, car] of this.cars) {
            if (!car.parked && !pedals(car.ctl) && car.wheels.every((s) => s.on)
                && car.body.getLinearVelocity().length() < REST_V && car.body.getAngularVelocity().length() < REST_W) this.park(p);
            car.ctl = null;
        }
    }

    // Suspension, tyres, aero and the stability help for one substep, as impulses at the points they act
    forces(p, car, h, ctl) {
        const { body, node } = car, { input, grounds, assist, grip, dragMul, fx } = ctl, X = SCRATCH;
        const q = node.rotationQuaternion, pos = node.position;
        const v = X.v, w = X.w;
        body.getLinearVelocityToRef(v);
        body.getAngularVelocityToRef(w);
        const fwd = AXIS_X.applyRotationQuaternionToRef(q, X.fwd), up = AXIS_Y.applyRotationQuaternionToRef(q, X.up), right = AXIS_Z.applyRotationQuaternionToRef(q, X.right);
        const com = COM.applyRotationQuaternionToRef(q, X.com).addInPlace(pos);
        const vf = Vector3.Dot(v, fwd), speed = v.length();
        const push = (F, k, at) => body.applyImpulse(F.scaleToRef(k * h, X.imp), at); // F × k for one substep, at a world point
        // Aero: drag against the motion, downforce on the axles (it loads the springs, so the tyres feel it)
        const down = 0.5 * C.RHO * C.CLA * speed * speed, drag = 0.5 * C.RHO * C.CDA * dragMul * (fx ? fx.drag : 1) * speed * speed;
        if (speed > 0.1) push(v, -drag / speed, com);
        AXLE_F.applyRotationQuaternionToRef(q, X.at).addInPlace(pos);
        push(up, -down * CAR.FRONT_AERO * (fx ? fx.front : 1), X.at);
        AXLE_R.applyRotationQuaternionToRef(q, X.at).addInPlace(pos);
        push(up, -down * (1 - CAR.FRONT_AERO) * (fx ? fx.rear : 1), X.at);
        // Steering: a speed-sensitive lock that just reaches the grip limit at full input (keyboard taps stay
        // proportional), plus the steering help's extra lock at low speed
        const aMax = (grip * (C.MASS * C.G + down)) / C.MASS;
        const steer = (input.steer || 0) * steerLock(vf, grip, assist.steer), cs = Math.cos(steer), ss = Math.sin(steer);
        p.steer = steer;
        // Longitudinal demand (N): power through the rear, brakes on all four by load, a slow reverse
        const throttle = input.throttle || 0, pedal = input.brake || 0, brk = pedal * (1 - C.BRAKE_STEER_GIVE * Math.abs(input.steer || 0));
        // reverse: only from a standstill (the brakes stop the car first), easing off at its top speed
        const reverse = (k) => -k * C.REVERSE_FORCE * Math.max(0, Math.min(1, (vf + C.REVERSE_MAX) / 0.3));
        let drive = 0, brake = 0;
        if (vf > STILL_MS) {
            drive = (throttle * C.POWER * (fx ? fx.power : 1)) / Math.max(vf, 1);
            brake = brk;
        } else if (vf >= -STILL_MS) { // stopping this tick holds still; standing since before it, the pedal reverses
            drive = throttle > 0 ? throttle * C.POWER * (fx ? fx.power : 1) : pedal > 0 && car.standing ? reverse(pedal) : 0;
            if (pedal > 0 && !car.standing) brake = pedal;
        } else if (throttle > 0) brake = throttle; // throttle while rolling backwards brakes
        else if (pedal > 0) drive = reverse(pedal);
        const hold = throttle === 0 && pedal === 0 && Math.abs(vf) < 0.5; // parked: the brakes hold it
        // The wheels in two passes, from the body's state alone (a rewound car replays exactly): first every wheel's
        // contact and load (springs, and dampers on the speed the wheel's anchor moves along the suspension), then the
        // tyre forces, each wheel's load share known
        const len = CAR.REST + CAR.WHEEL_R, r = this.hit, W4 = car.contact;
        let loadSum = 0;
        for (let k = 0; k < 4; k++) {
            const st = car.wheels[k], c = W4[k];
            const anchor = WHEELS[k].local.applyRotationQuaternionToRef(q, X.anchor).addInPlace(pos);
            this.physics.raycastToRef(anchor, up.scaleToRef(-len, X.down).addInPlace(anchor), r, this.rayQuery);
            st.on = c.on = r.hasHit;
            if (!r.hasHit) { st.comp = 0; continue; }
            const comp = len - r.hitDistance;
            st.comp = comp;
            c.n.copyFrom(r.hitNormalWorld); c.at.copyFrom(r.hitPointWorld);
            const rate = -Vector3.Dot(Vector3.CrossToRef(w, anchor.subtractToRef(com, X.tmp), X.pv).addInPlace(v), up); // compressing: +
            c.Fz = Math.max(0, CAR.K * comp + CAR.DAMP * rate + (comp > CAR.REST ? CAR.BUMP_K * (comp - CAR.REST) : 0));
            loadSum += c.Fz;
        }
        let latUsed = 0, latMax = 0, surfDrag = 0;
        const vr = Vector3.Dot(v, right), vh = Math.hypot(vf, vr), beta = vh > 3 ? Math.atan2(vr, Math.abs(vf)) : 0;
        const over = overdrive(speed); // how much of the overdriving allowances apply at this speed (CAR.FADE_KMH)
        // Wheelspin share (CAR.SPIN_*): the car at its cornering limit, or its rear already stepped out (the spin goes on while the
        // throttle is held: holding it costs more than a lift), easing off toward CAR.SPIN_SLIDE. Body state only (rewind replays)
        const use = turnUse(speed, Vector3.Dot(w, up), grip), slow = Math.max(0, Math.min(1, (speed * 3.6 - CAR.SPIN_KMH[0]) / (CAR.SPIN_KMH[1] - CAR.SPIN_KMH[0])));
        const fast = Math.max(0, Math.min(1, (CAR.SPIN_KMH[3] - speed * 3.6) / (CAR.SPIN_KMH[3] - CAR.SPIN_KMH[2])));
        const pushing = fast * slow * Math.max(0, 1 - Math.abs(beta) / CAR.SPIN_SLIDE)
            * Math.max(0, Math.min(1, Math.max((use - CAR.SPIN_FROM) / (1 - CAR.SPIN_FROM), (Math.abs(beta) - CAR.SPIN_HOLD) / CAR.SPIN_HOLD)));
        // The differential gives both driven wheels the same drive: one rear wheel on the grass limits both (wheelspin,
        // drive lost), rather than the one on the asphalt pushing its side on and turning the car into the grass
        const capOf = (g) => (g ? (g.driveG * C.G * C.MASS) / 2 : Infinity), rearCap = Math.min(capOf(grounds?.[2]), capOf(grounds?.[3]));
        for (let k = 0; k < 4; k++) {
            const wh = WHEELS[k], c = W4[k];
            if (!c.on) continue;
            const n = c.n, at = c.at, Fz = c.Fz;
            push(up, Fz, at);
            // Tyre frame on the ground plane, the front wheels turned
            const hd = wh.front ? fwd.scaleToRef(cs, X.hd).addInPlace(right.scaleToRef(ss, X.tmp)) : X.hd.copyFrom(fwd);
            const wf = hd.subtractInPlace(n.scaleToRef(Vector3.Dot(hd, n), X.tmp)).normalize(), wl = Vector3.CrossToRef(n, wf, X.wl); // wl: the wheel's left
            const pv = Vector3.CrossToRef(w, at.subtractToRef(com, X.tmp), X.pv).addInPlace(v), vl = Vector3.Dot(pv, wf), vs = Vector3.Dot(pv, wl);
            // cap: grip for drive and brakes (in a straight line the loaded tyres all reach their peak); cornering can draw
            // up to the tyre's own peak (TUNE.TYRE_PEAK)
            const surf = grounds?.[k] || null, cap = (surf ? surf.mu : grip) * Fz * (fx ? fx.grip[k] : 1), capLat = cap * TUNE.TYRE_PEAK;
            // lateral: the slip angle through the tyre's curve, against the slide
            const slip = Math.atan2(vs, Math.max(Math.abs(vl), CAR.SLIP_V));
            // ...never more than stops this wheel's part of the slide within the substep, the car's turning about its centre
            // counted (a wheel 1.8 m out moves only ~60 kg sideways against the yaw inertia). Near a standstill the slip
            // angle asks full grip for a millimetre a second: uncapped it overshot, reversed the car's yaw every substep
            // (±0.07 rad/s) and never let it park, the whole view slowly turning with a stopped car
            const rx = WHEELS[k].local.x - CAR.COM[0], mLat = (Fz / Math.max(loadSum, 1)) / (1 / C.MASS + (rx * rx) / (C.MASS * CAR.INERTIA[1]));
            const Fy = -Math.sign(slip) * Math.min(capLat * Math.sin(CAR.TYRE_C * Math.atan(CAR.TYRE_B * Math.abs(slip))), (Math.abs(vs) * mLat) / h);
            // longitudinal: this wheel's share of drive and brakes, within what cornering leaves of the friction circle
            // (cornering first, as the old model's assists and today's traction control: a keyboard's full throttle
            // out of a bend doesn't spin the car), then rolling resistance and grass or gravel drag.
            // stopF: what stops this wheel's share of the car (its share of the load) within this substep
            const free = Math.sqrt(Math.max(0, cap * cap - Fy * Fy)), share = (C.MASS * Fz) / Math.max(loadSum, 1), stopF = (Math.abs(vl) * share) / h;
            let Fx = wh.front ? 0 : drive / 2, FyNow = Fy, spin = 0;
            if (Fx > 0) {
                Fx = Math.min(Fx, rearCap);
                spin = Fx > free ? pushing * Math.min(1, (Fx - free) / Math.max(cap, 1)) : 0; // throttle past what cornering leaves
            }
            Fx = Math.max(-free, Math.min(free, Fx));
            // ...with the car at its cornering limit spins the tyre: the drive scrubs speed and the rear lets go a little
            if (spin > 0) { Fx -= CAR.SPIN_SCRUB * spin * cap; FyNow = Fy * (1 - CAR.SPIN_GRIP * spin); }
            if (brake > 0) Fx -= Math.sign(vl) * Math.min(brake * free, stopF);
            Fx -= Math.sign(vl) * Math.min(hold ? free : C.ROLL_G * Fz, stopF);
            // grass or gravel drag: summed and put on the car's centre below, not on this wheel. Two wheels off the road
            // on one side took ~0.8 g at 216 km/h on that side alone, and the car turned 9 degrees into the grass in a
            // second with the wheel straight: drivers felt it pulled off the track
            if (surf?.drag && !hold) surfDrag += Math.min(surf.drag * Math.abs(vl) * share, stopF);
            let Fyt = FyNow;
            if (surf?.plough && !hold) { // a loose surface ploughs against the patch's whole velocity (surface.js)
                const sp = Math.hypot(vl, vs), x = Math.min(1, sp / PLOUGH_FULL_MS), F = Math.min(surf.plough * Fz * x * x * (3 - 2 * x), (sp * share) / h);
                if (sp > 1e-3) { Fx -= (vl / sp) * F; Fyt -= (vs / sp) * F; }
            }
            push(wf.scaleInPlace(Fx).addInPlace(wl.scaleInPlace(Fyt)), 1, at);
            latUsed += Math.abs(Fy); latMax += capLat;
        }
        if (surfDrag > 0 && speed > 0.1) push(v, -Math.min(surfDrag, (speed * C.MASS) / h) / speed, com);
        // Stability help (always on, as the old model's YAW_ASSIST / MAX_SLIP): the yaw rate is pulled toward what the
        // steering asks for within grip, the harder the further the car slides, so a keyboard driver never spins
        if (vh > 3) {
            // braking and steering, the car may rotate past the grip's yaw rate (trail-braking); throttle at the limit lets the
            // rear step out further before the catch starts (full catch still at C.MAX_SLIP). Both fade out at speed
            const yawMax = (1 + CAR.TRAIL_YAW * over * Math.min(1, pedal * Math.abs(input.steer || 0) / 0.3)) * aMax / vh;
            const want = -Math.max(-yawMax, Math.min(yawMax, (vf / C.WHEELBASE) * Math.tan(steer)));
            const atLimit = Math.max(0, Math.min(1, (latUsed / Math.max(latMax, 1) - 0.9) / 0.1)), from = 0.06 + CAR.SLIDE_ALLOW * over * throttle * atLimit;
            const k = Math.min(1, Math.max(0, (Math.abs(beta) - from) / (C.MAX_SLIP - from)));
            if (k > 0) body.applyAngularImpulse(up.scaleToRef(-(Vector3.Dot(w, up) - want) * CAR.YAW_GAIN * k * C.MASS * CAR.INERTIA[1] * h, X.imp));
        }
        p.latUse = latMax ? Math.min(1, latUsed / latMax) : 0;
        p.slip = Math.abs(beta);
    }

    // Game state from the body (world units for x / y / speed / h, metres and seconds for the rest)
    read(p) {
        const car = this.cars.get(p);
        if (!car) return;
        const sc = this.sc, { node, body } = car, q = node.rotationQuaternion, pos = node.position;
        if (car.parked) { // where it was put: the game's own numbers, untouched by a round trip through the engine
            if (!Number.isFinite(p.h)) { p.h = pos.y * sc; p.q = [q.x, q.y, q.z, q.w]; }
            p.vx = p.vy = p.speed = p.vz = 0; p.w = [0, 0, 0];
            p.susp = car.wheels.map((s) => (s.on ? s.comp : CAR.REST + CAR.WHEEL_R - CAR.ANCHOR_Y));
            car.last = { x: p.x, y: p.y, angle: p.angle, vx: 0, vy: 0, h: p.h };
            return;
        }
        const v = body.getLinearVelocity(), w = body.getAngularVelocity();
        const fwd = new Vector3(1, 0, 0).applyRotationQuaternionInPlace(q), fh = Math.hypot(fwd.x, fwd.z) || 1;
        p.x = pos.x * sc; p.y = pos.z * sc; p.h = pos.y * sc;
        p.angle = Math.atan2(fwd.z, fwd.x);
        p.q = [q.x, q.y, q.z, q.w]; p.w = [w.x, w.y, w.z]; p.vz = v.y;
        p.vx = v.x * sc; p.vy = v.z * sc;
        p.speed = ((v.x * fwd.x + v.z * fwd.z) / fh) * sc;
        p.susp = car.wheels.map((s) => (s.on ? s.comp : -1)); // the renderer's wheels
        p.hitWallN = car.wallHit ? [car.wallNx / car.wallHit, car.wallNy / car.wallHit] : null; // its direction (unit-ish, x / y)
        p.hitWall = car.wallHit; // impulse (N s) into the barriers over the last step: crash sounds, stewards, tests
        p.touch = car.touch;     // contacts with anything over the last step (barriers, the ground under the body, other cars)
        car.last = { x: p.x, y: p.y, angle: p.angle, vx: p.vx, vy: p.vy, h: p.h };
    }

    dispose() {
        this.scene.dispose();
        this.cars.clear();
        this.byBody.clear();
    }
}

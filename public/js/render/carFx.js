// Sparks from the floor's titanium skid blocks when the plank touches the road (bottoming at speed, heavy braking, kerbs
// and crests), as downforce-web's src/carFx.ts (sparksWanted) and src/carVisual.ts (makeSparks), on Babylon particles.
// Low quality: a short, sparse spray (a few dozen particles a car) instead of none, and no glow on the road.
// LibreCorsa's src/lib/render/floor-sparks.ts (reuse approved) was checked: round points behind the car, so nothing to port.
import { ParticleSystem } from '@babylonjs/core/Particles/particleSystem.js';
import '@babylonjs/core/Particles/particleSystemComponent.js';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Color4 } from '@babylonjs/core/Maths/math.color.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Constants } from '@babylonjs/core/Engines/constants.js';

// Sparks only this fast (downforce-web: 150 km/h): slow cars touching a kerb only scrape
export const SPARK_MS = 150 / 3.6;
// The plank touches when the body sits this far under its static ride height (metres in the physics, CAR_SCALE): the
// shared body's floor is 5.8 cm over the road at rest, 4.6 cm drawn at 0.8. Flat out at Monza the car squats ~3.7 cm at
// the rear (no sparks), braking from 300 km/h ~6.7 cm at the front (sparks), and every kerb and crest spikes past it
export const PLANK_M = 0.045;

// Pure, unit tested: how far the floor is pushed toward the road (m, + = lower than at rest)
//   comps: four spring compressions (sim/hk.js p.susp, -1 = in the air) and restComp their static value; or, without
//   them (other players' cars: the packet has no springs), the body origin's height over the road (m, 0 at rest)
export function bottoming({ comps = null, restComp = 0, clearance = null }) {
    if (comps?.length) return Math.max(...comps.map((c) => c - restComp));
    return Number.isFinite(clearance) ? -clearance : 0;
}
export const SPARK_RATE = { low: 120, full: 450 }; // particles a second from each skid block, pressed hard and fast
export const sparksWanted = (squatM, speedMs) => squatM > PLANK_M && Math.abs(speedMs) > SPARK_MS;
// 0..1, how hard the plank grinds: a light touch at the threshold throws a few sparks, the plank pressed 2.5 cm past it at
// 300 km/h (end of a straight, a compression, a kerb flat out) a shower
export function sparkIntensity(squatM, speedMs) {
    if (!sparksWanted(squatM, speedMs)) return 0;
    return Math.min(1, 0.1 + Math.min(1, (squatM - PLANK_M) / 0.025) * Math.min(1, Math.abs(speedMs) / (300 / 3.6)));
}

// Sparks are torn off the titanium at 50-75% of the car's speed (the asphalt is still, the block is not): they stream
// back from the plank in a long tail and slow further every time they hit the road. fwd: the car's speed in the
// emitter's units (car metres a second)
export function sparkSpeed(ps, fwd) {
    ps.direction1.x = 0.5 * fwd;
    ps.direction2.x = 0.75 * fwd;
    ps.carFwd = fwd;
}

const BOUNCE = 0.3, SKID = 0.75; // what a spark keeps of its fall and of its speed when it hits the road
const SHUTTER_S = 1 / 120; // the streak: how far it moves past the camera (riding with the car) in a camera's exposure

const textures = new WeakMap();
function sparkTexture(scene) { // white-hot core, orange edge (downforce-web's)
    let t = textures.get(scene);
    if (t) return t;
    t = new DynamicTexture('spark', 32, scene, false);
    const g = t.getContext(), r = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    r.addColorStop(0, 'rgba(255,255,230,1)');
    r.addColorStop(0.4, 'rgba(255,170,60,0.9)');
    r.addColorStop(1, 'rgba(255,90,0,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 32, 32);
    t.update();
    t.hasAlpha = true;
    textures.set(scene, t);
    return t;
}

// A spray from `at` (a node in the car's model, car metres, x forward, y up): directions and the emit box are in the
// model's frame and scale (Babylon turns them by the emitter's world matrix); sizes and gravity are world units (sc a
// metre). Each spark is a thin streak along its flight (stretched billboard) whose length is its motion blur, white-hot
// when torn off, orange, then dull red and gone within 0.08-0.25 s; it skitters along the road (the plank's plane: when
// it sparks the plank is on the road) instead of falling through it. Low: fewer, shorter lived
export function makeSparks(at, sc, low) {
    const scene = at.getScene(), ps = new ParticleSystem('sparks', low ? 40 : 300, scene);
    ps.particleTexture = sparkTexture(scene);
    ps.emitter = at;
    ps.updateSpeed = 1 / 60; // lifetimes, speeds and gravity in seconds (Babylon's default 0.01 runs at 0.6x)
    ps.minEmitBox = new Vector3(-0.05, 0.01, -0.3); // across the block
    ps.maxEmitBox = new Vector3(0.05, 0.01, 0.3);
    ps.direction1 = new Vector3(0, 0.2, -1.6); // + the car's speed (sparkSpeed): low off the road, fanning out
    ps.direction2 = new Vector3(0, 3, 1.6); // a few hop knee-high off the asphalt
    ps.carFwd = 0;
    ps.minLifeTime = 0.08;
    ps.maxLifeTime = low ? 0.18 : 0.25;
    ps.minSize = 0.012 * sc; // the streak's width (its length: the update below)
    ps.maxSize = 0.022 * sc;
    ps.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED;
    ps.minEmitPower = ps.maxEmitPower = 1;
    ps.gravity = new Vector3(0, -9.81 * sc, 0);
    ps.addColorGradient(0, new Color4(1.6, 1.5, 1.25, 1)); // white-hot (over 1: past the tone map's white)
    ps.addColorGradient(0.15, new Color4(1.5, 1.25, 0.7, 1));
    ps.addColorGradient(0.35, new Color4(1.3, 0.8, 0.3, 1));
    ps.addColorGradient(0.55, new Color4(1, 0.45, 0.08, 0.9));
    ps.addColorGradient(1, new Color4(0.5, 0.06, 0, 0));
    ps.blendMode = ParticleSystem.BLENDMODE_ADD;
    ps.emitRate = 0;
    const base = ps.updateFunction, up = new Vector3(), o = new Vector3(), car = new Vector3(), rel = new Vector3(), t = new Vector3();
    ps.updateFunction = (parts) => {
        base(parts);
        const m = ps.emitter.getWorldMatrix();
        Vector3.TransformNormalFromFloatsToRef(0, 1, 0, m, up).normalize();
        Vector3.TransformNormalFromFloatsToRef(ps.carFwd, 0, 0, m, car);
        m.getTranslationToRef(o);
        for (const p of parts) {
            const h = (p.position.x - o.x) * up.x + (p.position.y - o.y) * up.y + (p.position.z - o.z) * up.z;
            if (h < 0) { // hit the road: back onto it, bounced and slowed
                p.position.subtractInPlace(up.scaleToRef(h, t));
                const vn = Vector3.Dot(p.direction, up);
                if (vn < 0) p.direction.subtractInPlace(up.scaleToRef(vn * (1 + BOUNCE), t)).scaleInPlace(SKID);
            }
            p.direction.subtractToRef(car, rel);
            p.scale.y = Math.min(20, Math.max(1, (rel.length() * SHUTTER_S) / p.size));
        }
    };
    ps.start();
    return ps;
}

// The road under the car lit orange by the shower at night: one flat additive quad from the rear skid block back
// (car metres in `at`'s frame), its visibility the sparks' intensity with a flicker. Cheaper than a point light, which
// would add a light to every lit material's shader (a recompile mid-race)
const glows = new WeakMap();
export function sparkGlow(at, sc) {
    const scene = at.getScene();
    let mat = glows.get(scene);
    const mesh = MeshBuilder.CreateGround('spark glow', { width: 3.6, height: 2.2 }, scene);
    if (!mat) {
        mat = new StandardMaterial('spark glow', scene);
        mat.emissiveTexture = mat.opacityTexture = sparkTexture(scene);
        mat.diffuseColor.set(0, 0, 0);
        mat.specularColor.set(0, 0, 0);
        mat.emissiveColor.set(1, 0.55, 0.2);
        mat.disableLighting = true;
        mat.alphaMode = Constants.ALPHA_ADD;
        mat.backFaceCulling = false;
        mat.zOffset = -2;
        glows.set(scene, mat);
    }
    mesh.material = mat;
    mesh.parent = at;
    mesh.position.set(-1.2, 0.01, 0);
    Object.assign(mesh, { isPickable: false, visibility: 0 });
    return mesh;
}

// Race control on the circuit: the FIA digital light panels at every marshal post (Game's RaceControl.posts) and the
// Safety Car. Panel signals as the International Sporting Code (Appendix H 2.4.5): yellow, double yellow (flashing),
// green after an incident, every post flashing yellow under the Safety Car and the VSC, red. The Safety Car is
// models/safetycar.glb when the circuit's kit has one (a GT car in its red FIA livery), else a red GT-shaped body with
// its roof light bar (orange lamps that flash while it leads the field, off in its last lap).
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader.js';

const OFF = new Color3(0.04, 0.04, 0.05);
const COL = { yellow: new Color3(1, 0.72, 0), green: new Color3(0.1, 1, 0.25), red: new Color3(1, 0.06, 0.04), blue: new Color3(0.1, 0.35, 1) };
// Safety Car red (the FIA's current Safety Car livery), satin
const SC_RED = new Color3(0.62, 0.02, 0.03);
const M = 1; // metres → world units is ctx.sc

// The panel colour a post shows (flash: on/off for the waving ones), from race control's state
export function panelOf(mode, flag, flash) {
    if (mode === 'red') return COL.red;
    if (mode === 'sc' || mode === 'scIn' || mode === 'vsc' || mode === 'vscEnding') return flash ? COL.yellow : OFF;
    if (flag === 2) return flash ? COL.yellow : OFF;
    if (flag === 1) return COL.yellow;
    if (flag === 3) return COL.green;
    return OFF;
}

export function createRaceControl({ scene, t, sc, roadY }) {
    const root = new TransformNode('race control', scene);
    const posts = (t.posts || []).map((p) => {
        const h = roadY(p.x, p.y, p.angle);
        const pole = MeshBuilder.CreateCylinder('post pole', { height: 3 * sc, diameter: 0.12 * sc, tessellation: 6 }, scene);
        pole.position.set(p.x, h + 1.5 * sc, p.y);
        const panel = MeshBuilder.CreateBox('post panel', { width: 1.1 * sc, height: 0.75 * sc, depth: 0.12 * sc }, scene);
        panel.position.set(p.x, h + 3.2 * sc, p.y);
        panel.rotation.y = Math.PI / 2 - p.angle + (p.side > 0 ? -0.35 : 0.35); // facing the cars coming, turned a little to the road (right-handed: yaw -a)
        const mat = new StandardMaterial(`post ${p.n}`, scene);
        Object.assign(mat, { diffuseColor: new Color3(0.08, 0.08, 0.09), emissiveColor: OFF.clone(), specularColor: Color3.Black(), disableLighting: false });
        panel.material = mat;
        pole.material = POLE(scene);
        pole.parent = panel.parent = root;
        for (const m of [pole, panel]) { m.isPickable = false; m.freezeWorldMatrix(); }
        return { mat };
    });

    // The Safety Car
    const car = new TransformNode('safety car', scene);
    car.parent = root;
    car.setEnabled(false);
    const lamps = [];
    const body = (() => {
        const paint = new PBRMaterial('safety car paint', scene);
        Object.assign(paint, { albedoColor: SC_RED, metallic: 0.3, roughness: 0.35, clearCoat: { isEnabled: true } });
        const glass = new PBRMaterial('safety car glass', scene);
        Object.assign(glass, { albedoColor: new Color3(0.02, 0.02, 0.03), metallic: 0, roughness: 0.1 });
        const dark = new PBRMaterial('safety car tyres', scene);
        Object.assign(dark, { albedoColor: new Color3(0.03, 0.03, 0.03), roughness: 0.9, metallic: 0 });
        const part = (name, opt, mat, x, y, z) => { const m = MeshBuilder.CreateBox(name, opt, scene); m.material = mat; m.position.set(x * sc, y * sc, z * sc); m.parent = car; m.isPickable = false; return m; };
        // a GT coupe 4.6 m x 1.95 m: low body, cabin set back, long bonnet (local x forward, z right)
        part('sc body', { width: 4.6 * sc, height: 0.62 * sc, depth: 1.95 * sc }, paint, 0, 0.55, 0);
        part('sc cabin', { width: 1.9 * sc, height: 0.45 * sc, depth: 1.5 * sc }, glass, -0.45, 1.08, 0);
        part('sc roof', { width: 1.5 * sc, height: 0.06 * sc, depth: 1.4 * sc }, paint, -0.5, 1.32, 0);
        part('sc wing', { width: 0.35 * sc, height: 0.05 * sc, depth: 1.8 * sc }, paint, -2.15, 1.05, 0);
        for (const [x, z] of [[1.45, 0.85], [1.45, -0.85], [-1.4, 0.88], [-1.4, -0.88]]) {
            const w = MeshBuilder.CreateCylinder('sc wheel', { height: 0.3 * sc, diameter: 0.7 * sc, tessellation: 16 }, scene);
            w.rotation.x = Math.PI / 2; w.position.set(x * sc, 0.35 * sc, z * sc); w.material = dark; w.parent = car; w.isPickable = false;
        }
        // the light bar on the roof: orange lamps either side, the middle dark
        const bar = part('sc light bar', { width: 0.22 * sc, height: 0.1 * sc, depth: 1.2 * sc }, dark, -0.4, 1.3, 0);
        bar.isPickable = false;
        for (const z of [-0.42, -0.2, 0.2, 0.42]) {
            const lm = new StandardMaterial('sc lamp', scene);
            Object.assign(lm, { diffuseColor: Color3.Black(), emissiveColor: Color3.Black(), specularColor: Color3.Black() });
            part('sc lamp', { width: 0.24 * sc, height: 0.11 * sc, depth: 0.18 * sc }, lm, -0.4, 1.31, z);
            lamps.push(lm);
        }
        return { paint };
    })();
    // The real car (models/safetycar.glb, the Mercedes-AMG GT3 by Vecarz: CREDITS.md), loaded the first time the Safety
    // Car comes out (7.7 MB): glTF metres, z forward, y up, wheels 0.36 m below its origin. Its livery painted plain red
    let model = null;
    const loadModel = () => {
        model = LoadAssetContainerAsync('models/safetycar.glb', scene).then((c) => {
            if (car.isDisposed()) return;
            const inst = c.instantiateModelsToScene((n) => `sc ${n}`, false, { doNotInstantiate: true });
            const fit = new TransformNode('sc model', scene);
            fit.parent = car;
            fit.rotation.y = Math.PI / 2;                   // z forward → the car frame's x forward
            fit.position.y = 0.36 * sc;
            fit.scaling.setAll(sc);
            for (const n of inst.rootNodes) n.parent = fit;
            for (const m of fit.getChildMeshes()) {
                m.isPickable = false;
                const mat = m.material;
                if (mat?.name === 'WorldGridMaterial') m.setEnabled(false);
                else if (mat?.name?.includes('_Livery') && !mat._sc) {
                    const red = mat.clone('safety car livery');
                    Object.assign(red, { albedoTexture: null, albedoColor: SC_RED, metallic: 0.25, roughness: 0.3, _sc: true });
                    m.material = red;
                }
            }
            for (const m of car.getChildMeshes()) if (m.name.startsWith('sc ') && !m.isDescendantOf(fit) && !m.name.startsWith('sc lamp') && m.name !== 'sc light bar') m.setEnabled(false);
        }).catch((e) => console.warn('safety car model', e)); // the stand-in stays
    };

    let flashT = 0, sc0 = null, scS = 0;
    return {
        root,
        // rc: { mode, posts, sc: { s, v, lights } | null, at } (the newest rc_state and when it arrived)
        update(dt, rc) {
            flashT += dt;
            const flash = flashT % 0.8 < 0.4;
            posts.forEach((p, k) => p.mat.emissiveColor.copyFrom(panelOf(rc?.mode, rc?.posts?.[k] ?? 0, flash)));
            const S = rc?.sc;
            if (!S || S.gone) { car.setEnabled(false); sc0 = null; return; }
            if (sc0 !== S) { sc0 = S; scS = S.s; } // a new report: from where it says
            else scS += S.v * sc * dt;               // between reports it drives on along the line
            const L = t.cum[t.path.length], s = ((scS % L) + L) % L, n = t.path.length;
            let lo = 0, hi = n - 1;
            while (lo < hi) { const m = (lo + hi + 1) >> 1; if (t.cum[m] <= s) lo = m; else hi = m - 1; }
            const a = t.path[lo], b = t.path[(lo + 1) % n], f = (s - t.cum[lo]) / ((t.cum[lo + 1] ?? L) - t.cum[lo] || 1);
            const off = t.racingLine?.offset?.[lo] ?? 0, l = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / l, ny = (b.x - a.x) / l;
            const x = a.x + (b.x - a.x) * f + nx * off, y = a.y + (b.y - a.y) * f + ny * off, ang = Math.atan2(b.y - a.y, b.x - a.x);
            car.setEnabled(true);
            if (!model) loadModel();
            car.position.set(x, roadY(x, y, ang, lo), y);
            car.rotation.y = -ang;
            const on = S.lights !== false;
            lamps.forEach((m, k) => m.emissiveColor.copyFrom(on && (flashT * 2.5 + (k < 2 ? 0 : 0.5)) % 1 < 0.5 ? COL.yellow : Color3.Black()));
        },
        dispose() { root.dispose(false, true); body.paint.dispose(); },
    };
}

let poleMat = null;
function POLE(scene) {
    if (poleMat && poleMat.getScene() === scene) return poleMat;
    poleMat = new StandardMaterial('post pole', scene);
    Object.assign(poleMat, { diffuseColor: new Color3(0.35, 0.36, 0.38), specularColor: Color3.Black() });
    return poleMat;
}
void M;

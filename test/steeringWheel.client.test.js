// The cockpit's steering wheel (render/carModel.js buildSteeringWheel), headless under Babylon's NullEngine
const { test, before } = require('node:test');
const assert = require('node:assert');
let M, V, scene, Color3;

before(async () => {
    // DynamicTexture draws on a 2D canvas: a stand-in whose every call is a no-op
    const ctx2d = new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => ({ width: 10 })), set: (o, k, v) => ((o[k] = v), true) });
    globalThis.OffscreenCanvas ||= class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return ctx2d; } };
    const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine.js');
    const { Scene } = await import('@babylonjs/core/scene.js');
    ({ Color3 } = await import('@babylonjs/core/Maths/math.color.js'));
    M = await import('../public/js/render/carModel.js');
    V = await import('../public/js/views.js');
    scene = new Scene(new NullEngine());
    scene.useRightHandedSystem = true;
});

const width = (node) => { const { min, max } = node.getHierarchyBoundingVectors(true); return max.z - min.z; };

test('steering wheel: F1-sized, at the wheel position, turns with steering, display redraws, gloves in team colour', () => {
    const w = M.buildSteeringWheel(scene, '#00a19c');
    const size = width(w.root);
    assert.ok(size > 0.27 && size < 0.36, `width with the gloves on ${size.toFixed(3)} m`); // rim 0.20 + grips at ±0.12 + gloves
    const [x, y, z] = V.toThree(V.WHEEL_POS);
    assert.ok(Math.abs(w.root.position.x - x) < 1e-9 && Math.abs(w.root.position.y - y) < 1e-9 && Math.abs(w.root.position.z - z) < 1e-9);
    w.spin.rotation.x = Math.PI / 2;
    assert.ok(width(w.spin) < size, 'a quarter turn stands the rim on end');
    const tex = scene.getMeshByName('wheelDisplay').material.emissiveTexture;
    let updates = 0;
    const update = tex.update.bind(tex);
    tex.update = (...a) => { updates++; return update(...a); };
    w.draw({ gear: '7', kmh: '298', lit: 9, drs: true });
    assert.strictEqual(updates, 1, 'display texture uploaded');
    assert.ok(w.root.getChildMeshes().length >= 6, 'rim, two grips, two gloves, display');
    w.setGlove('#ff8000');
    assert.ok(scene.getMeshByName('glove').material.albedoColor.equalsWithEpsilon(Color3.FromHexString('#ff8000').toLinearSpace(), 1e-6));
});

// The real cars (render/carModels.js, render/cars.js), headless under Babylon's NullEngine: a team's GLB is parsed once,
// its markers read in the car frame, a missing one falls back to the procedural car for good, readiness waits for every
// grid team and the parts, and a team's cars share their materials (ghosting is per mesh)
const { test, before } = require('node:test');
const assert = require('node:assert');
let C, R, scene, ctx;
const files = new Map(), fetched = [];

// A minimal GLB as scripts/cars/build.py writes them (y up, x forward, z the driver's right): one triangle for both LODs,
// the wheel markers with their extras, the eye, head and wheel_pos markers
function fakeGlb() {
    const pos = new Float32Array([0, 0, 0, 5, 0, 0, 0, 1, 2]), idx = new Uint16Array([0, 1, 2, 0]); // index padded to 4 bytes
    const bin = Buffer.concat([Buffer.from(pos.buffer), Buffer.from(idx.buffer)]);
    const marker = (name, translation, extras) => ({ name, translation, ...(extras && { extras }) });
    const nodes = [{ name: 'lod_near', mesh: 0 }, { name: 'lod_far', mesh: 0 },
        marker('wheel_FL', [1.8, 0.37, -0.83], { radius: 0.37, width: 0.39 }), marker('wheel_FR', [1.8, 0.37, 0.83], { radius: 0.37, width: 0.39 }),
        marker('wheel_RL', [-1.8, 0.38, -0.8], { radius: 0.38, width: 0.41 }), marker('wheel_RR', [-1.8, 0.38, 0.8], { radius: 0.38, width: 0.41 }),
        marker('eye', [0.45, 0.74, 0]), marker('head', [0.37, 0.76, 0]), marker('wheel_pos', [0.74, 0.62, 0])];
    const json = Buffer.from(JSON.stringify({
        asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: nodes.map((n, i) => i) }], nodes,
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }], materials: [{ name: 'livery' }],
        buffers: [{ byteLength: bin.length }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [5, 1, 2] }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }],
    }));
    const pad = (b, c) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, c)]);
    const J = pad(json, 0x20), B = pad(bin, 0);
    const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
    head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + J.length + 8 + B.length, 8);
    jh.writeUInt32LE(J.length, 0); jh.writeUInt32LE(0x4e4f534a, 4); bh.writeUInt32LE(B.length, 0); bh.writeUInt32LE(0x004e4942, 4);
    const glb = Buffer.concat([head, jh, J, bh, B]);
    return glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.length);
}

before(async () => {
    files.set('models/cars/testteam.glb', fakeGlb());
    globalThis.fetch = async (url) => {
        fetched.push(String(url));
        const b = files.get(String(url));
        return b ? { ok: true, status: 200, arrayBuffer: async () => b.slice(0), json: async () => [] } : { ok: false, status: 404 };
    };
    const ctx2d = new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => ({ width: 10 })), set: (o, k, v) => ((o[k] = v), true) });
    globalThis.OffscreenCanvas ||= class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return ctx2d; } };
    const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine.js');
    const { Scene } = await import('@babylonjs/core/scene.js');
    const { LEVELS } = await import('../public/js/quality.js');
    C = await import('../public/js/render/carModels.js');
    R = await import('../public/js/render/cars.js');
    scene = new Scene(new NullEngine());
    scene.useRightHandedSystem = true;
    ctx = { scene, stage: null, sc: 6, Q: LEVELS.high, level: 'high', night: false };
});

test('carModels: a failed load falls back once (the procedural car for good)', async () => {
    assert.strictEqual(await C.loadTeamCar(scene, 'nosuchteam'), null);
    assert.strictEqual(await C.loadTeamCar(scene, 'nosuchteam'), null);
    assert.strictEqual(fetched.filter((u) => u.endsWith('nosuchteam.glb')).length, 1);
    assert.strictEqual(C.teamAsset(scene, 'nosuchteam'), null);
});

test('carModels: markers in the car frame (x forward, y left, z up), one request per team', async () => {
    const a = await C.loadTeamCar(scene, 'testteam');
    await C.loadTeamCar(scene, 'testteam');
    assert.strictEqual(fetched.filter((u) => u.endsWith('testteam.glb')).length, 1);
    assert.deepStrictEqual(a.eye.map((v) => +v.toFixed(3) + 0), [0.45, 0, 0.74]);
    assert.deepStrictEqual(a.wheels.wheel_FL.pos.map((v) => +v.toFixed(3)), [1.8, 0.83, 0.37]);
    assert.strictEqual(a.wheels.wheel_RR.radius, 0.38);
    assert.strictEqual(a.wheels.wheel_RR.width, 0.41);
    assert.ok(a.head && a.wheelPos);
});

test('carsReady: every grid team in (or known missing) and the tyres and helmet settled', async () => {
    const s2 = new scene.constructor(scene.getEngine());
    const c2 = { ...ctx, scene: s2 };
    assert.strictEqual(R.carsReady(c2, ['testteam']), false, 'nothing asked for yet');
    await C.loadTeamCar(s2, 'testteam');
    assert.strictEqual(R.carsReady(c2, ['testteam']), false, 'the parts still to come');
    assert.strictEqual(await C.loadParts(s2), null, 'no tyre.glb / helmet.glb here');
    assert.strictEqual(R.carsReady(c2, ['testteam']), true);
    assert.strictEqual(R.carsReady(c2, ['testteam', 'other']), false, 'a team still loading');
    await C.loadTeamCar(s2, 'other');
    assert.strictEqual(R.carsReady(c2, ['testteam', 'other']), true, 'a team with no model file never arrives');
    s2.dispose();
});

test('cars: a team\'s cars share materials (shaders built once); a ghost is see-through per mesh, the other car stays solid', async () => {
    await C.loadTeamCar(scene, 'testteam');
    const a = R.makeCar(ctx, 'a', 'testteam'), b = R.makeCar(ctx, 'b', 'testteam');
    assert.ok(a.asset && a.meshes.length >= 1);
    assert.deepStrictEqual(a.meshes.map((m) => m.material), b.meshes.map((m) => m.material), 'shared, not cloned per car');
    R.setGhost(a, true);
    assert.ok(a.meshes.every((m) => m.visibility === 0.5));
    assert.ok(b.meshes.every((m) => m.visibility === 1), 'the other car stays solid');
    R.setGhost(a, false);
    assert.ok(a.meshes.every((m) => m.visibility === 1));
    assert.strictEqual(R.isStale(ctx, a), false);
    R.dropCar(a); R.dropCar(b);
});

test('carModels: Low draws the far model only', () => {
    assert.strictEqual(C.detailFor('low'), 'far');
    assert.strictEqual(C.detailFor('medium'), 'near');
    assert.strictEqual(C.detailFor('high'), 'near');
});

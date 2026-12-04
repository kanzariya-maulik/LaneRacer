// The real car (render/carModels.js, render/cars.js), headless under Babylon's NullEngine: the shared body is parsed once
// per scene for every team (downloaded once a page), readiness waits for every grid
// team and the parts, a team's cars share their materials (ghosting is per mesh), the DRS flap follows the car's DRS
// state, and the tyre band its compound
const { test, before } = require('node:test');
const assert = require('node:assert');
let C, R, F, scene, ctx;
const files = new Map(), fetched = [];

// A minimal shared body as downforce-web's build writes it (glTF y up, z forward, x the driver's left): the body, four
// corners with a spinning tyre band each, the DRS flap. One triangle per mesh; the same file serves as the far LOD
function fakeBody(drop = null) { // drop: a node name left out (as a broken export would)
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 1]), idx = new Uint16Array([0, 1, 2, 0]); // index padded to 4 bytes
    const bin = Buffer.concat([Buffer.from(pos.buffer), Buffer.from(idx.buffer)]);
    const nodes = [{ name: 'F1Car', children: [] }, { name: 'Body_Static', mesh: 0 }, { name: drop === 'DRS_Flap' ? 'Gone' : 'DRS_Flap', translation: [0, 0.88, -1.98], children: [] }, { name: 'DRS_FlapMesh', mesh: 0 }];
    nodes[0].children.push(1, 2);
    nodes[2].children.push(3);
    for (const [c, x, z] of [['FL', 0.806, 2.161], ['FR', -0.806, 2.161], ['RL', 0.806, -1.435], ['RR', -0.806, -1.435]]) {
        const i = nodes.length;
        nodes.push({ name: `Corner_${c}`, translation: [x, 0.312, z], children: [i + 1] }, { name: `Spin_${c}`, children: [i + 2] }, { name: `TyreBand_${c}`, mesh: 1 });
        nodes[0].children.push(i);
    }
    const json = Buffer.from(JSON.stringify({
        asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes,
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }, { primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 1 }] }],
        materials: [{ name: 'Livery_Primary' }, { name: 'Tyre_Band' }],
        buffers: [{ byteLength: bin.length }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }],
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
    files.set('models/f1car.glb', fakeBody());
    files.set('models/f1car_lod1.glb', fakeBody());
    globalThis.fetch = async (url) => {
        fetched.push(String(url));
        const b = files.get(String(url));
        return b ? { ok: true, status: 200, arrayBuffer: async () => b.slice(0), json: async () => [] } : { ok: false, status: 404 };
    };
    const ctx2d = new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => ({ width: 10, addColorStop() {} })), set: (o, k, v) => ((o[k] = v), true) });
    globalThis.OffscreenCanvas ||= class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return ctx2d; } };
    const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine.js');
    const { Scene } = await import('@babylonjs/core/scene.js');
    const { LEVELS } = await import('../public/js/quality.js');
    C = await import('../public/js/render/carModels.js');
    R = await import('../public/js/render/cars.js');
    F = await import('../public/js/render/carFx.js');
    scene = new Scene(new NullEngine());
    scene.useRightHandedSystem = true;
    ctx = { scene, stage: null, sc: 6, Q: LEVELS.high, level: 'high', night: false };
});

test('carModels: one shared body for every team, markers in the car frame, the files a race downloads', async () => {
    const n = fetched.length;
    const a = await C.loadTeamCar(scene, 'testteam'), b = await C.loadTeamCar(scene, 'other');
    assert.ok(a && b, 'a missing livery keeps the body in plain paint');
    assert.strictEqual(a.container, b.container, 'one body for both teams');
    assert.notStrictEqual(a.paint.near, b.paint.near, 'each team its own paint');
    assert.strictEqual(fetched.filter((u) => u === C.BODY_URL).length, 1, 'the body downloaded once');
    assert.ok(fetched.slice(n).includes(C.liveryUrl('testteam', 2048)) && fetched.slice(n).includes(C.liveryUrl('testteam', 1024)));
    assert.ok(a.eye[2] > 0.6 && a.head && a.wheelPos, 'eye over the cockpit rim (x forward, y left, z up)');
    assert.deepStrictEqual(C.carFiles(['x']), [C.BODY_URL, C.LOD_URL, C.HELMET_URL, C.liveryUrl('x', 1024), C.liveryUrl('x', 2048)]);
});

test('carsReady: every grid team in (or known missing) and the helmet settled', async () => {
    const s2 = new scene.constructor(scene.getEngine());
    const c2 = { ...ctx, scene: s2 };
    assert.strictEqual(R.carsReady(c2, ['testteam']), false, 'nothing asked for yet');
    await C.loadTeamCar(s2, 'testteam');
    assert.strictEqual(R.carsReady(c2, ['testteam']), false, 'the parts still to come');
    assert.strictEqual(await C.loadParts(s2), null, 'no helmet.glb here');
    assert.strictEqual(R.carsReady(c2, ['testteam']), true);
    s2.dispose();
});

test('cars: a team\'s cars share materials; a ghost is see-through per mesh, the other car stays solid', async () => {
    const a = R.makeCar(ctx, 'a', 'testteam', { name: 'A' }), b = R.makeCar(ctx, 'b', 'testteam', { name: 'B' });
    assert.ok(a.asset && a.meshes.length >= 1 && a.near && a.far, 'near model and far LOD');
    assert.deepStrictEqual(a.meshes.map((m) => m.material), b.meshes.map((m) => m.material), 'shared, not cloned per car');
    assert.ok(a.meshes.some((m) => m.material === a.asset.paint.near) && a.meshes.some((m) => m.material === a.asset.paint.far));
    R.setGhost(a, true);
    assert.ok(a.meshes.every((m) => m.visibility === 0.5));
    assert.ok(b.meshes.every((m) => m.visibility === 1), 'the other car stays solid');
    R.setGhost(a, false);
    assert.strictEqual(R.isStale(ctx, a), false);
    R.dropCar(a); R.dropCar(b);
});

test('cars: Low draws only the far LOD for other cars, the full one for your own', () => {
    const low = { ...ctx, level: 'low', Q: { ...ctx.Q, shadows: 0 } };
    const other = R.makeCar(low, 'o', 'testteam', { name: 'O' }), own = R.makeCar(low, 'me', 'testteam');
    assert.ok(!other.near && other.far, 'other: far only');
    assert.ok(own.near && own.far, 'own: both');
    assert.ok(own.meshes.every((m) => m.material !== own.asset.paint.near || m.name === 'never'), 'Low: the far livery everywhere');
    R.dropCar(other); R.dropCar(own);
});

test('cars: the DRS flap opens in a quarter second with the car\'s DRS and closes again; the band shows the compound', () => {
    const car = R.makeCar(ctx, 'd', 'testteam', { name: 'D' });
    const pose = { x: 0, y: 0, h: 0, angle: 0, speed: 0, drs: true };
    R.updateCar(ctx, car, pose, 0.1);
    assert.ok(car.flaps.every((f) => f.rotation.x < -0.15 && f.rotation.x > -0.5), 'opening');
    R.updateCar(ctx, car, pose, 0.2);
    assert.ok(car.flaps.every((f) => Math.abs(f.rotation.x + 0.5) < 1e-9), 'open');
    R.updateCar(ctx, car, { ...pose, drs: false }, 0.3);
    assert.ok(car.flaps.every((f) => f.rotation.x === 0), 'closed');
    R.setCompound(ctx, car, 'S');
    const soft = car.bands[0].material;
    assert.ok(car.bands.every((m) => m.material === soft) && soft.albedoColor.r > soft.albedoColor.g, 'soft: red');
    R.setCompound(ctx, car, 'H');
    assert.notStrictEqual(car.bands[0].material, soft);
    R.dropCar(car);
});

test('cars: wheels roll forward and steer right with + steer', () => {
    const car = R.makeCar(ctx, 'w', 'testteam', { name: 'W' });
    R.updateCar(ctx, car, { x: 0, y: 0, h: 0, angle: 0, speed: 6, steer: 0.2 }, 0.1);
    assert.ok(car.spins.every((s) => s.rotation.x > 0), 'the body-frame spin: + rolls forward');
    assert.ok(car.wheels.filter((w, i) => (i & 3) < 2).every((w) => w.rotation.y < 0), 'fronts turn right (a -y rotation)');
    R.dropCar(car);
});

test('carFx: sparks when the plank touches at speed, from the springs or the body height', () => {
    assert.ok(F.sparksWanted(F.bottoming({ comps: [0.02, 0.02, 0.09, 0.09], restComp: 0.02 }), 70), 'rear at the bump stop, 250 km/h');
    assert.ok(!F.sparksWanted(F.bottoming({ comps: [0.03, 0.03, 0.057, 0.057], restComp: 0.02 }), 93), 'flat out on a smooth straight: no');
    assert.ok(!F.sparksWanted(0.1, 20), 'slow: a scrape, no sparks');
    assert.ok(F.sparksWanted(F.bottoming({ clearance: -0.06 }), 80), 'another car, 6 cm under its rest height');
    assert.strictEqual(F.bottoming({ clearance: null }), 0, 'nothing known: no sparks');
    assert.strictEqual(F.sparkIntensity(0.03, 90), 0, 'no touch: none');
    const light = F.sparkIntensity(F.PLANK_M + 0.002, 50), hard = F.sparkIntensity(F.PLANK_M + 0.03, 85);
    assert.ok(light > 0 && light < 0.2 && hard === 1, `a light touch a few, hard and fast a shower: ${light} ${hard}`);
});

test('carFx: sparks skitter along the road, never through it; one glow material', async () => {
    const { TransformNode } = await import('@babylonjs/core/Meshes/transformNode.js');
    const at = new TransformNode('plank', scene), ps = F.makeSparks(at, 6, false);
    F.sparkSpeed(ps, 80);
    ps.emitRate = 600;
    let low = 0, seen = 0;
    for (let i = 0; i < 40; i++) { ps.animate(true); // a 1/60 s step (no GPU here)
        for (const p of ps.particles) { seen++; low = Math.min(low, p.position.y); } }
    assert.ok(seen > 100 && low > -1e-6, `${seen} sparks, lowest ${low}`);
    assert.ok(ps.particles.some((p) => p.scale.y > 5), 'streaks, not dots');
    const a = F.sparkGlow(at, 6), b = F.sparkGlow(at, 6);
    assert.ok(a.material === b.material && a.visibility === 0, 'shared, dark until it sparks');
    ps.dispose(false);
    at.dispose();
});

test('carModels: a livery texture decodes the bytes fetched once (a data: name), never a second download by url', async () => {
    for (const px of [1024, 2048]) files.set(C.liveryUrl('sharp', px), new Uint8Array([82, 73, 70, 70]).buffer);
    const a = await C.loadTeamCar(scene, 'sharp');
    const tex = a.paint.near.albedoTexture;
    assert.ok(tex, 'the livery loaded');
    assert.ok(tex.url.startsWith('data:'), `named data:<url> so Babylon uses the buffer (got ${tex.url})`);
    assert.strictEqual(fetched.filter((u) => u === C.liveryUrl('sharp', 2048)).length, 1, 'fetched once');
});

test('carModels: a body without a part the cars need (DRS_Flap) is refused: the procedural car, not a crash', async () => {
    const keep = files.get('models/f1car.glb');
    files.set('models/f1car.glb', fakeBody('DRS_Flap'));
    try {
        const fresh = await import('../public/js/render/carModels.js?missing-part'); // its own download cache
        const { Scene } = await import('@babylonjs/core/scene.js');
        const s2 = new Scene(scene.getEngine());
        assert.strictEqual(await fresh.loadTeamCar(s2, 'testteam'), null);
        assert.strictEqual(fresh.teamAsset(s2, 'testteam'), null, 'settled as failed');
    } finally { files.set('models/f1car.glb', keep); }
});

test('upgradeLivery: no 4096 file still settles the car (sharp), the 2048 stays on', async () => {
    const a = await C.loadTeamCar(scene, 'sharp'), before = a.paint.near.albedoTexture;
    C.upgradeLivery(scene, a);
    await a.upgrading;
    assert.strictEqual(a.sharp, true);
    assert.strictEqual(a.paint.near.albedoTexture, before);
    const again = a.upgrading;
    C.upgradeLivery(scene, a);
    assert.strictEqual(a.upgrading, again, 'once per team and scene');
});

test('showroomSharp: the boot screen waits for the garage car in its final livery', () => {
    const asset = { upgrading: null, sharp: false };
    const sharp = (car) => R.showroomSharp({ show: car === undefined ? undefined : { car } });
    assert.strictEqual(sharp(undefined), false, 'no showroom');
    assert.strictEqual(sharp(null), false, 'model still loading');
    assert.strictEqual(sharp({ asset: null }), true, 'the procedural car is final');
    assert.strictEqual(sharp({ asset, upgrade: false }), true, 'Low: no upgrade asked');
    assert.strictEqual(sharp({ asset, upgrade: true }), false, 'upgrade not started');
    asset.upgrading = Promise.resolve();
    assert.strictEqual(sharp({ asset, upgrade: false }), false, '4096 on its way');
    asset.sharp = true;
    assert.strictEqual(sharp({ asset, upgrade: false }), true, '4096 in (or none)');
});

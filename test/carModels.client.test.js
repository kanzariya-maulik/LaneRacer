// The real car (render/carModels.js, render/cars.js), headless under Babylon's NullEngine: the shared 2026 body is parsed
// once per scene for every car (downloaded once a page), each car painted with its own sheet (team and seat), readiness
// waits for every grid car and the parts, a car's paint is shared by its copies (ghosting is per mesh), the rear flap
// follows the car's DRS state, and the tyre band its compound
const { test, before } = require('node:test');
const assert = require('node:assert');
let C, R, F, scene, ctx;
const files = new Map(), fetched = [];

// A minimal 2026 body as scripts/cars/build26.mjs writes it (glTF y up, z forward, x the driver's left): root Car26 with
// its frame in extras, the static body, four corners with a spinning tyre band each, the six aero flaps, the steering
// wheel and the rear light. One triangle per mesh; the same file serves as the far level
const FRAME = { wheelW: { front: 0.337, rear: 0.407 }, frontZ: 1.67, rearZ: -1.57, groundY: 0.02, wheelR: 0.3537, eye: [0.44, 0, 0.74], head: [0.05, 0, 0.8], wheelPos: [0.44, 0, 0.52] };
const OPEN = { Aero_RearTop: 0.52, Aero_RearMid: 0.26, Aero_FrontUpper_L: 0.24, Aero_FrontUpper_R: 0.24, Aero_FrontLower_L: 0.17, Aero_FrontLower_R: 0.17 }; // build26.mjs OPEN_RAD
const AERO = Object.keys(OPEN);
function fakeBody(drop = null) { // drop: a node name left out (as a broken export would)
    const nodes = [{ name: 'Car26', children: [], extras: FRAME }, { name: 'Body_Static', mesh: 0 }, { name: 'Lights', mesh: 2 }];
    nodes[0].children.push(1, 2);
    const add = (n, mesh = 0) => { const i = nodes.length; nodes.push({ ...n, children: [i + 1] }, { name: `${n.name}Mesh`, mesh }); nodes[0].children.push(i); };
    for (const a of AERO) add({ name: drop === a ? 'Gone' : a, translation: [0, 1.04, -2.255], extras: { openRad: OPEN[a] } });
    add({ name: 'SteeringWheel', translation: [0, 0.55, 0.7], extras: { axis: [0, 0.55, -0.835] } });
    for (const [c, x, z] of [['FL', 0.8, 1.67], ['FR', -0.8, 1.67], ['RL', 0.8, -1.67], ['RR', -0.8, -1.67]]) {
        const i = nodes.length;
        nodes.push({ name: `Corner_${c}`, translation: [x, 0.3537, z], children: [i + 1] }, { name: `Spin_${c}`, children: [i + 2] }, { name: `TyreBand_${c}`, mesh: 1 });
        nodes[0].children.push(i);
    }
    return glb(nodes, ['Livery_Primary', 'Tyre_Band', 'Light_Rear']);
}
// A GLB of one-triangle meshes, one per material (mesh i uses material i)
function glb(nodes, materials) {
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 1]), idx = new Uint16Array([0, 1, 2, 0]); // index padded to 4 bytes
    const bin = Buffer.concat([Buffer.from(pos.buffer), Buffer.from(idx.buffer)]);
    const json = Buffer.from(JSON.stringify({
        asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes,
        meshes: materials.map((_, material) => ({ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material }] })),
        materials: materials.map((name) => ({ name })),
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
const IMAGE = () => new Uint8Array([82, 73, 70, 70]).buffer; // any bytes: the NullEngine "decodes" them
const sheets = (key, levels = ['far', 'near']) => { for (const l of levels) { files.set(C.liveryUrl(key, l), IMAGE()); files.set(C.mrUrl(key, l), IMAGE()); } };

before(async () => {
    files.set('models/car26.glb', fakeBody());
    files.set('models/car26_lod1.glb', fakeBody());
    files.set('models/helmet.glb', glb([{ name: 'Helmet', children: [1, 2] }, { name: 'helmet', mesh: 0 }, { name: 'shoulders', mesh: 1 }], ['helmet_paint', 'suit']));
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

test('carModels: one shared body, a sheet per car (team + seat), frame from the file', async () => {
    assert.strictEqual(C.carKey('mclaren', 0), 'mclaren-1', 'seat 1: the team\'s first driver\'s number (teams.json)');
    assert.strictEqual(C.carKey('mclaren', 1), 'mclaren-81');
    assert.strictEqual(C.carKey('ferrari'), 'ferrari-16', 'no seat: seat 1');
    sheets('mclaren-1'); sheets('mclaren-81');
    const n = fetched.length;
    const a = await C.loadCar(scene, 'mclaren-1'), b = await C.loadCar(scene, 'mclaren-81');
    assert.ok(a && b);
    assert.strictEqual(a.container, b.container, 'one body for both cars');
    assert.notStrictEqual(a.paint.near, b.paint.near, 'each car its own paint');
    assert.notStrictEqual(a.paint.near.albedoTexture, b.paint.near.albedoTexture, 'each car its own sheet');
    assert.ok(a.paint.near.metallicTexture, 'metal / roughness sheet on');
    assert.strictEqual(a.paint.near.environmentIntensity, 0.6, 'the sky softened in the gloss (black panels read black, not navy)');
    assert.strictEqual(a.teamId, 'mclaren');
    assert.strictEqual(fetched.filter((u) => u === C.BODY_URL).length, 1, 'the body downloaded once');
    for (const u of [C.liveryUrl('mclaren-81', 'near'), C.liveryUrl('mclaren-81', 'far'), C.mrUrl('mclaren-81', 'near'), C.mrUrl('mclaren-81', 'far')]) assert.ok(fetched.slice(n).includes(u), u);
    assert.strictEqual(a.frame.frontZ, 1.67, 'frame from the root\'s extras');
    assert.strictEqual(a.frame.wheelR, 0.3537);
    assert.deepStrictEqual([a.eye, a.head, a.wheelPos], [FRAME.eye, FRAME.head, FRAME.wheelPos], 'markers from the file');
    assert.deepStrictEqual(C.carFiles(['mclaren-1']), [C.BODY_URL, C.LOD_URL, C.HELMET_URL, C.liveryUrl('mclaren-1', 'far'), C.liveryUrl('mclaren-1', 'near'), C.mrUrl('mclaren-1', 'far'), C.mrUrl('mclaren-1', 'near')]);
});

test('carModels: a car whose sheet is missing drives in plain paint, its team-mate keeps theirs', async () => {
    sheets('ferrari-16');
    const a = await C.loadCar(scene, 'ferrari-16'), b = await C.loadCar(scene, 'ferrari-44');
    assert.ok(a.paint.near.albedoTexture && a.paint.far.albedoTexture, 'team-mate: their sheet');
    assert.ok(b, 'missing sheet: still the real body');
    assert.strictEqual(b.paint.near.albedoTexture, null, 'no sheet');
    assert.ok(b.paint.near.albedoColor.r > b.paint.near.albedoColor.g, 'plain paint in the team colour (Ferrari red)');
    assert.ok(b.paint.near.metallic === 0 && b.paint.near.roughness === 0.4, 'satin, not the factors of 1 the sheet multiplies (dark metal)');
});

test('carModels: a lone driver downloads only seat 1\'s sheet', () => {
    const keys = C.gridKeys({ p1: { teamId: 'redbull', seat: 0 }, x: { teamId: null } });
    assert.deepStrictEqual(keys, ['redbull-3']);
    const urls = C.carFiles(keys);
    assert.ok(urls.includes(C.liveryUrl('redbull-3', 'near')));
    assert.ok(!urls.some((u) => u.includes('redbull-6')), 'not the team-mate\'s');
    assert.deepStrictEqual(C.gridKeys({ a: { teamId: 'redbull', seat: 1 }, b: { teamId: 'redbull', seat: 0 }, c: { teamId: 'redbull', seat: 1 } }), ['redbull-6', 'redbull-3'], 'each car once');
});

test('carsReady: every grid car in (or known missing) and the helmet settled', async () => {
    const s2 = new scene.constructor(scene.getEngine());
    const c2 = { ...ctx, scene: s2 };
    assert.strictEqual(R.carsReady(c2, ['testteam-1']), false, 'nothing asked for yet');
    await C.loadCar(s2, 'testteam-1');
    assert.strictEqual(R.carsReady(c2, ['testteam-1']), false, 'the parts still to come');
    assert.ok(await C.loadParts(s2), 'the helmet');
    assert.strictEqual(R.carsReady(c2, ['testteam-1']), true);
    s2.dispose();
});

test('cars: a car\'s copies share materials; a ghost is see-through per mesh, the other car stays solid', async () => {
    await C.loadCar(scene, C.carKey('testteam', 0));
    const a = R.makeCar(ctx, 'a', 'testteam', { name: 'A' }), b = R.makeCar(ctx, 'b', 'testteam', { name: 'B', seat: 0 });
    assert.strictEqual(a.key, 'testteam-1');
    assert.ok(a.asset && a.meshes.length >= 1 && a.near && a.far, 'near model and far level');
    assert.deepStrictEqual(a.meshes.map((m) => m.material), b.meshes.map((m) => m.material), 'shared, not cloned per car');
    assert.ok(a.meshes.some((m) => m.material === a.asset.paint.near) && a.meshes.some((m) => m.material === a.asset.paint.far));
    R.setGhost(a, true);
    assert.ok(a.meshes.every((m) => m.visibility === 0.5));
    assert.ok(b.meshes.every((m) => m.visibility === 1), 'the other car stays solid');
    R.setGhost(a, false);
    assert.strictEqual(R.isStale(ctx, a), false);
    R.dropCar(a); R.dropCar(b);
});

test('cars: the body sits on its own frame: wheelbase centred, ground at 0', async () => {
    const car = R.makeCar(ctx, 'f', 'testteam', {});
    const root = car.near.getChildren()[0];
    assert.ok(Math.abs(root.position.x + 0.05) < 1e-9, `mid-wheelbase (z 0.05 in this body) at the origin: x ${root.position.x}`);
    assert.ok(Math.abs(root.position.y + 0.02) < 1e-9, `the body's ground (y 0.02) at 0: y ${root.position.y}`);
    assert.ok(car.radius.every((r) => r === FRAME.wheelR));
    R.dropCar(car);
});

test('cars: the driver\'s helmet sits at the head marker, wherever the car is', async () => {
    const { Scene } = await import('@babylonjs/core/scene.js');
    const s2 = new Scene(scene.getEngine()), c2 = { ...ctx, scene: s2 };
    try {
        await Promise.all([C.loadParts(s2), C.loadCar(s2, 'testteam-1')]);
        const car = R.makeCar(c2, 'h', 'testteam', { name: 'H' });
        R.updateCar(c2, car, { x: 120, y: -40, h: 3, angle: 1, speed: 0 }, 0.1);
        assert.ok(car.driver, 'a driver');
        const helmet = car.driver.getChildMeshes().find((m) => m.name === 'helmet');
        car.model.computeWorldMatrix(true); helmet.computeWorldMatrix(true);
        const V = car.root.position.constructor, at = V.TransformCoordinates(helmet.getAbsolutePosition(), car.model.getWorldMatrix().clone().invert());
        const [x, y, z] = FRAME.head; // car frame (x forward, y left, z up) -> model (x, z up, -y)
        assert.ok(Math.abs(at.x - x) < 1e-3 && Math.abs(at.y - z) < 1e-3 && Math.abs(at.z + y) < 1e-3, `helmet at ${at.x.toFixed(3)}, ${at.y.toFixed(3)}, ${at.z.toFixed(3)} (car frame), head ${FRAME.head}`);
        R.dropCar(car);
    } finally { s2.dispose(); }
});

test('cars: Low draws only the far level for other cars, the full one for your own', () => {
    const low = { ...ctx, level: 'low', Q: { ...ctx.Q, shadows: 0 } };
    const other = R.makeCar(low, 'o', 'testteam', { name: 'O' }), own = R.makeCar(low, 'me', 'testteam');
    assert.ok(!other.near && other.far, 'other: far only');
    assert.ok(own.near && own.far, 'own: both');
    assert.ok(own.meshes.every((m) => m.material !== own.asset.paint.near || m.name === 'never'), 'Low: the far livery everywhere');
    R.dropCar(other); R.dropCar(own);
});

test('cars: every wing flap opens in a quarter second with DRS to its own angle and closes; the band shows the compound', () => {
    const car = R.makeCar(ctx, 'd', 'testteam', { name: 'D' });
    const pose = { x: 0, y: 0, h: 0, angle: 0, speed: 0, drs: true }, near = car.flaps.filter((f) => car.near.getDescendants(false).includes(f.node));
    assert.deepStrictEqual(near.map((f) => f.node.name).sort(), [...AERO].sort(), 'near: every flap');
    assert.ok(car.flaps.some((f) => f.node.name === 'Aero_RearTop' && !near.includes(f)), 'far: its rear top flap too');
    R.updateCar(ctx, car, pose, 0.1);
    assert.ok(car.flaps.every((f) => f.node.rotation.x < 0 && f.node.rotation.x > -f.openRad), 'opening');
    R.updateCar(ctx, car, pose, 0.15);
    for (const f of car.flaps) assert.ok(Math.abs(f.node.rotation.x + f.openRad) < 1e-9, `${f.node.name} open at ${f.openRad}`);
    const angle = (n) => car.flaps.find((f) => f.node.name === n).node.rotation.x;
    assert.ok(angle('Aero_RearTop') < angle('Aero_FrontLower_L'), 'the rear top opens further than the front lower');
    R.updateCar(ctx, car, { ...pose, drs: false }, 0.25);
    assert.ok(car.flaps.every((f) => f.node.rotation.x === 0), 'closed');
    R.setCompound(ctx, car, 'S');
    const soft = car.bands[0].material;
    assert.ok(car.bands.every((m) => m.material === soft) && soft.albedoColor.r > soft.albedoColor.g, 'soft: red');
    R.setCompound(ctx, car, 'H');
    assert.notStrictEqual(car.bands[0].material, soft);
    R.dropCar(car);
});

test('cars: DRS jitter never overshoots', () => {
    const car = R.makeCar(ctx, 'j', 'testteam', { name: 'J' });
    for (let i = 0; i < 120; i++) {
        R.updateCar(ctx, car, { x: 0, y: 0, h: 0, angle: 0, speed: 0, drs: i % 2 === 0 }, 1 / 60);
        for (const f of car.flaps) assert.ok(f.node.rotation.x <= 0 && f.node.rotation.x >= -f.openRad - 1e-12, `${f.node.name}: ${f.node.rotation.x} at step ${i}`);
    }
    R.dropCar(car);
});

test('cars: the steering wheel turns with steer, the same sign as the front wheels; the far level has none', () => {
    const car = R.makeCar(ctx, 's', 'testteam', { name: 'S' });
    assert.ok(car.steeringWheel && car.near.getDescendants(false).includes(car.steeringWheel.node), 'near: the steering wheel');
    R.updateCar(ctx, car, { x: 0, y: 0, h: 0, angle: 0, speed: 0, steer: 0.2 }, 0.1);
    const q = car.steeringWheel.node.rotationQuaternion, ax = car.steeringWheel.axis;
    const turn = 2 * Math.atan2(q.x * ax.x + q.y * ax.y + q.z * ax.z, q.w); // signed angle about the column
    assert.ok(car.wheels[0].rotation.y < 0 && turn < 0, `right: fronts ${car.wheels[0].rotation.y}, wheel ${turn}`);
    assert.ok(Math.abs(turn) > 0.5 && Math.abs(turn) < Math.PI, `turns more than the front wheels: ${turn}`);
    R.updateCar(ctx, car, { x: 0, y: 0, h: 0, angle: 0, speed: 0, steer: 0 }, 0.1);
    assert.ok(Math.abs(car.steeringWheel.node.rotationQuaternion.w - 1) < 1e-9, 'centred');
    R.dropCar(car);
});

// Poses at 60 Hz: speed in m/s (world units at ctx.sc 6), its change over the frames is what the lights read
const drive = (car, speeds, extra = {}, neutral = false) => speeds.map((v) => R.lightState(car, { x: 0, y: 0, h: 0, angle: 0, speed: v * 6, ...extra }, 1 / 60, neutral));
const frames = (from, to, n) => Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / n);

test('lights: off cruising, flash braking, a short tail after, on with the limiter', () => {
    const car = R.makeCar(ctx, 'l', 'testteam', { name: 'L' });
    assert.ok(car.lights.length, 'the rear light meshes');
    assert.deepStrictEqual([...new Set(drive(car, Array(30).fill(80)))], ['off'], 'cruising at 80 m/s');
    assert.strictEqual(drive(car, frames(80, 60, 30)).at(-1), 'flash', 'braking at 40 m/s2: harvesting');
    assert.strictEqual(drive(car, Array(12).fill(60)).at(-1), 'flash', '0.2 s after: the tail');
    assert.strictEqual(drive(car, Array(18).fill(60)).at(-1), 'off', '0.5 s after: off');
    assert.strictEqual(drive(car, frames(60, 59.97, 30)).at(-1), 'off', 'a gentle 0.06 m/s2 easing: off');
    assert.strictEqual(drive(car, Array(5).fill(22), { limiter: true }).at(-1), 'on', 'pit limiter: steady');
    assert.strictEqual(drive(car, Array(5).fill(0), { inPit: true }).at(-1), 'on', 'in the pit: steady');
    R.dropCar(car);
});

test('lights: a Safety Car keeps them steady even under braking', () => {
    const car = R.makeCar(ctx, 'v', 'testteam', { name: 'V' });
    assert.deepStrictEqual([...new Set(drive(car, frames(50, 30, 30), {}, true))], ['on']);
    R.dropCar(car);
});

test('lights: every flashing car shares one material', () => {
    const a = R.makeCar(ctx, 'fa', 'testteam', { name: 'A' }), b = R.makeCar(ctx, 'fb', 'testteam', { name: 'B' });
    for (const v of frames(80, 60, 30)) for (const c of [a, b]) R.updateCar(ctx, c, { x: 0, y: 0, h: 0, angle: 0, speed: v * 6 }, 1 / 60);
    const m = a.lights[0].material;
    assert.ok(m && m.name === 'light flash', `flashing: ${m?.name}`);
    assert.ok([...a.lights, ...b.lights].every((l) => l.material === m), 'one material for every flashing light');
    for (let i = 0; i < 40; i++) R.updateCar(ctx, a, { x: 0, y: 0, h: 0, angle: 0, speed: 360 }, 1 / 60);
    assert.ok(a.lights.every((l) => l.material.name === 'light off') && b.lights[0].material === m, 'one car off, the other still flashing');
    R.dropCar(a); R.dropCar(b);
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

test('carModels: a livery sheet decodes the bytes fetched once (a data: name), never a second download by url', async () => {
    sheets('sharp-1');
    const a = await C.loadCar(scene, 'sharp-1');
    const tex = a.paint.near.albedoTexture;
    assert.ok(tex, 'the livery loaded');
    assert.ok(tex.url.startsWith('data:'), `named data:<url> so Babylon uses the buffer (got ${tex.url})`);
    assert.strictEqual(fetched.filter((u) => u === C.liveryUrl('sharp-1', 'near')).length, 1, 'fetched once');
});

test('carModels: a body without Aero_RearTop is refused: the procedural car, not a crash', async () => {
    const keep = files.get('models/car26.glb');
    files.set('models/car26.glb', fakeBody('Aero_RearTop'));
    try {
        const fresh = await import('../public/js/render/carModels.js?missing-part'); // its own download cache
        const { Scene } = await import('@babylonjs/core/scene.js');
        const s2 = new Scene(scene.getEngine());
        assert.strictEqual(await fresh.loadCar(s2, 'testteam-1'), null);
        assert.strictEqual(fresh.carAsset(s2, 'testteam-1'), null, 'settled as failed');
    } finally { files.set('models/car26.glb', keep); }
});

test('upgradeLivery: the own sheet only where the GPU takes 8192 px; none there still settles the car (sharp)', async () => {
    const caps = scene.getEngine().getCaps(), max = caps.maxTextureSize;
    const a = await C.loadCar(scene, 'sharp-1'), before = a.paint.near.albedoTexture;
    caps.maxTextureSize = 4096;
    C.upgradeLivery(scene, a);
    await a.upgrading;
    assert.strictEqual(a.sharp, true);
    assert.ok(!fetched.includes(C.liveryUrl('sharp-1', 'own')), 'a 4096 px GPU never downloads it');
    assert.strictEqual(a.paint.near.albedoTexture, before);
    const again = a.upgrading;
    C.upgradeLivery(scene, a);
    assert.strictEqual(a.upgrading, again, 'once per car and scene');
    caps.maxTextureSize = 8192;
    sheets('sharp-81', ['far', 'near', 'own']);
    const b = await C.loadCar(scene, 'sharp-81'), mr = b.paint.near.metallicTexture;
    C.upgradeLivery(scene, b);
    await b.upgrading;
    caps.maxTextureSize = max;
    assert.strictEqual(b.sharp, true);
    assert.ok(b.paint.near.albedoTexture.url.endsWith(C.liveryUrl('sharp-81', 'own')), 'own colour sheet on');
    assert.notStrictEqual(b.paint.near.metallicTexture, mr, 'own metal / roughness sheet on');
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

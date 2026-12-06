const { test, before } = require('node:test');
const assert = require('node:assert');

let C;
before(async () => { C = await import('../public/js/controls.js'); });
const mem = (init) => { const m = new Map(init); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) }; };

test('defaults match the spec table', () => {
    assert.deepStrictEqual(C.DEFAULTS.keys.accelerate, ['KeyW', 'ArrowUp']);
    assert.strictEqual(C.DEFAULTS.pad.line, 2);
    assert.deepStrictEqual(C.DEFAULTS.keys.behind, ['KeyE', null]);
    assert.strictEqual(C.DEFAULTS.liftOff, 'coast');
    assert.deepStrictEqual(C.ACTIONS.filter((a) => a.held).map((a) => a.id), ['accelerate', 'brake', 'left', 'right', 'drs', 'behind']);
});

test('binding a key used elsewhere swaps it', () => {
    const r = C.bindKey(C.DEFAULTS, 'brake', 0, 'KeyW');
    assert.strictEqual(r.settings.keys.brake[0], 'KeyW');
    assert.strictEqual(r.settings.keys.accelerate[0], 'KeyS');
    assert.strictEqual(r.swapped, 'accelerate');
    assert.strictEqual(C.DEFAULTS.keys.brake[0], 'KeyS', 'input not mutated');
    const p = C.bindPad(C.DEFAULTS, 'brake', 7);
    assert.strictEqual(p.settings.pad.brake, 7);
    assert.strictEqual(p.settings.pad.accelerate, 6);
    assert.strictEqual(p.swapped, 'accelerate');
});

test('reserved keys are refused', () => {
    for (const code of ['Escape', 'F3', 'Tab', 'ShiftLeft']) {
        const r = C.bindKey(C.DEFAULTS, 'drs', 0, code);
        assert.strictEqual(r.refused, true);
        assert.deepStrictEqual(r.settings, C.DEFAULTS);
    }
});

test('Backspace-cleared slot is null and the action keeps its other key', () => {
    const s = C.bindKey(C.DEFAULTS, 'accelerate', 0, null).settings;
    assert.deepStrictEqual(s.keys.accelerate, [null, 'ArrowUp']);
    assert.strictEqual(C.actionOfKey(s, 'ArrowUp'), 'accelerate');
    assert.strictEqual(C.actionOfKey(s, 'KeyW'), null);
});

test('load survives bad JSON and unknown fields; save/load round-trips', () => {
    assert.deepStrictEqual(C.load(mem([['lanrace.controls', '{nope']])), C.DEFAULTS);
    const odd = C.load(mem([['lanrace.controls', JSON.stringify({ bogus: 1, feel: 'x', liftOff: 'light', keys: { nope: ['A', 'B'] } })]]));
    assert.strictEqual(odd.liftOff, 'light');
    assert.strictEqual(odd.feel, 1);
    assert.ok(!('bogus' in odd) && !('nope' in odd.keys));
    const st = mem();
    const s = { ...C.bindKey(C.DEFAULTS, 'drs', 1, 'KeyX').settings, feel: 1.4, steerStick: 'right' };
    C.save(st, s);
    assert.deepStrictEqual(C.load(st), s);
});

test('load clamps numbers to range and drops reserved keys', () => {
    const s = C.load(mem([['lanrace.controls', JSON.stringify({ deadZone: 1, curve: -1, feel: 9, keys: { drs: ['Escape', 'Tab'], box: ['KeyX', 'KeyZ'] } })]]));
    assert.deepStrictEqual([s.deadZone, s.curve, s.feel], [0.3, 0.6, 1.6]);
    assert.deepStrictEqual(s.keys.drs, [null, null]);
    assert.deepStrictEqual(s.keys.box, ['KeyX', 'KeyZ']);
});

test('load survives storage that throws and returns the defaults', () => {
    const s = C.load({ getItem: () => { throw new Error('SecurityError'); } });
    assert.deepStrictEqual(s, C.DEFAULTS);
});

test('keyName: the first key (else the second) and the pad button, or unbound', () => {
    const s = C.load(mem([]));
    assert.strictEqual(C.keyName(s, 'drs'), 'SPACE / Y');
    assert.strictEqual(C.keyName(s, 'box'), 'B');
    const r = { ...s, keys: { ...s.keys, drs: ['KeyX', 'KeyZ'] }, pad: { ...s.pad, drs: 0 } };
    assert.strictEqual(C.keyName(r, 'drs'), 'X / A');
    const second = { ...s, keys: { ...s.keys, drs: [null, 'KeyZ'] }, pad: { ...s.pad, drs: null } };
    assert.strictEqual(C.keyName(second, 'drs'), 'Z');
    assert.strictEqual(C.keyName({ ...second, keys: { ...s.keys, drs: [null, null] } }, 'drs'), 'unbound');
});

test('rows: the steer pad slots read STICK (not bindable)', () => {
    const r = Object.fromEntries(C.rows(C.load(mem([]))).map((x) => [x.id, x.pad]));
    assert.strictEqual(r.left, 'STICK');
    assert.strictEqual(r.right, 'STICK');
    assert.strictEqual(r.drs, 'Y');
});

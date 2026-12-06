const { test, before } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

let C;
before(async () => { C = await import('../public/js/controls.js'); });

test('rows() lists every action in ACTIONS order with two key slots and one pad slot', () => {
    const r = C.rows(C.DEFAULTS);
    assert.deepStrictEqual(r.map((x) => x.id), C.ACTIONS.map((a) => a.id));
    assert.ok(r.every((x) => x.keys.length === 2 && typeof x.pad === 'string'));
    assert.deepStrictEqual(r[0], { id: 'accelerate', label: 'Accelerate', keys: ['W', '↑'], pad: 'RT' });
    assert.deepStrictEqual(r.find((x) => x.id === 'behind'), { id: 'behind', label: 'Look behind', keys: ['E', '-'], pad: '-' });
    assert.deepStrictEqual(r.find((x) => x.id === 'drs').keys, ['SPACE', '-']);
    assert.strictEqual(r.find((x) => x.id === 'tyreS').keys[0], '1');
});

test('a rebound key shows its new text', () => {
    const s = C.bindKey(C.DEFAULTS, 'behind', 1, 'KeyQ').settings;
    assert.deepStrictEqual(C.rows(s).find((x) => x.id === 'behind').keys, ['E', 'Q']);
});

test('the Rules tab has no driver help rows and My settings has no Braking / Steering help', () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    for (const id of ['setting-help', 'help-brake', 'help-steer']) assert.ok(!html.includes(id), id);
    for (const id of ['tab-driving', 'tab-controls', 'tab-graphics', 'tab-sound', 'page-controls']) assert.ok(html.includes(`id="${id}"`), id);
});

test('captureKey: Backspace clears a key slot and a pad slot, Esc cancels, a pad slot ignores other keys', () => {
    const k = C.captureKey(C.DEFAULTS, { id: 'accelerate', kind: 'key', slot: 1 }, 'Backspace');
    assert.deepStrictEqual(k.settings.keys.accelerate, ['KeyW', null]);
    const p = C.captureKey(C.DEFAULTS, { id: 'accelerate', kind: 'pad', slot: 0 }, 'Backspace');
    assert.strictEqual(p.settings.pad.accelerate, null);
    assert.ok(C.captureKey(C.DEFAULTS, { id: 'drs', kind: 'key', slot: 0 }, 'Escape').cancel);
    assert.strictEqual(C.captureKey(C.DEFAULTS, { id: 'drs', kind: 'pad', slot: 0 }, 'KeyQ'), null);
    assert.ok(C.captureKey(C.DEFAULTS, { id: 'drs', kind: 'key', slot: 0 }, 'ShiftLeft').refused);
});

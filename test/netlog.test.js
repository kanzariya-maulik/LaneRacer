const test = require('node:test');
const assert = require('node:assert');
const { sanitizeTelemetry } = require('../src/netlog');

test('telemetry from a browser: numbers in range kept, anything else becomes null', () => {
    assert.deepStrictEqual(sanitizeTelemetry({ rttMs: 12.5, jitterMs: 3, lossPct: 2, delayMs: 40, predErrCm: 1.2, fps: 60, link: 'UDP' }),
        { rttMs: 12.5, jitterMs: 3, lossPct: 2, delayMs: 40, predErrCm: 1.2, fps: 60, link: 'UDP' });
    const bad = sanitizeTelemetry({ rttMs: -1, jitterMs: 'x', lossPct: 150, delayMs: NaN, predErrCm: Infinity, fps: null, link: 'evil\nline' });
    assert.deepStrictEqual(bad, { rttMs: null, jitterMs: null, lossPct: null, delayMs: null, predErrCm: null, fps: null, link: 'TCP' });
    assert.strictEqual(sanitizeTelemetry('nope'), null);
});

test('sanitizeGlitch: numbers within range kept (signed where a direction), anything else null; no error size, no report', () => {
    const { sanitizeGlitch } = require('../src/netlog');
    assert.deepStrictEqual(sanitizeGlitch({ errM: 1.62, alongM: -1.5, slack: -1, pending: 7, frameMs: 120, kmh: 268, x: -1200.5, y: 300, gapMs: 1100, peakPending: 63 }),
        { kind: 'correction', errM: 1.62, alongM: -1.5, slack: -1, pending: 7, frameMs: 120, kmh: 268, x: -1200.5, y: 300, gapMs: 1100, peakPending: 63 });
    assert.strictEqual(sanitizeGlitch({ kind: 'stall', errM: 0 }).kind, 'stall');
    assert.strictEqual(sanitizeGlitch({ kind: '<script>', errM: 0 }).kind, 'correction');
    const bad = sanitizeGlitch({ errM: 2, alongM: 'far', slack: NaN, pending: -3, frameMs: Infinity, kmh: 1e9, x: { toString: () => 1 }, y: 1e12 });
    assert.deepStrictEqual(bad, { kind: 'correction', errM: 2, alongM: null, slack: null, pending: null, frameMs: null, kmh: null, x: null, y: null, gapMs: null, peakPending: null });
    for (const v of [null, undefined, 'x', 5, {}, { errM: -1 }, { errM: '1' }, { errM: NaN }]) assert.strictEqual(sanitizeGlitch(v), null);
});

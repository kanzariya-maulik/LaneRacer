const { test, mock } = require('node:test');
const assert = require('node:assert');

// A DOM just big enough for loading.js: every element takes any property, classList is a real set
function el() {
    const cls = new Set();
    const base = { classList: { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), contains: (c) => cls.has(c), toggle: (c, on) => (on ?? !cls.has(c) ? cls.add(c) : cls.delete(c)) },
        style: { setProperty() {} }, replaceChildren() {}, appendChild() {}, setAttribute() {}, getTotalLength: () => 1, getPointAtLength: () => ({ x: 0, y: 0 }) };
    return new Proxy(base, { get: (o, k) => (k in o ? o[k] : (o[k] = typeof k === 'string' && /^[a-z]/.test(k) && !['textContent', 'value'].includes(k) ? undefined : '')) });
}

test('a new session shown while the last one fades out keeps its loading screen', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const els = new Map(), get = (id) => (els.has(id) || els.set(id, el()), els.get(id));
    Object.assign(globalThis, {
        document: { getElementById: get, querySelectorAll: () => [el(), el(), el(), el(), el()], createElementNS: () => el() },
        requestAnimationFrame: () => 1, cancelAnimationFrame() {}, addEventListener() {}, removeEventListener() {},
    });
    try {
        const { loading } = await import('../public/js/loading.js');
        const t = { name: 'Monza', path: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] };
        loading.show(t);
        loading.done();
        mock.timers.tick(3000); // READY_HOLD_MS: the fade starts
        loading.show(t);        // the next session arrives mid-fade (520 ms)
        mock.timers.tick(1000);
        assert.ok(loading.open, 'the old fade hid the new loading screen');
    } finally {
        mock.timers.reset();
        delete globalThis.document;
    }
});

test('tips name the player\'s bindings', async () => {
    const { tipsFor } = await import('../public/js/loading.js');
    const tips = tipsFor((id) => ({ drs: 'X / A', box: 'P' })[id] || id.toUpperCase());
    assert.ok(tips.some((t) => t.includes('Press X / A on a straight')) && tips.some((t) => t.startsWith('Press P to call')));
});

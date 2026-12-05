// The lobby's circuit picker (src/circuitOutlines.js): every circuit the lobby offers, as a closed outline in a 0..100 box
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { circuitOutlines } = require('../src/circuitOutlines');

test('circuit outlines: one per lobby circuit, inside the box, small enough to send', () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    const sel = html.slice(html.indexOf('id="setting-track"'), html.indexOf('</select>', html.indexOf('id="setting-track"')));
    const ids = [...sel.matchAll(/value="([^"]+)"/g)].map((m) => m[1]);
    const out = circuitOutlines(ids);
    for (const id of ids) {
        const p = out[id];
        if (!fs.existsSync(path.join(__dirname, `../data/tracks/${id}.json`))) { assert.strictEqual(p, undefined, `${id}: no data, no outline`); continue; }
        assert.ok(p && p.length >= 40 && p.length <= 200, `${id}: ${p?.length} points`);
        assert.ok(p.flat().every((v) => v >= 0 && v <= 100), `${id}: inside 0..100`);
        const span = (k) => Math.max(...p.map((q) => q[k])) - Math.min(...p.map((q) => q[k]));
        assert.ok(Math.max(span(0), span(1)) >= 95, `${id}: fills the box on its longer side`);
    }
    assert.ok(JSON.stringify(out).length < 40000, 'a few tens of kB at most');
});

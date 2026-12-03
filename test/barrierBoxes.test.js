const test = require('node:test');
const assert = require('node:assert');
const Track = require('../src/game/Track');
const { circuit } = require('../public/js/sim/hk.js');
const { groundGrid } = require('../public/js/sim/ground.js');

const TRACKS = ['buddh', 'cota', 'hungaroring', 'imola', 'interlagos', 'monaco', 'montreal', 'monza', 'sakhir', 'silverstone', 'spa', 'spielberg', 'suzuka', 'zandvoort'];

// Every barrier is solid where it is drawn: along its whole length its physics box reaches below the ground and stands
// at least 2 m above it. Monza's Serraglio barrier is one 460 m segment: a box from its ends' heights floated 2 m over
// the dip in its middle and cars drove under it, through the barrier
for (const id of TRACKS) test(`${id}: every barrier's physics box is in the ground and stands above it along its length`, () => {
    const t = Track.load(id), sc = t.scale, g = groundGrid(t), boxes = circuit(t).boxes, bad = [];
    for (const w of t.walls) {
        if (w.level) continue; // a bridge parapet: on its deck, not the ground
        for (let i = 0; i + 1 < w.pts.length; i++) {
            const a = w.pts[i], b = w.pts[i + 1];
            if (a.lo !== undefined || a.hi !== undefined) continue; // surveyed heights
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            for (let f = 0.05; f < 1; f += 0.1) {
                const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f, gm = g.at(x, y), X = x / sc, Z = y / sc;
                // the boxes standing on this point of the barrier line (within their length and 0.5 m of their face)
                const on = boxes.filter((q) => {
                    const c = Math.cos(q.yaw), s = Math.sin(q.yaw), dx = X - q.at[0], dz = Z - q.at[2];
                    return Math.abs(dx * c + dz * s) <= q.size[0] / 2 && Math.abs(-dx * s + dz * c) <= q.size[2] / 2 + 0.5;
                });
                const ok = on.some((q) => q.at[1] - q.size[1] / 2 <= gm - 0.2 && q.at[1] + q.size[1] / 2 >= gm + 2);
                if (!ok && len / sc > 0.1) bad.push(`wall ${w.src} at (${X.toFixed(0)}, ${Z.toFixed(0)}) ground ${gm.toFixed(1)} m`);
            }
        }
    }
    assert.deepStrictEqual(bad.slice(0, 5), [], `${bad.length} points of barrier without a solid box`);
});

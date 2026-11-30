// node --import ./test/setup.mjs scripts/track-corners.mjs <id>: a circuit's corners as the build rules see them (build.js
// corners), in lap metres past the start line, with the pit lane's ends: the frame hand files (data/tracks/source/
// <id>.build.hand.json) are written in
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Track = require('../src/game/Track.js');
const B = await import('../public/js/sim/build.js');

const id = process.argv[2];
if (!id) { console.error('usage: scripts/track-corners.mjs <id>'); process.exit(2); }
const t = Track.load(id), sc = t.scale, n = t.path.length, total = t.cum[n];
const lapM = (i) => (((((t.cum[i] - t.startS) % total) + total) % total) / sc).toFixed(0);
const lapS = (s) => (((((s - t.startS) % total) + total) % total) / sc).toFixed(0);
console.log(`${id}: lap ${(total / sc).toFixed(0)} m, ${t.path.length} points`);
B.corners(t).forEach((c, k) => console.log(`corner ${String(k + 1).padStart(2)}: ${c.side === 'R' ? 'right' : 'left '} from ${lapM(c.i0).padStart(5)} apex ${lapM(c.apex).padStart(5)} to ${lapM(c.i1).padStart(5)} m, radius ${(1 / c.kMax).toFixed(0)} m, ${c.apexKmh.toFixed(0)} km/h (approach ${c.entryKmh.toFixed(0)})`));
if (t.pit) console.log(`pit lane: leaves the track at ${lapS(t.pit.entryS)} m, rejoins at ${lapS(t.pit.exitS)} m, on the ${t.pit.trackSide > 0 ? 'right' : 'left'} of its own direction`);

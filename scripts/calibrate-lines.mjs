// The racing line's solve and corner limits for every track. First the line's shape, corners and attack lines
// (public/js/sim/raceline.js, downforce-web's method: 1-3 s a track), then the corner limits driven with steering help (as
// the bots; src/game/lineCalibration.js) on that line. Writes data/tracks/<id>.limits.json; re-run when a track's shape
// or the solver changes (the game solves at load, slowly, when the stored solve doesn't fit the shape).
// Also the lap the exact line follower drives on the calibrated line (lapS: the reference lap the bots' pace and the
// qualifying times are set against; the line's own profile promises a few % more than the car makes).
// node scripts/calibrate-lines.mjs [monza,spa,...] [--lap-only: keep the stored corners, measure lapS again]
//   [--solve: solve the line again even where the stored one fits]
import { createRequire } from 'module';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { initHavok } from '../public/js/sim/hk.js';
const require = createRequire(import.meta.url);
await initHavok(); // the cars' physics
const Track = require('../src/game/Track.js');
const RacingLine = require('../src/game/RacingLine.js');
const RL = require('../public/js/sim/raceline.js');
const { calibrate } = require('../src/game/lineCalibration.js');
const { driveLap } = require('../src/game/lineFollower.js');

const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'tracks');

const lapOnly = process.argv.includes('--lap-only'), resolve = process.argv.includes('--solve');
const ids = process.argv.slice(2).find((a) => !a.startsWith('--'));
for (const id of (ids || Track.TRACK_IDS.join(',')).split(',')) {
    const t0 = Date.now(), file = join(DATA, `${id}.limits.json`), stored = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    const t = Track.load(id, null), points = t.path.length;
    const line = resolve ? RL.solveGeometry(t) : RacingLine.geometry(t, stored.line);
    const before = existsSync(file) ? readFileSync(file, 'utf8') : null;
    if (lapOnly && !stored.help) throw new Error(`${id}: --lap-only needs calibrated corners in ${file}: run without it first`);
    let help, lapS;
    try { // a failed run (a throw, an unclean lap) puts the stored file back: the writes below wipe its calibrated corners
        writeFileSync(file, JSON.stringify({ points, line })); // calibration below drives this line
        help = lapOnly ? stored.help : calibrate(id, { steerHelp: 1 });
        writeFileSync(file, JSON.stringify({ points, help, line })); // the track below is built on these corners
        const lap = driveLap(Track.load(id), '100,0', { aim: 1 });
        if (!lap.finished || lap.off || lap.walls) throw new Error(`${id}: the follower's lap wasn't clean (off ${lap.off}, walls ${lap.walls})`);
        lapS = Math.round(lap.time * 10) / 10;
    } catch (e) {
        if (before !== null) writeFileSync(file, before);
        else rmSync(file, { force: true }); // no half-written file for a track that had none
        throw e;
    }
    writeFileSync(file, JSON.stringify({ points, help, lapS, line }));
    console.log(id.padEnd(12), 'corners', `${Math.min(...help).toFixed(3)}-${Math.max(...help).toFixed(3)}`, 'lap', lapS, `${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

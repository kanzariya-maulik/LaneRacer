// Corner limits for every track (src/game/lineCalibration.js), driven with steering help (as the bots). Writes
// data/tracks/<id>.limits.json; re-run when a track's shape changes (the game ignores a file for another shape).
// Also the lap the exact line follower drives on the calibrated line (lapS: the reference lap the bots' pace and the
// qualifying times are set against; the line's own profile promises a few % more than the car makes).
// node scripts/calibrate-lines.mjs [monza,spa,...] [--lap-only: keep the stored corners, measure lapS again]
import { createRequire } from 'module';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url);
const Track = require('../src/game/Track.js');
const { calibrate } = require('../src/game/lineCalibration.js');
const { driveLap } = require('../src/game/lineFollower.js');

const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'tracks');

const lapOnly = process.argv.includes('--lap-only'), ids = process.argv.slice(2).find((a) => !a.startsWith('--'));
for (const id of (ids || Track.TRACK_IDS.join(',')).split(',')) {
    const t0 = Date.now(), file = join(DATA, `${id}.limits.json`);
    const help = lapOnly ? JSON.parse(readFileSync(file, 'utf8')).help : calibrate(id, { steerHelp: 1 });
    writeFileSync(file, JSON.stringify({ points: help.length, help })); // the track below is built on these corners
    const lap = driveLap(Track.load(id), '100,0', { aim: 1 });
    if (!lap.finished || lap.off || lap.walls) throw new Error(`${id}: the follower's lap wasn't clean (off ${lap.off}, walls ${lap.walls})`);
    const lapS = Math.round(lap.time * 10) / 10;
    writeFileSync(file, JSON.stringify({ points: help.length, help, lapS }));
    console.log(id.padEnd(12), 'corners', `${Math.min(...help).toFixed(3)}-${Math.max(...help).toFixed(3)}`, 'lap', lapS, `${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

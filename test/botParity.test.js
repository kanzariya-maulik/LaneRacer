// test/botParity.test.js: the bots' pace after the handling change, against flying laps measured at c9618cf (before it)
const test = require('node:test');
const assert = require('node:assert');
const Game = require('../src/game/Game');
const Track = require('../src/game/Track');
const { fillGrid } = require('../src/game/bots/roster');

const io = { emit() {}, volatile: { emit() {} } };
const RACE = { maxLaps: 50, qualifying: false, tyreWear: false, ghostStart: false, collisions: true };
const BEFORE = { // third lap (s), easy / medium / hard / pro
    monza: [88.85, 84.37, 82.75, 82.73],
    silverstone: [98.38, 93.87, 91.93, 91.9],
    monaco: [81.43, 76.93, 74.78, 74.7],
};
const LEVELS = ['easy', 'medium', 'hard', 'pro'];

test('bot pace within 1.5 % of the pre-handling baseline at every level, no bot off the road in a 3-lap race', () => {
    for (const [id, base] of Object.entries(BEFORE)) {
        const track = Track.load(id);
        LEVELS.forEach((level, i) => {
            const bot = fillGrid([], level, 11)[0];
            bot.ai.mistake = 0;
            const g = new Game(io, [bot], track, { ...RACE, rng: () => 0.5 }, () => {});
            g.release();
            const p = g.players[bot.id], times = [];
            let seen = 0;
            for (let k = 0; k < 60 * 150 * 3 && times.length < 3; k++) {
                g.update();
                if (p.lap > seen) { seen = p.lap; if (p.lastLap !== null) times.push(p.lastLap); }
            }
            assert.strictEqual(times.length, 3, `${id} ${level}: finished ${times.length} laps`);
            assert.strictEqual(p.limits, 0, `${id} ${level}: off the road`);
            const off = Math.abs(times[2] / base[i] - 1);
            assert.ok(off <= 0.015, `${id} ${level}: lap ${times[2].toFixed(2)} vs ${base[i]} (${(off * 100).toFixed(2)} %)`);
        });
    }
});

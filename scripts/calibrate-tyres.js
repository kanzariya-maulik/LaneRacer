// node scripts/calibrate-tyres.js: mean raw tyre load (tyres.js wearLoad × LOAD_TYPICAL) over a clean lap on each circuit,
// driven as the line follower drives (src/game/lineFollower.js): pure pursuit on the racing line at its speeds, with the
// helps on
const Track = require('../src/game/Track');
const RL = require('../src/game/RacingLine');
const { pursue, pedals } = require('../src/game/limitControl');
(async () => {
    await (await import('../public/js/sim/hk.js')).initHavok(); // the cars' physics
    const D = await import('../public/js/sim/drive.js'), T = await import('../public/js/sim/tyres.js');
    const means = [];
    for (const id of Track.TRACK_IDS) {
        const t = Track.load(id), s = t.startPositions[0];
        const p = { x: s.x, y: s.y, angle: s.angle, vx: 0, vy: 0, speed: 0, steer: 0, assist: 'full', tow: 0, lastSafeX: s.x, lastSafeY: s.y };
        let sum = 0, metres = 0;
        const total = t.cum[t.path.length] / t.scale, sc = t.scale, n = t.path.length, rl = t.racingLine;
        const L = RL.linePoints(t.path, rl.offset), k = RL.curvatures(L, sc), d2 = (j) => (L[j].x - p.x) ** 2 + (L[j].y - p.y) ** 2;
        let i = 0;
        for (let q = 1; q < n; q++) if (d2(q) < d2(i)) i = q;
        for (let tick = 0; metres < total; tick++) {
            if (tick > 60 * 600) throw new Error(`${id}: no lap in 10 minutes (${metres.toFixed(0)} of ${total.toFixed(0)} m, stuck at ${(p.x / t.scale).toFixed(0)}, ${(p.y / t.scale).toFixed(0)})`);
            while (d2((i + 1) % n) < d2(i)) i = (i + 1) % n; // nearest line point, followed forward
            const look = Math.max(8, 0.3 * Math.abs(p.speed / sc)) * sc;
            let j = i;
            while (Math.sqrt(d2(j)) < look) j = (j + 1) % n;
            const { steer, arc } = pursue(p, L[j].x, L[j].y, sc, 1);
            const turn = Math.sqrt(d2(i)) / sc > 1.5 ? Math.max(Math.abs(k[i]), arc) : Math.abs(k[i]);
            const input = { steer, ...pedals(p, sc, rl.speed[(i + 2) % n], turn, steer), drs: false };
            const x0 = p.x, y0 = p.y;
            D.driveCar(p, input, t, 1 / 60);
            const m = Math.hypot(p.x - x0, p.y - y0) / t.scale;
            sum += m * T.wearLoad(p.latUse || 0, input.brake, p.slip || 0) * T.LOAD_TYPICAL; metres += m;
        }
        means.push(sum / metres);
        console.log(id.padEnd(12), (sum / metres).toFixed(3));
    }
    console.log('LOAD_TYPICAL =', (means.reduce((a, b) => a + b, 0) / means.length).toFixed(2));
})();

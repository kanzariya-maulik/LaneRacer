// Frame-time probe for the 2026 grid (docs/superpowers/plans/2026-12-05-2026-grid.md Task 9), passed to
// scripts/browser-check.mjs as --eval: waits for the full grid's cars, then for SECONDS follows the pack's centre with a
// free camera (behind and above it, every frame, the same path on any build) and returns the frame times' median and
// 95th percentile. Works on builds before the 2026 cars too (it reads only the scene's 'car <id>' nodes).
//   node scripts/browser-check.mjs --track monza --level low --bots 21 --at countdown --views chase --eval "$(cat scripts/cars/frametime26.js)"
(async () => {
    const SECONDS = 60, d = window.lanraceDebug, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const cars = () => d.scene.transformNodes.filter((n) => n.name.startsWith('car ') && n.isEnabled());
    for (let i = 0; i < 240 && cars().length < 22; i++) await sleep(500);
    await sleep(8000); // the models parse and the cars are rebuilt with them
    const V = d.camera.position.constructor, centre = new V(), dt = [];
    d.freeCam = true;
    const follow = d.scene.onBeforeRenderObservable.add(() => {
        const list = cars();
        centre.setAll(0);
        for (const c of list) centre.addInPlace(c.position);
        centre.scaleInPlace(1 / (list.length || 1));
        d.camera.position.copyFromFloats(centre.x - 60, centre.y + 40, centre.z - 60);
        d.camera.setTarget(centre);
    });
    let last = performance.now();
    const t0 = last;
    await new Promise((done) => {
        const tick = (now) => { dt.push(now - last); last = now; if (now - t0 < SECONDS * 1000) requestAnimationFrame(tick); else done(); };
        requestAnimationFrame(tick);
    });
    d.scene.onBeforeRenderObservable.remove(follow);
    const s = dt.slice(1).sort((a, b) => a - b), q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
    return JSON.stringify({ cars: cars().length, frames: s.length, medianMs: +q(0.5).toFixed(2), p95Ms: +q(0.95).toFixed(2), level: window.lanraceQuality?.level });
})()

// The race loading screen (as LibreCorsa's: what is loading, how far, a tip, the circuit): shown from game_init until
// everything is drawn once (game3d.js getReady), so no one sees a black road or a frame stall at the lights.
// set(stage, share) moves it on (0..1, never back); done() puts the gantry's lights out and lifts the screen.
// The figure eases toward the target every frame, so a step reads as progress rather than a jump.

const TIPS = [
    'W or Up to accelerate, S or Down to brake. Hold S at a standstill to reverse.',
    'Press E on a straight to open DRS when the light shows green.',
    'Press B to call your pit stop, then pick tyres with 1, 2 or 3.',
    'V switches the camera between chase, T-cam and cockpit.',
    'T switches the timing tower between the gap to the car ahead and the gap to the leader.',
    'Run all four wheels over the grass at a corner and that lap does not count.',
    'With tyre wear on, longer races need two different compounds, or 22 s go on your time.',
];

const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
let lightsOut = false, el = null, shown = 0, target = 0, raf = 0, lit = -1, trace = null, head = null, traceLen = 0, closing = null, tipAt = 0, tipIdx = 0;

function nodes() {
    if (el) return el;
    el = { root: $('loading'), pct: $('ld-pct'), stage: $('ld-stage'), bar: $('ld-bar'), barPct: $('ld-bar-pct'), tip: $('ld-tip'),
        pods: [...document.querySelectorAll('#ld-lights .ld-pod')], map: $('ld-map'), name: $('ld-name'), sub: $('ld-sub') };
    return el;
}

// The circuit as an SVG path in a 1000-wide box (the minimap's orientation: x right, y down), its start line at the start
function drawTrack(t) {
    const E = nodes(), P = t?.path;
    E.map.replaceChildren();
    trace = head = null;
    if (!P?.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of P) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
    const k = 1000 / Math.max(maxX - minX, maxY - minY), w = (maxX - minX) * k, h = (maxY - minY) * k, pad = 60;
    E.map.setAttribute('viewBox', `${-pad} ${-pad} ${w + 2 * pad} ${h + 2 * pad}`);
    // from the start line round the lap (t.startS: lap metres' origin, world units along the path)
    const n = P.length, cum = t.cum, s0 = t.startS || 0;
    let i0 = 0;
    if (cum) while (i0 + 1 < n && cum[i0 + 1] <= s0) i0++;
    const pts = [];
    for (let j = 0; j <= n; j++) { const p = P[(i0 + j) % n]; pts.push(`${((p.x - minX) * k).toFixed(1)},${((p.y - minY) * k).toFixed(1)}`); }
    const d = `M${pts.join('L')}`;
    const mk = (cls) => { const e = document.createElementNS(SVG, 'path'); e.setAttribute('d', d); e.setAttribute('class', cls); E.map.appendChild(e); return e; };
    mk('ld-casing');
    mk('ld-base');
    trace = mk('ld-trace');
    traceLen = trace.getTotalLength();
    trace.style.strokeDasharray = `${traceLen} ${traceLen}`;
    trace.style.strokeDashoffset = traceLen;
    // the start line: a short white bar across the track at the first point
    const a = P[i0], b = P[(i0 + 2) % n], ang = Math.atan2(b.y - a.y, b.x - a.x), x = (a.x - minX) * k, y = (a.y - minY) * k, r = 26;
    const line = document.createElementNS(SVG, 'line');
    Object.entries({ x1: x - Math.sin(ang) * r, y1: y + Math.cos(ang) * r, x2: x + Math.sin(ang) * r, y2: y - Math.cos(ang) * r, class: 'ld-start' }).forEach(([key, v]) => line.setAttribute(key, v));
    E.map.appendChild(line);
    head = document.createElementNS(SVG, 'circle');
    head.setAttribute('r', 13);
    head.setAttribute('class', 'ld-head');
    E.map.appendChild(head);
}

function paint(now) {
    const E = nodes();
    shown += (target - shown) * 0.12;
    if (Math.abs(target - shown) < 0.002) shown = target;
    const pct = Math.round(shown * 100);
    E.pct.textContent = `${pct}%`;
    E.barPct.textContent = `${pct}%`;
    E.bar.style.transform = `scaleX(${shown})`;
    const on = lightsOut ? 0 : Math.min(5, Math.floor(shown * 5 + 1e-6)); // a pod per 20 %
    if (on !== lit) { lit = on; E.pods.forEach((p, i) => p.classList.toggle('on', i < on)); }
    if (trace) {
        trace.style.strokeDashoffset = traceLen * (1 - shown);
        const q = trace.getPointAtLength(traceLen * shown);
        head.setAttribute('cx', q.x); head.setAttribute('cy', q.y);
    }
    if (now - tipAt > 6000) { tipAt = now; tipIdx = (tipIdx + 1) % TIPS.length; E.tip.textContent = TIPS[tipIdx]; }
    raf = requestAnimationFrame(paint);
}

export const loading = {
    // A new session: the circuit, its name and what kind of race, from 0
    show(t, { laps, night, quali, team } = {}) {
        const E = nodes();
        cancelAnimationFrame(raf);
        closing = null; lightsOut = false;
        shown = target = 0; lit = -1;
        E.root.classList.remove('hidden', 'out');
        if (team) E.root.style.setProperty('--team', team);
        E.name.textContent = t?.name || 'Circuit';
        const km = t?.cum && t.scale ? `${(t.cum[t.path.length] / t.scale / 1000).toFixed(2)} km` : null;
        E.sub.textContent = [km, quali ? 'Qualifying' : laps ? `${laps} ${laps === 1 ? 'lap' : 'laps'}` : null, night ? 'Night race' : 'Day race'].filter(Boolean).join(' · ');
        drawTrack(t);
        tipIdx = Math.floor(Math.random() * TIPS.length); tipAt = performance.now();
        E.tip.textContent = TIPS[tipIdx];
        this.set('Loading the circuit', 0.03);
        raf = requestAnimationFrame(paint);
    },
    set(stage, share) {
        const E = nodes();
        if (E.root.classList.contains('hidden')) return;
        if (stage && E.stage.textContent !== stage) E.stage.textContent = stage;
        target = Math.max(target, Math.min(1, share));
    },
    // Everything drawn: 100 % with all five pods lit for a beat, then the lights go out and the screen lifts
    done() {
        const E = nodes();
        if (E.root.classList.contains('hidden')) return Promise.resolve();
        if (closing) return closing;
        this.set('Ready', 1);
        closing = new Promise((resolve) => {
            setTimeout(() => {
                shown = 1; lightsOut = true;
                setTimeout(() => {
                    E.root.classList.add('out');
                    setTimeout(() => { E.root.classList.add('hidden'); cancelAnimationFrame(raf); resolve(); }, 450);
                }, 380);
            }, 520);
        });
        return closing;
    },
    get open() { return !nodes().root.classList.contains('hidden'); },
};

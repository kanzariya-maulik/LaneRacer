// The race loading screen, as LibreCorsa's (src/components/menu/LoadingScreen.tsx, reused with the team's permission):
// the circuit draws itself in volt as everything loads and its outline echoes in faint contour rings behind; the
// percentage with the five start lights under it (red as they fill, all green once ready); a meter with what is loading
// now; a tip every 5.2 s; who made what. Once ready: "Press any key to continue". In a LAN race the server runs the
// start, so the screen also leaves by itself after READY_HOLD_MS: no one misses the lights.
// show(track, info) at game_init; set(stage, share) on the way (0..1, never back); done() when every pipeline is drawn.

// key(id): how the player's binding for an action reads (controls.js keyName)
export const tipsFor = (key) => [
    `${key('accelerate')} to accelerate, ${key('brake')} to brake. Hold ${key('brake')} at a standstill to reverse.`,
    `Press ${key('drs')} on a straight to open DRS when the light shows green.`,
    `Hold ${key('behind')} to look behind.`,
    `Press ${key('box')} to call your pit stop, then pick tyres with ${key('tyreS')}, ${key('tyreM')} or ${key('tyreH')}.`,
    `${key('view')} switches the camera between chase, T-cam and cockpit.`,
    `${key('tower')} switches the timing tower between the gap to the car ahead and the gap to the leader.`,
    'Run all four wheels over the grass at a corner and that lap does not count.',
    'With tyre wear on, longer races need two different compounds, or 22 s go on your time.',
];
const TIP_MS = 5200, READY_HOLD_MS = 3000, FADE_MS = 520, LIGHTS = 5;

const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
let E = null, shown = 0, target = 0, raf = 0, ready = false, leaving = null, tipTimer = 0, holdTimer = 0, fadeTimer = 0, tipIdx = 0, pts = [], comet = null, trace = null;

function nodes() {
    E ||= { root: $('loading'), pct: $('ld-pct'), stage: $('ld-stage'), bar: $('ld-bar'), barPct: $('ld-bar-pct'), tip: $('ld-tip'), go: $('ld-go'),
        pods: [...document.querySelectorAll('#ld-lights .ld-pod')], map: $('ld-map'), rings: $('ld-rings'), name: $('ld-name'), sub: $('ld-sub'), announce: $('ld-announce') };
    return E;
}
const svg = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };

// The lap in a 0..100 box (its longer side), from the start line round, every third point (as LibreCorsa's)
function outline(t) {
    const P = t?.path;
    if (!P?.length) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of P) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
    const size = Math.max(maxX - minX, maxY - minY), ox = (size - (maxX - minX)) / 2, oy = (size - (maxY - minY)) / 2, n = P.length;
    let i0 = 0;
    if (t.cum) while (i0 + 1 < n && t.cum[i0 + 1] <= (t.startS || 0)) i0++;
    const out = [];
    for (let j = 0; j < n; j += 3) { const p = P[(i0 + j) % n]; out.push([((p.x - minX + ox) / size) * 100, ((p.y - minY + oy) / size) * 100]); }
    return out;
}

function drawTrack(t) {
    const N = nodes();
    N.map.replaceChildren(); N.rings.replaceChildren();
    pts = outline(t) || [];
    trace = comet = null;
    if (!pts.length) return;
    const d = `${pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ')} Z`;
    // the contour rings behind everything
    const g = svg('g', { fill: 'none', class: 'ld-contour' });
    for (const [k, r] of [[1.05, 8], [1.3, 4], [1.6, 0]]) g.appendChild(svg('path', { d, 'vector-effect': 'non-scaling-stroke', transform: `translate(50 50) scale(${k}) rotate(${r}) translate(-50 -50)` }));
    N.rings.appendChild(g);
    N.map.appendChild(svg('path', { d, class: 'ld-casing' }));
    N.map.appendChild(svg('path', { d, class: 'ld-base' }));
    trace = svg('path', { d, class: 'ld-trace', pathLength: 1 });
    N.map.appendChild(trace);
    comet = svg('circle', { r: 1.6, class: 'ld-comet' });
    N.map.appendChild(comet);
    // the start / finish line across the first segment
    const [a, b] = [pts[0], pts[1] || pts[0]], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
    N.map.appendChild(svg('line', { x1: a[0] - nx * 3.4, y1: a[1] - ny * 3.4, x2: a[0] + nx * 3.4, y2: a[1] + ny * 3.4, class: 'ld-sf' }));
}

function paint() {
    const N = nodes();
    shown += (target - shown) * 0.15;
    if (Math.abs(target - shown) < 0.002) shown = target;
    const v = ready ? 1 : shown, pct = `${Math.round(v * 100)}%`;
    if (N.pct.textContent !== pct) { N.pct.textContent = pct; N.barPct.textContent = pct; }
    N.bar.style.transform = `scaleX(${v})`;
    const lit = ready ? 0 : Math.min(LIGHTS, Math.floor(v * LIGHTS + 0.001));
    N.pods.forEach((p, i) => p.classList.toggle('on', i < lit));
    if (trace) {
        trace.style.strokeDashoffset = 1 - v;
        const c = pts[Math.min(pts.length - 1, Math.floor(v * pts.length))];
        comet.setAttribute('cx', c[0]); comet.setAttribute('cy', c[1]);
        comet.style.display = ready ? 'none' : '';
    }
    raf = requestAnimationFrame(paint);
}

function leave() {
    const N = nodes();
    if (leaving || N.root.classList.contains('hidden')) return leaving || Promise.resolve();
    removeEventListener('keydown', onKey, true);
    removeEventListener('pointerdown', onPointer, true);
    clearTimeout(holdTimer);
    N.root.classList.add('out');
    leaving = new Promise((resolve) => (fadeTimer = setTimeout(() => {
        N.root.classList.add('hidden');
        cancelAnimationFrame(raf); clearInterval(tipTimer);
        resolve();
    }, FADE_MS)));
    return leaving;
}
// The press that leaves is used up (the race underneath doesn't get it); modifiers and browser shortcuts aren't presses
function onKey(e) {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    leave();
}
function onPointer() { leave(); }

export const loading = {
    // A new session: the circuit, its name and the kind of race, from 0
    show(t, { laps, night, quali, turns, keys = (id) => id } = {}) {
        const N = nodes();
        cancelAnimationFrame(raf); clearInterval(tipTimer); clearTimeout(holdTimer); clearTimeout(fadeTimer); // a fade still running would hide this session
        removeEventListener('keydown', onKey, true); removeEventListener('pointerdown', onPointer, true);
        leaving = null; ready = false; shown = target = 0;
        N.root.classList.remove('hidden', 'out', 'ready');
        N.go.classList.add('hidden'); N.tip.classList.remove('hidden');
        N.announce.textContent = '';
        N.name.textContent = t?.name || 'Circuit';
        // a circuit from someone's model credits them (Track.js raw.credit), the rest OpenStreetMap
        $('ld-circuit-lead').textContent = t?.credit ? 'Circuit by ' : 'Circuit data by ';
        $('ld-circuit-by').textContent = t?.credit?.by || 'OpenStreetMap contributors';
        $('ld-circuit-note').textContent = t?.credit?.note ? ` (${t.credit.note})` : '';
        const km = t?.cum && t.scale ? `${(t.cum[t.path.length] / t.scale / 1000).toFixed(2)} km` : null;
        N.sub.textContent = [km, turns ? `${turns} turns` : null, quali ? 'Qualifying' : laps ? `${laps} ${laps === 1 ? 'lap' : 'laps'}` : null, night ? 'Night' : 'Day'].filter(Boolean).join(' · ');
        drawTrack(t);
        const TIPS = tipsFor(keys);
        tipIdx = Math.floor(Math.random() * TIPS.length);
        N.tip.textContent = TIPS[tipIdx];
        tipTimer = setInterval(() => { tipIdx = (tipIdx + 1) % TIPS.length; N.tip.textContent = TIPS[tipIdx]; }, TIP_MS);
        this.set('Loading the circuit', 0.03);
        raf = requestAnimationFrame(paint);
    },
    set(stage, share) {
        const N = nodes();
        if (N.root.classList.contains('hidden') || ready) return;
        if (stage && N.stage.textContent !== stage) N.stage.textContent = stage;
        target = Math.max(target, Math.min(1, share));
    },
    // Everything drawn: the lights go green, the prompt shows; a key, a click or READY_HOLD_MS later it fades away
    done() {
        const N = nodes();
        if (N.root.classList.contains('hidden') || ready) return leaving || Promise.resolve();
        ready = true; target = shown = 1;
        N.root.classList.add('ready');
        N.stage.textContent = 'Ready';
        N.announce.textContent = 'The circuit is ready';
        N.tip.classList.add('hidden'); N.go.classList.remove('hidden');
        clearInterval(tipTimer);
        addEventListener('keydown', onKey, true);
        addEventListener('pointerdown', onPointer, true);
        holdTimer = setTimeout(leave, READY_HOLD_MS);
        return leaving || Promise.resolve();
    },
    get open() { return !nodes().root.classList.contains('hidden'); },
};

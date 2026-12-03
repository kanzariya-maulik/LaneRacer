// LanRace sound: the AudioContext, the one engine sound (downforce-web's recorded clips, public/sounds/engine_*.ogg) for
// your car and the 4 nearest other cars in 3D (HRTF + Doppler), one-shots, wind, and the recording slot for the rest
// (public/sounds/manifest.json). Everything is driven by game3d.js through update()/event().
import { pickVoices } from './voices.js';
import { doppler } from './mix.js';
import { IDLE, REV_LIMIT } from './gearbox.js';
import * as S from './sfx.js';

const ENGINE_CLIPS = ['idle', 'rev', 'electric', 'overrun', 'shift']; // public/sounds/engine_<name>.ogg
const OVERRUN_COOLDOWN_S = 1.2;
const MAX_OTHERS = 4, MAX_DIST_M = 300, REF_M = 15, PICK_EVERY_S = 0.25;
const OWN_GAIN = 0.55, OTHER_GAIN = 0.6;
const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* not remembered */ } },
};

let ctx = null, master = null, noise = null, wind = null, kerb = null, starting = null, ready = false;
let slots = {}, clips = {}, muted = false, ownVoice = null, lastPick = -1, broken = false;
let volume = Math.min(1, Math.max(0, +(store.get('lanrace.volume') ?? 70) / 100));
let mode = ['all', 'mine', 'off'].includes(store.get('lanrace.engine')) ? store.get('lanrace.engine') : 'all';
const others = new Map();   // car id → voice
const pool = [];            // free voices for other cars
let picked = [];
let lastLoad = 0, overrunAt = -Infinity;

export function init() {
    const go = () => { unlock(); };
    window.addEventListener('pointerdown', go);
    window.addEventListener('keydown', go);
    document.addEventListener('visibilitychange', () => {
        if (!ctx) return;
        if (document.hidden || muted) ctx.suspend(); else ctx.resume();
    });
    window.lanraceAudio = { init, unlock, update, event, setVolume, setMode, toggleMute, debug };
}

// Browsers only start audio from a user gesture: the first click/key (Join counts) creates the context
export function unlock() {
    if (ctx) { if (ctx.state === 'suspended' && !muted && !document.hidden) ctx.resume(); return starting; }
    try {
        ctx = new AudioContext({ latencyHint: 'interactive' });
    } catch (e) {
        console.warn('[LanRace] no audio', e);
        return null;
    }
    master = ctx.createGain();
    master.gain.value = muted ? 0 : volume;
    const limiter = ctx.createDynamicsCompressor(); // a full grid at the start can sum past 1.0
    limiter.threshold.value = -6; limiter.knee.value = 6; limiter.ratio.value = 12; limiter.attack.value = 0.003; limiter.release.value = 0.15;
    master.connect(limiter).connect(ctx.destination);
    noise = S.makeNoise(ctx);
    wind = S.makeWind(ctx, master, noise);
    starting = (async () => {
        // a clip this browser can't decode (Safari and Ogg) stays silent: no sound beats no game
        await Promise.all(ENGINE_CLIPS.map(async (name) => { clips[name] = await decode(`engine_${name}.ogg`); }));
        slots = await loadSlots();
        kerb = S.makeKerb(ctx, master, noise, slots.kerb instanceof AudioBuffer ? slots.kerb : null); // a "kerb" recording replaces the synth
        ready = true; // voices are only built once we know worklet vs fallback vs recordings
    })();
    return starting;
}

async function decode(file) {
    try { return await ctx.decodeAudioData(await (await fetch(`sounds/${file}`)).arrayBuffer()); }
    catch (e) { console.warn(`[LanRace] sound ${file} failed`, e); return null; }
}

// Recording slot for the one-shots and the kerb loop: { "drs": "drs.ogg", "kerb": "kerb.ogg", ... } (the engine is fixed)
async function loadSlots() {
    let manifest = {};
    try {
        const r = await fetch('sounds/manifest.json');
        if (r.ok) manifest = await r.json();
    } catch (e) { /* no manifest: synth only */ }
    const out = {};
    for (const [name, v] of Object.entries(manifest)) if (typeof v === 'string') { const buffer = await decode(v); if (buffer) out[name] = buffer; }
    return out;
}

// One engine voice, as downforce-web plays it (its src/audio.ts): looped clips at zero gain, faded and pitched each frame.
// Yours: idle fading out as the revs rise, the rev loop pitched by rpm and louder on throttle, the electric whine with speed.
// Another car's: the rev loop alone, in 3D. A clip that failed to load is left out
function makeVoice(spatial) {
    const out = ctx.createGain();
    out.gain.value = 0;
    let panner = null;
    if (spatial) {
        panner = new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: REF_M, maxDistance: MAX_DIST_M, rolloffFactor: 1 });
        out.connect(panner).connect(master);
    } else out.connect(master);
    const loop = (name) => {
        if (!clips[name]) return null;
        const src = ctx.createBufferSource(), g = ctx.createGain();
        src.buffer = clips[name]; src.loop = true; g.gain.value = 0;
        src.connect(g).connect(out); src.start(0, Math.random() * clips[name].duration);
        return { src, g };
    };
    const parts = (spatial ? ['rev'] : ['idle', 'rev', 'electric']).map((name) => [name, loop(name)]).filter(([, l]) => l);
    const set = (l, gain, rate, t) => { l.g.gain.setTargetAtTime(gain, t, 0.05); l.src.playbackRate.setTargetAtTime(rate, t, 0.05); };
    return {
        out, panner,
        // pitch: Doppler for another car (1 for yours)
        set(rpm, load, speedMs, pitch = 1) {
            const r = Math.min(1, Math.max(0, (rpm - IDLE) / (REV_LIMIT - IDLE))), on = load > 0.1, t = ctx.currentTime;
            for (const [name, l] of parts) {
                if (name === 'idle') set(l, Math.max(0, 1 - r * 3) * 0.6, (0.9 + r) * pitch, t);
                else if (name === 'rev') set(l, Math.min(1, r * 3 + 0.15) * (on ? 0.75 : 0.45), (0.55 + r * 1.35) * pitch, t);
                else set(l, Math.min(speedMs / 60, 1) * 0.12, 0.6 + Math.min(speedMs / 90, 1), t);
            }
        },
        stop() { parts.forEach(([, l]) => l.src.stop()); out.disconnect(); },
    };
}

function playClip(name, gain) { if (clips[name]) S.playBuffer(ctx, master, clips[name], gain); }

function fade(voice, gain) {
    if (voice.target === gain) return; // only schedule on change
    voice.target = gain;
    voice.out.gain.setTargetAtTime(gain, ctx.currentTime, 0.05);
}

// Never let a sound problem take the renderer down: the first error switches audio off for this page
export function update(frame) {
    if (!ready || broken || ctx.state !== 'running') return; // not unlocked/loaded yet, muted or hidden: nothing to do
    try { mixFrame(frame); } catch (e) {
        broken = true;
        console.error('[LanRace] sound disabled after an error', e);
        try { master.gain.value = 0; } catch (e2) { /* nothing more to do */ }
    }
}

function mixFrame(frame) {
    const now = ctx.currentTime, L = frame.listener, lis = ctx.listener;
    if (lis.positionX) {
        lis.positionX.value = L.x; lis.positionY.value = 1.2; lis.positionZ.value = L.y;
        lis.forwardX.value = L.fx; lis.forwardY.value = 0; lis.forwardZ.value = L.fy;
        lis.upX.value = 0; lis.upY.value = 1; lis.upZ.value = 0;
    } else {
        lis.setPosition(L.x, 1.2, L.y);
        lis.setOrientation(L.fx, 0, L.fy, 0, 1, 0);
    }

    // Your car
    const o = frame.own;
    if (o && mode !== 'off') {
        if (!ownVoice) ownVoice = makeVoice(false);
        ownVoice.set(o.rpm, o.load, o.speedMs);
        fade(ownVoice, OWN_GAIN);
        // overrun: lifting off at high revs
        if (lastLoad > 0.5 && o.load <= 0.1 && (o.rpm - IDLE) / (REV_LIMIT - IDLE) > 0.55 && now - overrunAt > OVERRUN_COOLDOWN_S) { overrunAt = now; playClip('overrun', 0.35); }
        lastLoad = o.load;
    } else if (ownVoice) fade(ownVoice, 0);
    wind.set(o ? o.speedMs : 0);
    kerb.set(o ? o.speedMs : 0, o ? o.kerbWheels || 0 : 0);

    // Other cars: nearest 4 within 300 m, re-picked at 4 Hz
    if (mode === 'all') {
        if (now - lastPick >= PICK_EVERY_S) {
            lastPick = now;
            picked = pickVoices(frame.others, L.x, L.y, picked, MAX_OTHERS, MAX_DIST_M);
            for (const [id, v] of others) if (!picked.includes(id)) { fade(v, 0); pool.push(v); others.delete(id); }
        }
        for (const c of frame.others) {
            if (!picked.includes(c.id)) continue;
            let v = others.get(c.id);
            if (!v) { v = pool.pop() || makeVoice(true); others.set(c.id, v); }
            const dx = c.x - L.x, dy = c.y - L.y, d = Math.hypot(dx, dy) || 1;
            const vr = ((c.vx - L.vx) * dx + (c.vy - L.vy) * dy) / d; // > 0: moving away
            if (v.panner.positionX) { v.panner.positionX.value = c.x; v.panner.positionY.value = 0.5; v.panner.positionZ.value = c.y; }
            else v.panner.setPosition(c.x, 0.5, c.y);
            v.set(c.rpm, c.load, Math.hypot(c.vx, c.vy), doppler(vr));
            fade(v, OTHER_GAIN);
        }
    } else if (others.size) {
        for (const [id, v] of others) { fade(v, 0); pool.push(v); others.delete(id); }
        picked = [];
    }
}

export function event(name) {
    if (!ctx || ctx.state !== 'running') return; // no queued burst when the tab comes back
    if (name === 'shift_up' || name === 'shift_down') { if (mode !== 'off') playClip('shift', 0.3); return; }
    if (slots[name] && !Array.isArray(slots[name])) return S.playBuffer(ctx, master, slots[name]);
    if (name === 'beep') S.beep(ctx, master, 1000, 0.12);
    else if (name === 'lights_out') S.beep(ctx, master, 1600, 0.3);
    else if (name === 'drs') S.clunk(ctx, master, noise);
}

export function setVolume(v) {
    volume = Math.min(1, Math.max(0, v));
    store.set('lanrace.volume', Math.round(volume * 100));
    if (master && !muted) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.02);
}

export function setMode(m) {
    if (!['all', 'mine', 'off'].includes(m)) return;
    mode = m;
    store.set('lanrace.engine', m);
}

export function toggleMute() {
    muted = !muted;
    if (ctx) {
        master.gain.setTargetAtTime(muted ? 0 : volume, ctx.currentTime, 0.02);
        if (muted) ctx.suspend(); else if (!document.hidden) ctx.resume();
    }
    return muted;
}

export function debug() {
    const audible = (ownVoice && ownVoice.target > 0 ? 1 : 0) + [...others.values()].filter((v) => v.target > 0).length;
    return { state: ctx ? ctx.state : 'none', clips: Object.keys(clips).filter((k) => clips[k]), voices: (ownVoice ? 1 : 0) + others.size, audible, slots: Object.keys(slots), mode, volume, muted, broken };
}

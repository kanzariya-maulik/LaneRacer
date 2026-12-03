// Synthesised one-shots (start beeps, DRS clunk, shift bark) and the wind loop. Each can be replaced by a recording
// through the slot in audio.js. All share one noise buffer.
export function makeNoise(ctx, seconds = 2) {
    const buf = ctx.createBuffer(1, Math.round(ctx.sampleRate * seconds), ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
}

function env(ctx, dest, peak, attack, dur) {
    const g = ctx.createGain(), t = ctx.currentTime;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(dest);
    return g;
}

function noiseBurst(ctx, dest, noise, freq, q, peak, dur) {
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter();
    src.buffer = noise;
    f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    src.connect(f).connect(env(ctx, dest, peak, 0.002, dur));
    src.start(ctx.currentTime, Math.random());
    src.stop(ctx.currentTime + dur + 0.05);
}

// F1-game start light: one beep per red light, a higher longer tone at lights out
export function beep(ctx, dest, freq = 1000, dur = 0.12) {
    const o = ctx.createOscillator();
    o.type = 'square'; o.frequency.value = freq;
    o.connect(env(ctx, dest, 0.18, 0.004, dur));
    o.start(); o.stop(ctx.currentTime + dur + 0.05);
}

// DRS flap: a mechanical clack plus a low thump
export function clunk(ctx, dest, noise) {
    noiseBurst(ctx, dest, noise, 1200, 2, 0.35, 0.05);
    const o = ctx.createOscillator();
    o.type = 'sine'; o.frequency.setValueAtTime(110, ctx.currentTime); o.frequency.exponentialRampToValueAtTime(60, ctx.currentTime + 0.08);
    o.connect(env(ctx, dest, 0.3, 0.002, 0.09));
    o.start(); o.stop(ctx.currentTime + 0.15);
}

// Upshift bark: the exhaust snap as ignition comes back
export function bark(ctx, dest, noise) { noiseBurst(ctx, dest, noise, 2500, 1.5, 0.22, 0.035); }

// Wind roar: looped noise, louder and brighter with speed
export function makeWind(ctx, dest, noise) {
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noise; src.loop = true;
    f.type = 'lowpass'; f.frequency.value = 400;
    g.gain.value = 0;
    src.connect(f).connect(g).connect(dest);
    src.start();
    return {
        set(speedMs) {
            const k = Math.min(1.3, Math.abs(speedMs) / 90);
            g.gain.setTargetAtTime(0.22 * k * k, ctx.currentTime, 0.05);
            f.frequency.setTargetAtTime(300 + 2500 * k, ctx.currentTime, 0.05);
        },
    };
}

export function playBuffer(ctx, dest, buffer, gain = 0.8) {
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buffer; g.gain.value = gain;
    src.connect(g).connect(dest);
    src.start();
}

// Kerb rumble: the tyres drumming over the kerb's ridges. Built once and faded in and out (never a node per frame), as
// downforce-web's audio.ts does its kerb loop (the user's own project, reused): silent off the kerb, up to full over the
// first 20 m/s, louder with each tyre on it. Synthesised: noise chopped at the ridge rate (speed / KERB_PITCH_M, so the
// buzz climbs with speed like an F1 onboard) plus that rate as a low tone. A recording in the slot (manifest "kerb")
// replaces the synth and is pitched with speed the way downforce-web pitches its clip.
const KERB_PITCH_M = 0.4;
export function makeKerb(ctx, dest, noise, recording = null) {
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(dest);
    let rate = null, bright = null, last = -1; // rate: the clip's playback rate, or the synth's ridge rate
    if (recording) {
        const src = ctx.createBufferSource();
        src.buffer = recording; src.loop = true;
        src.connect(out); src.start(0, Math.random() * recording.duration);
        rate = src.playbackRate;
    } else {
        const src = ctx.createBufferSource(), lp = ctx.createBiquadFilter(), vca = ctx.createGain(), depth = ctx.createGain();
        const lfo = ctx.createOscillator(), tone = ctx.createGain();
        src.buffer = noise; src.loop = true;
        lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 0.7;
        lfo.type = 'square'; lfo.frequency.value = 60;
        vca.gain.value = 0.5; depth.gain.value = 0.5; tone.gain.value = 0.35; // noise gated 0..1 at the ridge rate
        src.connect(lp).connect(vca).connect(out);
        lfo.connect(depth).connect(vca.gain);
        lfo.connect(tone).connect(out);
        src.start(0, Math.random()); lfo.start();
        rate = lfo.frequency; bright = lp.frequency;
    }
    return {
        set(speedMs, wheels) {
            const v = Math.abs(speedMs), on = Math.min(1, wheels / 2) * Math.min(1, v / 20);
            const g = Math.round(on * 0.55 * 100) / 100, t = ctx.currentTime;
            if (g !== last) { last = g; out.gain.setTargetAtTime(g, t, g > 0 ? 0.015 : 0.06); } // quick hit, short tail
            if (g > 0) {
                if (recording) rate.setTargetAtTime(0.8 + Math.min(v / 80, 0.6), t, 0.05);
                else { rate.setTargetAtTime(Math.min(260, Math.max(15, v / KERB_PITCH_M)), t, 0.05); bright.setTargetAtTime(500 + v * 12, t, 0.05); }
            }
        },
    };
}

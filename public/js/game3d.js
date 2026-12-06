import { Vector3, Quaternion } from '@babylonjs/core/Maths/math.vector.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Stage } from './render/stage.js';
import { buildWorld as buildTrackWorld } from './render/world.js';
import { boxRing as makeBoxRing, gridRing as makeGridRing, createCrews } from './render/pit.js';
import { loadTrackTextures } from './render/trackMaterials.js';
import { makeCar as makeCarMesh, updateCar, dropCar as dropCarMesh, setGhost, setCompound, isStale, carsReady, compileCars, renderShowroom, showroomSharp, buildSteeringWheel, fetchModel, carFiles, carKey, gridKeys } from './render/cars.js';
import { loadCar, loadParts, carAsset } from './render/carModels.js';
import { VIEW_NAMES, VIEW_FOV, EYE_TILT, lookBackEye, LOOK_BACK_TILT, CHASE, nextView, viewOf, onboard, wheelAngle, toThree, eyeFor, wheelPosFor } from './views.js';
import Physics from './sim/physics.js';
const CAR_SCALE = Physics.CAR_SCALE; // every car drawn this much under real size (models, wheels, drivers, cameras)
import { initHavok } from './sim/hk.js';
import { effects as damageEffects } from './sim/damage.js';
import { groundGrid, adoptGrid } from './sim/ground.js';
import { keyboardStep, gamepadInput, liftOffBrake } from './input.js';
import * as Controls from './controls.js';
import { LEVELS, capLevel, scaleRange, resolveLevel, autoPick, shouldMeasure, stepDown, adaptStep, frameCapped, refreshHz } from './quality.js';
import { heightAt, pathHeights } from './sim/elevation.js';
import { LAYER_Y } from './trackMesh.js';
import { rubberLevel } from './rubber.js';
import { slotFrame, FORM_SETTLE_M, FORM_SNAP_M } from './sim/drive.js';
import { themeOf, LANDS, SKIES, nightOf } from './themes.js';
import { SnapshotBuffer, RenderClock, sample, samplePresent, decodeFlags } from './netsync.js';
import { decodeFast, saneFast, staleFormat } from './netcodec.js';
const driverOf = (id) => window.driverOf(id); // lobby player or AI driver (socket.js)
import { Predictor, STEP_S } from './predict.js';
import { stewardText, rcBoard } from './steward.js';
import { createRaceControl } from './render/raceControl.js';
import { clockText, lapBanner, fmtLap, boxBanner, clockLeftMs } from './qualiText.js';
import { nextHarder, tyreName, cOf } from './sim/tyres.js';
window.lanraceControls = Controls; // the My settings drawer (app.js, a plain script) edits the bindings with it
window.lanraceTyres = { cOf }; // the lobby (app.js, a plain script) names the circuit's compounds with it
window.updateSettingsUI?.();
const trackId = () => clientState.settings?.trackId;
import { Gearbox, shiftLights, REV_LIMIT } from './audio/gearbox.js';
import { estimateLoad } from './audio/mix.js';
import { loading, tipsFor } from './loading.js';
import * as Sound from './audio/audio.js';
import { gapText, lapDelta, stepFollow, watchTarget, inDrsZone, drsHint, liveSectors, resultCells, sectorClass, lastLapClass, lapLabel as lapLabelOf } from './timing.js';
import { cornersOf, createCoach, pastLine, SHOW_S } from './coach.js';
import { MODES, segmentColor, cornerMask, aheadM, trackIndex, nextMode, attackLine } from './racingline.js';
import { pickerOpen, cardText, stopWarning } from './pitLayout.js';

// World units per metre come from the track JSON (track.scale = 6).
const WHEELBASE_M = 3.6, TRACK_WIDTH_M = 1.6; // contact patches of the four tyres for the skid marks (sim C.WHEELBASE)
const CAM_TURN_SMOOTH = 8; // 1/s; time-based so lag doesn't grow at low frame rates
const LIFT_M = 0.08;       // the jacks lift a car in its service this much
const teamInfo = {};       // teamId → teams.json entry (name, chatColor): the HUD, the pit's signs and crews
fetch('teams.json').then(r => r.json()).then((list) => { for (const t of list) teamInfo[t.id] = t; });

const canvas = document.getElementById('game-canvas');
const minimap = document.getElementById('minimap');
const mm = minimap.getContext('2d');

// ---------- engine / scene ----------
// localStorage, with an in-memory copy (shared with app.js) so choices still apply when storage is blocked
const mem = (window.lanraceMem ||= {});
const store = {
    get: (k) => { if (k in mem) return mem[k]; try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { mem[k] = v; try { localStorage.setItem(k, v); } catch (e) { /* storage blocked: this page only */ } },
};
Sound.init();
const choice = store.get('lanrace.quality') || 'auto';
// Havok's WASM before any predictor exists (the predicted car drives in its own physics world)
const havok = initHavok();
// The stage (render/stage.js): WebGPU where the browser has it, WebGL2 otherwise; ?webgl tests the WebGL2 fallback
const FORCE_WEBGL = new URLSearchParams(location.search).has('webgl');
const stage = await Stage.create(canvas, { forceWebGL: FORCE_WEBGL });
await havok;
const { engine, scene, camera } = stage;
camera.updateUpVectorFromRotation = true; // onboard views roll with the car
let backend = stage.backend;
let level = resolveLevel(choice, store.get('lanrace.quality.auto'), backend);
let Q = LEVELS[level];
// The track's photo textures (18 MB over all of them): fetched and decoded now, in the lobby. Requested only when a race
// built its world, a friend's link delivered them through the first laps
setTimeout(() => loadTrackTextures(scene, level), 0);
window.lanraceQuality = { choice, level, backend };
let res = { ...scaleRange(level), good: 0 };
res.ratio = res.start;

let activeView = 'chase', onboardCar = null, steeringWheel = null; // onboardCar: the car whose T-cam/cockpit is in use
let maxLevel = 'ultra', lastSky = null; // maxLevel: lowered by a GPU reset for the page's lifetime
// The level, the session's sky and the track's scale on the stage (shadows, fog, draw distance, post chain); the learned
// resolution is kept within the level's range
function applyLevel(l, sky, sc) {
    if (l !== level || !stage.Q) {
        const range = scaleRange(l);
        res = { ...range, good: 0, ratio: Math.max(range.min, Math.min(res.ratio, range.max)) };
    }
    level = l;
    Q = LEVELS[l];
    lastSky = sky;
    window.lanraceQuality.level = l;
    stage.configure(l, sky, sc);
    stage.setRenderScale(res.ratio);
}

window.addEventListener('resize', () => stage.resize());


// ---------- input ----------
const keys = { up: false, down: false, left: false, right: false, drs: false };
const HELD = { accelerate: 'up', brake: 'down', left: 'left', right: 'right', drs: 'drs', behind: 'look' }; // held actions -> the keys they drive
let controls = Controls.load({ getItem: (k) => store.get(k) }); // this player's bindings and feel
let input = { throttle: 0, brake: 0, steer: 0, drs: false };
let touchInput = null;
let predictor = null, simAcc = 0, inputSeq = 0, sentInputs = []; // client-side prediction (own car)
let spectateId = null; // spectators follow this driver
let towerMode = 'interval'; // timing tower gap column: 'interval' (car ahead) or 'leader'
function toggleTower() {
    towerMode = towerMode === 'interval' ? 'leader' : 'interval';
    document.getElementById('tt-mode').textContent = towerMode.toUpperCase();
    window.showBanner?.(`GAPS: ${towerMode === 'interval' ? 'TO THE CAR AHEAD' : 'TO THE LEADER'}`, true);
    lastTower = 0; // redraw on the next HUD tick
}
document.getElementById('tt-head').addEventListener('click', toggleTower);
// Racing line: one chevron mesh per world, recoloured with the HUD
let line = null, lineIdx = null, padX = false, drsIdx = null;
const lineChoice = () => { const v = store.get('lanrace.line'); return MODES.includes(v) ? v : 'corners'; };
let lineMode = lineChoice();
let coach = null, coachIdx = null, coachTimer = null, coachIntro = true, stewardAtS = -Infinity, contactAtS = -Infinity;
let coachOn = store.get('lanrace.coach') !== 'off';
window.onCoachChange = (v) => { coachOn = v !== 'off'; };
function toggleCoach() {
    coachOn = !coachOn;
    store.set('lanrace.coach', coachOn ? 'on' : 'off');
    window.renderCoach?.();
    window.showBanner?.(`COACH: ${coachOn ? 'ON' : 'OFF'}`, true);
    if (!coachOn) document.getElementById('coach-line').classList.add('hidden');
}
let view = viewOf(store.get('lanrace.view')); // chase / T-cam / cockpit, remembered
function cycleView() {
    view = nextView(view);
    store.set('lanrace.view', view);
    window.showBanner?.(`CAMERA: ${VIEW_NAMES[view]}`, true);
}
document.getElementById('cam-btn').addEventListener('click', (e) => { e.currentTarget.blur(); if (clientState.status !== 'LOBBY') cycleView(); });
function toggleLine() {
    if (!line) return; // no line on this track
    lineMode = nextMode(lineMode);
    applyLineMode();
    colourLine();
    window.showBanner?.(`RACING LINE: ${lineMode.toUpperCase()}`, true);
}

// After finishing (race or qualifying run): watch the cars still out there, like F1 TV after the flag; F: your own car
const WATCH_DELAY_MS = 2000;
let finishedAt = null, ownView = false;
function watchingAfterFinish() {
    const gs = clientState.gameState, me = gs?.[clientState.me];
    if (!me || !(me.finished || me.qualiOut) || isSpectator()) { finishedAt = null; ownView = false; return false; } // knocked out in qualifying: watch too
    finishedAt ??= performance.now();
    if (ownView || performance.now() - finishedAt < WATCH_DELAY_MS) return false;
    spectateId = watchTarget(rankedCarIds(), clientState.me, (id) => !!(gs[id]?.finished || gs[id]?.qualiOut), spectateId); // skip parked cars: finished, or knocked out of qualifying
    return spectateId !== null; // nobody left running: stay on your own car
}
const watching = () => isSpectator() || watchingAfterFinish();

function isSpectator() {
    return !!clientState.players[clientState.me]?.isSpectating || !clientState.gameState?.[clientState.me];
}

// A tyre pick (keys 1/2/3 or a click on the picker): fitted at once on the grid / in the quali box, else the next stop's set
// "Box, box" (race): call or cancel the stop; the tyre card opens to choose the set
let boxConfirmAt = 0, boxPick = null; // boxPick: the set chosen for the called stop (the server's nextCompound follows a moment later)
function callBox() {
    const me = clientState.gameState?.[clientState.me];
    if (clientState.status !== 'RACE' || !me || me.finished || isSpectator()) return;
    // The server refuses these: say why instead of nothing happening
    if (me.form) return void window.showBanner?.('NO STOPS ON THE FORMATION LAP', true);
    if (me.inPit) return void window.showBanner?.('ALREADY IN THE PIT LANE', true);
    socket.emit('box_call', { on: !me.boxCall });
}
let lastPick = null; // fitted at once on the grid / quali box, so the server clears nextCompound: remember the pick to confirm it
function pickTyre(c) {
    if (isSpectator() || clientState.status === 'LOBBY') return;
    lastPick = c;
    if (clientState.gameState?.[clientState.me]?.boxCall) { boxPick = c; boxConfirmAt = performance.now(); } // confirm the call with the new set
    socket.emit('tyre_next', c);
    window.showBanner?.(`TYRES: ${tyreName(c, trackId())}`, true);
}
const tcBtns = [...document.querySelectorAll('#tc-pick .tc-btn')];
document.getElementById('tc-box').addEventListener('click', (e) => { e.currentTarget.blur(); callBox(); });
document.getElementById('tc-pick').addEventListener('click', (e) => { const b = e.target.closest('.tc-btn'); if (b) { b.blur(); pickTyre(b.dataset.c); } }); // blur: Space/Enter must not re-fire the pick

// One-shot actions, from a key or a gamepad button (the bindings decide which)
function doAction(id) {
    const racing = clientState.status !== 'LOBBY';
    if (id === 'tower' && racing) toggleTower();
    else if (id === 'line' && racing) toggleLine();
    else if (id === 'coach' && racing) toggleCoach();
    else if (id === 'view' && racing) cycleView();
    else if (id === 'box') callBox();
    else if (id === 'mute') window.showBanner?.(Sound.toggleMute() ? 'SOUND: MUTED' : 'SOUND: ON', true);
    else if (id === 'finish' && clientState.gameState?.[clientState.me]?.finished && !isSpectator()) {
        ownView = !ownView;
        window.showBanner?.(ownView ? `YOUR CAR · ${Controls.keyName(controls, 'finish')} TO WATCH` : 'WATCHING', true);
    } else if (id === 'tyreS' || id === 'tyreM' || id === 'tyreH') pickTyre(id[4]);
}
// Hands off the car while a menu or the race loading screen is up: under the loading screen the session is already live
// (qualifying drove the car 133 m/s on W alone; on the grid the throttle revved the engine)
const handsOff = () => !!hostPanel || loading.open;
function onKey(e, down) {
    if (e.target?.matches?.('input, textarea, select')) return; // typing a name or a chat line, not driving
    const key = e.key.toLowerCase(), act = Controls.actionOfKey(controls, e.code);
    if (down && key === 'escape' && !e.repeat) toggleHostPanel();
    if (down && e.key === 'F3') { e.preventDefault(); netstatsOn = !netstatsOn; netstatsEl.classList.toggle('hidden', !netstatsOn); }
    if (down && clientState.status !== 'LOBBY' && watching()) {
        const others = rankedCarIds().filter((id) => id !== clientState.me); // finished: every car but your own
        if (act === 'left') spectateId = stepFollow(others, spectateId, -1);
        if (act === 'right') spectateId = stepFollow(others, spectateId, 1);
    }
    if (down && !e.repeat && act && !HELD[act] && !handsOff()) doAction(act);
    if (act && e.code === 'Space' && clientState.status !== 'LOBBY') e.preventDefault(); // not a page scroll or a focused button's click, whatever Space is bound to
    const k = HELD[act];
    if (!k) return;
    // Presses are ignored in the lobby (typing a name), releases always count so no key stays stuck
    if (down && clientState.status === 'LOBBY') return;
    keys[k] = down;
}
window.addEventListener('keydown', (e) => onKey(e, true));
window.addEventListener('keyup', (e) => onKey(e, false));
// A keyup missed while the window lost focus (alt-tab, tab switch) must not leave throttle or steering held
function releaseKeys() {
    for (const k in keys) keys[k] = false;
    input = { throttle: 0, brake: 0, steer: 0, drs: false };
    simStep(false); // the release goes out now, not at the next frame (a hidden tab has none)
}
window.addEventListener('blur', releaseKeys);
// The settings drawer saved new bindings: reload them, and let go of every key (a held key may no longer mean what it did)
window.addEventListener('lanrace-controls', () => { controls = Controls.load({ getItem: (k) => store.get(k) }); releaseKeys(); for (const k in padHeld) padHeld[k] = false; });
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseKeys(); });

// 60 Hz fixed steps: sample controls, predict own car, send newest + 5 previous (a lost UDP packet costs nothing)
function simStep(sample = true) {
    if (sample) {
        const pad = gamepadInput((navigator.getGamepads ? [...navigator.getGamepads()] : []).find(Boolean), controls);
        const car = predictor?.car, lift = car ? liftOffBrake(controls.liftOff, (car.speed || 0) / predictor.track.scale) : 0;
        input = handsOff() ? { throttle: 0, brake: 0, steer: 0, drs: false } : pad || touchInput || keyboardStep(input, keys, STEP_S, lift, controls.feel);
    }
    const stamped = { seq: ++inputSeq, steer: input.steer, throttle: input.throttle, brake: input.brake, drs: !!input.drs };
    if (predictor && predictor.car) predictor.step(stamped);
    sentInputs.push(stamped);
    if (sentInputs.length > 6) sentInputs.shift();
    window.sendUDPInput({ inputs: sentInputs });
}

const padHeld = {}; // gamepad buttons down last poll
function pollInput(dt) {
    const pad = (navigator.getGamepads ? [...navigator.getGamepads()] : []).find(Boolean);
    for (const { id, held } of Controls.ACTIONS) { // mapped buttons: one-shot actions on the press, look behind while held
        const b = controls.pad[id], on = b != null && !!pad?.buttons[b]?.pressed;
        if (held) { if (id === 'behind' && (on || padHeld.behind)) keys.look = on; }
        else if (on && !padHeld[id] && !handsOff()) doAction(id);
        padHeld[id] = on;
    }
    // paced to the server's input cushion, eased over half a second: a pace stepping 1 to 1.04 at once moved the drawn car
    // 4% faster from one frame to the next; a long stall doesn't fire a burst
    pace += ((predictor?.rate ?? 1) - pace) * Math.min(1, dt / PACE_EASE_S);
    simAcc = Math.min(simAcc + dt * pace, 0.25);
    while (simAcc >= STEP_S) { simStep(); simAcc -= STEP_S; }
}
// Inputs run on their own clock: real elapsed time, pumped each frame and by a 4 ms timer between frames. The frame's dt is
// clamped at 0.1 s for drawing; as the input clock every longer frame lost time for good, our seq fell behind the server's
// slots and each late input was thrown away (input starvation). The timer also spreads sends out of per-frame bursts.
let inputAt = null, pace = 1;
const PACE_EASE_S = 0.5;
function pumpInput() {
    const now = performance.now();
    if (document.hidden || clientState.paused || clientState.status === 'LOBBY' || !lobbyEl.classList.contains('hidden')) { inputAt = null; return; }
    pollInput(inputAt === null ? 0 : (now - inputAt) / 1000);
    inputAt = now;
}
setInterval(pumpInput, 4);

// Virtual joystick for touch devices
const joyZone = document.getElementById('joystick-zone');
const joyBase = document.getElementById('joystick-base');
const joyKnob = document.getElementById('joystick-knob');
let isTouching = false;
const joyCenter = { x: 0, y: 0 };
const JOY_MAX = 50;

if ('ontouchstart' in window) { joyZone.style.display = 'block'; document.body.classList.add('touch'); }

joyBase.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const rect = joyBase.getBoundingClientRect();
    joyCenter.x = rect.left + rect.width / 2;
    joyCenter.y = rect.top + rect.height / 2;
    isTouching = true;
    updateJoystick(e.touches[0]);
}, { passive: false });

joyBase.addEventListener('touchmove', (e) => {
    e.preventDefault();
    if (isTouching) updateJoystick(e.touches[0]);
}, { passive: false });

joyBase.addEventListener('touchend', (e) => {
    e.preventDefault();
    isTouching = false;
    joyKnob.style.transform = 'translate(-50%, -50%)';
    touchInput = null;
}, { passive: false });

function updateJoystick(touch) {
    let dx = touch.clientX - joyCenter.x;
    let dy = touch.clientY - joyCenter.y;
    const dist = Math.hypot(dx, dy);
    if (dist > JOY_MAX) { dx = (dx / dist) * JOY_MAX; dy = (dy / dist) * JOY_MAX; }
    joyKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    touchInput = {
        steer: dx / JOY_MAX,
        throttle: Math.max(0, -dy / JOY_MAX),
        brake: Math.max(0, dy / JOY_MAX),
    };
    if (touchInput.throttle === 0 && touchInput.brake === 0) touchInput.brake = liftOffBrake(controls.liftOff, (predictor?.car?.speed || 0) / (predictor?.track.scale || 1));
}

// ---------- track heights ----------
let world = null;  // render/world.js buildWorld: the track's meshes, its racing line, rubber and pit lane
let worldKey = null;
let scale = 6;
let elev = null; // the current track: road heights (the physics feels them too, in sim/elevation.js)
// Road surface height in world units under a world point (the asphalt as drawn, trackMesh.js LAYER_Y.road over the road
// height). angle (optional): the road a car heading that way is on, so at Suzuka's bridge it stays on its own level
const roadY = (x, y, angle, hint) => (elev ? heightAt(elev, x, y, angle, hint).h * scale : 0) + LAYER_Y.road;
// Pit lane surface height under (x, y): the lane's own smoothed heights (sim/elevation.js pathHeights), so its boxes,
// boards, garages and the cars in it sit on what's drawn, not on whichever road happens to be nearest
function pitY(x, y) {
    const pit = elev && elev.pit;
    if (!pit || !elev.z) return roadY(x, y);
    const P = pit.path, H = heights(P);
    let bi = 0, bt = 0, bd = Infinity;
    for (let i = 0; i + 1 < P.length; i++) {
        const a = P[i], b = P[i + 1], ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
        const t = l2 ? Math.max(0, Math.min(1, ((x - a.x) * ex + (y - a.y) * ey) / l2)) : 0, d = (x - a.x - t * ex) ** 2 + (y - a.y - t * ey) ** 2;
        if (d < bd) { bd = d; bi = i; bt = t; }
    }
    return H[bi] + (H[bi + 1] - H[bi]) * bt;
}
// The ground (sim/ground.js): the one grid the physics drives on and the renderer draws
const groundY = (x, y) => (elev ? groundGrid(elev).at(x, y) * scale : 0);
// Height of every point of a polyline: the centreline uses its own z, anything else (pit lane, walls) looks it up
const heightCache = new WeakMap();
function heights(path) {
    let h = heightCache.get(path);
    if (!h) {
        h = elev && path === elev.path && elev.z ? elev.z.map((z) => z * scale)
            : elev && elev.pit && path === elev.pit.path ? pathHeights(elev, path).map((z) => z * scale) // its own road's height
            : elev && elev.pit && path === elev.pit.wall ? path.map((p) => pitY(p.x, p.y)) // on the pit lane
            : path.map((p) => roadY(p.x, p.y));
        heightCache.set(path, h);
    }
    return h;
}
let bounds = null;
let snapCamera = true;
const cars = {}; // playerId -> render/cars.js car
let netBuf = new SnapshotBuffer();

function getBounds(path) {
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const p of path) {
        b.minX = Math.min(b.minX, p.x); b.maxX = Math.max(b.maxX, p.x);
        b.minY = Math.min(b.minY, p.y); b.maxY = Math.max(b.maxY, p.y);
    }
    return b;
}

// Same sideways convention as the server's Track.lateral
const side = (p, angle, off) => ({ x: p.x - Math.sin(angle) * off, y: p.y + Math.cos(angle) * off });

// Each drawn car's four tyres leave a mark where it brakes at the limit (harder than 3.5 g: the sim has no lock-up, its
// brakes peak near 4.5 g, so a faint mark that builds up lap after lap in the braking zones) or slides (more than 0.12 rad
// at over 20 m/s: a clear streak), from its pose frame to frame; stamped every 0.25 m along the tyre's path into the
// world's skid layer (rubber.js SkidLayer)
const LOCK_G = 3.5, LOCK_MARK = 0.15, SLIDE_RAD = 0.12, SLIDE_MS = 20;
function skidMarks(skid, car, s, dt) {
    const v = s.speed / scale, prev = car.skidPose;
    car.skidPose = { x: s.x, y: s.y, v };
    if (!prev || dt <= 0) return;
    car.decel = (car.decel || 0) + ((prev.v - v) / dt / 9.81 - (car.decel || 0)) * Math.min(1, dt * 12); // smoothed: snapshots jitter
    const mv = Math.hypot(s.x - prev.x, s.y - prev.y);
    let slip = mv > 0.05 * scale ? Math.abs(Math.atan2(s.y - prev.y, s.x - prev.x) - s.angle) : 0;
    if (slip > Math.PI) slip = 2 * Math.PI - slip;
    const strength = Math.max(car.decel > LOCK_G ? LOCK_MARK : 0, v > SLIDE_MS && slip > SLIDE_RAD ? Math.min(1, (slip - SLIDE_RAD) / 0.2) : 0);
    if (!strength) { car.skidAt = null; return; }
    const P = elev.path, n = P.length, i = (car.skidI = trackIndex(P, s.x, s.y, car.skidI ?? null)), a = P[i], b = P[(i + 1) % n];
    const ex = b.x - a.x, ey = b.y - a.y, l = Math.hypot(ex, ey) || 1, total = elev.cum[n];
    const lapC = ((((elev.cum[i] + ((s.x - a.x) * ex + (s.y - a.y) * ey) / l - elev.startS) % total) + total) % total) / scale;
    const latC = ((s.x - a.x) * -ey + (s.y - a.y) * ex) / l / scale, d = s.angle - Math.atan2(ey, ex), cd = Math.cos(d), sd = Math.sin(d);
    const at = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([fa, fl]) => { const al = (fa * WHEELBASE_M) / 2, la = (fl * TRACK_WIDTH_M) / 2; return [lapC + al * cd - la * sd, latC + al * sd + la * cd]; });
    if (car.skidAt) at.forEach(([m, w], k) => {
        const [m0, w0] = car.skidAt[k], dm = m - m0, steps = Math.abs(dm) < 50 ? Math.min(40, Math.ceil(Math.hypot(dm, w - w0) / 0.25)) : 0;
        for (let q = 1; q <= steps; q++) skid.stamp(m0 + (dm * q) / steps, w0 + ((w - w0) * q) / steps, strength);
    });
    car.skidAt = at;
}

// ---------- pit lane pieces: your box and grid slot outlined, the crews (render/pit.js), the formation gauge ----------
let rings = null, crews = null, entryGuide = null;
function updateGridRing(me) {
    const on = !!(clientState.status === 'FORMATION' && me?.grid && me.form && me.form.phase !== 'drive');
    rings?.grid.update(on ? me.grid : null, teamInfo[me?.teamId]?.chatColor || '#f4f5f7', on && me.form.phase === 'held');
}
// Stop gauge above the dash: your grid position, a bar that fills as the mark nears, green inside it, red past it
function updateFormGauge(me) {
    const el = $('form-gauge'), f = me?.form, on = !!(clientState.status === 'FORMATION' && f && f.phase !== 'drive' && me.grid);
    el.classList.toggle('hidden', !on);
    if (!on) return;
    const car = predictor?.car || me, { a, d } = slotFrame(car, me.grid, scale), held = f.phase === 'held';
    $('fg-pos').textContent = `P${me.rank}`;
    $('fg-dist').textContent = held ? 'IN POSITION' : `${d.toFixed(1)} m`;
    el.style.setProperty('--fill', held ? 1 : Math.max(0, Math.min(1, 1 - d / FORM_SETTLE_M)));
    el.classList.toggle('ok', held || d <= FORM_SNAP_M);
    el.classList.toggle('over', !held && a > FORM_SNAP_M);
    el.classList.toggle('held', held);
}
// Your own box: a pulsing outline and a "BOX" sign, shown from 500 m before the entry until you leave the lane
function updateBoxRing(me, racing, toEntryM) {
    if (!rings || !clientState.trackData?.pit) return;
    const pl = clientState.players[clientState.me], inLane = !!(racing && me?.inPit);
    rings.box.update({ box: (me && predictor?.box) || null, name: pl?.username || '', color: teamInfo[me?.teamId || pl?.teamId]?.chatColor || '#888888',
        show: inLane || !!(racing && clientState.status === 'RACE' && toEntryM <= 500) });
}
const STOP_PHASES = ['', 'guide', 'service', 'hold', 'lane', 'out', 'wait'];

// ---------- racing line ----------
// Chevrons along the line (render/world.js RacingLine); green / yellow / red from the coach's view of your speed within
// 250 m ahead of the car and out in the distance. In a race, following a car, the line blends onto the attack line for the
// next corner (racingline.js attackLine, downforce-web's dynamic line): its flat-out stretch cyan, its advice in the coach line
const LINE_RGB = Object.fromEntries(Object.entries({ green: '#2bd96b', yellow: '#ffb21f', red: '#ff3b3b', cyan: '#1ad9ff' }).map(([k, hex]) => [k, Color3.FromHexString(hex).toLinearSpace()]));
const LINE_ALPHA = 0.85;
const FADE_IN_M = [3, 12], FADE_OUT_M = [220, 320]; // metres ahead: under the car → full; far → gone
const ramp = (m, [a, b]) => Math.min(1, Math.max(0, (m - a) / (b - a)));
let lineMask = null, lineBaseDone = false, lineDyn = null, lineDynAt = 0, calloutText = '';

// A session's line and coach (the line's chevrons belong to the world)
function buildRacingLine(t) {
    line = world?.racingLine || null;
    lineIdx = null;
    drsIdx = null;
    lineMode = lineChoice(); // each session starts from the lobby choice
    const rl = t.racingLine;
    coach = createCoach(rl ? cornersOf(rl, t) : [], t, rl || { offset: [], speed: [], phase: [] }, { intro: coachOn && coachIntro, keys: { drs: Controls.keyName(controls, 'drs'), coach: Controls.keyName(controls, 'coach') } });
    if (coachOn) coachIntro = false;
    coachIdx = null;
    if (!line) return;
    lineDyn = rl.corners ? attackLine(t, rl) : null;
    lineDynAt = 0; calloutText = '';
    line.setOffsets(rl.offset); // a quali → race rebuild keeps the world: back on the fastest line
    lineMask = cornerMask(rl.phase, t.cum, scale);
    lineBaseDone = false;
    applyLineMode();
    colourLine();
}

// Corners-only hides segments; rewritten only when the mode changes
function applyLineMode() {
    line?.setMode((i) => lineMode === 'full' || (lineMode === 'corners' && lineMask[i]));
}

// Base colours by phase; within 250 m ahead, from your own speed. Each chevron blends its segment's colour into the next's
const segCol = [], mix = new Color3();
function colourLine() {
    if (!line) return;
    const gs = clientState.gameState, me = gs && gs[clientState.me], racing = !!me && !isSpectator();
    line.visible = lineMode !== 'off' && !(racing && me.inPit);
    if (!line.visible) { lineIdx = null; lineBaseDone = false; return; } // re-found from scratch when the line comes back
    if (!racing && lineBaseDone) return; // spectators see fixed base colours, no fade: written once
    const t = elev, rl = t.racingLine, n = t.path.length; // the world's track (the lobby prebuild has no session yet)
    let from = null, v = 0;
    if (racing) {
        lineIdx = trackIndex(t.path, me.x, me.y, lineIdx, t.width);
        from = lineIdx;
        v = Math.abs(me.speed) / scale;
    }
    // the line is unlit: the scene's exposure would brighten it with the sky, so it is undone here
    let shown = rl; // the line as shown: the fastest line, or an attack line blending in
    if (lineDyn) {
        const now = performance.now() / 1000, on = racing && clientState.status === 'RACE' && !me.inPit, others = [];
        if (on) for (const id in gs) { const o = gs[id]; if (id !== clientState.me && o && !o.finished && !o.inPit && !o.ghost && o.x !== undefined) others.push(o); }
        const d = lineDyn.update({ car: on ? me : null, i: from, others, nowS: now, dt: lineDynAt ? Math.min(0.5, now - lineDynAt) : 0, on });
        lineDynAt = now;
        if (d.moved) line.setOffsets(lineDyn.offset);
        if (d.text !== calloutText && (calloutText = d.text)) {
            const el = $('coach-line');
            el.textContent = d.text; el.className = 'tip';
            clearTimeout(coachTimer);
            coachTimer = setTimeout(() => el.classList.add('hidden'), SHOW_S * 1000);
        }
        shown = lineDyn;
    }
    const ahead = (i) => (from === null ? null : aheadM(t.cum, from, i, scale)), gain = 1 / (scene.imageProcessingConfiguration.exposure || 1);
    for (let i = 0; i < n; i++) { const c = segmentColor(shown.phase[i], shown.speed[i], v, ahead(i)); segCol[i] = LINE_RGB[c === 'green' && lineDyn?.inV[i] ? 'cyan' : c]; }
    const a0 = [], segM = [];
    for (let i = 0; i < n; i++) { a0[i] = ahead(i); segM[i] = from === null ? 0 : aheadM(t.cum, i, (i + 1) % n, scale); }
    line.colour((i, f) => {
        Color3.LerpToRef(segCol[i], segCol[(i + 1) % n], f, mix);
        const m = a0[i] === null ? null : a0[i] + f * segM[i];
        return [mix.r * gain, mix.g * gain, mix.b * gain, LINE_ALPHA * (m === null ? 1 : ramp(m, FADE_IN_M) * (1 - ramp(m, FADE_OUT_M)))];
    });
    lineBaseDone = !racing;
}

// ---------- world ----------
let night = false;
// What render/cars.js needs of the session: the scene, shadows (stage), world units a metre, the level and the light
const carCtx = { scene, stage, sc: scale, Q, level, night, ground: roadY }; // ground: other cars' sparks (their floor on the road)
function buildWorld(t) {
    const theme = themeOf(t.id), land = LANDS[theme.land]; // the place: sky, light, land, trees, city (themes.js)
    night = clientState.settings.timeOfDay === 'night';
    const l = capLevel(resolveLevel(store.get('lanrace.quality') || 'auto', store.get('lanrace.quality.auto'), backend), maxLevel);
    applyLevel(l, { ...(night ? nightOf(t.id) : SKIES[theme.sky]), bounce: land.bounce }, t.scale);
    elev = t; // road heights for everything built below, the cars and the camera
    scale = t.scale;
    Object.assign(carCtx, { sc: scale, Q, level, night });
    // Cars first, whatever happens to the world: they're per session (their geometry and materials are shared, kept)
    for (const id in cars) dropCar(id);
    // Quali → race on the same track: keep the world (rebuilding recompiles every shader and stalls the lights); only the
    // cars, the racing line and the rubber are per session
    const key = `${t.id}|${level}|${night}`;
    if (world && worldKey === key) {
        buildRacingLine(t);
        world.rubber?.layer.clear(); // a new session: a clean track
        world.rubber?.upload(Infinity);
        return;
    }
    rings?.box.dispose(); rings?.grid.dispose(); crews?.dispose();
    world?.dispose();
    bounds = getBounds(t.path);
    // ctx for render/world.js and render/pit.js (the same heights the cars and the camera use)
    const ctx = { scene, stage, t, sc: scale, tex: loadTrackTextures(scene, level), Q, night, theme, land, teams: teamInfo, roadY, pitY, groundY, heights };
    world = buildTrackWorld(ctx);
    worldKey = key;
    // Nothing under the world's root moves once built (the box ring, grid ring and crews live outside it): their world
    // matrices and bounds are worked out once, not every frame for every mesh (7 % of a frame in a 20-car profile)
    for (const m of world.root.getChildMeshes(false)) { m.freezeWorldMatrix(); m.doNotSyncBoundingInfo = true; }
    entryGuide = world.pit?.entryGuide || null;
    rings = { box: makeBoxRing(ctx), grid: makeGridRing(ctx) };
    crews = createCrews(ctx);
    if (t.pit) $('pit-limiter').textContent = `PIT LIMITER ${t.pit.limitKmh || 80}`;
    buildRacingLine(t);
    snapCamera = true; pitBlend = 0;
}

// ---------- cars ----------
function makeCar(id) {
    const lp = driverOf(id);
    if (!lp) return null;
    // Your own car has no label: it would sit in the middle of the chase-cam view
    return makeCarMesh(carCtx, id, lp.teamId, { seat: clientState.gameState?.[id]?.seat || 0, name: id === clientState.me ? null : lp.username, color: lp.color, compound: clientState.gameState?.[id]?.compound || 'M' });
}
function dropCar(id) {
    if (cars[id] === onboardCar) onboardCar = null;
    if (steeringWheel && cars[id] && steeringWheel.root.parent && cars[id].model === steeringWheel.root.parent) steeringWheel.root.parent = null; // the wheel outlives the car
    dropCarMesh(cars[id]);
    delete cars[id];
}

const carPoseIn = { x: 0, y: 0, h: 0, q: null, angle: 0, speed: 0, steer: 0, susp: null, lift: 0, limiter: false, inPit: false };
const NEUTRAL_MODES = ['vsc', 'vscEnding', 'sc', 'scIn']; // race control: the rear lights stay on steady
function updateCars(dt) {
    const gs = clientState.gameState, rubber = world?.rubber;
    if (rubber) { // rubber grows with the laps all cars have driven this session; skid marks uploaded at most twice a second
        let laps = 0;
        for (const id in gs) laps += Math.max(0, gs[id].lap || 0);
        rubber.setLevel(rubberLevel(window.lanraceDebug?.rubber.laps ?? laps)); // ?stats=1: laps set by hand
        rubber.upload(performance.now());
    }
    // its car's model arrived, or its driver moved seat (a team-mate left: the other livery): rebuilt
    for (const id in cars) if (!gs[id] || (quiet() && (isStale(carCtx, cars[id]) || cars[id].seat !== (gs[id].seat || 0)))) dropCar(id);
    carCtx.neutral = NEUTRAL_MODES.includes(clientState.rc?.mode);
    for (const id in gs) {
        const s = gs[id];
        if (s.x === undefined) continue; // no pose yet
        const car = cars[id] ||= makeCar(id);
        if (!car) { delete cars[id]; continue; }
        const P = carPoseIn;
        P.x = s.x; P.y = s.y; P.angle = s.angle; P.speed = s.speed; P.steer = s.steer || 0; P.susp = s.susp || null; P.drs = !!s.drs; P.limiter = !!s.limiter; P.inPit = !!s.inPit;
        // the body from the physics (the fast packet, the predictor); without it, standing on the road
        P.h = Number.isFinite(s.h) ? s.h : s.inPit ? pitY(s.x, s.y) : roadY(s.x, s.y, s.angle);
        P.q = s.q?.length === 4 ? s.q : null;
        P.lift = s.stopPhase === 'service' ? LIFT_M * scale : 0; // the jacks lift the car for the wheel change
        setCompound(carCtx, car, s.compound || 'M');
        updateCar(carCtx, car, P, dt);
        if (rubber) skidMarks(rubber.layer, car, s, dt);
        // the cockpit eye is inside the helmet; T-cam looks over its top, as on TV
        car.driver?.setEnabled(!(car === onboardCar && activeView === 'cockpit'));
        // both onboard views draw their own steering wheel (with the gear and speed display): the model's one hides
        car.steeringWheel?.node.setEnabled(!(car === onboardCar && onboard(activeView)));
        setGhost(car, !!s.ghost && id !== clientState.me);
    }
}

// Own car: predicted (zero input delay). Others: adaptive interpolation delay, Hermite curves, dead reckoning.
const renderClock = new RenderClock(), carPose = new Map(), carState = new Map(), ownPose = {}; // reused every frame
let othersMode = 'present';
const presentClock = new RenderClock(); // 'present' mode time: server now, eased so packet jitter doesn't shake cars
// The remote cars' clocks run on real elapsed time: the frame's dt is clamped at 0.1 s, and after a longer frame the
// present clock fell that far behind and eased back at 5%, drawing everyone metres behind the server for seconds
let netAt = null;
// The server speaks another packet format: reload once for its code; if that didn't help (a cache), say so.
// The first good packet clears the mark, so a later deploy in the same tab reloads again
let staleTried = !!sessionStorage.getItem('lanrace-stale');
function staleCode() {
    if (!sessionStorage.getItem('lanrace-stale')) { sessionStorage.setItem('lanrace-stale', '1'); location.reload(); return; }
    if (!$('race-msg').classList.contains('hidden') && $('race-msg').textContent.startsWith('Game updated')) return;
    window.showBanner?.('Game updated: reload the page (Ctrl+Shift+R)');
}
function applyNet(nowS) {
    const dt = netAt === null ? 0 : Math.max(0, nowS - netAt);
    netAt = nowS;
    const myIdx = clientState.netIndex[clientState.me];
    for (const [raw, at] of clientState.netIn.splice(0)) {
        const pkt = raw instanceof ArrayBuffer ? decodeFast(raw) : saneFast(raw) ? raw : null;
        if (!pkt && raw instanceof ArrayBuffer && staleFormat(raw)) staleCode();
        if (pkt && staleTried) { staleTried = false; sessionStorage.removeItem('lanrace-stale'); }
        if (pkt) window.lanraceDebug?.trace?.('pkt', pkt, at); // ?stats=1: a recorder may log every server packet
        if (!pkt || !netBuf.push(pkt, at) || !predictor || myIdx === undefined) continue; // duplicate / stale: dropped
        const mine = netBuf.latest().s === pkt.s && netBuf.latest().cars.get(myIdx);
        if (mine) {
            const t = performance.now();
            if (lastMineAt) maxGapMs = Math.max(maxGapMs, t - lastMineAt);
            lastMineAt = t;
            maxPending = Math.max(maxPending, predictor.pending.length);
            predictor.onServer(mine, pkt.s);
            reportGlitch(mine);
        }
    }
    const latest = netBuf.latest(), gs = clientState.gameState;
    if (!latest || !gs) return;
    const serverT = netBuf.serverNow(nowS);
    const renderT = renderClock.advance(dt, serverT, netBuf.targetDelayS());
    const presentT = presentClock.advance(dt, serverT, 0);
    const gameT = netBuf.gameTime(serverT);
    window.lanraceDebug?.trace?.('frame', { serverT, renderT, presentT, alpha: simAcc / STEP_S, nowS, err: predictor?.lastError, off: predictor ? [predictor.off.x, predictor.off.y] : null, at: inputAt, rate: predictor?.rate });
    for (const id in gs) {
        const i = clientState.netIndex[id];
        if (i === undefined) continue;
        const p = gs[id];
        let pose;
        if (id === clientState.me && predictor && predictor.car) {
            // drawn at the frame's time (the display's vsync), not when this code happens to run: the steps may have moved on
            // since (the 4 ms input pump, a late callback), and a pose sampled at the callback's own time shook with its timing
            const late = inputAt === null ? 0 : Math.max(0, inputAt / 1000 - nowS) * pace;
            pose = predictor.pose(Math.max(-1, (simAcc - late) / STEP_S), ownPose);
            const e = latest.cars.get(i);
            if (e) decodeFlags(e[6], p);
            p.stopPhase = predictor.car.stop?.phase || null;
        } else {
            let out = carPose.get(i), st = carState.get(i);
            if (!out) { out = {}; st = {}; carPose.set(i, out); carState.set(i, st); }
            // 'present': where the server has them now (matches the hitbox); 'smooth': interpolated, slightly behind
            pose = othersMode === 'smooth' ? sample(netBuf, renderT, i, out, st, scale) : samplePresent(netBuf, presentT, i, out, st, scale);
            if (!pose) continue;
            decodeFlags(pose.flags, p);
            p.stopPhase = STOP_PHASES[latest.cars.get(i)?.[12] || 0] || null; // pit stop phase, for the crew
        }
        p.x = pose.x; p.y = pose.y; p.angle = pose.angle; p.speed = pose.speed; p.steer = pose.steer;
        p.h = pose.h; p.q = pose.q; p.susp = pose.susp; // the rigid body: height, tilt, springs (own car only)
        p.curLap = p.lapStart === null || p.lapStart === undefined || p.finished ? null : Math.max(0, gameT - p.lapStart);
    }
    const n = window.lanraceNet || (window.lanraceNet = {}); // F3 overlay readings
    n.delayMs = netBuf.targetDelayS() * 1000;
    n.jitterMs = netBuf.jitterS * 1000;
    n.lossPct = netBuf.loss * 100;
    n.predErrCm = predictor && predictor.car ? (predictor.lastError / scale) * 100 : null;
}

// The real cars (render/carModels.js): the files download at page load (bytes only); each is parsed into the race's scene
// only while no one is driving (lobby, results), one at a time, the showroom's team first: parsing a car (geometry,
// texture decode) froze a race for 80-200 ms each time, which a friend's slow link spread through the first laps. Cars drawn
// before their team's model (or the tyres and helmet) arrived are rebuilt with it (updateCars, isStale).
// The countdown counts as quiet: cars are frozen and the lights wait, so a model the lobby didn't get to (a slow laptop, a
// quick start) still replaces the procedural car before lights out
// The race loading screen too: no one drives under it (handsOff), and a qualifying session waited 25 s there for a car never parsed
const quiet = () => !['QUALIFYING', 'RACE'].includes(clientState.status) || loading.open;

// Boot screen (index.html #boot): the team cars' studio shots crossfading behind a stage line and meter; stage 5 parses every
// team's car, then green and a fade once all are in and the garage car is drawn. Never longer than
// BOOT_MAX_MS (a model that never comes: the procedural car is drawn anyway), nor over a session's own loading screen
const BOOT_MAX_MS = 20000;
let bootAt = 1;
function boot(n, stage) {
    const el = document.getElementById('boot');
    if (!el || el.classList.contains('ready') || n <= bootAt) return;
    bootAt = n;
    bootShow(el, n / 5, `${n} / 5`, stage);
}
function bootShow(el, p, count, stage) { // the percentage and the meter (--p, 0..1)
    el.style.setProperty('--p', p);
    document.getElementById('bt-pct').textContent = `${Math.round(p * 100)}%`;
    document.getElementById('bt-count')?.replaceChildren(count); // the race loading's counter; the boot grid shows it
    document.getElementById('bt-stage').textContent = stage;
}
// The hero: each team's studio shot (public/boot, scripts/cars/hero26.py) in turn from a random one, every HERO_MS, crossfading
// with a slow push-in, its name and car under it and a driving tip; each shot decodes before it shows (a slow link: the last stays)
const HERO_MS = 3400;
function bootHero(list) {
    const hero = document.getElementById('bt-hero'), cap = document.getElementById('bt-cap');
    if (!hero || !list.length) return;
    const tips = tipsFor((id) => Controls.keyName(controls, id));
    let k = Math.floor(Math.random() * list.length), tip = Math.floor(Math.random() * tips.length), busy = false;
    const next = () => {
        if (!hero.isConnected) return clearInterval(timer);
        if (busy) return;
        busy = true;
        const t = list[k++ % list.length], img = Object.assign(new Image(), { src: `boot/${t.id}.webp`, alt: '' });
        img.decode().then(() => {
            if (!hero.isConnected) return; // the boot screen left while this shot decoded
            hero.append(img);
            while (hero.children.length > 2) hero.firstElementChild.remove();
            requestAnimationFrame(() => requestAnimationFrame(() => img.classList.add('in')));
            cap.classList.remove('in');
            cap.style.setProperty('--team', t.chatColor);
            document.getElementById('bt-tname').textContent = t.name;
            document.getElementById('bt-tcar').textContent = [t.car, ...t.drivers.map((d) => `${d.number} ${d.name}`)].join('  ·  ');
            document.getElementById('bt-tip').textContent = tips[tip++ % tips.length];
            void cap.offsetWidth; // restart the caption's rise
            cap.classList.add('in');
        }, () => {}).finally(() => { busy = false; });
    };
    const timer = setInterval(next, HERO_MS);
    next();
}
let garageSharp = false;
const teamsIn = () => teamKeys.filter((k) => carAsset(scene, k) !== undefined).length; // parsed (or failed: the procedural car)
function bootTeams() { // stage 5: the share of team cars in; done once all are and the garage car is drawn
    const el = document.getElementById('boot');
    if (!el || el.classList.contains('ready') || !teamKeys.length) return;
    const n = teamsIn();
    if (bootAt >= 5) bootShow(el, 0.8 + (0.2 * n) / teamKeys.length, `${n} / ${teamKeys.length} teams`, 'Painting the liveries');
    if (n === teamKeys.length && (garageSharp || !window.lobbyView?.team)) bootDone();
}
function bootDone() {
    const el = document.getElementById('boot');
    if (!el || el.classList.contains('ready')) return;
    el.classList.add('ready');
    bootShow(el, 1, '5 / 5', 'Ready');
    setTimeout(() => el.classList.add('out'), 350);
    setTimeout(() => el.remove(), 900);
}
setTimeout(bootDone, BOOT_MAX_MS);
boot(2, 'Building the garage');
let teamIds = [], teamKeys = [], parsing = null; // every team, and its seat-1 car (the lobby's and the garage's)
const asked = new Set();
fetch('teams.json').then((r) => r.json()).then((list) => {
    teamIds = list.map((t) => t.id);
    teamKeys = teamIds.map((id) => carKey(id));
    boot(3, 'Fetching the cars');
    bootHero(list);
    for (const u of carFiles(teamKeys)) fetchModel(u).catch(() => {}); // the shared body, seat-1 sheets, helmet; no body: the procedural car
});
function flushModels() { // every frame: cheap unless a model is waiting and no one is driving
    if (!quiet() || parsing || !teamKeys.length) return;
    const garage = window.lobbyView?.team ? carKey(window.lobbyView.team) : null; // then the grid's cars (team-mates' sheets too), then every team's
    const team = [garage, ...gridKeys(clientState.gameState), ...teamKeys].find((k) => k && !asked.has(k));
    if (!asked.has('parts')) { asked.add('parts'); parsing = loadParts(scene); boot(4, 'Building the car'); }
    else if (team) { asked.add(team); parsing = loadCar(scene, team); boot(5, 'Painting the liveries'); bootTeams(); }
    parsing?.finally(() => { parsing = null; requestAnimationFrame(() => requestAnimationFrame(bootTeams)); }); // drawn, then lit
}

// Ready for the start: the grid's real cars in, every car's shaders compiled (solid and see-through) and the scene ready
// (render/cars.js compileCars); only then is the server told (world_drawn), which holds the formation lap and the lights
let readyRun = 0;
const nextFrame = () => new Promise(requestAnimationFrame);
async function getReady() {
    const run = ++readyRun, alive = () => run === readyRun;
    const gridCars = () => gridKeys(clientState.gameState);
    const t0 = performance.now();
    loading.set('Loading the cars', 0.12);
    // the models parse one at a time while no one drives; then the cars are rebuilt with them on the next frames
    while (alive() && performance.now() - t0 < 25000 && !(carsReady(carCtx, gridCars())
        && Object.keys(clientState.gameState || {}).every((id) => cars[id] && !isStale(carCtx, cars[id])))) {
        const keys = gridCars(), ready = keys.filter((k) => carsReady(carCtx, [k])).length;
        loading.set(`Loading the cars · ${ready} of ${keys.length}`, 0.12 + 0.43 * (ready / (keys.length || 1)));
        await nextFrame();
    }
    if (!alive()) return;
    loading.set('Preparing the cars', 0.56);
    await prebuilding; // a lobby prebuild still compiling: its shaders are this world's
    if (!alive()) return;
    try { await compileCars(carCtx, Object.values(cars)); } catch (e) { console.warn('compile', e); }
    if (!alive()) return;
    loading.set('Loading textures', 0.68);
    await scene.whenReadyAsync(); // every material and texture of the world in: before, the start lights came on over a black road
    if (!alive()) return;
    if (stage.worldBuilt()) { await scene.whenReadyAsync(); if (!alive()) return; } // screen-space reflections join once the world's materials are compiled
    await warmUp(alive);
    if (!alive()) return;
    await nextFrame();
    socket.emit('world_drawn');
    loading.done(); // the server holds the formation lap and the start lights for this
}
// WebGPU builds a render pipeline the first time a mesh, LOD level and material state is drawn: mid-race that froze a
// frame for 20-60 ms whenever something new came into view (a profile of a 20-car race at Monza: setSampler 23 ms,
// _setColorStates 18 ms...). So, as LibreCorsa's loading screen does, everything is drawn once before the lights: the
// camera visits the grid close and far (each car LOD level), the cars see-through (the ghost start), then points round
// the lap, a few frames each (the shadow cascades and post passes too). warmPose: the camera's pose meanwhile
let warmPose = null;
const WARM_LAP_POINTS = 12, WARM_FRAMES = 2;
async function warmUp(alive) {
    const t = elev, P = t?.path, me = clientState.gameState?.[clientState.me];
    if (!P || !world) return;
    const n = P.length, sc = scale, poses = [];
    const view = (x, y, a, back, up, ahead) => {
        const h = roadY(x, y, a), c = Math.cos(a), s = Math.sin(a);
        return { pos: new Vector3(x - c * back * sc, h + up * sc, y - s * back * sc), look: new Vector3(x + c * ahead * sc, h, y + s * ahead * sc) };
    };
    if (me) for (const back of [6, 30, 90]) poses.push({ ...view(me.x, me.y, me.angle, back, back / 4 + 1.5, 20), ghost: back === 6 });
    for (let k = 0; k < WARM_LAP_POINTS; k++) {
        const i = Math.floor((k / WARM_LAP_POINTS) * n), a = P[i], b = P[(i + 2) % n];
        poses.push(view(a.x, a.y, Math.atan2(b.y - a.y, b.x - a.x), 8, 3, 60));
    }
    const carMeshes = Object.values(cars).flatMap((c) => c.meshes || []), shown = carMeshes.map((m) => m.visibility);
    try {
        for (let k = 0; k < poses.length && alive(); k++) {
            warmPose = poses[k];
            if (poses[k].ghost) for (const m of carMeshes) m.visibility = 0.5;
            loading.set('Compiling shaders', 0.85 + (0.15 * k) / poses.length);
            for (let f = 0; f < WARM_FRAMES; f++) await nextFrame();
            if (poses[k].ghost) carMeshes.forEach((m, j) => { m.visibility = shown[j]; });
        }
    } finally {
        warmPose = null;
        carMeshes.forEach((m, j) => { m.visibility = shown[j]; });
    }
}
// Lobby: each browser builds the chosen track's world and compiles its shaders and one car per team (solid and ghost)
// while everyone waits. On a cold shader cache that's many seconds of GPU work: in the race it froze the screen through
// the lights. The race start keeps this world (buildWorld: same track, level and light), so getReady finds it all compiled
let prebuilding = Promise.resolve(), prebuilt = null, prebuildWant = null, prebuildAt = 0;
// The track's terrain grid computed in a worker (js/groundWorker.js) and adopted for t; no worker or an error: buildWorld
// computes it on the page as before
let gridFrom = null; // the track the lobby computed the grid for (the race's own copy of it reuses the grid: initGameVisuals)
function gridOffThread(t) {
    return new Promise((resolve) => {
        let w;
        try { w = new Worker(new URL('js/groundWorker.js', document.baseURI), { type: 'module' }); } catch (e) { resolve(); return; }
        const end = () => { w.terminate(); resolve(); };
        w.onmessage = ({ data }) => { if (data) adoptGrid(t, data); end(); };
        w.onerror = end;
        w.postMessage(t);
    });
}
function lobbyPrebuild(now) {
    const s = clientState.settings || {}, key = `${s.trackId}|${s.timeOfDay}|${store.get('lanrace.quality') || 'auto'}`;
    if (key !== prebuildWant) { prebuildWant = key; prebuildAt = now; } // the host still choosing: wait until it stays put
    if (key === prebuilt || now - prebuildAt < 1500 || !s.trackId) return;
    prebuilt = key;
    prebuilding = prebuilding.then(async () => {
        const t = await new Promise((r) => socket.timeout(5000).emit('track_data', s.trackId, (err, d) => r(err ? null : d)));
        if (!t || clientState.status !== 'LOBBY') return; // no retry: the race builds it anyway
        // In steps a frame apart, the terrain grid off the thread: in one go this froze the garage 3.4 s (Monaco), and the
        // lobby's ping read hundreds of ms behind it
        await gridOffThread(t);
        gridFrom = t;
        if (clientState.status !== 'LOBBY') return;
        await nextFrame();
        buildWorld(t);
        const built = world, keep = () => clientState.status === 'LOBBY' && world === built; // the race (or another track) took over: stop
        const t0 = performance.now(); // the models still parsing: the teams not in yet compile in the race
        while (performance.now() - t0 < 20000 && keep() && !carsReady(carCtx, teamKeys)) await nextFrame();
        if (!keep()) return;
        // one car per team in turn, a frame apart, out of sight; dropped after (their team's materials and compiled shaders stay)
        for (const id of teamIds.filter((id) => carAsset(scene, carKey(id)))) {
            await nextFrame();
            if (!keep()) return;
            const c = makeCarMesh(carCtx, `prebuild ${id}`, id);
            updateCar(carCtx, c, { x: 0, y: 0, h: -1e4, angle: 0, speed: 0 }, 0);
            try { await compileCars(carCtx, [c]); } finally { dropCarMesh(c); }
        }
    }).catch((e) => console.warn('lobby prebuild', e));
}

// ---------- camera ----------
const look = new Vector3(), pitCam = new Vector3(), eyeAt = new Vector3(), eyeQ = new Quaternion();
const PIT_CAM_AHEAD_M = 7, PIT_CAM_SIDE_M = 4, PIT_CAM_UP_M = 3.4;
let camHeading = 0, pitBlend = 0; // pitBlend: 0 = chase camera, 1 = TV pit camera
// the eye's turn in the car: camera -z → car +x, then nose down by the view's tilt (three's Euler order YXZ)
const eyeTurn = (tilt) => Quaternion.RotationAxis(Vector3.Up(), -Math.PI / 2).multiply(Quaternion.RotationAxis(Vector3.Right(), tilt));
const EYE_TURN = { tcam: eyeTurn(EYE_TILT.tcam), cockpit: eyeTurn(EYE_TILT.cockpit) };
// looking behind: camera -z → car -x (turned the other way round), nose down by the look-back tilt
const EYE_BACK = Object.fromEntries(Object.entries(LOOK_BACK_TILT).map(([v, tilt]) => [v, Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2).multiply(Quaternion.RotationAxis(Vector3.Right(), tilt))]));

function rankedCarIds() {
    const gs = clientState.gameState || {};
    return Object.keys(gs).filter((id) => cars[id]).sort((a, b) => gs[a].rank - gs[b].rank);
}

function followedCar() {
    if (!watching()) return cars[clientState.me];
    if (isSpectator()) spectateId = stepFollow(rankedCarIds(), spectateId, 0); // after finishing, watchingAfterFinish picked it
    return spectateId ? cars[spectateId] : null;
}

function updateCamera(dt) {
    const car = followedCar();
    if (!car) { activeView = 'chase'; onboardCar = null; window.lanraceView = activeView; return; }
    const p = car.root.position;
    // Camera sits exactly behind the car; only its swing round corners is smoothed
    const target = clientState.gameState[car.id]?.angle ?? camHeading;
    if (snapCamera) { camHeading = target; snapCamera = false; }
    const d = target - camHeading;
    camHeading += Math.atan2(Math.sin(d), Math.cos(d)) * (1 - Math.exp(-CAM_TURN_SMOOTH * dt));
    const h = camHeading;
    const v = view;
    // E held: look behind (your own car only), as downforce-web: the chase cameras swap to the front of the car looking
    // back at it, the onboard ones turn round from above the middle of the car (clear of the driver's head)
    const back = !!keys.look && car === cars[clientState.me] && !isSpectator(), dir = back ? -1 : 1;
    camera.fov = (VIEW_FOV[v] * Math.PI) / 180;
    if (!onboard(v)) {
        // Height: the road behind the car (so the camera rises before a crest, not into it), never below the car's own level
        const c = CHASE[v], k = scale * CAR_SCALE, bx = p.x - dir * Math.cos(h) * c.back * k, bz = p.z - dir * Math.sin(h) * c.back * k; // framed to the car's size
        camera.position.set(bx, Math.max(p.y, roadY(bx, bz, h)) + c.up * k, bz);
        look.set(p.x + dir * Math.cos(h) * c.ahead * k, p.y + c.lookUp * k, p.z + dir * Math.sin(h) * c.ahead * k);
    } else {
        // Bolted to the car: its heading, pitch and roll, no smoothing (TV onboards and the F1 games look like this)
        eyeAt.set(...toThree(back ? lookBackEye(car.asset) : eyeFor(v, car.asset))).scaleInPlace(scale * CAR_SCALE);
        Vector3.TransformCoordinatesToRef(eyeAt, car.root.computeWorldMatrix(true), camera.position);
        car.root.rotationQuaternion.multiplyToRef(back ? EYE_BACK[v] : EYE_TURN[v], eyeQ);
        camera.rotationQuaternion.copyFrom(eyeQ);
        new Vector3(0, 0, -10 * scale).rotateByQuaternionToRef(eyeQ, look).addInPlace(camera.position);
    }
    // TV pit camera: while your own car is serviced, ease from the current pose to the garage side of its box
    const own = car === cars[clientState.me] && !isSpectator(), ph = predictor?.car?.stop?.phase, box = predictor?.box, td = clientState.trackData;
    pitBlend += ((own && box && td?.pit && (ph === 'service' || ph === 'hold' || ph === 'wait') ? 1 : 0) - pitBlend) * (1 - Math.exp(-dt * 3));
    if (!own) pitBlend = 0;
    if (pitBlend > 0.001 && box && td?.pit) {
        // front quarter from the working lane (7 m ahead, 4 m to the garage side): car, crew and lit garage in one frame
        const c = side(box, box.angle, -td.pit.trackSide * PIT_CAM_SIDE_M * scale), ca = Math.cos(box.angle) * PIT_CAM_AHEAD_M * scale, sa = Math.sin(box.angle) * PIT_CAM_AHEAD_M * scale;
        Vector3.LerpToRef(camera.position, pitCam.set(c.x + ca, pitY(box.x, box.y) + PIT_CAM_UP_M * scale, c.y + sa), pitBlend, camera.position);
        Vector3.LerpToRef(look, p, pitBlend, look);
    }
    if (!onboard(v) || pitBlend > 0.001) camera.setTarget(look); // onboard keeps the car's roll
    // The onboard frame: off for the pit camera (it's metres away, the crew can stand in front of the car)
    const layeredNow = onboard(v) && pitBlend <= 0.001;
    activeView = layeredNow ? v : 'chase';
    onboardCar = layeredNow ? car : null;
    window.lanraceView = layeredNow || !onboard(v) ? v : 'chase'; // the camera in use (chase far too), for tests
    document.body.classList.toggle('quali', clientState.status === 'QUALIFYING');
    document.body.classList.toggle('view-cockpit', activeView === 'cockpit'); // the wheel's display replaces the dash's gear and revs
    if (layeredNow) { // the wheel shows from both onboard views (T-cam looks down into the cockpit)
        steeringWheel ||= buildSteeringWheel(scene);
        if (steeringWheel.root.parent !== car.model) {
            steeringWheel.root.parent = car.model;
            steeringWheel.root.position.set(...toThree(wheelPosFor(car.asset)));
            steeringWheel.setGlove(teamInfo[car.teamId]?.chatColor || '#e10600');
        }
        steeringWheel.root.setEnabled(true);
        steeringWheel.spin.rotation.x = wheelAngle(clientState.gameState?.[car.id]?.steer);
    } else steeringWheel?.root.setEnabled(false);
}


// ---------- HUD + minimap ----------
const kmh = (speed) => Math.round((Math.abs(speed) / scale) * 3.6);
const lapLabel = (lap) => lapLabelOf(lap, clientState.settings.maxLaps, clientState.status === 'QUALIFYING');
const $ = (id) => document.getElementById(id);

function fmtTime(s) {
    return s === null || s === undefined ? '--' : fmtLap(s);
}
function fmtClock(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

window.handleLights = (count) => {
    Sound.event(count > 0 ? 'beep' : 'lights_out');
    const el = $('lights');
    el.classList.remove('hidden');
    el.querySelectorAll('.light').forEach((l, i) => l.classList.toggle('on', i < count));
    if (count === 0) setTimeout(() => el.classList.add('hidden'), 1500);
};

window.showQualiResults = (list) => {
    const ol = $('quali-results-list');
    ol.innerHTML = '';
    const pole = list[0]?.bestLap;
    for (const r of list) {
        const lp = driverOf(r.id);
        const li = document.createElement('li'), span = (cls, text = '') => Object.assign(document.createElement('span'), { className: cls, textContent: text });
        if (r.id === clientState.me) li.className = 'me';
        const team = span('rr-team');
        team.style.background = teamInfo[lp?.teamId]?.chatColor || '#888';
        const gap = r.position > 1 && r.bestLap !== null && pole !== null ? `+${(r.bestLap - pole).toFixed(3)}` : '';
        li.append(span('rr-pos', r.position), team, span('rr-name', `${lp ? lp.username : '—'}${driverTags(lp) ? ' · ' + driverTags(lp) : ''}`),
            span('rr-time' + (r.bestLap === null ? ' dnf' : ''), r.bestLap === null ? 'NO TIME' : fmtTime(r.bestLap)), span('rr-gap', gap));
        ol.appendChild(li);
    }
};

// Final classification for everyone: times include penalties; ▲/▼ = places won or lost to penalties
let rrTimer = null;
window.showRaceResults = (res) => {
    const ol = $('rr-list');
    ol.innerHTML = '';
    $('rr-track').textContent = (clientState.trackData?.name || '').toUpperCase();
    const span = (cls, text = '') => Object.assign(document.createElement('span'), { className: cls, textContent: text });
    for (const r of res.rows) {
        const lp = driverOf(r.id) || clientState.gameState?.[r.id], c = resultCells(r, fmtTime);
        const li = document.createElement('li');
        li.className = (r.id === clientState.me ? 'me ' : '') + (r.position <= 3 && !r.dnf ? 'podium' : '');
        const team = span('rr-team');
        team.style.background = teamInfo[lp?.teamId]?.chatColor || '#888';
        const best = span('rr-best' + (r.id === res.fastestLapId ? ' fl' : ''), r.bestLap === null ? '—' : fmtTime(r.bestLap));
        if (r.id === res.fastestLapId) best.insertAdjacentHTML('afterbegin', STOPWATCH + ' ');
        li.append(span('rr-pos', r.position), team, span('rr-name', `${lp?.username || '—'}${driverTags(lp) ? ' · ' + driverTags(lp) : ''}`), span('rr-chg ' + c.changeCls, c.change),
            span('rr-laps', r.laps), best, span('rr-pen', c.pen), span('rr-time' + (r.dnf ? ' dnf' : ''), c.time));
        ol.appendChild(li);
    }
    $('race-results').classList.remove('hidden');
    const end = Date.now() + 15000;
    clearInterval(rrTimer);
    const tick = () => {
        const left = Math.ceil((end - Date.now()) / 1000);
        $('rr-count').textContent = left > 0 ? `back to lobby in ${left} s` : 'close with ✕';
        if (left <= 0) clearInterval(rrTimer);
    };
    tick();
    rrTimer = setInterval(tick, 250);
};

$('rr-close').addEventListener('click', () => $('race-results').classList.add('hidden'));

// Host session control: Esc or the HUD's HOST button opens it; a pause shows its card to everyone
let hostPanel = false, restartArmedUntil = 0;
const amHost = () => !!clientState.me && clientState.hostId === clientState.me;
const inSession = () => ['QUALIFYING', 'COUNTDOWN', 'FORMATION', 'RACE'].includes(clientState.status);
function renderSessionPanel() {
    const paused = !!clientState.paused && !clientState.resuming && inSession(), host = amHost() && inSession(); // the count hides it
    $('hud-host').classList.toggle('hidden', !host);
    if (!host) hostPanel = false;
    const show = paused || hostPanel;
    $('session-panel').classList.toggle('hidden', !show);
    if (!show) return;
    $('hc-title').textContent = paused ? 'PAUSED' : 'SESSION CONTROL';
    $('hc-note').textContent = !paused ? '' : host ? 'The session is paused for everyone.' : 'The host has paused the session.';
    $('hc-note').classList.toggle('hidden', !paused);
    $('hc-close').classList.toggle('hidden', !host);
    $('hc-host').classList.toggle('hidden', !host);
    $('hc-foot').textContent = host ? 'Esc resumes and closes · restart and remove act for everyone' : 'Only the host can resume';
    if (!host) return;
    const pause = $('hc-pause'), armed = performance.now() < restartArmedUntil;
    pause.textContent = paused ? 'Resume' : 'Pause';
    pause.disabled = !canPause(); // not during the start lights
    pause.title = pause.disabled ? 'Pausing is possible once the lights are out' : '';
    $('hc-restart').textContent = armed ? 'Confirm restart' : 'Restart session';
    $('hc-restart').classList.toggle('armed', armed);
    const list = $('hc-drivers');
    list.replaceChildren();
    for (const [id, p] of Object.entries(clientState.players)) {
        if (id === clientState.me) continue;
        const li = document.createElement('li');
        const team = Object.assign(document.createElement('span'), { className: 'rr-team' });
        team.style.background = p.color;
        const name = Object.assign(document.createElement('span'), { className: 'rr-name', textContent: p.username + (p.isSpectating ? ' · spectating' : '') });
        const kick = Object.assign(document.createElement('button'), { className: 'kick-btn', textContent: 'KICK', title: `Remove ${p.username}` });
        kick.addEventListener('click', () => socket.emit('kick_player', id));
        li.append(team, name, kick);
        list.append(li);
    }
    if (!list.children.length) list.append(Object.assign(document.createElement('li'), { className: 'hc-empty', textContent: 'No other drivers' }));
}
window.renderSessionPanel = renderSessionPanel;
// Opening it pauses the session for everyone (once the lights are out); closing it (Esc, ✕, Resume) resumes
const canPause = () => ['QUALIFYING', 'FORMATION', 'RACE'].includes(clientState.status);
function toggleHostPanel() {
    if (!amHost() || !inSession()) return;
    const held = clientState.paused && !clientState.resuming;
    hostPanel = !(hostPanel || held);
    if (hostPanel) {
        releaseKeys();
        if (canPause() && !held) socket.emit('pause_session', true); // also calls off a resume count under way
    } else if (held) socket.emit('pause_session', false); // the server counts everyone in, then resumes
    renderSessionPanel();
}
$('hud-host').addEventListener('click', toggleHostPanel);
$('hc-close').addEventListener('click', toggleHostPanel);
$('hc-pause').addEventListener('click', () => {
    if (clientState.paused) toggleHostPanel(); // Resume: back to racing, menu closed
    else socket.emit('pause_session', true);
});
$('hc-restart').addEventListener('click', () => {
    if (performance.now() < restartArmedUntil) { // second click: it throws the session away, so it takes two
        restartArmedUntil = 0;
        hostPanel = false;
        socket.emit('restart_session');
    } else {
        restartArmedUntil = performance.now() + 4000;
        setTimeout(renderSessionPanel, 4000);
    }
    renderSessionPanel();
});
// Pause: your car stops being predicted and driven, engines go quiet; resume relearns the server clock (it stood still)
window.onPaused = (paused) => {
    if (paused) {
        for (const k in keys) keys[k] = false;
        input = { throttle: 0, brake: 0, steer: 0, drs: false };
    } else {
        netBuf.reset();
        clientState.netIn = [];
        simAcc = 0;
    }
    resumeCount(paused || !inSession() ? null : 'GO');
    renderSessionPanel();
};
// The host's resume: GET READY 3 · 2 · 1 for everyone (beeps like the start lights; hold your throttle), GO as the cars
// are let go. Keys pressed during the count are kept, so you can be on the throttle at GO
let countTimer = null;
function resumeCount(show) {
    clearTimeout(countTimer);
    const el = $('countdown-overlay'), txt = $('countdown-text'), label = $('countdown-label');
    if (show === null) { el.classList.add('hidden'); label.classList.add('hidden'); el.classList.remove('resume', 'go'); return; }
    const go = show === 'GO';
    Sound.event(go ? 'lights_out' : 'beep');
    txt.textContent = show;
    label.classList.toggle('hidden', go);
    el.classList.remove('hidden', 'tick');
    el.classList.add('resume');
    el.classList.toggle('go', go);
    void el.offsetWidth; // restart the pop for every number
    el.classList.add('tick');
    countTimer = go ? setTimeout(() => resumeCount(null), 900) : show > 1 ? setTimeout(() => resumeCount(show - 1), 1000) : null;
}
window.onResuming = (seconds) => {
    hostPanel = false;
    renderSessionPanel();
    resumeCount(seconds);
};

let flashTimer = null, bannerTimer = null;
window.showSectorFlash = (n, time, delta, cls) => {
    const el = $('sector-flash');
    el.textContent = `S${n} ${time.toFixed(3)}` + (delta === null ? '' : `  ${delta < 0 ? '−' : '+'}${Math.abs(delta).toFixed(3)}`);
    el.className = cls;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => el.classList.add('hidden'), 2000);
};
// Every driver's sectors on the lap they're on (quali timing tower), keyed by player id
const liveSec = {};
window.onSectorAll = (s) => { liveSectors(liveSec, s); };
const STOPWATCH = document.querySelector('#fl-card .stopwatch').outerHTML;
const driverTags = (lp) => (lp?.isBot ? 'AI' : ''); // AI drivers say so

// F1 TV-style purple card when anyone sets the session's fastest lap
let flTimer;
window.showFastestLap = (fl) => {
    const card = $('fl-card'), lp = driverOf(fl.id);
    card.querySelector('.fl-team').style.background = teamInfo[lp?.teamId]?.chatColor || '#888';
    card.querySelector('.fl-name').textContent = lp ? lp.username : '—';
    card.querySelector('.fl-time').textContent = fmtTime(fl.time);
    card.querySelector('.fl-lap').textContent = `LAP ${fl.lap}`;
    card.classList.remove('hidden');
    card.style.animation = 'none'; void card.offsetWidth; card.style.animation = ''; // replay the slide-in
    clearTimeout(flTimer);
    flTimer = setTimeout(() => card.classList.add('hidden'), 6000);
};

window.showBanner = (text, good = false) => {
    const el = $('race-msg');
    el.textContent = text;
    el.className = good ? 'good' : '';
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => el.classList.add('hidden'), 3000);
};

let stewardTimer = null;
// Race control: the board that stays up (Safety Car, VSC and its delta, red, blue, yellow) and its messages
let rcView = null, rcTimer = null;
window.showRaceControl = (e) => {
    $('rc-msg-head').textContent = e.text;
    $('rc-msg-tip').textContent = e.detail || '';
    $('rc-msg').className = `rc-${e.kind}`;
    clearTimeout(rcTimer);
    rcTimer = setTimeout(() => $('rc-msg').classList.add('hidden'), 6000);
};
let hudDmg = null;
const dmgLevel = (v) => (v >= 0.5 ? 2 : v >= 0.05 ? 1 : 0); // amber from a scrape that costs something, red once broken
function showDamage(d, wearPct) {
    const cs = $('car-status');
    cs.classList.toggle('out', !!d?.out);
    cs.querySelectorAll('[data-dmg]').forEach((el) => { el.classList.remove('dmg-1', 'dmg-2'); const l = dmgLevel(d?.[el.dataset.dmg] || 0); if (l) el.classList.add(`dmg-${l}`); });
    const rings = cs.querySelectorAll('.cs-ring'), pcts = cs.querySelectorAll('.cs-pct'); // FL, FR, RL, RR as damage.js
    cs.querySelectorAll('.wh').forEach((el, k) => {
        el.classList.remove('dmg-1', 'dmg-2');
        const flat = !!d?.punct?.[k], l = flat ? 2 : dmgLevel(d?.susp?.[k] || 0);
        if (l) el.classList.add(`dmg-${l}`);
        rings[k]?.classList.toggle('flat', flat);
        pcts[k]?.classList.toggle('flat', flat);
        if (pcts[k]) pcts[k].textContent = flat ? 'FLAT' : `${wearPct}%`;
    });
}
function updateRcBoard(me) {
    const t = clientState.trackData, rc = clientState.rc;
    let post = 0;
    if (me && t?.posts?.length && rc?.posts) { // the flag at the post whose stretch I'm in
        const s = t.cum[Physics.nearestOnTrack(me.x, me.y, t).i] ?? 0, L = t.cum[t.path.length];
        let best = Infinity;
        t.posts.forEach((p, k) => { const d = (((s - p.s) % L) + L) % L; if (d < best) { best = d; post = rc.posts[k] || 0; } });
    }
    const b = rcBoard(rc?.mode, post, me), el = $('rc-board');
    el.classList.toggle('hidden', !b);
    if (!b) return;
    el.className = `rc-${b.tone}`;
    $('rc-board-head').textContent = b.head;
    $('rc-board-sub').textContent = b.sub || '';
}

window.showSteward = (e) => {
    stewardAtS = performance.now() / 1000;
    if (e.kind === 'hit' || e.kind === 'collision' || e.kind === 'incident') contactAtS = stewardAtS; // track-limits cards must not silence a corner
    const t = stewardText(e);
    if (!t) return;
    $('sc-head').textContent = t.head;
    $('sc-tip').textContent = t.tip;
    $('sc-tip').classList.toggle('hidden', !t.tip);
    $('steward-card').className = t.tone;
    clearTimeout(stewardTimer);
    stewardTimer = setTimeout(() => $('steward-card').classList.add('hidden'), 4000);
};

function updateHUD(withTower = true) {
    const gs = clientState.gameState;
    const me = gs[clientState.me];
    const racing = me && !isSpectator();
    const fastest = clientState.fastestLap?.time ?? Infinity; // the server's session fastest lap (kept if its holder leaves)
    const sec = (s) => sectorClass(s, clientState.sessionBest, clientState.sessionBestIds); // live: purple → green when beaten

    const ghostOn = !!(racing && clientState.status === 'RACE' && me.ghost && clientState.settings?.collisions !== false);
    if (ghostOn !== hudGhost) { hudGhost = ghostOn; $('ghost-tag').classList.toggle('hidden', !ghostOn); }
    // Finished and watching: say whose car is on screen and how to switch
    const w = watchingAfterFinish(), wo = $('watch-overlay');
    wo.classList.toggle('hidden', !w);
    if (w) $('watch-name').textContent = driverOf(spectateId)?.username || '';
    $('hud-lap').innerText = racing ? lapLabel(me.lap) : '--';
    $('hud-rank').innerText = racing ? me.rank : '--';
    $('hud-total').innerText = Object.keys(gs).length;
    $('hud').style.setProperty('--team', teamInfo[driverOf(clientState.me)?.teamId]?.chatColor || '#f4f5f7'); // your team underlines your timing box
    const formation = clientState.status === 'FORMATION';
    $('tt-session').textContent = formation ? 'FORMATION LAP' : clientState.status === 'QUALIFYING' || clientState.status === 'QUALI_RESULTS' ? 'QUALIFYING' : 'RACE';
    document.querySelector('.tt-lap').classList.toggle('hidden', formation);
    $('hud-laps').textContent = racing && clientState.status !== 'QUALIFYING' ? `/${clientState.settings.maxLaps}` : '';
    // the race-progress hairline under the lap (LibreCorsa's tower): laps done of the race
    $('tt-progress').style.width = racing && clientState.status !== 'QUALIFYING' && clientState.settings.maxLaps ? `${Math.min(100, (100 * Math.max(0, me.lap - 1)) / clientState.settings.maxLaps)}%` : '0';
    $('hud-speed').innerText = racing ? kmh(me.speed) : '--';
    updateRcBoard(racing && clientState.status === 'RACE' ? me : null);

    // Own lap times: purple while it's the session fastest, green once beaten (still your personal best)
    const curEl = $('lt-current');
    curEl.innerText = racing && clientState.status !== 'FORMATION' ? fmtTime(me.curLap) : '--'; // the formation lap is untimed
    curEl.classList.toggle('t-red', !!racing && me.lapValid === false);
    const lastEl = $('lt-last');
    const deleted = !!racing && me.lastValid === false;
    lastEl.innerText = racing ? fmtTime(me.lastLap) + (deleted ? (clientState.status === 'RACE' || clientState.status === 'FINISHED' ? ' NOT COUNTED' : ' DELETED') : '') : '--';
    const lastCls = racing ? lastLapClass(me.lastLap, me.bestLap, clientState.fastestLap?.time, deleted) : '';
    for (const c of ['t-red', 't-purple', 't-green']) lastEl.classList.toggle(c, c === lastCls);
    $('lt-best').innerText = racing ? fmtTime(me.bestLap) : '--';
    $('tb-best').classList.toggle('hidden', !racing || me.bestLap === null); // rows appear once there's a time, as in the F1 game
    $('tb-last').classList.toggle('hidden', !racing || me.lastLap === null);
    const delta = racing && !deleted ? lapDelta(me.lastLap, me.bestLap) : null;
    $('lt-delta').textContent = delta ? delta.text : '';
    $('lt-delta').className = delta ? delta.cls : '';
    for (let i = 0; i < 3; i++) {
        const el = $(`sec-${i + 1}`), s = racing ? clientState.mySectors[i] : null;
        el.className = `sec ${s ? sec(s) : ''}`;
    }

    // Session bar
    const sess = clientState.session;
    let bar = '';
    if (clientState.status === 'QUALIFYING' && sess && !clientState.qualiClock) { // old servers; the quali clock (#quali-clock) replaces it
        bar = `QUALIFYING ${fmtClock(sess.endsAt - (clientState.pausedAt ?? Date.now()))}`; // frozen while paused
        if (racing) bar += me.finished ? ` · QUALIFYING COMPLETE — P${me.rank}` : me.curLap === null ? (me.inPit ? ' · PIT LANE' : ' · OUT LAP') : ` · LAP ${me.lap + 1}/${clientState.settings.qualiLaps ?? 2}`;
    } else if (clientState.status === 'RACE' || clientState.status === 'FINISHED') {
        const leader = Object.values(gs).find(p => p.rank === 1);
        const lap = racing ? me.lap : leader ? leader.lap : 0;
        if (!racing) bar = `LAP ${lapLabel(lap)}/${clientState.settings.maxLaps}`; // racing: it's in the LAP box
    }
    if (clientState.status === 'FORMATION' && clientState.formation?.endsAt) bar = `GRID FORMING · ${fmtClock(clientState.formation.endsAt - Date.now())}`;
    $('session-bar').textContent = bar;
    $('pit-limiter').classList.toggle('hidden', !(racing && me.limiter));
    const wear = predictor?.car?.wear ?? 0;
    const comp = me?.compound || 'M', next = me?.nextCompound || '';
    const car = predictor?.car, box = predictor?.box, td = clientState.trackData;
    let toEntryM = Infinity;
    if (car && td?.pit && !me?.inPit) {
        pickIdx = trackIndex(td.path, car.x, car.y, pickIdx, td.width);
        const total = td.cum[td.path.length];
        toEntryM = ((((td.pit.entryS - td.cum[pickIdx]) % total) + total) % total) / td.scale;
    }
    const speedMs = car && td ? Math.hypot(car.vx, car.vy) / td.scale : 0, phase = car?.stop?.phase || null;
    const parked = !!car && !!box && !!td && !!me?.inPit && Math.abs((box.s - (car.pitS || 0)) / td.scale) < 0.5 && speedMs < 0.5; // server PARK_M 0.5 m
    const spectator = isSpectator();
    const open = pickerOpen({ spectator, status: clientState.status, inPit: !!me?.inPit, parked, toEntryM, phase, boxCall: me?.boxCall || null });
    const fitted = !!lastPick && lastPick === comp && (clientState.status === 'COUNTDOWN' || phase === 'wait'), wearPct = Math.round((1 - wear) * 100);
    const pickKey = `${comp}${next}${open}${fitted}${lastPick}${spectator}${wearPct}${me?.boxCall}${clientState.status}`;
    if (pickKey !== hudPick) {
        hudPick = pickKey;
        const t = cardText({ compound: comp, next, fitted, trackId: trackId() });
        for (const b of tcBtns) { const c = b.querySelector('.tc-c'), v = cOf(b.dataset.c, trackId()); if (c.textContent !== v) c.textContent = v; } // the circuit's compound
        // The wear ring lives in the tyre widget; in a race this card holds the BOX button (B), and opens the tyre pick for a stop
        $('tyre-card').classList.toggle('hidden', spectator || !(open || me?.boxCall || clientState.status === 'RACE'));
        $('tc-tyre').className = `tc-tyre dl-orb tyre-${comp}${wearPct < 20 ? ' worn' : ''}`;
        $('tc-tyre').style.setProperty('--wear', wearPct);
        $('tc-tyre').firstElementChild.textContent = comp;
        $('tc-wear').textContent = `${wearPct}%`;
        const compName = tyreName(comp, trackId()), life = wearPct < 25 ? 'low' : wearPct < 55 ? 'mid' : '';
        $('tw-name').textContent = compName;
        $('dl-tyre').style.strokeDashoffset = 100 - wearPct;
        $('dl-tyre').setAttribute('class', `dl-fill ${life}`);
        // the car-status rings: one wear for the set (the sim wears the four alike)
        $('car-status').className = life;
        document.querySelectorAll('#car-status .cs-ring').forEach((r) => { r.style.strokeDashoffset = 100 - wearPct; });
        document.querySelectorAll('#car-status .cs-pct').forEach((t) => { t.textContent = `${wearPct}%`; });
        $('cs-compound').className = `tt-tyre tyre-${comp}`; $('cs-compound').textContent = comp; $('cs-name').textContent = compName;
        $('tc-next').textContent = me?.boxCall ? `${me.boxCall === 'next' ? 'BOX NEXT LAP' : 'BOX THIS LAP'} · ${t.next}` : ''; // the plan only matters once you call the stop
        $('tc-box').classList.toggle('hidden', clientState.status !== 'RACE' || spectator);
        $('tc-box').classList.toggle('on', !!me?.boxCall);
        $('tc-pick').classList.toggle('hidden', !open);
        $('tc-confirm').textContent = t.confirm || '';
        $('tc-confirm').classList.toggle('hidden', !t.confirm);
        const on = fitted ? comp : next;
        tcBtns.forEach((b) => b.classList.toggle('on', b.dataset.c === on));
    }
    // Damage on the car outline (wings, sidepods, wheels: bent suspension, punctures) and the whole car once it's out
    const dmgKey = `${JSON.stringify(me?.dmg ?? null)}|${wearPct}`;
    if (dmgKey !== hudDmg) { hudDmg = dmgKey; showDamage(me?.dmg, wearPct); }
    // "Box, box": banners on call / pick / cancel; the entry stripe and distance while the entry is near
    const bc = racing ? me?.boxCall || null : null, nowB = performance.now();
    if (bc && !hudBox) { window.showBanner?.('BOX, BOX — CHOOSE TYRES', true); Sound.event('drs'); boxConfirmAt = nowB + 3000; boxPick = null; }
    else if (!bc && hudBox && !['lane', 'guide', 'service'].includes(predictor?.car?.stop?.phase)) { window.showBanner?.('BOX CANCELLED'); boxConfirmAt = 0; }
    if (bc && boxConfirmAt && nowB >= boxConfirmAt) { boxConfirmAt = 0; window.showBanner?.(boxBanner(bc, boxPick || me.nextCompound || nextHarder(me.compound), trackId()), true); }
    hudBox = bc;
    // Two-compound rule: a banner each lap from half distance until the stop is called (Game.finishCar: +22 s otherwise)
    const warn = racing && me ? stopWarning({ status: clientState.status, maxLaps: clientState.settings.maxLaps, tyreWear: clientState.settings.tyreWear,
        lap: me.lap ?? 0, compoundsUsed: me.compoundsUsed, boxCall: me.boxCall, inPit: !!me.inPit, finished: !!me.finished }) : null;
    if (warn && hudStopWarnLap !== me.lap) { hudStopWarnLap = me.lap; window.showBanner?.(warn, true); }
    const entryNear = bc === 'this' && !me?.inPit && toEntryM <= 300;
    entryGuide?.setEnabled(entryNear);
    const cue = entryNear ? `PIT ENTRY ${Math.round(toEntryM / 10) * 10} m` : '';
    if ($('entry-cue').textContent !== cue) { $('entry-cue').textContent = cue; $('entry-cue').classList.toggle('hidden', !cue); }
    const st = predictor?.car?.stop, atBox = !!st && (st.phase === 'guide' || st.phase === 'service' || st.phase === 'hold');
    if (hudHadStop && !atBox && racing && st?.phase === 'out') { hudGoUntil = performance.now() + 800; } // released: GO stays up a moment as the car pulls away
    hudHadStop = atBox;
    const go = performance.now() < hudGoUntil;
    $('box-msg').classList.toggle('hidden', !(racing && (atBox || go)));
    // hold: GO = press throttle now for a perfect release; HOLD while still held (jumped release, car passing behind: st.t left)
    if (atBox) $('box-msg').textContent = st.phase === 'service' ? `BOX — ${Math.max(0, st.t).toFixed(1)} s` : st.phase === 'hold' ? (st.t > 0 ? 'HOLD' : 'GO') : 'BOX';
    else if (go) $('box-msg').textContent = 'GO';
    // Pit banner: PIT ASSIST on entering lane/out, the stop time on a new lastStop, YOUR CAR when the exit drive ends
    const ls = me?.lastStop, lsKey = ls ? `${ls.n}|${ls.s}|${ls.release}` : null, now = performance.now(), bannerFor = (txt, ms) => { bannerText = txt; bannerUntil = now + ms; };
    if (hudLastStop !== undefined && lsKey && lsKey !== hudLastStop) bannerFor(`PIT STOP ${ls.s.toFixed(2)} s${ls.release === 'perfect' ? '\nPERFECT RELEASE' : ls.release === 'jumped' ? '\nJUMPED +0.5 s' : ''}`, 3000);
    hudLastStop = lsKey;
    if ((!hudPrevPhase || hudPrevPhase === 'wait') && (phase === 'lane' || phase === 'out')) bannerFor('PIT ASSIST', 1500); // wait: a quali car leaving its garage
    else if (hudPrevPhase === 'out' && !phase) bannerFor('YOUR CAR', 1200);
    if (phase !== hudPrevPhase) lastPick = null;
    hudPrevPhase = phase;
    const bannerOn = racing && now < bannerUntil, bt = bannerOn ? bannerText : '';
    if ($('pit-banner').textContent !== bt) $('pit-banner').textContent = bt;
    $('pit-banner').classList.toggle('hidden', !bannerOn);
    updateBoxRing(me, racing, toEntryM);
    updateGridRing(racing ? me : null);
    updateFormGauge(racing ? me : null);
    $('drs-badge').className = !racing ? 'drs-off' : me.drs ? 'drs-open' : me.drsAvailable ? 'drs-avail' : 'drs-off';
    let hint = '';
    if (racing && clientState.trackData) {
        const t = clientState.trackData, total = t.cum[t.path.length];
        drsIdx = trackIndex(t.path, me.x, me.y, drsIdx, t.width);
        const lapS = (((t.cum[drsIdx] - (t.startS || 0)) % total) + total) % total;
        hint = drsHint({ mode: clientState.status === 'QUALIFYING' ? 'quali' : 'race', inPit: me.inPit, drs: me.drs, drsAvailable: me.drsAvailable, lap: me.lap, inZone: inDrsZone(t.drsZones || [], lapS), drsKey: Controls.keyName(controls, 'drs') });
    }
    $('drs-hint').textContent = hint;
    const cCar = predictor?.car, st2 = clientState.status;
    if (coach && coachOn && racing && cCar && !me.finished && (st2 === 'RACE' || st2 === 'QUALIFYING')) {
        const t = clientState.trackData, sc = t.scale, now = performance.now() / 1000;
        coachIdx = trackIndex(t.path, cCar.x, cCar.y, coachIdx, 30 * sc);
        const near = [];
        for (const id in gs) { const o = gs[id]; if (id !== clientState.me && o && !o.finished && o.x !== undefined) near.push({ x: o.x, y: o.y }); }
        const total = t.cum[t.path.length], lapS = (((t.cum[coachIdx] - (t.startS || 0)) % total) + total) % total;
        const msg = coach.update({ t: now, i: coachIdx, x: cCar.x, y: cCar.y, angle: cCar.angle, speed: (cCar.speed || 0) / sc, brake: input.brake || 0,
            assistBrake: !!cCar.assistBrake, tow: cCar.tow || 0, inPit: !!me.inPit, ghostOverlap: !!me.ghost && near.some((o) => Math.hypot(o.x - cCar.x, o.y - cCar.y) < 5.5 * sc),
            wide: pastLine(t, coachIdx, cCar.x, cCar.y), lap: me.lap, mode: st2 === 'QUALIFYING' ? 'quali' : 'race', stewardAt: stewardAtS, contactAt: contactAtS, near,
            drsAvailable: !!me.drsAvailable, inDrsZone: inDrsZone(t.drsZones || [], lapS), drsOpen: !!me.drs });
        if (msg) {
            const el = $('coach-line');
            el.textContent = msg.text;
            el.className = msg.tone;
            clearTimeout(coachTimer);
            coachTimer = setTimeout(() => el.classList.add('hidden'), SHOW_S * 1000);
        }
    }

    // Qualifying: session clock and the knocked-out chip
    const qc = clientState.qualiClock, inQuali = clientState.status === 'QUALIFYING' && !!qc;
    const onTimed = me?.lapStart !== null && me?.lapStart !== undefined;
    const runState = !racing || me?.qualiOut || qc?.qphase === 'flag' || qc?.format === 'oneshot' ? '' : onTimed ? ' · PUSH LAP' : me?.inPit ? '' : ' · OUT LAP'; // in the pit lane the limiter slab says so
    const clockStr = inQuali ? clockText({ ...qc, endsInMs: clockLeftMs(qc, performance.now()) }, { onTimedLap: onTimed }) + runState : '';
    if (clockStr !== hudQClock) {
        hudQClock = clockStr;
        const el = $('quali-clock');
        el.textContent = clockStr;
        el.className = !clockStr ? 'hidden' : qc.qphase === 'flag' ? 'flag' : qc.qphase === 'running' && qc.format !== 'oneshot' && clockLeftMs(qc, performance.now()) < 60000 ? 'low' : '';
    }
    const ko = inQuali && me?.qualiOut ? `KNOCKED OUT${koPos ? ' — P' + koPos : ''}` : '';
    if ($('ko-chip').textContent !== ko) { $('ko-chip').textContent = ko; $('ko-chip').classList.toggle('hidden', !ko); }

    if (withTower) {
        // Timing tower
        const quali = clientState.status === 'QUALIFYING' || clientState.status === 'QUALI_RESULTS'; // ghosts also mean collisions off
        const ol = $('leaderboard-list');
        ol.innerHTML = '';
        const sorted = Object.entries(gs).filter(([id]) => driverOf(id)).sort((a, b) => a[1].rank - b[1].rank);
        const rows = sorted.map(([, p]) => ({ gap: p.gap, lapsDown: p.lapsDown || 0 }));
        const el = (tag, cls, text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
        // The F1 game's tower: the five cars around you (the top five when you're spectating)
        const mine = Math.max(0, sorted.findIndex(([id]) => id === clientState.me)), from = Math.max(0, Math.min(mine - 2, sorted.length - 5));
        const shown = [...sorted.keys()].slice(from, from + 5);
        shown.forEach((i) => {
            const [id, p] = sorted[i];
            const lp = driverOf(id);
            const li = el('li', id === clientState.me ? 'me' : '');
            const team = el('span', 'tt-team');
            team.style.background = teamInfo[lp.teamId]?.chatColor || '#888';
            // Three-letter code like the TV graphic, unless two drivers share it
            const name = el('span', 'tt-name', lp.username); // full names: only five rows, so there's room
            li.append(el('span', 'tt-pos', p.rank), team, name);
            if (p.inPit && !quali) li.append(el('span', 'tt-tag', 'PIT'));
            if (p.compound) li.append(el('span', `tt-tyre tyre-${p.compound}`, p.compound)); // the letter alone fits the ring
            if (p.compound && p.stops) li.append(el('span', 'tt-stops', p.stops));
            if (p.penalty) li.append(el('span', 'tt-tag pen', `+${p.penalty}s`));
            if (!quali && p.boxCall) li.append(el('span', 'tt-tag box', 'BOX'));
            if (quali && p.qualiOut) { li.classList.add('out'); li.append(el('span', 'tt-tag out', 'OUT')); }
            else if (quali && p.rank > (clientState.qualiClock?.survive ?? Infinity)) li.classList.add('drop'); // knock-out zone
            if (clientState.fastestLap?.id === id) { // purple stopwatch: fastest lap of the session
                const fl = el('span', 'tt-fl');
                fl.innerHTML = STOPWATCH;
                li.append(fl);
            }
            const gap = gapText(rows, i, towerMode);
            const time = el('span', 'tt-gap');
            if (quali) {
                time.textContent = gap ? gap : fmtTime(p.bestLap);
                if (p.bestLap !== null && clientState.fastestLap?.id === id && p.bestLap <= fastest + 1e-9) time.classList.add('t-purple');
                const bars = el('span', 'tt-sectors');
                // On a timed lap: live bars for this lap (purple / green / yellow / grey); otherwise their best lap's sectors
                const live = p.lapStart !== null && p.lapStart !== undefined && liveSec[id];
                if (live) live.forEach((s) => bars.appendChild(el('i', s ? sec(s).replace('sec-', 'sb-') : '')));
                else (p.bestLapSectors || [null, null, null]).forEach((s, k) => { // their best lap: green unless they still hold purple
                    if (s === null) return bars.appendChild(el('i', ''));
                    bars.appendChild(el('i', sec({ id, sector: k + 1, time: s, valid: true, personalBest: true }).replace('sec-', 'sb-')));
                });
                li.append(bars);
            } else if (i === 0) {
                time.textContent = p.finished ? 'WINNER' : 'LEADER';
                time.classList.add('lead');
            } else {
                time.textContent = gap;
            }
            li.append(time);
            ol.appendChild(li);
        });
    }
}

function drawMinimap() {
    const t = clientState.trackData, gs = clientState.gameState;
    // The card takes the track's shape (a wide track: a wide, short card), long side 13em; the track centred in it
    const pad = 14, dx = bounds.maxX - bounds.minX, dy = bounds.maxY - bounds.minY, aspect = Math.max(0.6, Math.min(1.8, dx / dy));
    if (minimap.dataset.track !== t.id) {
        minimap.dataset.track = t.id;
        const LONG = 260, w = aspect >= 1 ? LONG : Math.round(LONG * aspect), h = aspect >= 1 ? Math.round(LONG / aspect) : LONG;
        minimap.width = w; minimap.height = h;
        minimap.style.width = `${(13 * w) / LONG}em`; minimap.style.height = `${(13 * h) / LONG}em`;
    }
    const W = minimap.width, H = minimap.height, k = Math.min((W - 2 * pad) / dx, (H - 2 * pad) / dy);
    const ox = (W - dx * k) / 2, oy = (H - dy * k) / 2;
    const mx = (x) => ox + (x - bounds.minX) * k;
    const my = (y) => oy + (y - bounds.minY) * k;

    mm.clearRect(0, 0, W, H);
    if (t.pit) {
        mm.strokeStyle = 'rgba(255,255,255,0.45)';
        mm.lineWidth = 2;
        mm.beginPath();
        t.pit.path
            .forEach((p, i) => (i ? mm.lineTo(mx(p.x), my(p.y)) : mm.moveTo(mx(p.x), my(p.y))));
        mm.stroke();
    }
    mm.lineJoin = 'round';
    mm.beginPath();
    t.path.forEach((p, i) => (i ? mm.lineTo(mx(p.x), my(p.y)) : mm.moveTo(mx(p.x), my(p.y))));
    mm.closePath();
    mm.strokeStyle = 'rgba(0,0,0,0.55)'; // no plate behind the map: a dark under-stroke keeps the line legible on any sky
    mm.lineWidth = 8;
    mm.stroke();
    mm.strokeStyle = 'rgba(255,255,255,0.9)';
    mm.lineWidth = 3.5;
    mm.stroke();

    for (const id in gs) {
        const lp = driverOf(id);
        if (!lp) continue;
        const isMe = id === clientState.me;
        mm.fillStyle = lp.color;
        mm.beginPath();
        mm.arc(mx(gs[id].x), my(gs[id].y), isMe ? 6 : 4, 0, Math.PI * 2);
        mm.fill();
        if (isMe) { mm.strokeStyle = '#fff'; mm.lineWidth = 2; mm.stroke(); }
    }
}

// ---------- loop ----------
let last = performance.now();
// F3 / ?stats=1: network and frame-time overlay, refreshed at 4 Hz
const frameMs = [], lobbyMs = [], netstatsEl = document.getElementById('netstats'), lobbyEl = document.getElementById('lobby-screen');
let netstatsOn = new URLSearchParams(location.search).has('stats'), lastNetstats = 0;
netstatsEl.classList.toggle('hidden', !netstatsOn);
function drawNetstats() {
    const f = [...frameMs].sort((a, b) => a - b), n = window.lanraceNet || {}, net = clientState.net;
    const fmt = (v, d = 0, u = '') => (v === null || v === undefined ? '—' : v.toFixed(d) + u);
    const mean = f.reduce((a, b) => a + b, 0) / (f.length || 1);
    netstatsEl.textContent =
        `fps ${fmt(1000 / mean)}  frame p95 ${fmt(f[Math.floor((f.length - 1) * 0.95)], 1, 'ms')}  max ${fmt(f.at(-1), 1, 'ms')}\n` +
        `ping ${fmt(net.rttMs, 0, 'ms')}  jitter ${fmt(n.jitterMs, 1, 'ms')}  loss ${fmt(n.lossPct, 1, '%')}  link ${net.link}\n` +
        `interp delay ${fmt(n.delayMs, 0, 'ms')}  prediction error ${fmt(n.predErrCm, 1, 'cm')}\n` +
        `server tick ${fmt(net.tickMs, 2, 'ms')}  input starvation ${net.starve?.[clientState.me] ?? 0}/s`;
}
let fpsFrames = 0, fpsSince = performance.now(), lastHud = 0, lastTower = 0;
const fpsHist = []; let capWarned = false; // steady 30 fps = browser frame cap, told once per page
let autoMs = 0, autoFrames = 0, autoDone = false; // auto-pick: frame time while driving
const stats = new URLSearchParams(location.search).has('stats') ? Object.assign(document.createElement('div'), { id: 'stats' }) : null;
if (stats) document.body.appendChild(stats);
if (stats) window.lanraceDebug = { stage, engine, scene, camera, freeCam: false, setScale: (s) => stage.setRenderScale(s), setEffects: (fx) => stage.buildPost(fx), rubber: { layer: () => world?.rubber?.layer, rubberLevel }, get cars() { return cars; } }; // ?stats=1: profiling / looking around from the console

// Sound + gear HUD: gearboxes for your car and every other car (cheap), audio frame in metres (track plane)
const ownBox = new Gearbox(), remoteBoxes = new Map(), soundOthers = [];
const ownFrame = { rpm: 0, load: 0, limiter: false, pit: false, speedMs: 0, kerbWheels: 0 };
const listenerFrame = { x: 0, y: 0, fx: 1, fy: 0, vx: 0, vy: 0 }, sndFrame = { own: null, others: soundOthers, listener: listenerFrame };
const silentFrame = { own: null, others: [], listener: listenerFrame };
let hudStopWarnLap = null; // the lap the two-compound warning was last shown on
let hudThr = -1, hudBrk = -1, hudRpm = -1, hudBand = null, hudAid = null;
let hudQClock = '', hudBox = null, lastDrs = false, hudLit = -1, hudFlash = null, hudGear = '', hudPick = '', pickIdx = null, hudHadStop = false, hudGoUntil = 0, hudLastStop, hudPrevPhase = null, hudGhost = false, bannerText = '', bannerUntil = 0;
function updateSound(dt) {
    const gs = clientState.gameState, me = gs[clientState.me], racing = !!me && !isSpectator();
    const followId = racing && !watchingAfterFinish() ? clientState.me : spectateId; // dash and engine: the car on screen
    let hud = null, hudSpeed = 0, followVx = 0, followVy = 0;
    soundOthers.length = 0;
    for (const id in gs) {
        if (racing && id === clientState.me) continue;
        const p = gs[id], v = p.speed / scale;
        let r = remoteBoxes.get(id);
        if (!r) { r = { box: new Gearbox(), speed: v, load: v > 30 ? 1 : 0, o: { id } }; remoteBoxes.set(id, r); } // joined mid-race: a fast car is on throttle
        r.load = estimateLoad(r.load, (v - r.speed) / Math.max(dt, 1e-3), dt, v);
        r.speed = v;
        const g = r.box.update(v, r.load, dt, !!p.limiter), o = r.o;
        o.x = p.x / scale; o.y = p.y / scale; o.vx = Math.cos(p.angle) * v; o.vy = Math.sin(p.angle) * v;
        o.rpm = g.rpm; o.load = r.load; o.limiter = g.limiter; o.pit = g.pit;
        soundOthers.push(o);
        if (id === followId) { hud = g; hudSpeed = v; followVx = o.vx; followVy = o.vy; }
    }
    for (const id of remoteBoxes.keys()) if (!gs[id]) remoteBoxes.delete(id); // left the session
    sndFrame.own = null;
    if (racing) {
        const thr = predictor?.car?.usedThrottle ?? input.throttle; // the throttle the help left (it lifts for you)
        const v = me.speed / scale, g = ownBox.update(v, thr, dt, !!me.limiter);
        for (const e of g.events) Sound.event(e === 'up' ? 'shift_up' : 'shift_down');
        if (!!me.drs !== lastDrs) { lastDrs = !!me.drs; Sound.event('drs'); }
        ownFrame.rpm = g.rpm; ownFrame.load = thr; ownFrame.limiter = g.limiter; ownFrame.pit = g.pit; ownFrame.speedMs = v; ownFrame.kerbWheels = predictor?.car?.kerbWheels || 0;
        sndFrame.own = ownFrame;
        hud = g; hudSpeed = v;
        listenerFrame.vx = Math.cos(me.angle) * v; listenerFrame.vy = Math.sin(me.angle) * v;
    } else { listenerFrame.vx = followVx; listenerFrame.vy = followVy; } // spectator camera rides with the followed car
    const dx = look.x - camera.position.x, dz = look.z - camera.position.z, len = Math.hypot(dx, dz) || 1; // where the camera looks (updateCamera)
    listenerFrame.x = camera.position.x / scale; listenerFrame.y = camera.position.z / scale;
    listenerFrame.fx = dx / len; listenerFrame.fy = dz / len;
    Sound.update(sndFrame);
    // Gear + shift lights (DOM touched only on change)
    const gear = !hud ? '' : hud.reverse ? 'R' : hudSpeed < 0.3 && hud.rpm < 4600 ? 'N' : String(hud.gear);
    if (gear !== hudGear) { hudGear = gear; $('hud-gear').textContent = gear; }
    const L = hud ? shiftLights(hud.rpm, hud.limiter) : { lit: 0, flash: false };
    if (L.lit !== hudLit) { hudLit = L.lit; document.querySelectorAll('#rev-lights i').forEach((el, i) => el.classList.toggle('on', i < L.lit)); }
    if (L.flash !== hudFlash) { hudFlash = L.flash; $('rev-lights').classList.toggle('flash', L.flash); }
    // The F1-Like dial (LibreCorsa's UnifiedDial): the revs ring in its bands, the revs, the pedal bars (what the car
    // really got: the braking help's brake, its throttle lift) and the braking help's lamp; DOM touched on change only
    const car = racing ? predictor?.car : null, rpm = hud ? hud.rpm : 0, rf = Math.max(0, Math.min(1, rpm / REV_LIMIT));
    const rpmPct = Math.round(rf * 100), band = L.flash ? 'shift' : rf >= 0.92 ? 'red' : rf >= 0.82 ? 'caution' : '';
    if (rpmPct !== hudRpm) { hudRpm = rpmPct; $('dl-rpm').style.strokeDashoffset = 100 - rpmPct; $('hud-rpm').textContent = Math.round(rpm / 100) * 100; }
    if (band !== hudBand) { hudBand = band; $('dl-rpm').setAttribute('class', `dl-fill rpm ${band}`); $('cluster').classList.toggle('shift', band === 'shift'); }
    const thr = racing ? Math.round(100 * Math.max(0, Math.min(1, car?.usedThrottle ?? input.throttle))) : 0;
    const brk = racing ? Math.round(100 * Math.max(0, Math.min(1, car?.usedBrake ?? input.brake))) : 0;
    if (thr !== hudThr) { hudThr = thr; $('dl-thr').style.transform = `scaleX(${thr / 100})`; }
    if (brk !== hudBrk) { hudBrk = brk; $('dl-brake').style.transform = `scaleX(${brk / 100})`; }
    const aid = !!car?.assistBrake;
    if (aid !== hudAid) { hudAid = aid; $('aid-brake').classList.toggle('on', aid); }
}

// A correction big enough to see (your car drawn jumping to where the server has it): sent with what led to it, for the
// network log (socketManager 'glitch'): the server's input cushion (-1: it ran dry and guessed an input), the inputs it
// hasn't answered yet, this frame's length, the speed. At most 2 a second
// A frame that stalled (STALL_MS) is reported the same way: then the drawn car catches up several steps at once
const GLITCH_M = 0.5, GLITCH_EVERY_MS = 500, STALL_MS = 50;
let lastFrameMs = 0, lastGlitchAt = 0, lastMineAt = 0, maxGapMs = 0, maxPending = 0; // the last two: since the last report
function reportGlitch(e, kind = 'correction') {
    const sc = scale, now = performance.now(), c = predictor?.car, err = (predictor?.lastError ?? 0) / sc;
    if (!c || (kind === 'correction' && !(err > GLITCH_M)) || now - lastGlitchAt < GLITCH_EVERY_MS) return;
    lastGlitchAt = now;
    socket.emit('glitch', { kind, errM: kind === 'correction' ? err : 0, alongM: kind === 'correction' ? predictor.lastAlong / sc : null, slack: e?.[14] ?? null,
        pending: predictor.pending.length, frameMs: lastFrameMs, kmh: (Math.abs(c.speed) / sc) * 3.6, x: c.x, y: c.y, gapMs: maxGapMs, peakPending: maxPending });
    maxGapMs = maxPending = 0;
}
function frame(now) {
    lastFrameMs = now - last; // unclamped: a stall's real length, for the glitch log
    if (lastFrameMs > STALL_MS && last && clientState.status !== 'LOBBY') reportGlitch(null, 'stall');
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    flushModels();
    frameMs.push(dt * 1000);
    if (frameMs.length > 120) frameMs.shift();
    if (clientState.status === 'LOBBY' || !lobbyEl.classList.contains('hidden')) { // engines and wind fade out; the showroom car
        lobbyMs.push(dt * 1000);
        if (lobbyMs.length > 120) lobbyMs.shift();
        Sound.update(silentFrame);
        if (clientState.status === 'LOBBY') lobbyPrebuild(now);
        renderShowroom(carCtx, dt);
        if (!garageSharp && window.lobbyView?.team && showroomSharp(carCtx)) { garageSharp = true; bootTeams(); } // drawn this frame in its final livery
        return;
    }
    const paused = !!clientState.paused; // host pause: nothing is driven, cars hold where they are
    pumpInput();
    if (!world || !clientState.gameState) { Sound.update(silentFrame); return; }
    if (!paused) applyNet(now / 1000); else netAt = null;
    updateCars(dt);
    crews?.update(dt, clientState.gameState, clientState.me, (id) => !!cars[id]);
    const td = clientState.trackData; // marshal posts and the Safety Car: per race (the posts come with the race's track)
    if (td?.posts && rcView?.t !== td) { rcView?.dispose(); rcView = { t: td, ...createRaceControl({ scene, t: td, sc: scale, roadY }) }; }
    rcView?.update(dt, clientState.rc);
    if (warmPose) { camera.position.copyFrom(warmPose.pos); camera.setTarget(warmPose.look); }
    else if (!window.lanraceDebug?.freeCam) updateCamera(dt);
    else { activeView = 'chase'; onboardCar = null; }
    stage.follow(camera.position); // the sun (and its shadow cascades) over what the camera sees
    if (paused) Sound.update(silentFrame); else updateSound(dt);
    scene.render();

    if (now - lastHud > 66) { // HUD and minimap at 15 Hz, timing tower at 4 Hz
        updateHUD(now - lastTower > 250);
        if (activeView !== 'chase' && steeringWheel && onboardCar) {
            steeringWheel.draw({ gear: hudGear, kmh: String(kmh(clientState.gameState[onboardCar.id]?.speed ?? 0)), lit: Math.max(0, hudLit), drs: !!clientState.gameState[onboardCar.id]?.drs });
        }
        if (now - lastTower > 250) lastTower = now;
        drawMinimap();
        colourLine();
        lastHud = now;
    }
    if (netstatsOn && now - lastNetstats > 250) { lastNetstats = now; drawNetstats(); }

    fpsFrames++;
    const me = clientState.gameState[clientState.me];
    if (!autoDone && shouldMeasure(choice, store.get('lanrace.quality.auto')) && me && Math.abs(me.speed) > 0) {
        autoMs += dt * 1000;
        autoFrames++;
        if (autoMs > 5000) {
            const picked = autoPick(autoMs / autoFrames, level, window.devicePixelRatio, refreshHz(lobbyMs));
            store.set('lanrace.quality.auto', picked); // used from the next race
            autoDone = true; // once per page: a stored High is measured again only on the next load
        }
    }
    if (now - fpsSince > 1500) { // lobby, loading or a background tab: not a real measurement
        fpsFrames = 0;
        fpsSince = now;
    } else if (now - fpsSince >= 1000) {
        const fps = (fpsFrames * 1000) / (now - fpsSince);
        window.lanraceFps = fps; // network log telemetry (socket.js)
        const next = adaptStep(res, fps);
        if (next.ratio !== res.ratio) stage.setRenderScale(next.ratio);
        res = next;
        fpsHist.push(fps);
        if (fpsHist.length > 6) fpsHist.shift();
        if (!capWarned && res.noDrop && frameCapped(fpsHist)) { // lowering resolution didn't help: a real cap
            capWarned = true;
            window.showBanner?.('30 FPS CAP — plug in the charger or turn off Chrome Energy Saver');
        }
        if (stats) stats.textContent = `${fps.toFixed(0)} fps · ${scene.getActiveMeshes().length} meshes · ${res.ratio.toFixed(2)}× · ${level}${choice === 'auto' ? ' (auto)' : ''} · ${backend}`;
        fpsFrames = 0;
        fpsSince = now;
    }
}

window.syncForm = () => {
    const me = clientState.gameState?.[clientState.me];
    if (me) predictor?.setForm({ form: me.form ?? null, grid: me.grid ?? null });
};
window.onFormation = (d) => { if (d.phase === 'start') window.showBanner?.('FORMATION LAP', true); };

window.syncTyres = () => {
    const me = clientState.gameState?.[clientState.me];
    if (me) predictor?.setTyres({ compound: me.compound, wearPerM: me.wearPerM, dmgFx: damageEffects(me.dmg) }); // damage: the server's costs
};

window.onQualiClock = (d) => {
    if (predictor) predictor.gripEvo = d.evo; // track evolution, same as the server's
    if (d.qphase === 'running') document.getElementById('quali-break').classList.add('hidden'); // next segment under way
};
// A timed lap: your own banner (improved / drop zone / pole); everyone hears about a new provisional pole
let koPos = null, qbTimer = null;
window.onQualiLap = (d) => {
    const name = driverOf(d.id)?.username || '';
    if (d.id === clientState.me) { const t = lapBanner(d, clientState.qualiClock?.survive ?? 99); if (t) window.showBanner?.(t, true); }
    else if (d.pole) window.showBanner?.(`PROVISIONAL POLE — ${name.toUpperCase()} ${fmtLap(d.time)}`, true);
};
// Between segments: who's through, who's out; after the last one, pole position
window.showQualiBreak = (d) => {
    const box = document.getElementById('quali-break'), list = document.getElementById('qb-list'), foot = document.getElementById('qb-foot');
    document.getElementById('qb-head').textContent = clientState.qualiClock?.format === 'full' ? `Q${d.segment} RESULTS` : 'QUALIFYING RESULTS';
    list.replaceChildren(...d.rows.map((r, i) => {
        const li = document.createElement('li');
        li.className = (r.out ? 'out ' : '') + (r.id === clientState.me ? 'me' : '');
        const name = driverOf(r.id)?.username || r.id;
        li.textContent = `${i + 1}  ${name}  ${r.time === null ? '—' : fmtLap(r.time)}  ${i && r.gap !== null ? '+' + r.gap.toFixed(3) : ''}  ${d.next ? (r.out ? 'KNOCKED OUT' : 'THROUGH') : ''}`;
        if (r.id === clientState.me && r.out) koPos = i + 1;
        return li;
    }));
    const pole = d.rows[0];
    const until = performance.now() + d.breakMs;
    clearInterval(qbTimer);
    const tick = () => { foot.textContent = d.next ? `Q${d.next} starts in 0:${String(Math.max(0, Math.ceil((until - performance.now()) / 1000))).padStart(2, '0')}`
        : pole && pole.time !== null ? `POLE POSITION — ${(driverOf(pole.id)?.username || '').toUpperCase()} ${fmtLap(pole.time)}` : ''; };
    tick();
    if (d.next) qbTimer = setInterval(tick, 250);
    box.classList.remove('hidden');
};

// app.js on leaving the lobby, before game_init: the loading screen with only the circuit's name
window.loadingSoon = (name) => { if (!loading.open) loading.show({ name }); };

window.initGameVisuals = () => {
    bootDone(); // joined mid-session: the session's own loading screen takes over
    netBuf = new SnapshotBuffer();
    // New session: predict from the new grid (reset on our first entry); spectators never get one, so never predict
    predictor?.dispose(); // the last session's physics world
    // The lobby's grid for this track (the same id is the same track, as buildWorld's reuse of the world has it): computed
    // again for the race's copy it froze the loading screen 1.7 s
    const td = clientState.trackData;
    if (td && gridFrom && gridFrom !== td && gridFrom.id === td.id) adoptGrid(td, groundGrid(gridFrom));
    predictor = new Predictor(td);
    predictor.box = clientState.gameState?.[clientState.me]?.box || null; // the pit stop guide drives into it
    window.syncForm(); // the formation lap's grid slot (and phase, for a late joiner)
    predictor.gripEvo = clientState.status === 'QUALIFYING' ? clientState.qualiClock?.evo : undefined;
    clearInterval(qbTimer); document.getElementById('quali-break')?.classList.add('hidden'); koPos = null; hudQClock = null;
    hudBox = null; boxConfirmAt = 0; boxPick = null; hudStopWarnLap = null;
    lastPick = null; hudLastStop = undefined; hudPrevPhase = null; hudGhost = false; $('ghost-tag')?.classList.add('hidden'); clearTimeout(stewardTimer); $('steward-card')?.classList.add('hidden'); bannerUntil = 0; // the first meta seen is the baseline, not a new stop
    clearTimeout(coachTimer); $('coach-line')?.classList.add('hidden'); stewardAtS = contactAtS = -Infinity;
    window.syncTyres();
    sentInputs = []; carPose.clear(); carState.clear(); renderClock.t = presentClock.t = null;
    othersMode = store.get('lanrace.others') === 'smooth' ? 'smooth' : 'present';
    ownBox.reset(); remoteBoxes.clear(); lastDrs = false;
    for (const k in liveSec) delete liveSec[k]; // new session, new timing
    $('fl-card').classList.add('hidden');
    $('race-results').classList.add('hidden'); // next session: last race's classification goes
    const meP = clientState.gameState?.[clientState.me], st = clientState.settings || {};
    loading.show(clientState.trackData, { keys: (id) => Controls.keyName(controls, id), laps: st.maxLaps, night: st.timeOfDay === 'night', quali: clientState.status === 'QUALIFYING', teamId: meP?.teamId, team: teamInfo[meP?.teamId]?.chatColor });
    buildWorld(clientState.trackData);
    getReady(); // the world is drawn at once (under the start lights); the server waits until this browser is really ready
    simStep(false); // resend what's held when a new session starts
};

// the frame's own time (the requestAnimationFrame timestamp, which Babylon drops): cars and camera move by vsync time, not by
// when the callback got to run on a busy machine
engine.runRenderLoop(() => frame(document.timeline?.currentTime ?? performance.now()));

// GPU reset (driver crash, laptop switching graphics): Babylon rebuilds its resources on the restored context or device;
// the level steps down for the page's lifetime, the world is kept
engine.onContextLostObservable.add(() => {
    console.warn('graphics context lost');
    maxLevel = stepDown(level); // later sessions stay at most here (buildWorld re-resolves the level from storage)
    autoDone = true;  // a measurement around a reset would be meaningless
});
engine.onContextRestoredObservable.add(() => {
    if (lastSky) applyLevel(maxLevel, lastSky, scale);
    window.showBanner?.(`GRAPHICS RESET: LOWERED TO ${maxLevel.toUpperCase()}`);
});
// game_init may have arrived while this module (and Babylon) was still loading
if (clientState.trackData) window.initGameVisuals();

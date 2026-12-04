// Pure lobby rules — no sockets, so they can be unit tested.
const TEAMS = require('../public/teams.json');
const { snapAssist } = require('./game/CarPhysics');

const MAX_RACERS = 22; // grid slots per track (src/game/Track.js GRID_SLOTS)

// Control, format (direction overrides, zero-width) and line/paragraph separators out: a name is one plain line
function sanitizeUsername(name) {
    const clean = typeof name === 'string' ? name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, 15) : '';
    return clean || `Player${Math.floor(Math.random() * 1000)}`;
}

// A name nobody else in the lobby has (case aside), and never SYSTEM (the server's own chat name): "Alice 2", "Alice 3"...
function uniqueName(name, players, selfId) {
    const used = new Set(Object.values(players).filter((p) => p.id !== selfId).map((p) => p.username.toLowerCase())).add('system');
    const taken = (n) => used.has(n.toLowerCase());
    for (let k = 2, n = name; ; n = `${name.slice(0, 14 - String(k).length)} ${k++}`) if (!taken(n)) return n;
}

function sanitizeChat(msg) {
    if (typeof msg !== 'string') return null;
    return msg.trim().slice(0, 100) || null;
}

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function sanitizeSettings(current, incoming, trackIds) {
    if (!incoming || typeof incoming !== 'object') return current;
    const next = { ...current };
    if (trackIds.includes(incoming.trackId)) next.trackId = incoming.trackId;
    if (Number.isFinite(incoming.maxLaps)) next.maxLaps = clamp(Math.round(incoming.maxLaps), 1, 100);
    if (typeof incoming.qualifying === 'boolean') { next.qualifying = incoming.qualifying; if (!incoming.qualiFormat) next.qualiFormat = incoming.qualifying ? (current.qualiFormat && current.qualiFormat !== 'off' ? current.qualiFormat : 'full') : 'off'; }
    if (['full', 'short', 'oneshot', 'off'].includes(incoming.qualiFormat)) { next.qualiFormat = incoming.qualiFormat; next.qualifying = incoming.qualiFormat !== 'off'; }
    if (Number.isFinite(incoming.qualiScale)) next.qualiScale = clamp(incoming.qualiScale, 0.02, 1); // test setting: shorter clocks
    if (typeof incoming.collisions === 'boolean') next.collisions = incoming.collisions;
    if (typeof incoming.contactPenalties === 'boolean') next.contactPenalties = incoming.contactPenalties;
    if (typeof incoming.damage === 'boolean') next.damage = incoming.damage;
    if (typeof incoming.ghostStart === 'boolean') next.ghostStart = incoming.ghostStart;
    if (typeof incoming.formationLap === 'boolean') next.formationLap = incoming.formationLap;
    if (incoming.timeOfDay === 'day' || incoming.timeOfDay === 'night') next.timeOfDay = incoming.timeOfDay;
    // Qualifying run: untimed out-laps (1 = the drive from the pits to the line), then timed laps
    if (Number.isFinite(incoming.outLaps)) next.outLaps = clamp(Math.round(incoming.outLaps), 1, 3);
    if (Number.isFinite(incoming.qualiLaps)) next.qualiLaps = clamp(Math.round(incoming.qualiLaps), 1, 10);
    if (typeof incoming.tyreWear === 'boolean') next.tyreWear = incoming.tyreWear;
    if (typeof incoming.aiDrivers === 'boolean') next.aiDrivers = incoming.aiDrivers;
    if (['easy', 'medium', 'hard', 'pro'].includes(incoming.aiLevel)) next.aiLevel = incoming.aiLevel;
    if (Number.isFinite(incoming.aiCount)) next.aiCount = clamp(Math.round(incoming.aiCount), 1, 21); // bots on the grid (22 cars max)
    if (incoming.help !== undefined) next.help = sanitizeHelp(incoming.help, current.help || HELP_DEFAULT);
    return next;
}

const num = (v, min, max) => (Number.isFinite(v) ? clamp(v, min, max) : 0);

function sanitizeInput(input) {
    const i = input && typeof input === 'object' ? input : {};
    if ('throttle' in i || 'brake' in i || 'steer' in i) {
        return { throttle: num(i.throttle, 0, 1), brake: num(i.brake, 0, 1), steer: num(i.steer, -1, 1), drs: i.drs === true };
    }
    // Legacy on/off keys from older clients
    return { throttle: i.up ? 1 : 0, brake: i.down ? 1 : 0, steer: (i.right ? 1 : 0) - (i.left ? 1 : 0), drs: false };
}

// selfId: a player switching team doesn't count against a team they're already in
function canJoinTeam(players, teamId, selfId) {
    const team = TEAMS.find(t => t.id === teamId);
    if (!team) return { ok: false, reason: 'Unknown team' };
    const taken = Object.values(players).filter(p => p.teamId === teamId && p.id !== selfId).length;
    if (taken >= team.maxPlayers) return { ok: false, reason: `${team.name} is full` };
    return { ok: true, team };
}

// Join order decides who races when more than `max` players are ready
function pickRacers(players, max = MAX_RACERS) {
    const eligible = Object.values(players).filter(p => !p.isSpectating);
    return { racers: eligible.slice(0, max), overflow: eligible.slice(max) };
}

// Sequenced input batches from prediction clients: { inputs: [{ seq, steer, throttle, brake, drs }, …] } (newest + 5 resends)
function sanitizeInputs(payload) {
    if (!payload || !Array.isArray(payload.inputs)) return null;
    return payload.inputs.slice(0, 8)
        .filter((i) => i && Number.isInteger(i.seq) && i.seq >= 0)
        .map((i) => ({ seq: i.seq, ...sanitizeInput(i) }));
}

// Each player's own driving help, snapped to the levels (see carphysics.snapAssist).
// Accepts the legacy 'full'/'off' strings or 'steerPct,brakePct'; anything else is full help.
function sanitizeAssist(a) {
    if (a === 'off') return { steer: 0, brake: 0 };
    const parts = typeof a === 'string' ? a.split(',').map(Number) : [];
    if (parts.length === 2 && parts.every(Number.isFinite)) return snapAssist(parts[0] / 100, parts[1] / 100);
    return { steer: 1, brake: 1 }; // safe default: full help
}

// Start / next tyre compound: S, M or H (medium unless valid)
const sanitizeCompound = (c) => (c === 'S' || c === 'M' || c === 'H' ? c : 'M');

// Host setting: every driver chooses their own help, or every car drives with the host's levels
const HELP_DEFAULT = { mode: 'choose', steer: 100, brake: 50 }; // braking help Low: High drove the corners for you
function sanitizeHelp(h, current = HELP_DEFAULT) {
    if (!h || typeof h !== 'object') return current;
    const pct = (v, d) => (Number.isFinite(v) ? v : d);
    const a = snapAssist(pct(h.steer, current.steer) / 100, pct(h.brake, current.brake) / 100);
    const mode = h.mode === 'fixed' || h.mode === 'choose' ? h.mode : current.mode;
    return { mode, steer: a.steer * 100, brake: a.brake * 100 };
}

// What a car drives with: the host's levels when fixed, otherwise the driver's own choice
function effectiveAssist(settings, own) {
    const h = settings?.help;
    return h?.mode === 'fixed' ? snapAssist(h.steer / 100, h.brake / 100) : own;
}

module.exports = { uniqueName, sanitizeHelp, effectiveAssist, sanitizeCompound, TEAMS, MAX_RACERS, sanitizeUsername, sanitizeChat, sanitizeSettings, sanitizeInput, sanitizeInputs, sanitizeAssist, canJoinTeam, pickRacers };

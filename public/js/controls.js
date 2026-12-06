// Personal input settings: key and gamepad bindings (with swapping), steering feel, lift-off. Pure; storage is injected.
export const ACTIONS = [
    ['accelerate', 'Accelerate', 1], ['brake', 'Brake', 1], ['left', 'Steer left', 1], ['right', 'Steer right', 1],
    ['drs', 'DRS', 1], ['box', 'Box this lap', 0], ['tyreS', 'Soft tyres', 0], ['tyreM', 'Medium tyres', 0],
    ['tyreH', 'Hard tyres', 0], ['view', 'Change view', 0], ['behind', 'Look behind', 1], ['tower', 'Timing tower', 0],
    ['line', 'Racing line', 0], ['coach', 'Coach', 0], ['mute', 'Mute', 0], ['finish', 'Finish session', 0],
].map(([id, label, held]) => ({ id, label, held: !!held }));

const K = {
    accelerate: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
    drs: ['Space', null], box: ['KeyB', null], tyreS: ['Digit1', null], tyreM: ['Digit2', null], tyreH: ['Digit3', null],
    view: ['KeyV', null], behind: ['KeyE', null], tower: ['KeyT', null], line: ['KeyR', null], coach: ['KeyC', null],
    mute: ['KeyM', null], finish: ['KeyF', null],
};
const P = Object.fromEntries(ACTIONS.map((a) => [a.id, null]));
Object.assign(P, { accelerate: 7, brake: 6, drs: 3, line: 2 });

export const DEFAULTS = { keys: K, pad: P, steerStick: 'left', feel: 1, deadZone: 0.1, curve: 1, liftOff: 'coast' };

export const RESERVED = ['Escape', 'F3', 'Tab', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'];

const KEY = 'lanrace.controls';
export const RANGES = { feel: [0.6, 1.6], curve: [0.6, 1.6], deadZone: [0.02, 0.3] };
export const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
const clone = (o) => JSON.parse(JSON.stringify(o));
const ids = ACTIONS.map((a) => a.id);

export function load(storage) {
    const s = clone(DEFAULTS);
    let saved;
    try { saved = JSON.parse(storage.getItem(KEY)); } catch { return s; }
    if (!saved || typeof saved !== 'object') return s;
    for (const id of ids) {
        const k = saved.keys?.[id];
        if (Array.isArray(k)) s.keys[id] = [0, 1].map((i) => (typeof k[i] === 'string' && !RESERVED.includes(k[i]) ? k[i] : null));
        const b = saved.pad?.[id];
        if (Number.isInteger(b) || b === null) s.pad[id] = b;
    }
    if (saved.steerStick === 'left' || saved.steerStick === 'right') s.steerStick = saved.steerStick;
    for (const f of ['feel', 'deadZone', 'curve']) if (Number.isFinite(saved[f])) s[f] = clamp(saved[f], RANGES[f]);
    if (saved.liftOff === 'coast' || saved.liftOff === 'light') s.liftOff = saved.liftOff;
    return s;
}

export function save(storage, settings) {
    storage.setItem(KEY, JSON.stringify(settings));
}

// Shared by keys and buttons: put value v into slot (id, slot); a value held elsewhere trades places with it.
function bind(settings, table, id, slot, v) {
    const s = clone(settings);
    const t = s[table], cur = t[id];
    const get = (a, i) => (table === 'keys' ? t[a][i] : t[a]);
    const set = (a, i, x) => { if (table === 'keys') t[a][i] = x; else t[a] = x; };
    let swapped = null;
    if (v !== null) {
        for (const a of ids) for (const i of table === 'keys' ? [0, 1] : [0]) {
            if (get(a, i) === v && !(a === id && i === slot)) {
                set(a, i, table === 'keys' ? cur[slot] : cur);
                swapped = a === id ? null : a;
            }
        }
    }
    set(id, slot, v);
    return { settings: s, swapped, refused: false };
}

export function bindKey(settings, id, slot, code) {
    if (RESERVED.includes(code)) return { settings, swapped: null, refused: true };
    return bind(settings, 'keys', id, slot, code);
}

export function bindPad(settings, id, button) {
    return bind(settings, 'pad', id, 0, button);
}

export function actionOfKey(settings, code) {
    return ids.find((id) => settings.keys[id].includes(code)) ?? null;
}

const CAP = { Space: 'SPACE', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backspace: 'BKSP', Enter: 'ENTER', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Backquote: '`' };
export const PAD_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'VIEW', 'MENU'];
export const keyCap = (code) => (code == null ? '-' : CAP[code] ?? code.replace(/^(Key|Digit|Numpad)/, ''));
// How a prompt names an action: its first key (else the second) and its gamepad button, e.g. 'SPACE / Y'; 'unbound' if neither.
export function keyName(settings, id) {
    const k = settings.keys[id].find((c) => c != null), b = settings.pad[id];
    return [k != null && keyCap(k), b != null && padCap(b)].filter(Boolean).join(' / ') || 'unbound';
}
export const padCap = (b) => (b == null ? '-' : PAD_NAMES[b] ?? `B${b}`);

// What the Controls page lists: one row per action in ACTIONS order, two key slots and one pad slot, as key-cap text.
export function rows(settings) {
    return ACTIONS.map(({ id, label }) => ({ id, label, keys: settings.keys[id].map(keyCap), pad: id === 'left' || id === 'right' ? 'STICK' : padCap(settings.pad[id]) })); // steering comes from the chosen stick, not a button
}

// A key pressed while slot `target` ({ id, kind, slot }) waits for a binding: Esc cancels, Backspace clears (key or pad slot), other keys bind a key slot.
export function captureKey(settings, target, code) {
    if (code === 'Escape') return { cancel: true };
    if (code === 'Backspace') return target.kind === 'pad' ? bindPad(settings, target.id, null) : bindKey(settings, target.id, target.slot, null);
    return target.kind === 'pad' ? null : bindKey(settings, target.id, target.slot, code); // a pad slot only takes a button
}

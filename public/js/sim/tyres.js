// F1-lite tyres: three compounds, grip that fades with wear and falls off a cliff near the end, wear scaled to the race
// (a set lasts `life` of the race distance at typical racing load). Shared by the server and the browser's prediction.
export const COMPOUNDS = { S: { grip: 1.06, life: 0.40 }, M: { grip: 1.00, life: 0.65 }, H: { grip: 0.95, life: 0.90 } };
const FADE = 0.0375, CLIFF_FROM = 0.8, CLIFF = 0.09;
// Mean raw load of a clean racing lap (Task 3 calibration), so typical driving wears at exactly 1 / life
export const LOAD_TYPICAL = 1.14;

export const isCompound = (c) => c === 'S' || c === 'M' || c === 'H';

// Each circuit's Hard, Medium and Soft as Pirelli nominated them for 2026, from its five dry compounds C1 (hardest) to C5
// (softest; the C6 left the range). Pirelli picks harder compounds for harsher tracks so that the three roles behave alike
// everywhere: the roles keep their grip and life (COMPOUNDS) and the C number names them. Not on the 2026 calendar:
// sakhir (cancelled; its 2025 trio), imola (2025's C4 to C6 without the C6: the softest three), buddh (no race since
// 2013, before the C names: the middle three, our call)
export const CIRCUIT_TYRES = {
    monza: [3, 4, 5], spa: [2, 3, 4], silverstone: [1, 2, 3], suzuka: [1, 2, 3], interlagos: [3, 4, 5], cota: [2, 3, 4],
    zandvoort: [2, 3, 4], spielberg: [3, 4, 5], montreal: [3, 4, 5], hungaroring: [3, 4, 5], monaco: [3, 4, 5],
    sakhir: [1, 2, 3], imola: [3, 4, 5], buddh: [2, 3, 4],
};
const ROLE = { H: 0, M: 1, S: 2 }, NAME = { S: 'SOFT', M: 'MEDIUM', H: 'HARD' };
export const cOf = (compound, trackId) => (CIRCUIT_TYRES[trackId] && compound in ROLE ? `C${CIRCUIT_TYRES[trackId][ROLE[compound]]}` : '');
export const tyreName = (compound, trackId) => [NAME[compound] || compound, cOf(compound, trackId)].filter(Boolean).join(' ');

export function gripOf(compound, wear) {
    const w = Math.max(0, Math.min(1, wear || 0));
    const cliff = w > CLIFF_FROM ? CLIFF * ((w - CLIFF_FROM) / (1 - CLIFF_FROM)) ** 2 : 0;
    return COMPOUNDS[compound].grip * (1 - FADE * Math.min(w, CLIFF_FROM) - cliff);
}

export const wearPerM = (compound, lapM, laps) => 1 / (COMPOUNDS[compound].life * lapM * laps);

// latUse: share of the cornering grip in use (0-1); brake: brake input (0-1); slip: slide angle (rad)
export const wearLoad = (latUse, brake, slip) => (1 + 0.6 * latUse * latUse + 0.4 * brake + 0.8 * Math.min(1, slip / 0.21)) / LOAD_TYPICAL;

// The two-compound rule (Game.finishCar adds 22 s at the flag otherwise): races of MIN_STOP_LAPS or more with tyre wear on.
// Shorter races are sprints with no mandatory stop (3-lap races called the whole field into the pits on the last lap).
export const MIN_STOP_LAPS = 5;
export const stopRule = (maxLaps, tyreWear) => tyreWear !== false && maxLaps >= MIN_STOP_LAPS;

export const nextHarder = (c) => (c === 'S' ? 'M' : c === 'M' ? 'H' : 'M');

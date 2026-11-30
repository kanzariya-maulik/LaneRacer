// Daylight as LibreCorsa lights its circuits (src/lib/render/golden-hour-environment.ts, reused with the LibreCorsa team's
// permission): every value follows the sun's elevation and the cloud cover, read from curves through measured keys.
// The sun's colour and strength, a faint sky / ground fill (the sky's environment light does the real work), the
// environment's strength, the exposure, the haze and a light display grade.
// Units: LibreCorsa's lights are three.js's, whose Lambert term divides by pi; Babylon's PBR doesn't, so the direct
// lights are divided by pi here. Its fog is exponential-squared per metre; the scene is in world units (scale per metre).
import { Color3 } from '@babylonjs/core/Maths/math.color.js';

const hex = (c) => Color3.FromHexString(`#${c.toString(16).padStart(6, '0')}`);
// [sun elevation in degrees, value]
const SUN_COLOR = [[-18, 0x7692c8], [-6, 0x8088b2], [-2, 0xff6a2a], [4, 0xffa262], [14, 0xffebd6], [35, 0xfff4e8], [70, 0xfff8f2]];
const SUN_INTENSITY = [[-18, 0.72], [-6, 0.35], [-3, 0.18], [1, 0.8], [6, 3.0], [14, 5.0], [35, 5.8], [70, 6.2]];
const FILL_INTENSITY = [[-18, 0.22], [-8, 0.2], [-3, 0.15], [4, 0.1], [14, 0.13], [40, 0.17], [70, 0.19]];
const FOG_COLOR = [[-18, 0x0b1224], [-8, 0x1a2138], [-3, 0x5e5468], [4, 0xd49c7c], [14, 0xe8c6a0], [35, 0xd8dade], [70, 0xc8d4e2]];
const ENV_INTENSITY = [[-18, 0.36], [-8, 0.36], [-3, 0.42], [4, 0.7], [14, 1], [70, 1.1]];
const EXPOSURE = [[-18, 1.85], [-8, 1.72], [-3, 1.55], [4, 1.32], [14, 1.15], [35, 1.08], [70, 1.05]];
const FILL_SKY = 0xc4d8ee, FILL_GROUND = 0x6b6a3a, OVERCAST_SUN = 0xe6e8ea, OVERCAST_FOG = 0xb2b6ba, OVERCAST_FILL_SKY = 0xc6cad0;
const FOG_DENSITY_M = 0.00035;
// no saturation boost: AgX (LibreCorsa's tone mapper) desaturates bright colours and their +18 % makes up for it; the
// Khronos neutral mapper here keeps hues, so the same boost made the grass neon
const GRADE_CONTRAST = 0.08, GRADE_SATURATION = 0;
// LibreCorsa's turbidity; Rayleigh 3 not 1.8: Babylon's Preetham sky emitted as raw HDR (tone mapped with the frame) read
// grey at 1.8, where three.js's tone maps itself bluer
const SKY_TURBIDITY = 2.8, SKY_RAYLEIGH = 3;

// Smoothstep between the keys either side of x, held flat past the ends
export function curve(keys, x) {
    if (x <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
        if (x <= keys[i][0]) {
            const [x0, a] = keys[i - 1], [x1, b] = keys[i], t = (x - x0) / (x1 - x0), s = t * t * (3 - 2 * t);
            return a + (b - a) * s;
        }
    }
    return keys[keys.length - 1][1];
}
function colorCurve(keys, x) {
    if (x <= keys[0][0]) return hex(keys[0][1]);
    for (let i = 1; i < keys.length; i++) {
        if (x <= keys[i][0]) {
            const [x0, a] = keys[i - 1], [x1, b] = keys[i], t = (x - x0) / (x1 - x0);
            return Color3.Lerp(hex(a), hex(b), t * t * (3 - 2 * t));
        }
    }
    return hex(keys[keys.length - 1][1]);
}

// The light for a sun `elevation` degrees up and `cloud` cover (0..1). sc: world units a metre (fog density)
// A circuit raced under lights, as LibreCorsa's VENUE_NIGHT_LOOK (src/lib/render/venue-night-lighting.ts): one near-white
// key high overhead (the masts all round, as one light), a faint sky fill, the night sky's environment, and the floodlit
// corridor's even light (venue-night-lighting.ts adds it as irradiance along the road: masts on both sides) for the
// circuit's ground; away from it, moonlight. Intensities in three.js units (divided by pi where they're used)
export const FLOODLIT = { keyColor: 0xf3f1ff, keyIntensity: 2.65, keyElevationDeg: 62, fillIntensity: 0.14, environmentIntensity: 0.36, exposure: 1.28, fogColor: 0x0b1020, corridor: [0.55, 0.58, 0.66] };
export const floodHex = hex;

export function daylight(elevation, cloud = 0, sc = 1) {
    const cl = Math.min(1, Math.max(0, cloud)), overcast = Math.pow(cl, 1.5);
    return {
        sunColor: Color3.Lerp(colorCurve(SUN_COLOR, elevation), hex(OVERCAST_SUN), cl),
        sunIntensity: (curve(SUN_INTENSITY, elevation) * (1 - 0.88 * overcast)) / Math.PI,
        fillSky: Color3.Lerp(hex(FILL_SKY), hex(OVERCAST_FILL_SKY), cl),
        fillGround: hex(FILL_GROUND),
        fillIntensity: (curve(FILL_INTENSITY, elevation) * (1 + 1.1 * cl)) / Math.PI,
        environmentIntensity: curve(ENV_INTENSITY, elevation),
        exposure: curve(EXPOSURE, elevation) * (1 + 0.3 * cl),
        fogColor: Color3.Lerp(colorCurve(FOG_COLOR, elevation), hex(OVERCAST_FOG), cl),
        fogDensity: FOG_DENSITY_M / sc,
        contrast: 1 + GRADE_CONTRAST,
        saturation: GRADE_SATURATION * 100, // colour curves' global saturation (-100..100)
        turbidity: SKY_TURBIDITY + 2.5 * cl, // (+6 under heavy cloud tinted Babylon's Preetham sky pink: Spa read as a sunset)
        rayleigh: SKY_RAYLEIGH * (1 - 0.5 * cl),
    };
}

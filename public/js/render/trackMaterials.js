// Photo materials for the track (CC0 textures, public/textures/manifest.json; scripts/fetch-textures.js): the asphalt, the
// ground splat (what each 0.5 m cell of the surface grid is: grass, gravel, run-off asphalt, paint...), kerbs and lines,
// as Babylon node materials (nodes.js). Everything is mapped in world space (metres), so the road, the run-off and the
// pit lane continue one texture.
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture.js';
import { Constants } from '@babylonjs/core/Engines/constants.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Graph } from './nodes.js';
import { LEVELS } from '../quality.js';
import { RUBBER, SKID } from '../rubber.js';

const manifest = await (await fetch('/textures/manifest.json')).json();
const caches = new Map();
export const sizeOf = (name) => manifest[name]?.sizeM?.[0] || 2;

// Every texture at the level's resolution (the largest the manifest has up to it); returned at once, each fills in when
// its image arrives (a session never waits on them). Cached per scene and resolution: a new world reuses them, unless the
// last world's teardown disposed them (world.js disposes its materials' textures): a disposed texture never becomes ready,
// so a world built on one waited at "Preparing the cars" for ever (a lobby prebuild of one track, then a race on another)
const alive = (out) => Object.values(out).every((m) => ['diff', 'nor', 'rough', 'alpha'].every((k) => !m[k] || m[k].getInternalTexture()));
export function loadTrackTextures(scene, level) {
    const L = LEVELS[level] || LEVELS.medium, key = `${scene.uid}|${L.texRes}`;
    if (!caches.has(key) || !alive(caches.get(key))) {
        const out = {};
        for (const [name, m] of Object.entries(manifest)) {
            const res = m.res.filter((r) => r <= L.texRes).at(-1) || m.res[0];
            out[name] = { sizeM: m.sizeM, avg: new Color3(0.5, 0.5, 0.5), uniforms: [] }; // avg: the photo's mean colour (linear)
            for (const [map, file] of Object.entries(m.maps)) {
                const t = new Texture(`/textures/${file.replace('{res}', res)}`, scene, { noMipmap: false, invertY: false, gammaSpace: map === 'diff' });
                t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
                if (map === 'diff') t.onLoadObservable.addOnce(() => meanColor(t).then((c) => { out[name].avg.copyFrom(c); for (const u of out[name].uniforms) u.value = c; }));
                out[name][map] = t;
            }
        }
        caches.set(key, out);
    }
    const out = caches.get(key);
    for (const n in out) for (const m of ['diff', 'nor', 'rough', 'alpha']) if (out[n][m]) out[n][m].anisotropicFilteringLevel = L.anisotropy;
    return out;
}

// Mean colour of a loaded texture (linear): the shaders scale each photo to the colour a surface really has
async function meanColor(tex) {
    const N = 32, src = await tex.readPixels(0, 0, null, true, false, 0, 0, tex.getSize().width, tex.getSize().height);
    if (!src) return new Color3(0.5, 0.5, 0.5); // no read-back (a headless engine): neutral
    const { width, height } = tex.getSize(), sum = [0, 0, 0], lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    let n = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const i = (Math.floor((y / N) * height) * width + Math.floor((x / N) * width)) * 4;
        for (let k = 0; k < 3; k++) sum[k] += lin(src[i + k]);
        n++;
    }
    return new Color3(...sum.map((v) => Math.max(1e-3, v / n)));
}

// A photo sampled twice (the second turned 37° and scaled 0.71) and blended by slow noise: no repeat shows down a long
// straight; plus ±6 % brightness over tens of metres. Returns { color, flat (mean 1), rough, nor } at metres p
function antiTiled(g, T, p) {
    const s = 1 / T.sizeM[0], r = (37 * Math.PI) / 180, q = p.mul(s * 0.71);
    const a = p.mul(s), b = g.vec2(q.x.mul(Math.cos(r)).sub(q.y.mul(Math.sin(r))), q.x.mul(Math.sin(r)).add(q.y.mul(Math.cos(r)))).add(0.37);
    const t = (g._tiling ||= { w: g.smoothstep(-0.35, 0.35, g.noise(p, 0.045)), macro: g.noise(p, 0.013).mul(0.06).add(1) }); // once per material
    // the photo (sRGB) to linear colour, as its mean (avg) is: read raw, every surface came out at about twice its albedo
    const pick = (map, part) => { const o = { linear: map === 'diff' }; return g.mix(g.texture(T[map], a, o)[part], g.texture(T[map], b, o)[part], t.w); };
    const avg = g.uniform('avg', T.avg.clone());
    T.uniforms.push(avg.block);
    const color = pick('diff', 'rgb').mul(t.macro);
    return { color, flat: color.div(avg), rough: pick('rough', 'r'), nor: pick('nor', 'rgb') };
}

// The circuit's asphalt (build.asphalt.tone: 0 fresh and black, 1 old and grey: 4.5 % to 13 % reflectance, a faint blue
// grey) at metres p; the photo gives the grain
const ASPHALT_ALBEDO = [0.045, 0.13];
function asphaltAt(g, tex, build, p, name = 'asphalt') {
    const A = antiTiled(g, tex[name], p), tone = build?.asphalt?.tone ?? 0.5, al = ASPHALT_ALBEDO[0] + (ASPHALT_ALBEDO[1] - ASPHALT_ALBEDO[0]) * tone;
    const lum = A.flat.dot([0.3, 0.59, 0.11]);
    // LibreCorsa's dry asphalt (asphalt-sheen.ts): roughness DRY 0.86, the scan's map only modulating it (x mix(1, map, 0.35));
    // the raw map is near a mirror and glared with the sky's blue
    const grain = A.rough.mul(0.35).add(0.65);
    return { ...A, color: g.const([al * 0.97, al, al * 1.04]).mul(lum), grain, rough: grain.mul(DRY_ROUGHNESS) };
}
const DRY_ROUGHNESS = 0.86, RUBBER_ROUGHNESS = 0.6, GROUND_ROUGHNESS = 0.8; // (scan-materials.ts: named ground at least 0.8)

// Road, apron and pit lane. Patches (build.asphalt.patchesM, lap metres) are fresher: darker and a touch smoother; the
// uv2 attribute (trackMesh.js `track`: lap metres, lateral metres per vertex) says where.
// rubber (rubber.js, the road only): { profile: lap-metre texture of [line offset m, weight], lapM, level: 0..1,
// skids: SkidLayer texture, layer: the SkidLayer (its folding) }. The returned material's .rubberLevel sets the level
export function asphaltMaterial(scene, tex, build, sc, { pit = false, rubber = null } = {}) {
    const g = new Graph(pit ? 'pit lane' : 'asphalt', scene), p = g.metres(sc), A = asphaltAt(g, tex, build, p, pit ? 'asphalt_pit' : 'asphalt');
    let color = A.color, rough = A.rough, level = null; // (A.grain: the scan's roughness factor)
    const track = g.attribute('uv2', 'v2'), lap = track.x, lat = track.y;
    if (rubber) { // the racing line rubbered in (Gaussian about its core) and skid marks, together never past the skid cap
        const L = rubber.layer;
        level = g.uniform('rubberLevel', rubber.level);
        const prof = g.texture(rubber.profile, g.vec2(lap.div(rubber.lapM), 0.5)); // r: the line's offset (m), g: its weight
        const off = lat.sub(prof.r).abs().sub(RUBBER.coreM).max(0);
        const gauss = off.mul(off).div(-2 * RUBBER.sigmaM * RUBBER.sigmaM).exp().mul(prof.rgb.y).mul(level);
        const col = lap.div(L.colM).floor(), su = col.mul(L.colW).add(lat.add(SKID.latM).div(SKID.texLat)).div(L.width), sv = lap.sub(col.mul(L.colM)).div(L.colM);
        const skid = g.texture(rubber.skids, g.vec2(su, sv)).r.mul(SKID.cap);
        color = color.mul(g.const(1).sub(gauss.mul(RUBBER.maxDark).add(skid).min(RUBBER.totalDark)));
        rough = g.mix(g.const(DRY_ROUGHNESS), g.const(RUBBER_ROUGHNESS), gauss.add(skid).min(1)).mul(A.grain); // laid rubber: 0.86 to 0.6, as LibreCorsa's
    }
    if (!pit) for (const q of (build?.asphalt?.patchesM || []).slice(0, 8)) {
        const edge = g.noise(p, 0.6).mul(1.5); // ragged ends
        const inside = g.step(q.fromM, lap.add(edge)).mul(g.step(lap.add(edge), q.toM));
        const P = antiTiled(g, tex.asphalt_patch, p);
        color = g.mix(color, color.mul(P.flat.dot([0.3, 0.59, 0.11])).mul(0.72), inside);
        rough = g.mix(rough, P.rough.mul(0.35).add(0.65).mul(DRY_ROUGHNESS), inside);
    }
    const m = g.pbr({ color, roughness: rough, normal: A.nor, uv: p.mul(1 / tex[pit ? 'asphalt_pit' : 'asphalt'].sizeM[0]) });
    if (level) Object.defineProperty(m, 'rubberLevel', { set: (v) => { level.block.value = v; } });
    return m;
}

// The ground (sim/ground.js: the verges and the land beyond are one grid): per fragment the surface kind from the grid
// (0.5 m cells). grid: { x0, y0, w, h, cell, data } (world units; data: surface.js KINDS indices) or null beyond the
// barriers; base: what grass-coded cells show ('grass', 'sand' or 'concrete'); target: their colour (null: the photo's
// own); dim multiplies everything (night); stripeDir: the mowing direction (radians in x-z)
export function groundMaterial(scene, tex, build, sc, grid, { base = 'grass', target = null, dim = 1, stripeDir = 0 } = {}) {
    const g = new Graph('ground', scene), p = g.metres(sc), G = antiTiled(g, tex[base] || tex.grass, p);
    // mown stripes, 5 m, ±4 % (green ground only)
    const along = p.x.mul(Math.cos(stripeDir)).add(p.y.mul(Math.sin(stripeDir)));
    const mown = base === 'grass' ? g.step(0, along.mul(Math.PI / 5).sin()).sub(0.5).mul(0.08).add(1) : g.const(1);
    const grassC = (target ? G.flat.mul(g.const(Color3.FromHexString(target).toLinearSpace().asArray())) : G.color).mul(mown);
    const uvNor = p.mul(1 / (tex[base] || tex.grass).sizeM[0]);
    if (!grid) return g.pbr({ color: grassC.mul(dim), roughness: G.rough.max(GROUND_ROUGHNESS), normal: G.nor, uv: uvNor });

    const kindTex = new RawTexture(grid.data, grid.w, grid.h, Constants.TEXTUREFORMAT_R, scene, false, false, Texture.NEAREST_SAMPLINGMODE, Constants.TEXTURETYPE_UNSIGNED_BYTE);
    kindTex.wrapU = kindTex.wrapV = Texture.CLAMP_ADDRESSMODE;
    // the four cells around a wobbled point (0.6 m slow, 0.15 m ragged), weighted bilinearly: each kind's share is a smooth
    // field whose half-way line runs between the cell centres, so edges follow curves instead of the 0.5 m steps
    const wob = g.vec2(g.noise(p, 0.35), g.noise(p.add(31.7), 0.35)).mul(0.6).add(g.vec2(g.noise(p, 2.5), g.noise(p.add(7.3), 2.5)).mul(0.15));
    const q = p.add(wob).sub(g.const([grid.x0 / sc, grid.y0 / sc])).div(grid.cell / sc).sub(0.5), i0 = q.floor(), f = q.fract();
    const K = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]) => {
        const t = i0.add(g.const([dx + 0.5, dy + 0.5])).div(g.const([grid.w, grid.h]));
        const inside = g.step(0, t.x).mul(g.step(t.x, 1)).mul(g.step(0, t.y)).mul(g.step(t.y, 1));
        return g.texture(kindTex, t).r.mul(255).mul(inside); // outside the grid: 0, grass
    });
    const one = g.const(1), W = [one.sub(f.x).mul(one.sub(f.y)), f.x.mul(one.sub(f.y)), one.sub(f.x).mul(f.y), f.x.mul(f.y)];
    const share = (lo, hi) => K.map((k, i) => W[i].mul(g.step(lo - 0.5, k)).mul(g.step(k, hi + 0.5))).reduce((a, b) => a.add(b));
    const cube = (v) => v.mul(v).mul(v);
    // kinds in groups that look alike (paint: asphalt here, the paint itself is drawn crisp over it), only those the
    // circuit has; sharpened and normalised: about half a metre of blend
    const has = new Set((build?.surfaces || []).map((x) => x.kind)), layers = [{ w: share(0, 0), color: grassC, rough: G.rough.max(GROUND_ROUGHNESS), nor: G.nor }];
    if (['road', 'kerb', 'asphalt', 'paint'].some((k) => has.has(k))) layers.push({ w: share(1, 4), ...asphaltAt(g, tex, build, p) });
    if (has.has('gravel')) layers.push({ w: share(6, 6), ...gravelAt(g, tex, p) });
    if (has.has('astroturf')) layers.push({ w: share(5, 5), color: g.const([0.16, 0.42, 0.13]).mul(g.noise(p, 9).mul(0.1).add(0.9)).mul(g.step(0, along.mul(Math.PI / 1.8).sin()).sub(0.5).mul(0.06).add(1)), rough: g.const(0.85), nor: g.const([0.5, 0.5, 1]) });
    for (const l of layers) l.w = cube(l.w);
    const total = layers.reduce((a, l) => a.add(l.w), g.const(0)).max(1e-4), sum = (k) => layers.map((l) => l[k].mul(l.w)).reduce((a, b) => a.add(b)).div(total);
    return g.pbr({ color: sum('color').mul(dim), roughness: sum('rough'), normal: sum('nor'), uv: uvNor });
}

// Gravel trap: the scan's grain at a trap's pale beige (crushed river gravel, ~25 % reflectance; LibreCorsa tones the same
// Poly Haven scan this way in scripts/tracks/rwanda-official/prep_scans.py; the raw scan is grey)
const GRAVEL_ALBEDO = [0.3, 0.25, 0.18];
function gravelAt(g, tex, p) {
    const A = antiTiled(g, tex.gravel, p);
    return { ...A, color: g.const(GRAVEL_ALBEDO).mul(A.flat.dot([0.3, 0.59, 0.11])), rough: A.rough.max(GROUND_ROUGHNESS) };
}

// Kerbs: the stripe colours (a 1 x n texture repeating along v, metres) over the kerb paint photo's grain and wear
export function kerbMaterial(scene, tex, stripes, sc) {
    const g = new Graph('kerb', scene), p = g.metres(sc), K = antiTiled(g, tex.kerb_paint, p), lum = K.flat.dot([0.3, 0.59, 0.11]);
    const uv = g.attribute('uv', 'v2'), color = g.texture(stripes.texture, uv.mul(g.const([1, 1 / stripes.count])), { linear: true }).rgb.mul(lum.clamp(0.75, 1.1)).mul(0.85);
    return g.pbr({ color, roughness: K.rough.max(GROUND_ROUGHNESS), normal: K.nor, uv: p.mul(1 / tex.kerb_paint.sizeM[0]) });
}

// White lines and painted run-off: paint over the asphalt's grain, a little worn
export function paintMaterial(scene, tex, sc, color = '#e6e6e0', worn = 0.35) {
    const g = new Graph('paint', scene), p = g.metres(sc), A = antiTiled(g, tex.asphalt, p);
    const wear = g.smoothstep(0.25, 0.65, g.noise(p, 3.1).mul(0.5).add(0.5)).mul(worn);
    const c = g.const(Color3.FromHexString(color).toLinearSpace().asArray()).mul(A.flat.dot([0.3, 0.59, 0.11]).clamp(0.85, 1.1));
    return g.pbr({ color: g.mix(c, A.color, wear), roughness: g.mix(g.const(GROUND_ROUGHNESS), A.rough, wear) });
}

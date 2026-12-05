// Each driver's livery sheets from the owner's 22 sources (cars/*.glb) and build26.mjs's atlas.json:
//   public/models/liveries26/<team>-<number>_{own,near,far}.webp      colour: own 8192 x 4096 (lossless: the source's
//   public/models/liveries26/<team>-<number>_mr_{own,near,far}.webp   pixels, 1:1), near 2896 x 1448, far 1448 x 724;
// metal / roughness at half those sizes. Every block of source pixels is copied whole-pixel to where atlas.json put
// it (no resampling on the own sheet); the gaps between blocks are filled from their edges so no mip level shows a
// seam. docs/superpowers/specs/2026-12-05-2026-grid-own-models-design.md
//   node scripts/cars/liveries26.mjs [key ...]      (keys like mclaren-1; default all)
//   node scripts/cars/liveries26.mjs --verify [key]   re-reads the written own sheet: every block equals the source
//   node scripts/cars/liveries26.mjs --thumbs        the thumbnails alone, from the written sheets
// Also each team's 320 x 120 lobby thumbnail (public/liveries/<team>-thumb.png): its seat-1 car's body panel (its colours).
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const SRC_DIR = path.join(ROOT, 'cars'), OUT = path.join(ROOT, 'public/models/liveries26');
const ATLAS = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/build/cars26/atlas.json'), 'utf8'));
const [W, H] = ATLAS.size, FILL_PX = 16; // gaps filled this far out from the blocks, the rest with the sheet's mean
export const SIZES = { own: [W, H], near: [2896, 1448], far: [1448, 724] }; // near / far: the texel counts of 2048^2 / 1024^2
const TEAM_IDS = { 'aston-martin': 'astonmartin', 'racing-bulls': 'racingbulls' };
sharp.cache(false);

// The glTF JSON and binary chunk of a GLB
function readGlb(file) {
    const b = fs.readFileSync(file), n = b.readUInt32LE(12);
    return { json: JSON.parse(b.subarray(20, 20 + n).toString('utf8')), bin: b.subarray(20 + n + 8) };
}
export function sources() {
    const out = new Map();
    for (const f of fs.readdirSync(SRC_DIR).filter((f) => f.endsWith('.glb')).sort()) {
        const d = readGlb(path.join(SRC_DIR, f)).json.scenes[0].extras.design;
        out.set(`${TEAM_IDS[d.team] || d.team}-${d.number}`, path.join(SRC_DIR, f));
    }
    return out;
}
// A panel's colour and metal/rough images (RGBA raw) from a source, by material index
async function panelImages(glb, material) {
    const m = glb.json.materials[material].pbrMetallicRoughness, view = (tex) => {
        const v = glb.json.bufferViews[glb.json.images[glb.json.textures[tex.index].source].bufferView];
        return glb.bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength);
    };
    const raw = async (tex) => sharp(view(tex)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { colour: await raw(m.baseColorTexture), mr: await raw(m.metallicRoughnessTexture) };
}

// The sheet as raw RGBA: every block copied 1:1 (its source rectangle may reach past the panel's edge by the margin:
// those texels repeat the edge), then the gaps filled
export async function composeSheet(file, which) {
    const glb = readGlb(file), panels = new Map();
    for (const m of new Set(ATLAS.islands.map((i) => i.material))) panels.set(m, (await panelImages(glb, m))[which]);
    const sheet = Buffer.alloc(W * H * 4), covered = new Uint8Array(W * H);
    for (const b of ATLAS.islands) {
        const { data, info } = panels.get(b.material), [sx, sy, w, h] = b.srcRect, [dx, dy] = b.dstXY;
        for (let y = 0; y < h; y++) {
            const yy = Math.min(info.height - 1, Math.max(0, sy + y));
            for (let x = 0; x < w; x++) {
                const xx = Math.min(info.width - 1, Math.max(0, sx + x)), s = (yy * info.width + xx) * 4, d = ((dy + y) * W + dx + x) * 4;
                sheet[d] = data[s]; sheet[d + 1] = data[s + 1]; sheet[d + 2] = data[s + 2]; sheet[d + 3] = 255;
                covered[(dy + y) * W + dx + x] = 1;
            }
        }
    }
    fillGaps(sheet, covered);
    return sheet;
}
// Gaps: grown out from the covered texels FILL_PX times (each new texel the mean of its covered neighbours), the rest
// the mean colour of the sheet
function fillGaps(px, covered) {
    let frontier = covered;
    for (let pass = 0; pass < FILL_PX; pass++) {
        const next = frontier.slice();
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const i = y * W + x;
            if (frontier[i]) continue;
            let r = 0, g = 0, b = 0, n = 0;
            for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const X = x + ox, Y = y + oy;
                if (X < 0 || Y < 0 || X >= W || Y >= H || !frontier[Y * W + X]) continue;
                const j = (Y * W + X) * 4; r += px[j]; g += px[j + 1]; b += px[j + 2]; n++;
            }
            if (n) { const d = i * 4; px[d] = r / n; px[d + 1] = g / n; px[d + 2] = b / n; px[d + 3] = 255; next[i] = 1; }
        }
        frontier = next;
    }
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < W * H; i++) if (covered[i]) { r += px[i * 4]; g += px[i * 4 + 1]; b += px[i * 4 + 2]; n++; }
    for (let i = 0; i < W * H; i++) if (!frontier[i]) { px[i * 4] = r / n; px[i * 4 + 1] = g / n; px[i * 4 + 2] = b / n; px[i * 4 + 3] = 255; }
}

async function write(key, file) {
    fs.mkdirSync(OUT, { recursive: true });
    for (const which of ['colour', 'mr']) {
        const sheet = sharp(await composeSheet(file, which), { raw: { width: W, height: H, channels: 4 } }).removeAlpha();
        const raw = await sheet.raw().toBuffer();
        for (const [level, [w, h]] of Object.entries(SIZES)) {
            const [ow, oh] = which === 'mr' ? [w / 2, h / 2] : [w, h];
            const img = sharp(raw, { raw: { width: W, height: H, channels: 3 } });
            const sized = ow === W ? img : img.resize(ow, oh, { kernel: 'lanczos3' });
            const name = `${key}${which === 'mr' ? '_mr' : ''}_${level}.webp`;
            await (which === 'colour' && level === 'own' ? sized.webp({ lossless: true, effort: 6 }) : sized.webp({ quality: 92, effort: 6 })).toFile(path.join(OUT, name));
        }
    }
    console.log(`[liveries26] ${key}`);
}

async function thumbnail(team, key) {
    const b = ATLAS.islands.filter((i) => i.panel === 'body').sort((p, q) => q.srcRect[2] * q.srcRect[3] - p.srcRect[2] * p.srcRect[3])[0];
    await sharp(path.join(OUT, `${key}_own.webp`)).extract({ left: b.dstXY[0], top: b.dstXY[1], width: b.srcRect[2], height: b.srcRect[3] })
        .resize(320, 120, { fit: 'cover' }).png().toFile(path.join(ROOT, 'public/liveries', `${team}-thumb.png`));
}

// The written own sheet (lossless) holds every block's source pixels exactly
async function verify(key, file) {
    const { data } = await sharp(path.join(OUT, `${key}_own.webp`)).raw().toBuffer({ resolveWithObject: true });
    const glb = readGlb(file);
    let blocks = 0;
    for (const m of new Set(ATLAS.islands.map((i) => i.material))) {
        const { data: src, info } = (await panelImages(glb, m)).colour;
        for (const b of ATLAS.islands.filter((i) => i.material === m)) {
            const [sx, sy, w, h] = b.srcRect, [dx, dy] = b.dstXY;
            for (let y = Math.max(0, -sy); y < h && sy + y < info.height; y++) for (let x = Math.max(0, -sx); x < w && sx + x < info.width; x++) {
                const s = ((sy + y) * info.width + sx + x) * 4, d = ((dy + y) * W + dx + x) * 3;
                if (src[s] !== data[d] || src[s + 1] !== data[d + 1] || src[s + 2] !== data[d + 2]) throw new Error(`${key}: panel ${m} block at ${b.dstXY} differs at (${x}, ${y})`);
            }
            blocks++;
        }
    }
    console.log(`[liveries26] ${key}: ${blocks} blocks equal the source, pixel for pixel`);
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
    const all = sources(), args = process.argv.slice(2), check = args[0] === '--verify', thumbs = args[0] === '--thumbs', keys = args.filter((a) => !a.startsWith('--'));
    if (!thumbs) for (const key of keys.length ? keys : [...all.keys()]) {
        if (!all.has(key)) throw new Error(`no source for ${key}`);
        await (check ? verify(key, all.get(key)) : write(key, all.get(key)));
    }
    if (!check) for (const t of JSON.parse(fs.readFileSync(path.join(ROOT, 'public/teams.json'), 'utf8'))) {
        const key = `${t.id}-${t.drivers[0].number}`;
        if (fs.existsSync(path.join(OUT, `${key}_own.webp`))) await thumbnail(t.id, key);
    }
}

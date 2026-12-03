// node scripts/import-librecorsa.js <id>: a circuit's centreline, widths, heights and walls from LibreCorsa's track data
// (data/tracks/source/<id>.librecorsa.json, LibreCorsa's public/tracks/<id>/track_data.json: the circuit sampled every
// 5 m off its Assetto Corsa model). Monaco: "Monaco" by Mitja Bonca (https://www.overtake.gg/downloads/monaco.3340/),
// used with permission, as LibreCorsa (https://github.com/librecorsa/librecorsa) ported it.
//   Frame: LibreCorsa's (x, height, z) in metres, three.js style (north is -z), fitted onto the track as it was (rotation and
//     shift, iterative closest point) so the pit lane, garages and everything else drawn in our frame stay where they are.
//   Writes data/tracks/<id>.json (path, edges, z, tunnels), the lap metres in circuits.json (start line, sectors, DRS)
//   and the hand file (kerbs, barrier kinds, patches, markings) moved onto the new centreline, and
//   data/tracks/source/<id>.librecorsa.walls.json: the model's two wall lines, which import-build.js then reads as it
//   reads OSM barriers. Run node scripts/import-build.js <id> after it.
const fs = require('fs');
const path = require('path');

const DATA = path.join(__dirname, '..', 'data', 'tracks');
const ICP_ITERATIONS = 50;
const MAX_GAP_MEDIAN_M = 3;   // the fitted centrelines' median gap: more is a failed fit
const MAX_MOVE_GAP_M = 25;    // a lap metre moved farther than this (the old outline's worst stretch was 18 m off) is on another leg

const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const mean = (A) => [A.reduce((s, p) => s + p[0], 0) / A.length, A.reduce((s, p) => s + p[1], 0) / A.length];
const lapCum = (A) => { const c = [0]; for (let i = 0; i < A.length; i++) c.push(c[i] + dist(A[i], A[(i + 1) % A.length])); return c; };

// Nearest point on a closed polyline: { m (metres from point 0), d (distance) }
function project(A, cum, q) {
    let best = { m: 0, d: Infinity };
    for (let i = 0; i < A.length; i++) {
        const a = A[i], b = A[(i + 1) % A.length], ex = b[0] - a[0], ey = b[1] - a[1];
        const u = Math.max(0, Math.min(1, ((q[0] - a[0]) * ex + (q[1] - a[1]) * ey) / (ex * ex + ey * ey || 1)));
        const d = Math.hypot(q[0] - a[0] - u * ex, q[1] - a[1] - u * ey);
        if (d < best.d) best = { m: cum[i] + u * (cum[i + 1] - cum[i]), d };
    }
    return best;
}
function pointAt(A, cum, m) {
    const total = cum[A.length], s = ((m % total) + total) % total;
    let i = 0; while (cum[i + 1] < s) i++;
    const f = (s - cum[i]) / (cum[i + 1] - cum[i] || 1), a = A[i], b = A[(i + 1) % A.length];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

// The model's width per sample steps by up to 2 m between neighbours (Rascasse: 11.1 m then 9.2 m, 5 m on), which no real
// road does and which put walls laid off the narrow sample on the wide one's road: a median of 5, then a mean of 3
function smoothWidths(W) {
    const n = W.length, at = (i) => (i + n) % n;
    const med = W.map((_, i) => [-2, -1, 0, 1, 2].map((d) => W[at(i + d)]).sort((a, b) => a - b)[2]);
    return med.map((_, i) => (med[at(i - 1)] + med[i] + med[at(i + 1)]) / 3);
}

// Rotation + shift taking Q onto the closed polyline P (both [x, y north] metres)
function fit(Q, P) {
    const cum = lapCum(P);
    let th = 0, [tx, ty] = (() => { const a = mean(P), b = mean(Q); return [a[0] - b[0], a[1] - b[1]]; })();
    const tf = ([x, y]) => [Math.cos(th) * x - Math.sin(th) * y + tx, Math.sin(th) * x + Math.cos(th) * y + ty];
    for (let it = 0; it < ICP_ITERATIONS; it++) {
        const X = Q.map(tf), Y = X.map((x) => pointAt(P, cum, project(P, cum, x).m));
        const mx = mean(X), my = mean(Y);
        let sxx = 0, sxy = 0;
        for (let i = 0; i < X.length; i++) {
            const a = [X[i][0] - mx[0], X[i][1] - mx[1]], b = [Y[i][0] - my[0], Y[i][1] - my[1]];
            sxx += a[0] * b[0] + a[1] * b[1]; sxy += a[0] * b[1] - a[1] * b[0];
        }
        const d = Math.atan2(sxy, sxx), c = Math.cos(d), s = Math.sin(d);
        [tx, ty] = [c * (tx - mx[0]) - s * (ty - mx[1]) + my[0], s * (tx - mx[0]) + c * (ty - mx[1]) + my[1]];
        th += d;
    }
    const gaps = Q.map((q) => project(P, cum, tf(q)).d).sort((a, b) => a - b);
    return { ...frame({ th, tx, ty }), gapMedian: gaps[gaps.length >> 1], gapMax: gaps.at(-1) };
}
// A stored fit (radians, metres)
function frame({ th, tx, ty }) {
    const c = Math.cos(th), s = Math.sin(th);
    return { th, tf: ([x, y]) => [c * x - s * y + tx, s * x + c * y + ty], saved: { th, tx, ty }, gapMedian: 0, gapMax: 0 };
}

// The hand files' layout: one key per line, objects and strings inside lists on one line each, a list of numbers on one line
function handJson(v, pad = ' ') {
    const one = (x) => JSON.stringify(x, null, 1).replace(/\n\s*/g, ' ').replace(/\[ /g, '[').replace(/ \]/g, ']');
    if (Array.isArray(v)) return v.every((x) => typeof x === 'number') ? JSON.stringify(v)
        : `[\n${v.map((x) => pad + one(x)).join(',\n')}\n${pad.slice(1)}]`;
    if (v && typeof v === 'object') return `{\n${Object.entries(v).map(([k, x]) => `${pad}${JSON.stringify(k)}: ${handJson(x, pad + ' ')}`).join(',\n')}\n${pad.slice(1)}}`;
    return JSON.stringify(v);
}

// Every { fromM, toM } (and a marking's toM) in the hand file, moved by move(m); a whole-lap section stays whole
function moveSections(node, move, oldLen, newLen) {
    if (Array.isArray(node)) return node.forEach((x) => moveSections(x, move, oldLen, newLen));
    if (!node || typeof node !== 'object') return;
    if (typeof node.fromM === 'number' && typeof node.toM === 'number' && node.toM - node.fromM >= oldLen - 5) node.toM = Math.ceil(newLen);
    else for (const k of ['fromM', 'toM']) if (typeof node[k] === 'number') node[k] = Math.round(move(node[k]));
    for (const v of Object.values(node)) if (v && typeof v === 'object') moveSections(v, move, oldLen, newLen);
}

function importLibreCorsa(id) {
    const rawFile = path.join(DATA, `${id}.json`), raw = JSON.parse(fs.readFileSync(rawFile, 'utf8'));
    const lc = JSON.parse(fs.readFileSync(path.join(DATA, 'source', `${id}.librecorsa.json`), 'utf8'));
    const sc = raw.scale, P = raw.path.map((p) => [p.x / sc, -p.y / sc]), oldCum = lapCum(P), oldLen = oldCum[P.length];
    const north = ([x, , z]) => [x, -z];
    const F = raw.lcFit ? frame(raw.lcFit) : fit(lc.samples.map((s) => north(s.p)), P);
    // the new lap starts where the old one did (its start line, a metre in, keeps its place)
    const all = lc.samples.map((s) => ({ s, q: F.tf(north(s.p)) }));
    let k0 = 0; all.forEach((x, k) => { if (dist(x.q, P[0]) < dist(all[k0].q, P[0])) k0 = k; });
    const S = [...all.slice(k0), ...all.slice(0, k0)], N = S.map((x) => x.q), newCum = lapCum(N), newLen = newCum[N.length];
    // A leg fitted onto the wrong one (Fairmont's are 14 m apart) would move sectors, DRS and the hand file's sections there
    if (F.gapMedian > MAX_GAP_MEDIAN_M) throw new Error(`${id}: the fit is off (median gap ${F.gapMedian.toFixed(2)} m)`);
    const move = (m) => { // metres from point 0, old lap -> new
        const q = project(N, newCum, pointAt(P, oldCum, m));
        if (q.d > MAX_MOVE_GAP_M) throw new Error(`${id}: lap metre ${m} lands ${q.d.toFixed(1)} m from the new centreline`);
        return q.m;
    };
    const z0 = Math.min(...S.map(({ s }) => s.p[1])); // heights from the lowest point, as every track's
    const author = String(lc.metadata?.author || 'LibreCorsa').replace(/ \(.*\)$/, ''); // "Mitja Bonca (Used with permission)"

    const track = {
        ...raw,
        path: N.map(([x, y]) => ({ x: +(x * sc).toFixed(1), y: +(-y * sc).toFixed(1) })),
        lcFit: F.saved, // the frame, kept: a re-run uses it again instead of fitting onto its own rounded output
        // w: the road between its white lines, centred on the sample (wL / wR are the walls' distances, far out at escape roads)
        edges: smoothWidths(S.map(({ s }) => s.w)).map((w) => [+(w / 2).toFixed(2), +(w / 2).toFixed(2)]),
        z: S.map(({ s }) => +(s.p[1] - z0).toFixed(2)),
        tunnels: (raw.tunnels || []).map((t) => t.map((m) => Math.round(move(m)))),
        credit: { by: author, note: 'used with permission' }, // shown on the loading screen (loading.js)
        // the heights are the model's now, so an earlier elevation credit goes
        attribution: [`Circuit (centreline, widths, heights, walls): ${author} (used with permission), via LibreCorsa`,
            ...String(raw.attribution || '').split('; ').filter((x) => x && !/^Circuit|^Elevation/.test(x))].join('; '),
    };
    fs.writeFileSync(rawFile, JSON.stringify(track));

    // circuits.json: the start line from point 0, the rest metres past it; edited in place, the file's layout kept
    const cFile = path.join(DATA, 'circuits.json'), text = fs.readFileSync(cFile, 'utf8'), circuit = JSON.parse(text)[id];
    const start0 = circuit.startLineM || 0, start1 = move(start0);
    const past = (m) => Math.round((((move(start0 + m) - start1) % newLen) + newLen) % newLen);
    const at = text.indexOf(`"${id}": {`), end = text.indexOf('\n  }', at);
    let block = text.slice(at, end);
    const put = (key, v) => { block = block.replace(new RegExp(`("${key}": )[^,\\n]+`), `$1${v}`); };
    put('startLineM', Math.round(start1));
    if (circuit.sector2M != null) put('sector2M', past(circuit.sector2M));
    if (circuit.sector3M != null) put('sector3M', past(circuit.sector3M));
    if (circuit.drs?.length) block = block.replace(/("drs": )\[[\s\S]*?\]\s*\]/, `$1${JSON.stringify(circuit.drs.map(([d, s, e]) => [past(d), past(s), past(e)]), null, 2).replace(/\n/g, '\n    ')}`);
    fs.writeFileSync(cFile, text.slice(0, at) + block + text.slice(end));

    // the hand file: its sections and markings onto the new lap (metres past the start line)
    const hFile = path.join(DATA, 'source', `${id}.build.hand.json`);
    if (fs.existsSync(hFile)) {
        const hand = JSON.parse(fs.readFileSync(hFile, 'utf8'));
        moveSections(hand, past, oldLen, newLen);
        fs.writeFileSync(hFile, handJson(hand) + '\n');
    }

    // the walls, as lines in our frame (metres, y north), closed
    const wall = (pts) => { const q = pts.map((p) => F.tf(north(p)).map((v) => +v.toFixed(2))); return [...q, q[0]]; };
    const walls = [wall(lc.boundaries.wallLeft), wall(lc.boundaries.wallRight)];
    fs.writeFileSync(path.join(DATA, 'source', `${id}.librecorsa.walls.json`), JSON.stringify(walls) + '\n');

    console.log(`${id}: fitted (rotation ${((F.th * 180) / Math.PI).toFixed(2)} deg, centreline gap median ${F.gapMedian.toFixed(2)} m, max ${F.gapMax.toFixed(1)} m); lap ${oldLen.toFixed(0)} -> ${newLen.toFixed(0)} m, ${N.length} points; start line ${start0} -> ${Math.round(start1)} m`);
}

if (require.main === module) importLibreCorsa(process.argv[2] || 'monaco');

module.exports = { fit, project, pointAt, lapCum, handJson };

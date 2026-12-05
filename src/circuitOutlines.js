// The lobby's circuit picker: each circuit's lap as a closed outline in a 0..100 box (its longer side), about 120 points,
// read once from data/tracks/<id>.json (the same path the race drives). Circuits without data are left out
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data', 'tracks');
const POINTS = 120;

function outline(P) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of P) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
    const size = Math.max(maxX - minX, maxY - minY) || 1, ox = (size - (maxX - minX)) / 2, oy = (size - (maxY - minY)) / 2;
    const step = Math.max(1, Math.floor(P.length / POINTS)), r = (v) => Math.round(v * 10) / 10;
    const out = [];
    for (let i = 0; i < P.length; i += step) out.push([r(((P[i].x - minX + ox) / size) * 100), r(((P[i].y - minY + oy) / size) * 100)]);
    return out;
}

function circuitOutlines(ids) {
    const out = {};
    for (const id of ids) {
        try { out[id] = outline(JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${path.basename(id)}.json`), 'utf8')).path); } catch (e) { /* no data: not offered as a map */ }
    }
    return out;
}

module.exports = { circuitOutlines };

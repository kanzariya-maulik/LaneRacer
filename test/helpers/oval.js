// A LanRace track object for the racing line tests: an oval, two 500 m straights, R 60 m ends, 12 m wide (6 m each side of
// the centreline), points every 2 m, driven turning right. World units = metres x SC
const SC = 6;
function oval({ kerbL = 0, kerbR = 0, wl = 6, wr = 6 } = {}) {
    const pts = [];
    for (let x = 0; x < 500; x += 2) pts.push({ x, y: 0 });
    for (let a = 0; a < Math.PI; a += 2 / 60) pts.push({ x: 500 + 60 * Math.sin(a), y: 60 - 60 * Math.cos(a) });
    for (let x = 500; x > 0; x -= 2) pts.push({ x, y: 120 });
    for (let a = 0; a < Math.PI; a += 2 / 60) pts.push({ x: -60 * Math.sin(a), y: 60 + 60 * Math.cos(a) });
    const path = pts.map((p) => ({ x: p.x * SC, y: p.y * SC })), n = path.length, cum = [0];
    for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + Math.hypot(path[i % n].x - path[i - 1].x, path[i % n].y - path[i - 1].y));
    const f = (v) => new Array(n).fill(v * SC);
    return { path, cum, scale: SC, edgeL: f(wl), edgeR: f(wr), kerbL: f(kerbL), kerbR: f(kerbR), vcurv: new Array(n).fill(0) };
}

module.exports = { oval, SC };

// The terrain grid of a track (sim/ground.js gridData), off the page's thread: the lobby's prebuild computed it there and
// froze the garage for 1.6 s (Monaco). An unbundled module (no Babylon), loaded by URL like livery-worker.js
import { gridData } from './sim/ground.js';

onmessage = ({ data: t }) => {
    let d = null;
    try { d = gridData(t); } catch (e) { /* the page computes it itself */ }
    postMessage(d, d ? [d.H.buffer, d.havok.buffer] : []);
};

const os = require('os');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const setupSocketManager = require('./src/socketManager');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Serve static files from the public directory
// no-cache: browsers check back (a cheap 304 when unchanged) instead of guessing how long a file stays fresh, so every
// player gets the current game code after an update (stale modules and the bundle otherwise linger)
app.use(express.static(path.join(__dirname, 'public'), { setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
// Havok's WASM (sim/hk.js initHavok) served locally so LAN play works without internet
app.use('/vendor/havok', express.static(path.join(__dirname, 'node_modules', '@babylonjs', 'havok')));
// The ES module packages (car viewer's import map) and Babylon's own assets: the meshopt decoder for the compressed car
// models, twgsl and glslang for WebGPU (render/stage.js)
app.use('/vendor/@babylonjs', express.static(path.join(__dirname, 'node_modules', '@babylonjs')));

// The lobby's circuit picker: every offered circuit's outline, read once at start (src/circuitOutlines.js)
const { circuitOutlines } = require('./src/circuitOutlines');
const CIRCUITS = circuitOutlines(require('fs').readdirSync(path.join(__dirname, 'data', 'tracks')).filter((f) => /^[a-z]+\.json$/.test(f) && f !== 'circuits.json').map((f) => f.slice(0, -5)));
app.get('/circuits.json', (req, res) => res.json(CIRCUITS));

// Set up socket logic
setupSocketManager(io);

function getLocalIp() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}

const PORT = process.env.PORT || 3232;
// Havok (the cars' physics) loads its WASM before any session can start
require('./public/js/sim/hk.js').initHavok().then(() => server.listen(PORT, '0.0.0.0', () => {
  const ip = getLocalIp();
  console.log('\n--- LAN RACE SERVER ACTIVE ---');
  console.log(`> Host Locally:  http://localhost:${PORT}`);
  console.log(`> Host on LAN:   http://${ip}:${PORT}`);
  console.log('------------------------------\n');
}));

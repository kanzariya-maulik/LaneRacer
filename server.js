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
// player gets the current game code after an update (stale modules otherwise linger, the terrain worker's most of all)
app.use(express.static(path.join(__dirname, 'public'), { setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
// Babylon.js and Havok served locally so LAN play works without internet
app.use('/vendor/three', express.static(path.join(__dirname, 'node_modules', 'three')));
app.use('/vendor/babylon', express.static(path.join(__dirname, 'node_modules', 'babylonjs')));
app.use('/vendor/babylon-loaders', express.static(path.join(__dirname, 'node_modules', 'babylonjs-loaders')));
app.use('/vendor/babylon-materials', express.static(path.join(__dirname, 'node_modules', 'babylonjs-materials')));
app.use('/vendor/havok', express.static(path.join(__dirname, 'node_modules', '@babylonjs', 'havok')));
// The ES module packages (car viewer's import map) and Babylon's meshopt decoder for the compressed car models
app.use('/vendor/@babylonjs', express.static(path.join(__dirname, 'node_modules', '@babylonjs')));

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

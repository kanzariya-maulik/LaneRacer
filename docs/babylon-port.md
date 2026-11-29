# Babylon.js + Havok port

Branch `feature/babylon-port` (from `develop`). Goals: Babylon renderer (WebGPU, WebGL2 fallback), Havok rigid-body physics on the server and in the browser's predictor, and tracks rebuilt with no holes beside them. The user asked for a proper Babylon/Havok implementation, no shortcuts that merely make it run.

## Why the old tracks had holes

The terrain grid was 256 cells over the circuit plus 1.3 km (about 12 m a cell) and sunk 0.6 m under the road; grass verges were separate ribbons at road height and the step between them was hidden by skirts drawn only where a set of conditions held. Wherever a skirt was skipped you saw through the world. The new ground (`sim/ground.js`) is one square 4 m grid at road height that *is* the verge, pressed 5 cm under every road, so there is no step to hide.

## Decisions

- Physics: Babylon Physics V2 (`HavokPlugin`, `PhysicsBody`, `PhysicsShapeHeightField` / `Mesh` / `Box` / `Container`, `raycastToRef`, `onCollisionObservable`) in `public/js/sim/hk.js`. Server runs it under `NullEngine`; the browser predictor runs its own headless scene (fixed 60 Hz, rewind and replay). Car: rigid body on 4 raycast wheels (springs, slip-angle tyres, friction circle, aero, stability help), 4 substeps (240 Hz).
- Heightfield layout (probed): square N x N, centred on its body, data row 0 at +z, cells split along (x1,z0)-(x0,z1), the same diagonal as `gridSampler` / `groundTriangles`: physics, sampling and drawing agree exactly.
- Babylon inertia is per kg. `PhysicsMaterialCombineMode` lives in `Physics/v2/physicsMaterial.js`. `scene.enablePhysics` needs `Physics/joinedPhysicsEngineComponent.js`.
- Stewards judge car contact from Havok collision events (`Game.judgeContacts`), with the pre-step velocities (`p.vx0`, `p.vy0`).
- Fast packet format 2: 50 bytes a car, entries 15-22 = height, quaternion xyz, vz, angular velocity.
- Browser code is bundled with esbuild (Babylon recommends a bundler for `@babylonjs/core`); `npm start` builds first.
- Rendering moves to `public/js/render/*` (engine/scene, sky + lights, track, scenery, cars, post); `game3d.js` keeps HUD, input, netcode, audio.

## Phases

- [x] 1. Ground: `sim/ground.js` square shared grid (render + physics).
- [x] 2. Physics: `sim/hk.js` on Babylon Physics V2 + Havok. Stateless car forces (a rewound car replays exactly while driving; contact warm-starting is the one thing a rewind can't carry, so crashes get a server correction). 3 substeps. `steerLock()` shared with bots and the pit guide. Car targets: `test/carPhysics.test.js` 27/27 on the Havok car (test pad).
- [ ] 3. Integration: drive.js / Game.js / netcodec / predict.js done; determinism tests rewritten to prediction windows (pass). Remaining: bots and helps (help.test, botSession, botDriver, botStrategy, pitstop, racingLine, lineCalibration, simGolden, tyres, predict) after recalibrating `data/tracks/*.limits.json` (`node --import ./test/setup.mjs scripts/calibrate-lines.mjs`; calibration now steps corners down to 0.8 first). Bot tick budget test (< 4 ms).
- [ ] 4. Renderer. Done as modules (headless-verified, never seen in a browser yet): `render/stage.js` (engine, scene, camera, sky, lights, CSM, pipelines), `render/nodes.js` (NodeMaterial graph helper; materials build async in Babylon 9), `render/trackMaterials.js`, `render/barriers.js`, `render/scenery.js` (buildScenery/buildTunnels/buildBridge/buildMedians + wall/strip/meshOf helpers), `render/pit.js` (startLine, gridBoxes, buildPit, boxRing, gridRing, createCrews), `render/cars.js` + `render/carModel.js` + `render/carModels.js` (makeCar/updateCar/dropCar/setGhost/setCompound, preloadCars/carsReady/compileCars, showroom), `public/carview.html`. Remaining: `render/world.js` (ground grid mesh + far land, road/lines/kerbs/paint/markings, racing line, skid marks), rewrite `game3d.js` onto them (renderer setup, buildWorld, cars, camera, loop), predictor/netsync poses carry h/q/susp, esbuild bundle (`--external:node:*`) + index.html, delete three.js files (carModel.js, carModels.js, readiness.js, postfx.js, trackMaterials.js, terrain-worker.js) and the three dependency, remove old UMD vendor routes in server.js.
- [ ] 5. Browser verification on every circuit (port 3299), performance pass.

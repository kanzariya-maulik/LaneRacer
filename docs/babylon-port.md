# Babylon.js + Havok port

Branch `feature/babylon-port` (from `develop`). Goals: Babylon renderer (WebGPU, WebGL2 fallback), Havok rigid-body physics on the server and in the browser's predictor, and tracks rebuilt with no holes beside them. The user asked for a proper Babylon/Havok implementation, no shortcuts that merely make it run.

## Why the old tracks had holes

The terrain grid was 256 cells over the circuit plus 1.3 km (about 12 m a cell) and sunk 0.6 m under the road; grass verges were separate ribbons at road height and the step between them was hidden by skirts drawn only where a set of conditions held. Wherever a skirt was skipped you saw through the world. The new ground (`sim/ground.js`) is one square 4 m grid at road height that *is* the verge, pressed 5 cm under every road, so there is no step to hide.

## Decisions

- Physics: Babylon Physics V2 (`HavokPlugin`, `PhysicsBody`, `PhysicsShapeHeightField` / `Mesh` / `Box` / `Container`, `raycastToRef`, `onCollisionObservable`) in `public/js/sim/hk.js`. Server runs it under `NullEngine`; the browser predictor runs its own headless scene (fixed 60 Hz, rewind and replay). Car: rigid body on 4 raycast wheels (springs, slip-angle tyres, friction circle, aero, stability help), 4 substeps (240 Hz).
- Heightfield layout (probed): square N x N, centred on its body, data row 0 at +z, cells split along (x1,z0)-(x0,z1), the same diagonal as `gridSampler` / `groundTriangles`: physics, sampling and drawing agree exactly.
- Babylon inertia is per kg. `PhysicsMaterialCombineMode` lives in `Physics/v2/physicsMaterial.js`. `scene.enablePhysics` needs `Physics/joinedPhysicsEngineComponent.js`.
- Stewards judge car contact from Havok collision events (`Game.judgeContacts`), with the pre-step velocities (`p.vx0`, `p.vy0`).
- Fast packet format 3: 52 bytes a car, height a float32 (entries 15-22 = height, quaternion xyz, vz, angular velocity).
- Browser code is bundled with esbuild (Babylon recommends a bundler for `@babylonjs/core`); `npm start` builds first.
- Rendering moves to `public/js/render/*` (engine/scene, sky + lights, track, scenery, cars, post); `game3d.js` keeps HUD, input, netcode, audio.
- Output stage as LibreCorsa's (`stage.js` agxGrade, GLSL and WGSL): bloom (threshold 1.1, 0.4), then three.js AgX at the exposure, then its DisplayGrade (contrast 0.12 day / 0.03 night, saturation 0.18), then sRGB. Babylon's tone mapping is off: the scene's image-processing config stays on and "applied by a post process" so every material writes scene-linear HDR, and the DefaultRenderingPipeline stops following that config (its own pass would gamma-encode and clamp). AO, SSR and TAA run half-float.
- Sky light (environment) baked as LibreCorsa's SkyBaker: the sky itself (disc capped at 30) over a dark sunlit ground (#3a3833), prefiltered by roughness (`HDRFiltering`, between frames). Night bakes from a plain zenith-horizon shader: Babylon's GradientMaterial left NaN texels the prefilter spread everywhere.
- Photo surfaces (asphalt, grass, gravel, kerbs) sample their sRGB photos linearised (`linear: true`): read raw they lit at about twice their albedo. Roughness as LibreCorsa's: dry asphalt 0.86 x mix(1, map, 0.35), rubber 0.6, named ground at least 0.8.
- Night masts as LibreCorsa's venue lighting: slim pole, a lamp bar tilted 32° at the road (emissive 9), a 5.5 m additive halo (a shader billboard: Babylon sprites and StandardMaterial clamped or tinted it); the floodlit key is the only light, its shadow camera toward the key.

## Phases

- [x] 1. Ground: `sim/ground.js` square shared grid (render + physics).
- [x] 2. Physics: `sim/hk.js` on Babylon Physics V2 + Havok. Stateless car forces (a rewound car replays exactly while driving; contact warm-starting is the one thing a rewind can't carry, so crashes get a server correction). 3 substeps. `steerLock()` shared with bots and the pit guide. Car targets: `test/carPhysics.test.js` 27/27 on the Havok car (test pad).
- [x] 3. Integration (1495/1500 tests). Braking help and bot path speed plan on the friction circle; bots' pace set against the lap the line follower really drives (limits.json `lapS`). Open, in the track rebuild: Spa hot pit entry (2 cm over), Monaco bot pit mouth (1 cm over), reverse parking past the box (4.9 s vs 3 s).
- [x] 4. Renderer: game3d.js on Babylon, WebGPU + WebGL2 both render (fixed: 22 textures in one material, varyings over 16, culled CCW meshes). LibreCorsa lighting (render/lighting.js).
- [ ] 5. Browser verification on every circuit (port 3299), performance pass. Monza, Spa, Suzuka (night) checked.
- [ ] 6. Tracks as LibreCorsa builds them: per-side edge model (kerb, run-off, gravel, wall distance), rule kerbs, smooth crests and banking, track checks; RISE Motordrome loader.
- [ ] 7. Network from LibreCorsa: smaller packets, send stamps, lagging cars as ghosts, protected collisions, lobby ping/loss, version check, rejoin.

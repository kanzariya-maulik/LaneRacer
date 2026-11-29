---
name: babylon-port
description: Conventions for the LanRace three.js to Babylon.js + Havok port (branch feature/babylon-port). Use before editing any renderer file (public/js/game3d*, scenery, barriers, carModel*, trackMaterials, postfx), the physics (public/js/sim/hk.js, drive.js), the ground/track builder (public/js/sim/ground.js, trackMesh.js), or anything that converts between game coordinates and 3D.
---

# LanRace Babylon.js + Havok port

Plan and status: `docs/babylon-port.md` (read it first; update its checklist when a phase lands).

## Coordinates and units (never mix these up)

- Game state (server, sim, netcode): 2D `p.x, p.y` in **world units** = metres x `t.scale` (6 on every track). `p.angle`: heading, forward = `(cos a, sin a)`. Right of the driver = `(-sin a, cos a)`.
- 3D render space (same as the old three.js scene, kept so every geometry helper still works): `(x, height, z) = (p.x, h, p.y)`, world units. Babylon scene uses `scene.useRightHandedSystem = true` so meshes built for three.js need no flipping.
- Havok world: **metres**. `hkPos = [x / sc, h / sc, y / sc]`. Car body local frame: +X forward, +Y up, +Z driver's right. Yaw quaternion for heading `a` is a rotation of `-a` about +Y.
- Heights: `t.z` per centreline point is metres. Mesh builders return world units.

## Who owns what

- Physics: `public/js/sim/hk.js` (raw Havok `HP_*` API, no Babylon import, runs in Node and the browser). Server awaits `initHavok()` before building a Game. `drive.js` keeps the per-car rules (pit guide, formation snap, assists, tyre wear) and hands motion to hk.js.
- Ground: `public/js/sim/ground.js` builds the one terrain grid both the physics collider and the renderer use, so wheels and pixels agree. The grid is the verge: no separate verge ribbons, no sunk terrain, no skirts. Road, lines, kerbs, pit lane sit on top as ribbons (`trackMesh.js`).
- Renderer: Babylon UMD global `BABYLON` (`/vendor/babylon/babylon.js`), loaders from `/vendor/babylon-loaders/`. No `three` imports anywhere in `public/js` when the port is done.
- HUD, lobby, menus: DOM, unchanged.

## Rules

- Server-authoritative: the server's Havok world is the truth; the browser predicts only its own car in a solo world and reconciles from the full rigid-body state in the fast packet.
- Same inputs, same Havok build, same step order on both sides: never add browser-only forces.
- Tests: `npm test`. Physics feel targets live in `test/carPhysics.test.js` (0-100 ~2.6 s, vmax ~343 km/h, 5-6 g braking at 300 km/h).
- Browser checks: port 3299, never the user's live server on 3232.

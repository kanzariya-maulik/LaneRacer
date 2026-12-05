# Credits

The game has no credits screen; attributions live here and in `public/models/credits.json` (every 3D model, its author,
licence and link).

## The car

Every car on the grid is the owner's own 2026 F1 car (dnishchay, made in Apex Livery Studio): one shared body
(`public/models/car26.glb`, far level `public/models/car26_lod1.glb`) built from the 22 source files by
`scripts/cars/build26.mjs` and `simplify26.mjs` (split into its moving parts, seam-locked simplification,
meshopt-compressed), each driver's car painted with its own livery sheet (below).

## The Safety Car

`public/models/safetycar.glb`: "Mercedes-AMG GT3" (https://sketchfab.com/3d-models/mercedes-amg-gt3-wwwvecarzcom-6a3f7e3455064721b74b7f0b66427a07)
by Vecarz (https://vecarz.com/), licensed under CC BY-NC-SA 4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/):
non-commercial use only, and changes shared under the same licence. Taken as LibreCorsa ported it (its
`amg-gt3-evo.glb`: transforms baked, wheels and steering wheel split into rig nodes, textures downscaled,
meshopt-compressed). In LanRace: the livery painted plain Safety Car red at load, an orange roof light bar added.

## Team liveries

`public/models/liveries26/<team>-<number>_*.webp` are the owner's own livery textures from the same 22 source files,
copied pixel for pixel onto one sheet per car by `scripts/cars/liveries26.mjs` (the close-up sheet lossless; smaller
sheets for distance). The liveries, team names and logos are the marks of the teams and their sponsors. LanRace is a
LAN-only game that is never published or distributed.

## Circuits

Monaco's centreline, road widths, heights and walls come from "Monaco" by **Mitja Bonca**
(https://www.overtake.gg/downloads/monaco.3340/), an Assetto Corsa circuit, used with permission, as LibreCorsa
(https://github.com/librecorsa/librecorsa) sampled it (`data/tracks/source/monaco.librecorsa.json`, its
`track_data.json`). `scripts/import-librecorsa.js` fits it onto LanRace's frame and `scripts/import-build.js` builds the
barriers from its wall lines; its escape roads are where those walls stand back. The pit lane and garages stay on
OpenStreetMap (© OpenStreetMap contributors, ODbL); barrier kinds and FIA details come from the research in
`data/tracks/source/monaco.build.hand.json`.

## Sound

The engine sound (`public/sounds/engine_*.ogg`) is the downforce-web project's (`public/assets/sfx/`): the original
Downforce game's clips by Hira Games, used under Hira Games' rights as in downforce-web.

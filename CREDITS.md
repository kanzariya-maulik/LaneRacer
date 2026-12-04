# Credits

The game has no credits screen; attributions live here and in `public/models/credits.json` (every 3D model, its author,
licence and link).

## The car

Every team drives one shared car body (`public/models/f1car.glb`, far LOD `public/models/f1car_lod1.glb`):
"McLaren MCL60 F1 2023" (https://sketchfab.com/3d-models/mclaren-mcl60-f1-2023-8340e27c325345e4aa92a6a31cc34b1e)
by Redgrund (https://sketchfab.com/redgrund), licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).

Changes, made in the downforce-web project (its `tools/blender/build_mclaren.py` and `build_f1car.py`) and taken over
here: built at real size; the source's wheels, brakes, ducts, suspension and driver removed; simplified; the rear-wing
flap separated so it opens for DRS; its own wheels (tyres with a compound band, rims, wheel covers, nuts, brake discs);
a gearbox casing, crash structure and diffuser fences added; a far LOD. In LanRace: meshopt-compressed.

## The Safety Car

`public/models/safetycar.glb`: "Mercedes-AMG GT3" (https://sketchfab.com/3d-models/mercedes-amg-gt3-wwwvecarzcom-6a3f7e3455064721b74b7f0b66427a07)
by Vecarz (https://vecarz.com/), licensed under CC BY-NC-SA 4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/):
non-commercial use only, and changes shared under the same licence. Taken as LibreCorsa ported it (its
`amg-gt3-evo.glb`: transforms baked, wheels and steering wheel split into rig nodes, textures downscaled,
meshopt-compressed). In LanRace: the livery painted plain Safety Car red at load, an orange roof light bar added.

## Team liveries

`public/models/liveries/<team>_<px>.webp` are painted onto the shared body's UVs by `scripts/cars/paint_liveries.py`
(ported from the downforce-web project) from the official car renders on formula1.com
(`scripts/cars/liveries2023/hires2024/`, side views from both sides and a front view, 3840 px; every URL is listed in
`scripts/cars/liveries2023/sources.json`). formula1.com keeps its 2023 renders only at 465 px, so the 2024 cars are used:
the AlphaTauri slot drives the 2024 VCARB 01, the Alfa Romeo slot the 2024 Kick Sauber C44, and the Red Bull Suzuka slot
the 2025 Red Bull RB21 (the white Suzuka special is not on formula1.com's image server; its front view is the 2024 car's).
The top-view designs (`scripts/cars/livery_specs.py`) are drawn from the same renders. Sponsor and team logos on the top
surfaces are rendered from SVG files on Wikimedia Commons (`scripts/cars/logos/`, by `scripts/cars/render_logos.mjs`).

The liveries, team names and logos are the marks of the teams and their sponsors; the car images are from formula1.com
and the logo files from Wikimedia Commons. LanRace is a LAN-only game that is never published or distributed.
Earlier liveries baked from the LanRace team models (`scripts/cars/bake_liveries.py`) are no longer used.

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

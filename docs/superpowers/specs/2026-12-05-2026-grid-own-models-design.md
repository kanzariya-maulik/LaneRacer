# The 2026 grid: the owner's own car model and liveries

Date: 2026-12-05. Status: approved by the owner 2026-12-05.

## Intent

The owner built the whole 2026 grid in Apex Livery Studio (three.js GLTFExporter r180): 22 files in `cars/`, one per
driver, 11 teams, each with its finished livery. They are the owner's own work. LanRace switches to them entirely:
the 2023 grid, its shared body (`f1car.glb`, the Redgrund McLaren MCL60), every 2023 livery and the Suzuka special go.

Earlier attempts to cut triangles wrecked the body and moved the stickers, so the livery is never repainted,
re-baked or re-projected. The owner's two hard requirements, equal weight:

1. The look: close up the car is indistinguishable from the source file; every sticker exactly where it is.
2. The running: no frame-rate loss on any laptop the game already runs on, with a full grid.

And the car must move at least as much as the old one, plus what the real 2026 car does: the active-aero front and
rear wings, and the working rear lights.

## What the 22 files are (measured)

- Geometry and UVs are byte-identical in all 22 (498,796 triangles, 118 meshes, ~40 materials). Only textures differ.
- 23 images per file. Shared by all: carbon weave (128 px, tiled x12 with `KHR_texture_transform`), tyre colour and
  metal/rough (2048 px each). Per car: 10 painted panels, each a base colour + metal/rough pair, each panel with
  its own 0..1 UVs: `body` (#4, 1024), engine cover `Clean_engine_shell` (#37, 2048) and its rear piece (#38, 1024),
  `frontWing` (#54, 2048), `halo` (#55, 2048), mirror housings (#58, #59, 1024), `nose` (#64, 2048), `rearWing`
  (#99, 2048), `sidepods` (#102, 2048). The nose and engine cover carry the driver's number (differ per driver); the
  rest differ per team.
- Material settings are the same everywhere except Cadillac: livery clearcoat roughness 0.4 (matte) instead of 0.17.
- Real scale, y up, ground at y 0 (tyre bottoms), nose at x -2.84 (front = -x), rear wing to x 2.42, width 1.88 m
  (z +-0.94), axles at about x +-1.71 (wheelbase 3.42 m, its middle at x 0). Tallest: rear wing 1.17 m, camera mast
  1.23 m.
- `scenes[0].extras.design` holds team, car name (e.g. "McLaren MCL40") and number.
- Separable parts (connected pieces, measured):
  - `rearWing`: main plane (x 1.79-2.09), middle flap (2.09-2.26), top flap (2.26-2.41, its leading edge on the
    `Rear_flap_hinge_+-1` parts at x ~2.255, y ~1.04), two endplates. Plus `Rear_active_wing_actuator`.
  - `frontWing`: main plane (full width), two flaps per side (lower x -2.56..-2.18, upper -2.38..-2.05, inboard edge
    |z| 0.118), two endplates, two centre mounts.
  - `wheels` (tyres), `precision_2026_forged_magnesium_rim`, `precision_2026_wheel_hub_steel`,
    `precision_2026_centre_lock_anodised_alloy`, `precision_2026_satin_carbon_suspension`: one mesh each holding all
    four corners (split by the signs of x and z).
  - Lights: `Rear_endplate_red_lens_+-1` (red, emissive factor set, strength 0 = off), `Rear_rain_light_LEDs`
    ("Clear unlit LED optics"), with bezels.
  - Steering wheel: `Steering_*` (face, column, grips, display, dials, thumb controls).
  - `Panel_fastener_*`: tiny instanced fasteners (unit boxes under a scale matrix).

## The 2026 facts this design follows

- Active aero: two states. Corner mode (wings at full angle) and straight mode (front-wing flaps flatten, rear-wing
  flaps open to a low angle). Straight mode drops back to corner mode the moment the driver brakes or lifts. In the
  wet only the front wing moves. (formula1.com 2026 aerodynamics explainer; Silverstone; The Race.)
- Rear lights: no brake light in F1. The central rear light and the two endplate lights (always red, mirroring it)
  flash while the car harvests energy, and light for the pit limiter, Safety Car / VSC, and wet tyres.
  (formula1.com "What do the new lights on F1 cars mean"; The Race; motorsport.com.)

## Goals

- `public/teams.json` is the 2026 grid, 11 teams x 2 seats = 22 (the grid maximum, so every seat a human does not
  take is a bot, as today): mclaren (MCL40, #1 Norris, #81 Piastri), ferrari (SF-26, #16 Leclerc, #44 Hamilton),
  redbull (RB22, #3 Verstappen, #6 Hadjar), mercedes (W17, #63 Russell, #12 Antonelli), astonmartin (AMR26, #14
  Alonso, #18 Stroll), alpine (A526, #10 Gasly, #43 Colapinto), williams (FW48, #23 Albon, #55 Sainz), racingbulls
  (VCARB 03, #30 Lawson, #41 Lindblad), audi (R26, #27 Hulkenberg, #5 Bortoleto), haas (VF-26, #31 Ocon, #87
  Bearman), cadillac (MAC-26, #11 Perez, #77 Bottas). Car name and numbers are read from each file's
  `extras.design`, not typed by hand. Team order in `teams.json`: the order above. Existing ids are kept where
  the team continues (less churn in tests, pit layout and saved settings).
- Seat 1 of a team drives the first number above, seat 2 the second (by the order team-mates already have in the
  pit and grid code). Bots take the seat's car. Bot names stay the legends list.
- Removed: `alphatauri`, `alfaromeo`, `redbull-suzuka`; `public/models/f1car.glb`, `f1car_lod1.glb`,
  `public/models/cars/`, `public/models/liveries/`; the 2023 build pipeline (`scripts/cars/bake_liveries.py`,
  `paint_liveries.py`, `livery_specs.py`, `livery_coverage.py`, `check_paint.py`, `suzuka_white.py`, `specs/`,
  `liveries2023/`, `logos/`, `render_logos.mjs`, the per-team entries of `models.json`); credits updated (own work,
  `dnishchay`; tyre, helmet and safety car credits stay).
- One shared 2026 body in two detail levels, every car painted with its own livery sheet.
- Moving parts (see Motion) and working lights (see Lights).

## Non-goals

- No change to the racing rules: DRS stays as it is (zones, 1-second gap, closed under braking). Only how the
  wings look when it opens changes (picked by the owner: "A, looks only").
- No 2026 Overtake mode, no energy model.
- Bot names unchanged.

## Anti-goals (a failure even if it runs)

- Any sticker shifted, stretched or smeared on the near level, compared with the source file in the same view.
- Visible faceting on halo, nose, sidepods, engine cover or wings on the near level at chase or cockpit distance.
- Frame time more than 5% worse than today's shared-body race (same track, full grid) on the reference machine (the owner's Mac in low power mode).
- Wing flaps or wheels that visibly detach, clip through bodywork, or pivot about the wrong axis.

## Constraints (found in the code)

- `public/js/render/carModels.js` + `cars.js realBody`: one shared body container per scene, instantiated per car;
  the team texture replaces material `Livery_Primary`; nodes `Corner_*`, `Spin_*` (steer and spin), `DRS_Flap`
  (pitch about the body's x), `Tyre_Band` material (compound colour); near level within `CAR_LOD_M` = 45 m and
  always for the player's own car, far beyond and on Low; livery 1024 far, 2048 near, 4096 own car on High/Ultra.
  `carFiles(teamIds)` decides the download. Markers eye, head, wheelPos in `MARKERS`; `BODY` holds the frame
  (FRONT_Z, REAR_Z, GROUND, WHEEL_R); old nodes `F1DriverRigged` and `Steer` are disposed (LanRace draws its own
  driver from `helmet.glb` and its own cockpit wheel, `carModel.js buildSteeringWheel`).
- The renderer gets per car: position, speed, steer, suspension, `drs` flag, `limiter` / `inPit` flags (netcodec
  flags byte). No brake input reaches remote cars; race control state (SC, VSC) is known client-side
  (`render/raceControl.js`). The game has no weather / wet tyres today.
- Physics collision box (shared, `sim/physics.js`): x -2.56..2.92, |y| <= 0.98, 0 < z < 1.0 m. The new car fits along
  and across; its rear wing (1.17) and mast (1.23) stand above. The box stays as it is (a wing tip above it touches
  nothing); `test/assets.test.js`'s height bound becomes the model's own top.
- Wheelbase: the new car's 3.42 m replaces the shared body's 3.596 m in the renderer (`BODY`); physics already
  models wheel positions on its own (check `sim/physics.js` / `hk.js` for any wheelbase taken from the old body).
- Browser tests: port 3299, muted, kill only their own processes; the owner's server runs on 3232.

## Approaches considered

- A. One shared 2026 body, one livery sheet per car (picked). Matches the game's existing shared-body design.
- B. Shared body, the 10 panel textures kept separate per car: no atlas step, but 10 livery draw calls and 10
  texture pairs per car: worse on laptops.
- C. 22 separate models: 22x the same geometry downloaded; rejected.

## Design

### 1. The body (one offline build script, `scripts/cars/build26.py`, Blender 5.2 headless like `build.py`)

Built once from any one file (all 22 are identical; the script asserts it by hashing positions and UVs).

1. Import; flatten transforms; apply the fasteners' matrices.
2. Weld duplicate vertices (by position, normal and UV: seams stay split), drop degenerate triangles.
3. Remove geometry no game camera ever sees: inside the monocoque and engine cover, the floor's hidden top skin
   under the sidepods, inlet throats behind the "inlet darkness" material, back faces of closed panels.
4. Split into the moving groups (Motion below) by the measured connected pieces and by corner.
5. Merge static meshes that share a material (draw calls ~118 down to ~15-20 static + the moving groups).
   Duplicate materials with the same settings ("Audit satin carbon", "Rear satin carbon" copies) merged.
6. Livery atlas UVs, lossless: each panel texture is mostly empty (painted share measured per panel: body 18%,
   engine cover 31%, its rear piece 3%, front wing 43%, halo 26%, mirrors 13%, nose 46%, rear wing 65%, sidepods
   46%: about 11.2M used texels of the source's 25M). So the atlas packs UV islands, not whole panel squares: every
   island is moved by a whole-texel offset (and at most a 90 degree turn) at its source's own pixel scale, its
   pixels copied 1:1. Nothing is resampled, so the 4096 sheet holds the source's full detail and every sticker sits
   where it was, to the pixel. Gutter 8 px between islands, bleed-filled so no mip level shows a seam. If the
   islands do not fit 4096 at 1:1 (packing efficiency under ~67%), the builder reports it rather than scaling.
   All 10 panels then share one material `Livery_Primary`: the clearcoat settings above, Cadillac's 0.4 clearcoat
   roughness applied per team at load. Panel metal/rough maps go into a second atlas with the same layout.
   Sizes as today: 4096 for the player's own car on High/Ultra (= the source, lossless), 2048 near, 1024 far.
7. Simplify with meshoptimizer-style edge collapse that never moves a vertex on a UV seam, material border or
   group border (Blender: Decimate "collapse" with "delimit: UV, seam, material" and a symmetry axis on z; or the
   gltf-transform `simplify` CLI with `lockBorder`), by geometric error, not by ratio:
   - near: error about 0.5 mm per metre of car (~3 mm), target 80-120k triangles;
   - far: about 2 cm, target <= 12k triangles, same UVs and atlas (half size).
   The builder tunes the error per group (the densest: halo 65k, front wing 63k, sidepods 39k) until the
   sticker and faceting anti-goals hold, measured by the screenshot check below.
8. Markers in the game's car frame like `build.py` writes them: `wheel_*` (radius, width), head, eye, wheelPos at
   the modelled steering wheel, and the motion pivots below.
9. Export `public/models/car26.glb` and `car26_lod1.glb`: meshopt geometry compression with quantization
   (positions 14 bit, normals 8 bit, UVs 14 bit on the livery atlas), shared textures (carbon, tyre) inside.

### 2. The liveries (`scripts/cars/liveries26.py`)

Per file: take the 10 panel base colours and metal/rough maps, place them by the same atlas layout, write
`public/models/liveries26/<team>-<number>_{1024,2048,4096}` colour and `_mr` sheets. Preferred format KTX2 /
Basis Universal (`KHR_texture_basisu`; UASTC for the colour sheet: sharp lettering; ETC1S for metal/rough):
4-8x less video memory than WebP, which decodes to full RGBA. It needs Babylon's Basis transcoder served from
node_modules (LAN play: no internet), as the meshopt decoder is. Fallback if that cannot be served: WebP, as today.
Budget per car: <= 1.5 MB at 2048, the body files <= 4 MB together.

### 3. Motion (`cars.js`, generalising `realBody` and `updateCar`)

- Wheels: each corner `Corner_XX > Spin_XX > (tyre, rim, hub, centre lock)`, Spin at the axle: steer, spin,
  suspension travel exactly as today. The tyre's sidewall band gets a `Tyre_Band` sub-mesh (the builder separates
  the sidewall stripe faces from the tyre texture's band region, or adds a thin ring like `f1car.glb`'s), so the
  compound colour shows.
- Suspension arms: split per corner and parented to the body (as the old model: never moved). Option if travel
  shows gaps: the arms' outboard ends follow the wheel (builder's call).
- Active aero, driven by the existing `pose.drs` (eased as today, `DRS_RATE`):
  - Rear: the top flap pitches about the hinge axis (x 2.255, y 1.04, along z), the middle flap about its own
    leading edge, both to a low angle (builder sets the angles from reference photos of 2026 straight mode; start
    at top flap -30 degrees, middle -15).
  - Front: each side's two flaps pitch about their own leading edges (along z), lower angle (start -10 / -14
    degrees). The front opens with the rear, and closes with it under braking, as the sim's DRS already does.
  - Far level: rear top flap only (one node), or none if it costs a draw call the frame-time check won't allow.
- Steering wheel: the modelled `Steering_*` group turns with steer (the same ratio the game's own cockpit wheel
  uses), visible in chase and TV views; in the cockpit view the builder keeps the game's own wheel or switches to
  the model's (whichever lines up with the hands; builder's call).

### 4. Lights (`cars.js`)

One emissive light state per car drives the central light and both endplate lenses (one shared material per state
so cars share shaders):
- Flashing (about 4 Hz, the real cars' pace) while the car harvests: derived from speed falling faster than
  coasting drag would explain (no new network data), and for a short tail after.
- Steady on: `limiter` or `inPit` flag, and while race control shows SC or VSC.
- Off otherwise. Bloom already in the post-processing picks them up; at night they read across the track.
- Far level: the lights stay (a single emissive patch, cheap).

### 5. Code changes in brief

- `carModels.js`: `BODY_URL`, `LOD_URL` to the 2026 files; livery URLs per car `<team>-<number>`; `carFiles` lists
  the grid's cars; `BODY` and `MARKERS` from the file's markers instead of constants; Cadillac clearcoat.
- `cars.js`: per-car livery (not per team), the aero groups, lights, steering wheel.
- `teams.json`, `pitLayout.js TEAM_CODES` (RB for Racing Bulls, AUD, CAD added; AT, ALF and the Suzuka entry gone),
  `carShape.js` procedural fallback colours for the new teams, `src/game/Track.js` and every test that names the
  removed teams.
- `models.json` / `credits.json`: the car as the owner's own work.

### 6. Checks

- `test/assets.test.js`: body inside the collision box (height bound = model top), triangle budgets per level from
  the measured cut, the node / material contract (corners, spins, aero nodes, `Livery_Primary`, `Tyre_Band`, light
  materials), every grid car's livery files present.
- Sticker check: side-by-side renders of a source file and the in-game near level, same camera, for at least
  McLaren, Ferrari and Cadillac: three-quarter front, side, top, close on the front wing, sidepod and halo; checked
  by eye, saved under `shots/`.
- Motion check: DRS open and shut, full steer, suspension at full travel; flaps pivot on their hinges, nothing
  detaches.
- Frame-time check on the reference machine: a full grid, Low and Medium, today's build vs this one, same track and
  camera path; within 5%.
- Existing test suite passes.

## Calls made by the builder (owner may overrule)

- When look and frame rate cannot both hold: the look wins for the player's own car and every car within
  `CAR_LOD_M`; frame rate wins beyond. First remedy a third (mid) level between near and far; second a shorter
  `CAR_LOD_M`; the 5% limit itself stays.
- The 22 source files (~900 MB) stay out of git: `cars/` goes in `.gitignore`; `build26.py` and `liveries26.py`
  read them from there; the asset tests check only the built files in `public/models`, which are committed.
- File team ids mapped to the game's: `aston-martin` to astonmartin, `racing-bulls` to racingbulls.
- Frame-time check: on the owner's Mac at a fixed low power state (`pmset` low power mode, display at a fixed
  resolution, the browser's frame rate uncapped where possible), the owner's choice; the builder records the
  method next to the numbers.

- Reference machine: the owner's Mac in low power mode (the owner's choice); 5% frame-time tolerance.
- Team ids kept where the team continues; new: racingbulls, audi, cadillac.
- The physics collision box unchanged.
- KTX2 textures if the transcoder can be served locally, otherwise WebP.

## Left to the builder

- Exact simplify errors per group, within the anti-goals.
- How the tyre band is made.
- Aero angles, within what reads as 2026 straight mode.
- Whether the arms follow the wheels.
- Cockpit view: the model's steering wheel or the game's.

# Handling and Controls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One built-in driving help for every car (safety-net braking, today's steering help), a car that can be
overdriven at the limit so a short lift wins time, and a Controls tab where each player rebinds keys and gamepad and sets
steering feel and lift-off behaviour.

**Architecture:** The shared physics (public/js/sim, run by the server and by the browser's prediction) loses its help
levels: `assist.js` brakes only as a safety net, `hk.js`'s stability help lets the car slide a little under throttle at
the limit and rotate under trail-braking. Personal input settings live in a new pure module `public/js/controls.js`
(bindings, feel, lift-off) read by `game3d.js` and edited by a Controls tab in the My settings drawer.

**Tech Stack:** Node test runner (`node --import ./test/setup.mjs --test`), Babylon.js + Havok (hk.js), plain DOM
(index.html, app.js, menuControls.js), esbuild bundle (`npm run build`).

**Spec:** `docs/superpowers/specs/2026-12-06-handling-and-controls-design.md`

## Global Constraints

- One car for everyone: same physics, same help, every human and every AI car; personal settings change only how inputs are read, never grip, power or help.
- Never write the em dash character (U+2014) in code, comments, copy, docs or commits.
- Browser checks run on port 3299 (scripts/browser-check.mjs default); the owner's live server is on 3232.
- Performance unchanged (physics tick cost; botSession's "tick under 4 ms" stays green).
- The suite stays green except the two pit-stop failures that predate this work ("pit assist: the same circuit, the same pit-lane time (fair)", "parked on the mark within 3 s").
- Rebuild the bundle (`npm run build`) after any change under public/js before a browser check.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. An old client or old localStorage still sending an assist value (`set_assist`, `join` with `assist`): the server ignores it, the car drives with the built-in help, nothing throws (test in Task 1).
2. Binding Esc, F3, Tab or a modifier key: refused with a notice, the old binding stays (test in Task 4).
3. Rebinding while a key is held mid-race: no stuck input (all held keys reset when bindings change) (test in Task 4).
4. A gamepad whose player chose the right stick for steering, or a pad that reports fewer axes: steering reads the chosen stick, a missing axis reads 0, the keyboard still works (test in Task 4).
5. Worn tyres and attacking beside a car: the safety net still makes every corner on every circuit (test in Task 1, the existing every-circuit test kept).

---

### Task 1: One built-in help: the safety net, settings gone server-side

**Files:**
- Modify: `public/js/sim/assist.js` (brakeAssist, HIGH/LOW, LAT_EASE/LAT_LIFT, liftM/liftK)
- Modify: `public/js/sim/carphysics.js` (parseAssist, snapAssist)
- Modify: `public/js/sim/drive.js:333-335`, `public/js/sim/hk.js:409` (assist read)
- Modify: `src/lobby.js` (sanitizeAssist, effectiveAssist, sanitizeHelp, HELP_DEFAULT), `src/socketManager.js:22,136-143,237,275-281`, `src/game/Game.js:145`, `src/game/bots/roster.js` (bot assist)
- Test: `test/assist.test.js`, `test/help.test.js`, `test/carPhysics.test.js:229`, `test/socketManager.test.js`, `test/lobby.test.js`

**Interfaces:**
- Produces: `assist.js` `export const NET = { trigger: number, margin: number }` and `brakeAssist(car, input, track, near) -> input` (no level argument). `carphysics.js` `export const HELP = Object.freeze({ steer: 1, brake: 1 })`, the one help every car drives with (replaces parseAssist / snapAssist, both removed). Player and car objects no longer carry `assist` / `ownAssist`; the `set_assist` socket event is removed.

- [ ] **Step 1: Write the failing tests**
  - `test/assist.test.js`: delete the Low/High/Off and "cuts the throttle in a corner" tests; add:
    - `safety net: leaves a driver at or under the corner speed alone (no brake, no lift)`: car at 0.95 × the Monza first chicane's limit, 80 m before it, throttle 1: `brakeAssist` returns the input unchanged.
    - `safety net: brakes a car arriving well over the corner speed`: same spot at 330 km/h with throttle 1 → `brake === 1`, `throttle === 0`.
    - `safety net: never lifts mid-corner at the grip limit`: `car.latUse = 0.99`, speed at the limit, throttle 1 → throttle stays 1.
  - `test/help.test.js` rewritten (monza, monaco, spa):
    - `help-only driver (never brakes) stays on the road and is at least 3 % slower than the limit driver`: `driveLap(id, null, { driver: 'flat' })` vs `{ driver: 'limit' }`: finished, `off === 0`, `walls === 0`, `flat.time / limit.time >= 1.03`.
    - Keep the every-circuit test (new and worn tyres, attacking) with `driver: 'flat'`, and the 1 m off-line Spa / worn Monaco test.
  - `test/socketManager.test.js`: `an old client's assist value is ignored: the car drives with the built-in help`: join with `assist: '0,0'`, emit `set_assist`; the game car has no `assist` override and the server does not throw.
- [ ] **Step 2: Run them to verify they fail**
  Run: `node --import ./test/setup.mjs --test test/assist.test.js test/help.test.js test/socketManager.test.js`
  Expected: FAIL (brakeAssist still takes a level, lifts mid-corner; set_assist still handled).
- [ ] **Step 3: Implement**
  - `brakeAssist(car, input, track, near)`: one profile `NET`, starting at `{ trigger: 1.12, margin: 0.95 }` (acts only when the speed the driver carries is over `trigger` × what the braking reach allows; brakes with `margin` of the grip). Remove HIGH, LOW, LAT_EASE, LAT_LIFT, the liftM / liftK lift and the UPLIFT line-uplift if the safety net no longer needs it; keep ATTACK and worn-tyre handling. Off in the pit lane as today.
  - `drive.js` calls `brakeAssist(p, input, t, before)` when not in the pit or stopped; `hk.js` uses `HELP` for the steering help.
  - Server: remove `settings.help`, `sanitizeHelp`, `HELP_DEFAULT`, `sanitizeAssist`, `effectiveAssist`, `ownAssist`, the `set_assist` handler and `assist` from `Game` player setup and bot roster. Incoming `help` / `assist` fields are dropped silently.
  - Tune `NET.trigger` / `NET.margin` until help.test passes on all three circuits.
- [ ] **Step 4: Run the tests and the suite**
  Run: `node --import ./test/setup.mjs --test test/assist.test.js test/help.test.js test/socketManager.test.js test/lobby.test.js test/carPhysics.test.js test/predict.test.js test/drive.test.js` then `npm test`
  Expected: PASS (only the two predating pit-stop failures in `npm test`). Regenerate drive golden fixtures with `node test/fixtures/make-drive-golden.js` only if drive.test fails solely on the assist change, and say so in the commit.
- [ ] **Step 5: Commit** `One built-in help: braking help becomes a safety net; help settings removed server-side`

### Task 2: Handling: throttle at the limit costs, trail-braking rotates

**Files:**
- Modify: `public/js/sim/hk.js:535-542` (stability help), `CAR` constants near line 79
- Test: `test/carPhysics.test.js` (or the Havok drive tests it uses), `test/help.test.js`

**Interfaces:**
- Consumes: Task 1's `HELP`, `brakeAssist(car, input, track, near)`.
- Produces: `CAR.SLIDE_ALLOW` (rad of extra slip the stability help tolerates under throttle at the limit) and `CAR.TRAIL_YAW` (share of extra yaw rate allowed while braking and steering), both exported for the tests.

- [ ] **Step 1: Write the failing tests** (in `test/carPhysics.test.js`, using its existing car harness)
  - `throttle at the limit costs: holding full throttle through a 60 m corner at its limit exits slower and wider than lifting for 0.2 s at turn-in`: compare exit speed (lift > hold) and max distance off the arc (hold > lift).
  - `trail-braking rotates: 30 % brake held through turn-in at 150 km/h turns tighter than coasting in`: path radius brake < coast.
  - `no spin under keyboard abuse: full lock and full throttle out of a 15 m hairpin keeps the slide under 20 degrees`.
  - `high speed stays planted: full lock tap at 280 km/h keeps the slide under 4 degrees`.
  - In `test/help.test.js`: `flat-out driver (full throttle, safety net only) is at least 2 % slower than the limit driver` on monza, monaco, silverstone, finished with `off === 0` and `walls === 0`.
- [ ] **Step 2: Run them to verify they fail**
  Run: `node --import ./test/setup.mjs --test test/carPhysics.test.js test/help.test.js`
  Expected: FAIL on the throttle-costs, trail-braking and 2 % tests.
- [ ] **Step 3: Implement in the stability help (hk.js)**
  - Under throttle with `p.latUse` near 1, start the catch at `0.06 + CAR.SLIDE_ALLOW` instead of 0.06 rad slip (the rear steps out, drive scrubs speed); full catch still at `C.MAX_SLIP`, never later.
  - While braking and steering, allow the wanted yaw up to `(1 + CAR.TRAIL_YAW)` × `aMax / vh`.
  - Fade both allowances to 0 between 180 and 220 km/h so high speed stays planted.
  - Tune the two constants to the tests.
- [ ] **Step 4: Run the tests and the suite**
  Run: `node --import ./test/setup.mjs --test test/carPhysics.test.js test/help.test.js test/predict.test.js` then `npm test`
  Expected: PASS (predating pit-stop failures aside).
- [ ] **Step 5: Commit** `Handling: throttle at the limit slides wide, trail-braking rotates, high speed stays planted`

### Task 3: Line limits and the AI on the new car

**Files:**
- Modify: `data/tracks/*.limits.json` (regenerated), `src/game/bots/driver.js` (pedals near line 335)
- Test: `test/botDriver.test.js`, `test/botSession.test.js`, new `test/botParity.test.js`

**Interfaces:**
- Consumes: Task 2's handling.
- Produces: bot lap times per level on monza / silverstone / monaco recorded in `test/botParity.test.js` as the before-numbers.

- [ ] **Step 1: Record the baseline before Task 2's commit** (check out Task 1's commit in a worktree): flying-lap time per AI level (easy, medium, hard, pro) on monza, silverstone, monaco with the existing botDriver harness; write them as constants in `test/botParity.test.js` with the test `bot pace within 1.5 % of the pre-handling baseline at every level, no bot off the road in a 3-lap race`.
- [ ] **Step 2: Run it on the current branch to see where it fails**
  Run: `node --import ./test/setup.mjs --test test/botParity.test.js`
  Expected: FAIL or PASS; a FAIL names the level and circuit off by more than 1.5 %.
- [ ] **Step 3: Recalibrate and teach the bots to lift**
  - Run `node scripts/calibrate-lines.mjs` for every circuit; commit the regenerated limits.
  - In `bots/driver.js` pedals: when `p.latUse > 0.95` and the line's speed ahead drops, cut the throttle for a short lift (bounded, e.g. 0.1 to 0.3 s) instead of holding it.
- [ ] **Step 4: Run the bot tests and the suite**
  Run: `node --import ./test/setup.mjs --test test/botParity.test.js test/botDriver.test.js test/botSession.test.js test/help.test.js` then `npm test`
  Expected: PASS.
- [ ] **Step 5: Commit** `Recalibrated line limits; bots lift at the limit; pace within 1.5 % of before`

### Task 4: Personal input settings: bindings, steering feel, lift-off

**Files:**
- Create: `public/js/controls.js`
- Modify: `public/js/input.js` (liftOffBrake, keyboardStep, gamepadInput)
- Test: `test/input.test.js`, new `test/controls.client.test.js`

**Interfaces:**
- Produces (`public/js/controls.js`, plain ES module, also loaded by app.js via the bundle's `window.lanraceControls`):
  - `ACTIONS`: array of `{ id, label, held }` in the spec's table order: `accelerate, brake, left, right, drs, box, tyreS, tyreM, tyreH, view, behind, tower, line, coach, mute, finish` (`held: true` for accelerate, brake, left, right, drs, behind).
  - `DEFAULTS`: `{ keys: { [id]: [code|null, code|null] }, pad: { [id]: buttonIndex|null }, steerStick: 'left', feel: 1, deadZone: 0.1, curve: 1, liftOff: 'coast' }` with the spec's defaults (KeyboardEvent.code values: `KeyW`/`ArrowUp`, `KeyS`/`ArrowDown`, `KeyA`/`ArrowLeft`, `KeyD`/`ArrowRight`, `Space`, `KeyB`, `Digit1..3`, `KeyV`, `KeyE`, `KeyT`, `KeyR`, `KeyC`, `KeyM`, `KeyF`; pad RT 7, LT 6, Y 3, X 2 for line).
  - `RESERVED = ['Escape', 'F3', 'Tab', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight']`.
  - `load(storage) -> settings` (defaults merged with `lanrace.controls`, unknown fields dropped, bad JSON → defaults), `save(storage, settings)`.
  - `bindKey(settings, id, slot, code) -> { settings, swapped: id|null, refused: boolean }` (RESERVED refused; a code bound elsewhere is swapped into that action's slot; `null` clears).
  - `bindPad(settings, id, button) -> { settings, swapped, refused }` same rules.
  - `actionOfKey(settings, code) -> id|null`.
- Produces (`input.js`): `liftOffBrake(mode: 'coast'|'light', speedMs) -> 0 | 0.3`; `keyboardStep(prev, keys, dt, liftBrake = 0, feel = 1)` with steer rates × `feel` clamped to [0.6, 1.6]; `gamepadInput(pad, { stick = 'left', deadZone = 0.1, curve = 1, pad: map } = {})` reading the chosen stick (axes 0 or 2; a missing axis reads 0) and the mapped buttons.

- [ ] **Step 1: Write the failing tests**
  - `test/controls.client.test.js`:
    - `defaults match the spec's table` (spot-check accelerate `['KeyW','ArrowUp']`, line pad `2`, behind `['KeyE', null]`, liftOff `'coast'`).
    - `binding a key used elsewhere swaps it` (bind `KeyW` to brake slot 0 → brake gets KeyW, accelerate's slot 0 gets `KeyS`, `swapped === 'accelerate'`).
    - `reserved keys are refused` (Escape, F3, Tab, ShiftLeft → `refused: true`, settings unchanged).
    - `Backspace-cleared slot is null and the action keeps its other key`.
    - `load survives bad JSON and unknown fields; save/load round-trips`.
  - `test/input.test.js`: replace the liftOffBrake test: `coast` → 0, `light` → 0.3, below 2 m/s → 0; `feel 1.6 reaches full lock faster than feel 0.6`; `gamepad: right stick steers when chosen; a pad with two axes and stick 'right' reads 0 steer, not NaN`.
- [ ] **Step 2: Run them to verify they fail**
  Run: `node --import ./test/setup.mjs --test test/controls.client.test.js test/input.test.js`
  Expected: FAIL (module missing; old signatures).
- [ ] **Step 3: Implement `controls.js` and the input.js changes** to the interfaces above.
- [ ] **Step 4: Run them to verify they pass**
  Run: same command. Expected: PASS.
- [ ] **Step 5: Commit** `Personal input settings: bindings with swap, steering feel, lift-off coast or light brake`

### Task 5: The game reads the bindings; help settings gone from the client

**Files:**
- Modify: `public/js/game3d.js` (key handler ~195-235, keys / KEYMAP, gamepad read, toggleAssist and its Q / View bindings, the "BRAKE HELP" lamp), `public/js/coach.js:122`, `public/js/app.js` (assist restore, renderHelp, set_assist emit), `public/js/predict.js` (assist argument)
- Test: `test/coach.client.test.js`, `test/predict.test.js`, `test/input.test.js`

**Interfaces:**
- Consumes: Task 4's `controls.js` (`load`, `actionOfKey`, `ACTIONS`) and `input.js` signatures; Task 1's `HELP`.

- [ ] **Step 1: Write the failing tests**
  - `test/coach.client.test.js`: `the coach never suggests a braking help level` (no message contains "help (Q)" or "Low braking help" over a scripted clean-lap run).
  - `test/predict.test.js`: `prediction drives with the built-in help` (Predictor constructed without an assist argument steps identically to the server for the same inputs).
- [ ] **Step 2: Run them to verify they fail**
  Run: `node --import ./test/setup.mjs --test test/coach.client.test.js test/predict.test.js`
  Expected: FAIL.
- [ ] **Step 3: Implement**
  - The touch joystick's lift-off follows `controls.liftOff` too.
  - game3d.js: every key decision goes through `actionOfKey(controls, e.code)`; held actions drive `keys`; `controls` reloads on a `lanrace-controls` window event, and all held keys reset when it does (Review Focus 3); gamepad via `gamepadInput(pad, controls)` and mapped buttons for box / view / tyres; `keyboardStep(..., liftOffBrake(controls.liftOff, v), controls.feel)`. Remove toggleAssist, the Q key, the View-button help cycle; the BRAKE HELP lamp lights only while `p.assistBrake`.
  - coach.js: drop the help-level nudge.
  - app.js: drop assist restore / renderHelp / `set_assist`; predict.js: no assist parameter.
- [ ] **Step 4: Run the tests, build, suite**
  Run: `node --import ./test/setup.mjs --test test/coach.client.test.js test/predict.test.js test/input.test.js && npm run build && npm test`
  Expected: PASS (predating pit-stop failures aside).
- [ ] **Step 5: Commit** `The game reads each player's bindings; braking-help level, Q and the coach nudge removed`

### Task 6: My settings tabs and the Controls tab

**Files:**
- Modify: `public/index.html` (drawer markup ~200-260; Rules tab rows `setting-help*`), `public/css/lobby.css` (drawer tabs, binding rows), `public/js/app.js` (drawer tabs, Controls tab rendering, Rules tab cleanup, lobby prompt bar from bindings), `DESIGN.md` (Settings Drawer and new Controls tab entry, merge)
- Test: `test/controlsTab.client.test.js` (new; the suite has no DOM, so it tests `controls.js` `rows(settings)` and reads index.html as text), `scripts/browser-check.mjs --lobbyshots` capture for the DOM itself

**Interfaces:**
- Consumes: Task 4's `controls.js` (through `window.lanraceControls`), `menuControls.js` for the feel slider / tiles.
- Produces: `controls.js` `rows(settings) -> [{ id, label, keys: [text, text], pad: text }]` (key-cap text: `KeyW` → `W`, `ArrowUp` → `↑`, `Space` → `SPACE`, empty slot → `-`; pad button names RT, LT, A, B, X, Y, LB, RB, VIEW, MENU); drawer tabs `#tab-driving`, `#tab-controls`, `#tab-graphics`, `#tab-sound` with pages `#page-driving` etc.; app.js renders the Controls page from `rows()`.

- [ ] **Step 1: Write the failing test**
  - `rows() lists every action in ACTIONS order with two key slots and one pad slot` (accelerate → `{ keys: ['W', '↑'], pad: 'RT' }`, behind → `{ keys: ['E', '-'], pad: '-' }`, a rebound key shows its new text).
  - `the Rules tab has no driver help rows and My settings has no Braking / Steering help` (no `#setting-help`, `#help-brake`, `#help-steer` in index.html).
- [ ] **Step 2: Run it to verify it fails**
  Run: `node --import ./test/setup.mjs --test test/controlsTab.client.test.js`
  Expected: FAIL.
- [ ] **Step 3: Implement**
  - Drawer: tabs Driving (racing line, start tyre, coach), Controls, Graphics, Sound, styled as the race setup's tabs (italic caps, skewed underline), Left/Right between tabs.
  - Controls page: one row per action: label, two key slots (key-cap look, `kbd`), one pad slot; "press a key" state on click; Backspace clears; swap notice line ("D moved from Steer right"); refused notice for reserved keys. Below: "Keyboard steering" slider gentle..sharp (feel 0.6..1.6), "Steer with" tiles Left stick / Right stick, "Stick sensitivity" stepper (curve 0.6..1.6), "Dead zone" stepper (0.02..0.3), "Letting go of accelerate" tiles Coast / Light brake, "Reset to default".
  - Rules tab: remove the Driver help, Braking help, Steering help rows and their app.js code. Garage prompt bar and pause hints read the current bindings.
  - DESIGN.md: merge the drawer tabs and Controls rows into the Settings Drawer entry.
- [ ] **Step 4: Verify**
  Run: `node --import ./test/setup.mjs --test test/controlsTab.client.test.js && npm run build && npm test`, then `node scripts/browser-check.mjs --lobbyshots --lobby 18 --out <scratch>` and look at the settings capture (drawer tabs, Controls page). Expected: PASS; the capture shows the Controls tab with every action.
- [ ] **Step 5: Commit** `My settings in tabs; the Controls tab rebinds keys and gamepad, steering feel and lift-off`

### Task 7: Feel sign-off and results

**Files:**
- Create: `docs/superpowers/specs/2026-12-06-handling-results.md`

- [ ] **Step 1: Measure** the spec's targets and write them in the results doc: flat-out vs limit vs help-only lap times (help.test numbers) on monza, monaco, silverstone; bot parity table; the keyboard-abuse slide angle; frame/tick time unchanged (botSession tick).
- [ ] **Step 2: Owner drive.** Tell the owner the build is live on their server after a restart (port 3232 is theirs: they restart it), with what to try: a slow corner on full throttle vs a short lift, trail-braking into a hairpin, the Controls tab. Record their verdict in the results doc. Tuning changes they ask for go back through Task 2's tests.
- [ ] **Step 3: Commit** `Handling and controls: results and the owner's feel sign-off`

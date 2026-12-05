# Handling and controls: one tuned help for everyone, corners that reward a lift, a Controls tab

Date: 2026-12-06. Branch: feature/2026-grid (or a new branch from it). Owner: dnishchay.

## Intent

LanRace's car should feel closer to an F1 car and stay fun for someone who has never thought about how an F1 car steers.
It should also be competitive: holding W for a whole lap must not be the fastest way round. A good driver lifts for a
fraction of a second (tens to a few hundred milliseconds) at the right moment and carries more speed through the corner;
that is where lap time is won and lost between friends.

Today the braking help (Low / High) drives the corners for you: High brakes before each corner *and* cuts the throttle
mid-corner once the tyres reach their limit (assist.js LAT_EASE / LAT_LIFT), which is exactly the lift the owner wants
players to do themselves. The car also cannot be overdriven in a way that costs much: a stability help pulls the yaw
back (hk.js, "Stability help (always on)"), so full throttle at the limit just runs a little wide.

The owner also wants a proper Controls page in the game's own style that explains every control and lets each player
customise it.

## Decisions (the owner's)

1. **No help settings.** Braking help and Steering help stay, but as one fixed, tuned behaviour for every car: not a
   choice, not Low/High, not a host rule. The My settings "Braking help" and "Steering help" controls go, the host's
   "Driver help" rule (Rules tab: Each chooses / Same for all, Braking help, Steering help) goes, and the Q shortcut
   that cycles braking help goes.
2. **Approach 1: retune the existing model** (not a port of LibreCorsa's tyre model; not "options removed only").
3. **Controls live in a tab of My settings.** The drawer gains tabs: Driving, Controls, Graphics, Sound.
4. **Players can change:** keyboard bindings, gamepad bindings, steering feel, lift-off behaviour.

## Goals

- **Fun floor.** A newcomer holding W and steering with the arrow keys completes laps on every circuit without spinning,
  without hitting walls in normal corners, and never feels the car fight them. Kerbs and grass punish as today.
- **Skill ceiling in corners.** At the grip limit, throttle costs: the car is pushed off line (power understeer on
  entry/mid, a small, catchable rear step-out on exit) and loses speed. A short lift (tens to a few hundred ms) settles it and is faster.
  Braking yourself at the right point beats the braking help.
- **F1 character.** Huge braking and downforce as today; trail-braking (a little brake held into the turn-in) helps the
  car rotate; the car is stable and planted at high speed, more lively in slow corners.
- **One car for everyone.** Same physics, same help, every human and every AI car. Personal settings (Controls tab) change
  only how inputs are read, never grip, power or help: no advantage from any setting.

## Non-goals

- A simulation tyre model (slip curves, weight transfer per tyre load sensitivity beyond what hk.js already has).
- Changing grip levels, power, top speed, braking distances, or the tyre compound model.
- Force feedback, wheels and pedals, clutch or manual gears.

## Anti-goals (a failure even if it "works")

- Spins or snap oversteer from ordinary keyboard play (tapping A/D mid-corner, full throttle out of a hairpin).
- A help that still brakes or lifts *well*: if leaning on the help is as fast as driving, the skill goal fails.
- Holding W all lap being within a whisker of the best lap.
- The AI suddenly much faster or slower than today relative to a good human, or running off.
- Any setting in the Controls tab that changes lap time by itself.

## The built-in help (one behaviour, always on)

- **Steering help:** today's "On" behaviour unchanged (extra lock below ~150 km/h, none above ~250 km/h: carphysics.js
  ASSIST_STEER / ASSIST_FULL_KMH / ASSIST_OFF_KMH; hk.js steerLock).
- **Braking help becomes a safety net.** It only acts when the driver is about to badly miss a corner: arriving clearly
  over what the corner can take (the builder picks the threshold, starting around 10 to 15 % over the corner speed). Then it
  brakes late and hard enough to make the corner, not optimally: a driver braking at the right point is always faster.
  It **never** lifts the throttle mid-corner (LAT_EASE / LAT_LIFT go) and never lifts in advance of a corner (liftM /
  liftK go). In the pit lane it stays off, as today.
- **Lift-off:** with the help no longer braking "for" a High driver, lift-off behaviour becomes a personal feel setting
  (below), not tied to a help level (input.js liftOffBrake today keys off the braking help).
- **Stability help** (hk.js): loosened so the car can be overdriven at the limit (see Handling), but still catches the
  car before a spin on keyboard input. It remains always on.

## Handling (retuning, hk.js and carphysics.js constants, tested)

- **Throttle at the limit costs.** When the tyres are already near their cornering limit (car.latUse high) and the driver
  adds throttle, drive force eats the friction circle (already true) *and* the stability help lets the rear yaw out a
  little further before it catches: the car slides wide on exit and scrubs speed. Lifting briefly restores grip and line.
- **Trail-braking rotates the car.** Light brake held through turn-in lets the car turn a little sharper than coasting in
  (the stability help allows a slightly higher yaw rate while braking and turning).
- **High speed stays planted** (the stability help stays strong above ~200 km/h); slow corners are where the car is
  lively.
- The builder tunes the exact numbers against the measurable targets below; feel is then confirmed by the owner driving it.

## Measurable targets (tests, scripted drivers on Monza, Monaco, Silverstone)

- **Flat-out driver** (always full throttle, brakes only via the safety net, steers along the racing line): completes
  3 laps on each circuit, no spin, no wall hit; its lap is at least 2 % slower than the lift-and-brake driver.
- **Lift-and-brake driver** (brakes at the line's braking points, lifts briefly where the line's speed drops): the fastest
  scripted driver; within the existing pole-pace expectations of test/carPhysics.test.js.
- **Help-only driver** (never brakes itself): stays on track, at least 3 % slower than the lift-and-brake driver.
- **No spin under keyboard abuse:** full lock and full throttle out of the slowest corner of each circuit does not
  exceed the stability catch (slide angle stays under a bound the builder sets, e.g. 20 degrees).
- **AI parity:** bot lap times on the three circuits stay within ±1.5 % of today's at each AI level, and no bot leaves the
  track in a 3-lap race. Bots share the physics and get the same safety net (it only acts when a bot overshoots; they
  brake themselves from the line limits as today), and parity is measured with it on. Bots hold the throttle at the
  limit today, so teaching them to lift briefly where the line's speed drops (bots/driver.js) is in scope (builder's
  call: with the looser stability help, recalibrating the limits alone would leave them sliding). Re-run scripts/calibrate-lines.mjs if the corner limits move; tracks load the new limits.
- Existing suites keep passing (the two pit-stop failures that predate this work aside); tests that assert Low/High help
  behaviour are rewritten for the single help.

## Settings removed (and what replaces them)

- My settings: "Braking help", "Steering help" (and the hint text) go.
- Race setup, Rules tab: "Driver help", "Braking help", "Steering help" go. Server: `settings.help`, `sanitizeHelp`,
  `HELP_DEFAULT`, per-player `assist` / `ownAssist` choices collapse to the one built-in help; old clients sending an
  assist value are ignored.
- Q (cycle braking help) goes; the coach text that mentions braking help levels is updated.
- The dash's "BRAKE HELP" lamp stays and lights only when the safety net actually brakes (a cue that you overdid it).

## The Controls tab (My settings)

Drawer tabs: **Driving** (racing line, start tyre, coach), **Controls**, **Graphics**, **Sound**, styled with the
lobby's tabs (italic caps, skewed underline) and controls (menuControls.js).

The Controls tab lists every action with **two keyboard slots** and **one gamepad slot**:

| Action | Default keys | Default gamepad |
|---|---|---|
| Accelerate | W, Up | RT |
| Brake / reverse | S, Down | LT |
| Steer left / right | A, Left / D, Right | left stick |
| DRS | Space | Y |
| Box (pit call) | B | (none) |
| Tyre picks Soft / Medium / Hard | 1 / 2 / 3 | (none) |
| Camera view | V | (none) |
| Look behind (held) | E | (none) |
| Timing tower | T | (none) |
| Racing line | R | X |
| Coach | C | (none) |
| Mute | M | (none) |
| Finish / spectate (after the flag) | F | (none) |

Not rebindable: Esc (pause / session panel), F3 (net stats). The gamepad View button, freed when the braking-help cycle
goes, stays unassigned by default (any action can be bound to it). Every control that works today keeps working by
default: E (look behind) and gamepad X (racing line) included (builder's call).

- **Rebinding:** click a slot, press the key (or gamepad button); Esc cancels; Backspace clears the slot. A key already
  used elsewhere is swapped (the other action gets this slot's old key) with a one-line notice. Steering can take either
  gamepad stick.
- **Steering feel:** one slider "Keyboard steering: gentle .. sharp" (scales input.js RATES.steerIn / steerOut within a
  bounded band) and, for gamepads, "Stick sensitivity" (response curve) and "Dead zone". Inputs only.
- **Lift-off behaviour:** "Letting go of accelerate: Coast / Light brake". Light brake is a real partial brake, 30 %
  (today's lift-off ramps to a full brake in ~50 ms, which turns a short lift into a brake stab). Default: **Coast**, for
  new and migrated players (builder's call: the short lift the skill goal describes is a coast). The scripted test drivers
  use Coast. The two options are input reading, like steering feel: a player who prefers Light brake can match a Coast
  lap with technique; they are not tuned to identical lap times (builder's call). Touch joystick input follows the same
  setting.
- **Reset to default** for the whole tab.
- Saved per browser (localStorage, like the other personal settings); applies immediately, including mid-race.
- The pause screen's controls hint and the garage prompt bar read the player's bindings.

## Constraints

- The browser and the server run the same physics (public/js/sim/*.js, hk.js): every handling change applies to both, and
  client prediction must stay in step (test/predict.test.js, drive golden fixtures).
- No em dash characters anywhere (code, copy, docs, commits).
- Browser checks run on port 3299 (the owner's live server is on 3232).
- Performance unchanged (physics tick cost).

## Approaches considered

1. **Retune the existing model** (picked): safety-net braking help, loosened stability help at the limit, trail-brake
   rotation; recalibrate the line limits and AI. Moderate work, keeps prediction and the AI.
2. **Port LibreCorsa's tyre model** with helps on top: most realistic, but a full rewrite of physics, AI and calibration,
   and against the owner's earlier direction to keep LanRace's own beginner-friendly controls.
3. **Remove the options only**, fixing the helps at one level: smallest, but the car still can't be overdriven, so the
   skill goal (lifting matters) isn't met.

## Left to the builder

- The exact thresholds and gains (safety-net trigger, stability loosening at the limit, trail-brake yaw allowance), tuned
  to the measurable targets.
- How the scripted test drivers are built (reuse lineFollower.js / test/help.test.js patterns).
- Migration of stored personal settings (old `lanrace.assist` values are simply dropped).
- Final feel sign-off: the owner drives a build on a few circuits before it is called done.

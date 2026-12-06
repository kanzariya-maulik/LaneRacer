# Handling and controls: results

Measured on feature/2026-grid at 114ad61 (Tasks 1 to 6). Lap times are the scripted drivers of test/helpers/lineBot.js (driveLap), new tyres, in seconds.

## Flat-out vs limit driver (held W, no brakes, vs lifting and braking at the limit)

| circuit | flat (held W) | limit, net on | limit, net off | flat slower than limit (target 3 %) | net cost on the limit driver (bar 1 %) |
|---|---|---|---|---|---|
| monza | 86.92 | 83.32 | 83.43 | 4.32 % | -0.14 % |
| monaco | 80.97 | 75.80 | 75.18 | 6.82 % | 0.82 % |
| silverstone | 96.85 | 93.60 | 92.55 | 3.47 % | 1.13 % (not in the 1 % test) |
| spa | 112.68 | 108.98 | 108.60 | 3.40 % | 0.35 % |

Flat driver finishes with 0 wall hits and 0 ticks off the asphalt on all four. Every-circuit flat test: at most 1 to 3 kerb-clip ticks (interlagos, cota), bound 5.

## Bot parity (third lap, s, vs the c9618cf baseline; test bound 1.5 %)

| circuit | level | before | now | change |
|---|---|---|---|---|
| monza | easy / medium / hard / pro | 88.85 / 84.37 / 82.75 / 82.73 | 89.23 / 84.78 / 83.33 / 83.38 | +0.43 / +0.49 / +0.70 / +0.79 % |
| silverstone | easy / medium / hard / pro | 98.38 / 93.87 / 91.93 / 91.90 | 98.68 / 94.65 / 92.18 / 92.20 | +0.31 / +0.83 / +0.28 / +0.33 % |
| monaco | easy / medium / hard / pro | 81.43 / 76.93 / 74.78 / 74.70 | 82.07 / 77.72 / 75.53 / 75.45 | +0.78 / +1.02 / +1.01 / +1.00 % |

No bot left the road in any run.

## Keyboard abuse and tick time

| check | measured | bound |
|---|---|---|
| full lock and full throttle out of a 15 m hairpin, worst slide | 17.1 deg | under 20 deg |
| full lock tap at 280 km/h, worst slide | 1.7 deg | under 4 deg |
| 21 bots, 6 laps of Monza (botSession), mean tick | 1.96 ms | under 4 ms |

The tick time was measured now only; no c9618cf figure was taken, so "unchanged" rests on the 4 ms bound, not a before and after.

## Rulings that changed the spec

- Net is physics-exact (engage at 0.9 of full grip, aim 1.0, brake only); good-driver bar is 1 %, not 0.3 %.
- The 3 % flat gap moved from Task 1 to Task 2 (it comes from the throttle cost at the limit).
- Recovery cut: the net may cut throttle only as a late recovery (at or over the limit, sliding wide, under 3 m of road left), never a planned lift.
- Bots drive without the net (it only slowed them 1.7 to 2 %; same help for every player is about players).
- No limit recalibration (bots within 1.1 % of c9618cf on unchanged limits; calibrate-lines is degenerate with the net on and needs a net-free mode).
- 5-tick bound on the every-circuit flat test (2 ticks spare; known fragile); buddh pit-entry test premise fixed (window covers the braking reach of the next corner).
- 1 % good-driver bar kept at Monaco (0.18 % headroom); the net's steer-dependent braking is flagged for the feel check.
- Silverstone: the net costs the good driver 1.13 % (over the 1 % bar, tested only on monza/monaco/spa); accepted rather than retuned, for the owner's feel check.
- Task 2 reintroduced a late recovery throttle cut, allowed by the recovery-cut ruling.

## Owner's feel check

Pending. To try after restarting the server on 3232:

- A slow corner on full throttle vs a short lift.
- Trail-braking into a hairpin.
- The Controls tab: rebind a key and a gamepad button.
- Coast vs Light brake.

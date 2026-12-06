---
name: LAN Race
description: The lobby as an F1 / Forza game menu, played straight; the real car on a studio turntable is the screen, menus float over it.
colors:
  studio-black: "#06080b"
  team: "#64748b"
  f1-red: "#e10600"
  f1-red-hover: "#f5150e"
  ready-green: "#19c37d"
  host-amber: "#ffb21f"
  text: "#f4f5f7"
  muted: "#a3acb7"
  dim: "#7d8691"
  ink-on-white: "#0a0c10"
  line: "rgba(255, 255, 255, 0.09)"
  line-strong: "rgba(255, 255, 255, 0.18)"
  panel: "rgba(9, 11, 15, 0.74)"
  field: "rgba(255, 255, 255, 0.06)"
  # Exact values the lobby uses beyond the core palette: scrims over the 3D studio, plate fills, white strokes and hovers,
  # glows and one-off states (all from public/css/lobby.css)
  mask-black: "#000"
  brand-cut: "#05070a"
  option-bg: "#14171c"
  chat-text: "#dfe3e8"
  spectating-violet: "#b794f6"
  kick-red: "#ff6b6b"
  kick-red-wash: "rgba(255, 107, 107, 0.12)"
  ready-green-wash: "rgba(25, 195, 125, 0.12)"
  f1-red-glow: "rgba(225, 6, 0, 0.35)"
  f1-red-glow-strong: "rgba(225, 6, 0, 0.5)"
  shadow-soft: "rgba(0, 0, 0, 0.35)"
  shadow-mid: "rgba(0, 0, 0, 0.45)"
  shadow-text: "rgba(0, 0, 0, 0.5)"
  scrim-0: "rgba(3, 4, 6, 0)"
  scrim-55: "rgba(3, 4, 6, 0.55)"
  scrim-60: "rgba(3, 4, 6, 0.6)"
  scrim-70: "rgba(3, 4, 6, 0.7)"
  scrim-72: "rgba(3, 4, 6, 0.72)"
  scrim-85: "rgba(3, 4, 6, 0.85)"
  plate-55: "rgba(9, 11, 15, 0.55)"
  plate-62: "rgba(9, 11, 15, 0.62)"
  plate-70: "rgba(9, 11, 15, 0.7)"
  plate-86: "rgba(9, 11, 15, 0.86)"
  white-08: "rgba(255, 255, 255, 0.08)"
  white-12: "rgba(255, 255, 255, 0.12)"
  white-16: "rgba(255, 255, 255, 0.16)"
  white-32: "rgba(255, 255, 255, 0.32)"
  white-55: "rgba(255, 255, 255, 0.55)"
  # In-race HUD (public/css/hud.css): F1 timing and pit signals, alerts, plates
  timing-purple: "#a24bf2"
  timing-yellow: "#ffd400"
  pit-blue: "#3d8bff"
  alert-red: "#ff4d4d"
  fl-time: "#d7b3ff"
  tyre-medium: "#ffd12e"
  tyre-hard: "#f2f2f2"
  hud-plate: "rgba(9, 11, 15, 0.78)"
  hud-plate-deep: "rgba(9, 11, 15, 0.9)"
  lamp-hot: "#ff8a80"
  lamp-red: "#ff1e1e"
  lamp-deep: "#b30000"
  lamp-glow: "rgba(255, 30, 30, 0.75)"
  drs-ink: "#04140c"
  lamp-off-edge: "#0b0c0f"
  lamp-off-core: "#26282d"
  tyre-well: "#0d0f13"
  flag-black: "#111"
  white: "#fff"
  pit-blue-text: "#9cc3ff"
  shift-red: "#ff2a1e"
  shift-red-glow: "rgba(255, 42, 30, 0.6)"
  dev-text: "#d1fae5"
  dev-text-alt: "#a7f3d0"
  dev-plate: "rgba(0, 0, 0, 0.6)"
  dev-plate-deep: "rgba(0, 0, 0, 0.7)"
  ink-70: "rgba(10, 12, 16, 0.7)"
  go-glow: "rgba(25, 195, 125, 0.45)"
  go-glow-strong: "rgba(25, 195, 125, 0.6)"
  kick-red-line: "rgba(255, 107, 107, 0.55)"
  white-14: "rgba(255, 255, 255, 0.14)"
  alert-wash-14: "rgba(255, 77, 77, 0.14)"
  alert-wash-18: "rgba(255, 77, 77, 0.18)"
  alert-wash-20: "rgba(255, 77, 77, 0.2)"
  scrim-25: "rgba(3, 4, 6, 0.25)"
  pit-blue-wash: "rgba(61, 139, 255, 0.18)"
  pit-blue-glow: "rgba(61, 139, 255, 0.35)"
  pit-blue-line: "rgba(61, 139, 255, 0.5)"
  pit-blue-glow-strong: "rgba(61, 139, 255, 0.7)"
  plate-85: "rgba(9, 11, 15, 0.85)"
  plate-92: "rgba(9, 11, 15, 0.92)"
  # The race setup panel: the one solid plate (the showroom car is held behind it)
  plate-solid: "#090b0f"
  # Boot screen (public/css/hud.css #boot): carbon materials over ink black
  boot-carbon: "#111318"
  boot-titanium: "#1a1d23"
  boot-line: "#23262c"
typography:
  display:
    # garage hero team name, italic
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "clamp(2.8rem, 5.6vw, 5.2rem)"
    fontWeight: 800
    lineHeight: 0.9
    letterSpacing: "-0.02em"
    fontVariation: "'wdth' 115"
  headline:
    # the driver's own name under the race setup, italic
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "clamp(1.8rem, 3vw, 3rem)"
    fontWeight: 800
    lineHeight: 1
    fontVariation: "'wdth' 112"
  title:
    # circuit name heading the Circuit tab, italic
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "clamp(1.7rem, 2.6vw, 2.6rem)"
    fontWeight: 800
    lineHeight: 1
    fontVariation: "'wdth' 112"
  tab:
    # race setup tabs, italic caps
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.84rem"
    fontWeight: 700
    letterSpacing: "0.16em"
  setting-name:
    # setting name in a race setup row, caps
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.86rem"
    fontWeight: 700
    letterSpacing: "0.12em"
  setting-note:
    # rule note under a setting name, sentence case
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.76rem"
    fontWeight: 500
    lineHeight: 1.35
  control-value:
    # value inside an arrow selector or stepper, caps
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.92rem"
    fontWeight: 700
    letterSpacing: "0.06em"
  seat-number:
    # car number on a garage seat card, italic
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "2rem"
    fontWeight: 800
    lineHeight: 1
  boot-percent:
    # boot screen percentage, italic
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "clamp(72px, 12vw, 168px)"
    fontWeight: 800
    lineHeight: 0.9
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.95rem"
    fontWeight: 600
    lineHeight: 1.35
  button:
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 700
    letterSpacing: "0.12em"
    fontVariation: "'wdth' 110"
  label:
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.72rem"
    fontWeight: 600
    letterSpacing: "0.16em"
  heading-label:
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.8rem"
    fontWeight: 700
    letterSpacing: "0.22em"
  display-compact:
    # garage title on screens under 820 px tall
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "clamp(2.6rem, 5vw, 4.8rem)"
    fontWeight: 800
  display-long:
    # garage title for long team names
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "clamp(2.4rem, 4.4vw, 4.4rem)"
    fontWeight: 800
  brand:
    # LAN RACE wordmark
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "1.45rem"
    fontWeight: 800
  button-xl:
    # Start race / Ready up
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
  input-lg:
    # driver name field
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "1.15rem"
    fontWeight: 600
  button-lg:
    # Join
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "1.15rem"
    fontWeight: 700
  body-control:
    # chat text, host settings controls
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.9rem"
    fontWeight: 500
  body-sm:
    # drawer rows, grid driver names
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.86rem"
    fontWeight: 600
  body-xs:
    # empty chat note
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.85rem"
    fontWeight: 500
  label-md:
    # step pills, team subline, segmented buttons
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.82rem"
    fontWeight: 600
  label-sm:
    # session chips, ping, key hints, small notes
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.74rem"
    fontWeight: 600
  label-xs:
    # settings captions, Full tag
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.68rem"
    fontWeight: 600
  caption:
    # grid slot status (HOST / READY / WAITING)
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "0.64rem"
    fontWeight: 700
  hud-countdown:
    # FINISH! and the start count
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "clamp(5rem, 14vw, 10rem)"
    fontWeight: 800
  hud-countdown-resume:
    # host resume count 3 2 1 GO
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "clamp(7rem, 22vw, 15rem)"
    fontWeight: 800
  hud-countdown-label:
    # GET READY plate
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "clamp(1rem, 2.4vw, 1.6rem)"
    fontWeight: 800
  hud-banner-title:
    # SPECTATING / WATCHING slab
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "1.4rem"
    fontWeight: 800
  hud-card-title:
    # race classification and session control heads
    fontFamily: "Saira, Outfit, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 800
rounded:
  tick: "1px"
  chip: "4px"
  control: "6px"
  panel: "10px"
  pill: "999px"
  # HUD radii are em so they scale with the window-height HUD font (see HUD)
  hud-tick: "0.2em"
  hud-chip: "0.3em"
  hud-control: "0.35em"
  hud-plate: "0.6em"
  hud-pill: "1em"
  hud-dash: "1.2em"
spacing:
  gutter: "clamp(16px, 2.2vw, 36px)"
  panel-pad: "18px"
  stack: "22px"
  row: "12px"
  tight: "6px"
components:
  button-primary:
    backgroundColor: "{colors.f1-red}"
    textColor: "#ffffff"
    typography: "{typography.button}"
    rounded: "{rounded.control}"
    padding: "12px 26px"
  button-primary-hover:
    backgroundColor: "{colors.f1-red-hover}"
  button-cta:
    backgroundColor: "{colors.f1-red}"
    textColor: "#ffffff"
    typography: "{typography.button}"
    rounded: "0"
    height: "64px"
  button-default:
    backgroundColor: "rgba(255, 255, 255, 0.1)"
    textColor: "{colors.text}"
    typography: "{typography.button}"
    rounded: "{rounded.control}"
    padding: "12px 26px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.text}"
    typography: "{typography.button}"
    rounded: "{rounded.control}"
    padding: "12px 26px"
  button-tool:
    backgroundColor: "rgba(255, 255, 255, 0.05)"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "8px 14px"
  input:
    backgroundColor: "{colors.field}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "10px 12px"
  panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
    rounded: "{rounded.panel}"
    padding: "18px 18px 16px"
  step-pill-active:
    backgroundColor: "{colors.text}"
    textColor: "{colors.ink-on-white}"
    rounded: "{rounded.pill}"
    padding: "7px 16px 7px 8px"
  segmented-on:
    backgroundColor: "{colors.text}"
    textColor: "{colors.ink-on-white}"
    rounded: "{rounded.chip}"
  session-chip:
    backgroundColor: "rgba(255, 255, 255, 0.04)"
    textColor: "{colors.muted}"
    rounded: "{rounded.chip}"
    padding: "5px 12px"
  button-join:
    backgroundColor: "{colors.f1-red}"
    textColor: "#ffffff"
    typography: "{typography.button-lg}"
    rounded: "0"
    height: "56px"
  setup-panel:
    backgroundColor: "{colors.plate-solid}"
    textColor: "{colors.text}"
    rounded: "{rounded.panel}"
    padding: "18px 20px 20px"
  setup-tab:
    backgroundColor: "transparent"
    textColor: "{colors.dim}"
    typography: "{typography.tab}"
    padding: "16px 18px 14px"
  setup-tab-active:
    textColor: "{colors.text}"
  arrow-selector:
    backgroundColor: "rgba(255, 255, 255, 0.04)"
    textColor: "{colors.text}"
    typography: "{typography.control-value}"
    rounded: "{rounded.control}"
    height: "42px"
  toggle-tile:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.chip}"
    height: "34px"
  toggle-tile-on:
    backgroundColor: "{colors.text}"
    textColor: "{colors.ink-on-white}"
  circuit-card:
    backgroundColor: "rgba(255, 255, 255, 0.03)"
    textColor: "{colors.muted}"
    rounded: "{rounded.control}"
    padding: "10px 8px 9px"
  circuit-card-on:
    backgroundColor: "rgba(255, 255, 255, 0.1)"
    textColor: "{colors.text}"
  seat-card:
    backgroundColor: "rgba(9, 11, 15, 0.72)"
    textColor: "{colors.dim}"
    typography: "{typography.seat-number}"
    rounded: "0"
    padding: "10px 22px 10px 18px"
---

# Design System: LAN Race

Scope: the boot screen (`#boot`, its block in `public/css/hud.css`), the lobby (`#lobby-screen`, `public/css/lobby.css`, `public/js/menuControls.js`, and the 3D showroom behind it in `public/js/render/cars.js`) and the in-race overlays (`#game-screen`, `#race-results`, `#session-panel`, `public/css/hud.css`); see the HUD section.

## Overview

**Creative North Star: "The Team Garage at Night"**

The lobby plays the F1 / Forza game menu straight. The selected team's real car stands on a slowly turning studio turntable in a near-black room. Menus float over it as translucent dark plates, and the type is a wide, heavy Saira, set uppercase in the voice of a broadcast graphic. The screen has two steps on one surface. The garage is for picking a team and a name, and the car is its hero. The race lobby is for setting up the race: the starting grid, a solid tabbed Race setup panel, and chat, with the car framed once and held still behind the panel. Moving between the steps is one authored move: the plates cross-fade with a 4% horizontal slide while the 3D camera reframes the car.

Colour is disciplined. The room and the type are achromatic. The selected team's colour is the only decorative accent, and it appears everywhere the team appears: the turntable edge band, the rim lights, the livery slashes, the selected team row, and the focus border. F1 red marks the one thing to press. Green, amber and the ping levels mean something, so they are never used for decoration.

The world must hold up on the weakest laptop in the room. On Low graphics the showroom drops to a still frame with no bloom and no post-processing, and on the race lobby step it holds still on every setting. The only backdrop blur in the lobby is the settings drawer.

**Key Characteristics:**
- In the garage a live 3D car is the hero; the UI frames it and never covers its centre. In the race lobby the setup panel takes the centre and the car is held still behind it.
- Panels are translucent near-black plates with hairline white borders, not frosted glass. The race setup panel is the one solid plate.
- Big names and numbers lean like a broadcast caption: the hero team name, the driver's name, the circuit name, seat numbers, the setup tabs and the boot percentage are set italic.
- The lobby speaks game menu, not web form: arrow selectors, steppers, toggle tiles and tick meters stand in for selects and number fields.
- Saira variable, used across its width axis: expanded (110–120%) for display and buttons, regular for body text, condensed (85%) for grid numerals.
- Labels are uppercase with wide tracking (0.12–0.22em) in muted grey; values are white.
- Slanted geometry borrowed from F1 graphics: skewed livery slashes, skewed ticks and underlines, parallelogram CTAs and seat plates, and a slanted brand mark.

## Colors

The lobby is an achromatic studio with one changing accent (the team), one action colour (F1 red), and a small set of semantic signals.

### Primary
- **Team Colour** (`--team`, default slate #64748b when no team is chosen): set per selected team from `teams.json` `chatColor` by app.js. It drives the turntable edge band and rim lights in the 3D scene, the skewed livery chip on every team row and grid slot, the slash before the team sub-line and the driver's team line, the selected team row's gradient wash and border (`color-mix` 42% and 60%), a taken seat card's wash and edge (26% and 70%), and the input focus border (`color-mix` 70% with white).

### Secondary
- **F1 Red** (#e10600, hover #f5150e): the primary action only: Join, Ready up, Start race. It also colours the brand mark, the word RACE in the wordmark, and the range-slider accent. It is never used for borders, panels or headings.

### Tertiary (semantic only)
- **Ready Green** (#19c37d): the "ready" status in the grid and the success button outline.
- **Host Amber** (#ffb21f): the "host" status in the grid.

### Neutral
- **Studio Black** (#06080b): the 3D scene background and fog. The CSS layer adds vignettes of rgba(3, 4, 6, 0.55–0.85) over it so the plates stay readable at the edges.
- **Plate** (rgba(9, 11, 15, 0.74)): panel fill. Team rows use 0.66, seat cards 0.72 and the drawer 0.86.
- **Solid Plate** (#090b0f): the race setup panel only; the held car sits behind it, so it is opaque.
- **Boot carbon** (carbon #111318, titanium #1a1d23, line #23262c, over Ink #0a0c10): the boot screen's own materials (the studio shots carry its look now). They stay on the boot screen.
- **Field** (rgba(255, 255, 255, 0.06)): input and segmented-control wells.
- **Hairline** (rgba(255, 255, 255, 0.09)) / **Hairline Strong** (rgba(255, 255, 255, 0.18)): borders at rest and on hover or emphasis.
- **Text** (#f4f5f7): values, names, headlines. It also fills active pills, segments and toggle tiles, human ticks on the grid fill bar, and the selected circuit card's border, with Ink (#0a0c10) as the text on top of fills. White, not team colour or red, is the lobby's selection colour.
- **Muted** (#a3acb7): section labels and sub-lines.
- **Dim** (#7d8691): placeholders, key hints, field captions, open grid slots.

### Named Rules
**The One Accent Rule.** Team colour is the only decorative hue. Any new element that needs colour for identity gets `--team`, never a new hue.

**The Red Means Go Rule.** F1 red is the fill of the single primary action on screen, plus the brand mark. If two red buttons are visible at the same time, one of them is wrong. The garage's Join and the race lobby's Start race / Ready up are never on screen together. On the boot screen red marks progress (the meter) and turns green when the garage is ready.

**The White Selects Rule.** A selected tab, tile, segment or circuit card goes white (white fill with ink text, or a white border and stroke), with no glow. Team colour marks identity; white marks the current choice.

**The Signal Rule.** Green, amber and the ping colours are status, not decoration. Never use them for an accent, a border or a background wash.

## Typography

**Display Font:** Saira variable (self-hosted `public/fonts/Saira.woff`, wght 100–900, wdth 50–125), with Outfit and system-ui as fallbacks
**Body Font:** Saira (same file)

**Character:** One family carries the whole lobby by changing width and weight. Expanded heavy caps work as the broadcast caption; normal-width semibold works for reading. Numerals use tabular figures wherever they count something (ping, driver count, ready note, grid numbers).

### Hierarchy
- **Display** (800 italic, wdth 115%, line-height 0.9, -0.02em, uppercase): the selected team name in the garage, bottom-left over the car, with a soft text-shadow (0 8px 36px rgba(0,0,0,0.55)). Long names and short screens step down (see `display-long`, `display-compact`). It rises 12px on change.
- **Headline** (800 italic, wdth 112%, uppercase): the driver's own name, bottom-left under the race setup panel.
- **Title** (800 italic, wdth 112%, uppercase): the circuit name heading the Circuit tab, with the session line (muted caps, 0.16em) under it.
- **Seat number** (800 italic, 2rem, tabular): the car number on a garage seat card.
- **Tab** (700 italic, 0.84rem, 0.16em, uppercase): the race setup tabs.
- **Setting name** (700, 0.86rem, 0.12em, uppercase, white) over a **setting note** (500, 0.76rem, line-height 1.35, sentence case, dim): the left side of each race setup row.
- **Body** (500–700, 0.86–0.98rem, line-height 1.15–1.35): team names, input values, control values, chat.
- **Button** (700, wdth 110%, 1rem, 0.12em, uppercase): all `.btn`. Join grows to 1.15rem; the race CTA to 1.25rem at 0.16em.
- **Heading label** (700, 0.8rem, 0.22em, uppercase, muted): panel and section headings ("Choose your team", "Starting grid", "Chat").
- **Label** (600–700, 0.64–0.82rem, 0.12–0.18em, uppercase, dim or muted): field captions, car codes, statuses, chips, key hints, step pills, prompt bar, "You set the race".

### Named Rules
**The Caps Are Captions Rule.** Uppercase with wide tracking is for short labels and broadcast captions. Free text (chat, input values, rule notes under settings) stays in sentence case with no tracking.

**The Width Axis Rule.** Emphasis comes from Saira's width and weight, not from a second family. Use wdth 110–120% for display and actions, and 85% for compact numerals.

**The Broadcast Lean Rule.** Italic is for the big caption voice only: display, headline and title names, seat numbers, the setup tabs and the boot percentage. Labels, values and body stay upright. (Saira ships no italic, so the browser slants it; keep the lean to heavy display weights where that holds up.)

## Layout

The lobby is a full-viewport grid: a top bar (`auto`) over a stage row (`minmax(0, 1fr)`), drawn above the fixed 3D canvas. The side gutter is `clamp(16px, 2.2vw, 36px)` throughout. Both steps occupy the same grid cell, and only one is visible at a time.

- **Garage:** two columns, `minmax(300px, 380px)` for the team list and `1fr` for the hero, with a column gap of `clamp(24px, 4vw, 72px)`, over a full-width prompt bar. The team list runs the full height on the left. The hero (team name, sub-line, seat cards, then the name field and Join) sits bottom-left of the right column, at most 820px wide. The console prompt bar runs edge to edge along the bottom with its key prompts at the right. The 3D camera offsets the car right and up (`x 0.15, y 0.1`) to clear the list.
- **Race lobby:** three columns, `minmax(300px, 360px) | 1fr | minmax(280px, 340px)` with a gap of `clamp(16px, 2vw, 28px)`: the starting grid on the left; in the centre the Race setup panel on top and, under it, the driver's name plate on the left and the single red CTA on the right; chat on the right. The car is framed once and held still behind the panel.
- **Race setup panel:** a tab row over a body in which every page sits in the same grid cell, hidden pages keeping their space, so the panel is always as tall as its tallest page and switching tabs never moves it. Each setting is a row: name and note on the left (`1fr`), control on the right (`minmax(220px, 300px)`), hairline between rows. Circuit cards run seven to a row.
- **Spacing rhythm:** 4px inside lists and between ticks, 6–12px between fields, 12px setting rows, 14–20px inside panels, 20px between hero groups.
- **Short screens** (`max-height: 820px`, 1366×768 laptops): rows, panel padding, setup tabs and rows, CTA height (56px), seat numbers and the hero name tighten, so nothing needs to scroll at 768px.
- **Narrow** (`max-width: 1280px`): the session summary chips hide, the side columns narrow (270–310px and 250–290px) and the setting control column narrows to 200–250px. (`max-width: 1060px`): the race lobby becomes two columns with the centre as a full-width first row, and tool labels collapse to icons.

## Elevation & Depth

Depth comes mostly from the 3D scene itself: the lit car, a fogged studio floor, and a turntable whose edge band glows in the team colour, with bloom and a vignette on High. The CSS layer adds vignettes and soft, ambient shadows. Panels are translucent and unblurred so the GPU does not pay for blur on weak laptops. Only the settings drawer blurs (24px, saturate 1.2), because it sits over everything and is open only briefly.

### Shadow Vocabulary
- **Plate lift** (`box-shadow: 0 18px 40px rgba(0, 0, 0, 0.35)`): every panel.
- **Red action glow** (`box-shadow: 0 10px 28px rgba(225, 6, 0, 0.35)`; hover `0 12px 34px rgba(225, 6, 0, 0.5)`): primary buttons only.
- **Drawer cast** (`box-shadow: -24px 0 60px rgba(0, 0, 0, 0.45)`): the settings drawer.
- **Caption shadow** (`text-shadow: 0 6px 30px rgba(0, 0, 0, 0.5)`): display and headline names over the car.

### Named Rules
**The No-Blur Plates Rule.** Panels get their legibility from opacity (0.66–0.86) and the vignette, not from `backdrop-filter`. Where a plate covers the car outright it goes solid (the race setup panel), not blurred. Blur is allowed only on a transient overlay.

**The Still Frame Rule.** Every live 3D effect needs a Low path. On Low graphics the showroom renders one still frame with no post-processing and redraws only when the team, step or size changes. Behind the race setup panel it does the same on every setting: framed once, then held.

## Shapes

The lobby has two shape families. Containers and controls are softly rounded rectangles: 10px for panels, 6px for buttons, inputs, team rows and tools, 4px for chips, keycaps and segments, and full pills for the step switcher. F1 broadcast geometry is the second family, and it is always slanted: livery chips and grid fill ticks skewed −14° to −16°, team slashes of 30–44×5px and the active tab underline skewed −20°, tick meters skewed −16°, parallelograms with square corners for the race CTA (14px inset), Join (12px) and seat cards (10px), and the brand mark, a slanted parallelogram with a cut-out. Circuit outlines are drawn as round-joined strokes in a square cell. Grid slots are drawn like the painted boxes on the asphalt: a 2px white bar across the front with legs that fade out through a mask, with even slots staggered half a row down.

## Components

### Buttons
Weighty and wide, in broadcast caps.
- **Shape:** gently rounded (6px). The two red actions are parallelograms with square corners: Join (12px inset, 56px tall, at least 180px wide, 1.15rem) and the race CTA (14px inset, 64px tall, 1.25rem).
- **Primary:** F1 red fill, white text, red glow; 12px 26px padding.
- **Default / small:** white at 10% (18% on hover), white text.
- **Ghost:** transparent with a 1px Hairline Strong inset ring; white at 8% on hover.
- **Success:** transparent with a 2px Ready Green inset ring and green text.
- **Press:** `translateY(1px) scale(0.99)`. **Focus:** 2px white outline, 2px offset.

### Chips
- **Session summary:** 4px corners, hairline border, white at 4%, muted 0.74rem caps. The first chip (the track) is emphasized in white with the strong hairline. Hidden in the race lobby, where the setup panel shows the same data.
- **Keycaps:** 22px tall, strong hairline with a 2px bottom edge, 4px corners; 26px tall on a white-at-8% fill in the prompt bar.

### Prompt Bar
The garage's console prompts: a full-width strip along the bottom with a hairline top edge and a dark gradient (rgba(3, 4, 6, 0.9) to 0.55), keycaps followed by muted caps labels (0.76rem, 0.14em), right-aligned ("↑ ↓ Team", "Enter Join").

### Cards / Containers
- **Corner Style:** 10px.
- **Background:** Plate (0.74), hairline border, padding 18px 18px 16px (14px on short screens).
- **Shadow Strategy:** plate lift (see Elevation).
- Headed by a heading label, with an optional white tabular meta value pushed to the right.

### Inputs / Fields
- **Style:** Field fill, hairline border, 6px corners, 0.95rem/500, padding 10px 12px. The hero name field is 56px tall at 1.15rem/600 on a darker plate fill (0.78). Choices are never shown as native selects or number fields: they become the game-menu controls below, with the native field kept hidden as the source of truth.
- **Hover:** strong hairline. **Focus:** the border shifts to team colour mixed 70% with white, and the fill lifts to white at 10%; no outline ring.
- **Disabled:** 55% opacity. Captions sit above the field as dim uppercase labels.

### Navigation
- **Step switcher:** a pill track (white at 5%, hairline) holding numbered tabs. The active tab inverts to a white fill with ink text, and its number circle inverts too. The race lobby tab stays disabled (45% opacity) until the player has joined.
- **Tool button:** 6px, strong hairline, white at 5%, icon and caps label. It inverts to white when its drawer is open.

### Game-menu Controls
Console-style pickers shared by the race setup and the settings drawer. All take a strong hairline, 6px corners and a white-at-4% well.
- **Arrow selector** (‹ value ›): 42px tall, a 40px chevron button each side and the value centred in white caps (0.92rem/700, tabular). Left and Right keys step it; a list wraps, a number clamps. Hover brightens the edge to white at 32%; focus turns the edge white with a 1px white ring. A disabled chevron fades to white at 16%.
- **Number stepper** (− value +): the same control with minus and plus, clamped to its range.
- **Toggle tiles:** two choices side by side in a 3px-padded well, On (or the first choice) first. Tiles are 34px, muted caps; the selected tile is a white fill with ink text. Day and Night carry a drawn sun and moon before the word. Left and Right move between them.
- **Tick meter:** inside the AI level selector, a row of 5×14px ticks skewed −16°, lit ticks white, unlit white at 16%.
- **Rule note:** under each setting name, one dim sentence-case line saying what the setting does.

### Race Setup Panel (signature)
The race lobby's centre: one solid plate (#090b0f) with a tab row (Circuit, Session, Grid, Rules) over the pages. Tabs are dim italic caps; hover or selection turns them white, and the selected tab gets a 3px white underline skewed −20° that grows in from its centre. "You set the race" or "<host> sets the race" sits at the right of the tab row in dim caps. Everyone sees the same panel; only the host's controls are live, the others show the values disabled. A page enters with the 12px rise (0.35s).

### Circuit Card
Seven to a row on the Circuit tab, one per circuit, its outline drawn from `/circuits.json` as a 2.4px round-joined stroke over the circuit's name in tiny caps. At rest: white at 3%, hairline, muted. Hover lifts it 2px and brightens it to white. Selected: white border, white at 10% fill, full-opacity 3px stroke, and no glow. The cards form a radiogroup with one tab stop; arrow keys move along them.

### Grid Fill Bar
On the Grid tab: 22 ticks, one per slot, 34px tall and skewed −14°. Drivers are white, AI cars Dim grey, open slots dark (white at 6% with a hairline). A caps line under it counts them, the driver count in white and the AI count in muted.

### Team Row (signature)
A 50px row: a skewed team-colour chip, the team's car in profile (an 84×32px Blender render, 85% opacity, full on hover or selection), the team name (0.98rem/700) over the car code (dim caps), and the team's two car numbers in small boxes on the right (hairline outline when open, muted fill with ink numerals when taken). Hover nudges the row 3px to the right. When selected, the row fills with a team-colour gradient that fades into the plate, gains a team-colour border, the car grows 6% and the chip scales up. A full team drops to 40% opacity.

### Seat Card
In the garage hero, one per car of the selected team: a parallelogram plate (10px slant, square corners, plate 0.72, strong hairline) with the car number in heavy italic and the driver's name, or "Open seat", in caps. Open seats stay dim; a taken seat turns its text white and takes a team-colour wash and edge.

### Starting Grid (signature)
Two staggered columns of painted grid boxes with tabular numbers, a skewed livery tick, the driver name in caps, and the status in semantic colour beneath it. The player's own slot has a solid white box and a faint white wash. Open slots are dim with no tick. The host's kick control appears on hover or focus.

### Settings Drawer
Slides in from the right (min(420px, 100vw)) over either step. It is the one blurred surface. A tab row under the title (Driving, Controls, Graphics, Sound) uses the race setup's tabs: dim italic caps, white when selected, the 3px skewed white underline; Left / Right move between them and a page rises in (12px, 0.35s). Options use the game-menu controls and a segmented control (the toggle tile's look, any number of segments) whose selected segment inverts to white.

The Controls page lists every action as a row: its name, two key caps and one gamepad cap (a 28px hairline box, ink on white at 5%; an empty slot is a dashed dim "-"). A click turns the cap white with "PRESS" until the next key or button arrives (Backspace clears, Esc cancels); a key already used trades places and a caps-free notice line under the list says so ("D moved from Steer right"; a reserved key is refused the same way). Below: a Keyboard steering slider (Gentle to Sharp, white thumb), "Steer with" tiles, Stick sensitivity and Dead zone steppers, "Letting go of accelerate" tiles (Coast, Light brake) and a Reset to default button.

### Showroom (3D)
A Studio Black room with fog from 12 to 30 units, a matte floor, a dark turntable whose edge band is lit in the team colour (flashing brighter on a team change), two team-colour rim spots from behind, three overhead light strips caught in the paint, and a white key spot. The car turns at 0.16 rad/s. Per-step framing eases between the garage pose (right of centre, close) and the race lobby pose; on the race lobby step the turntable stops and the frame is held behind the setup panel, redrawn only when something changes.

### Boot Screen
From the first paint until every team's car and the garage car are in (`#boot`): a console racing game's loading screen. The team cars' studio shots (`public/boot/<team>.webp`, rendered by `scripts/cars/hero26.py`: a low front three-quarter on a dark glossy floor, rim lights and a faint wash of the team's colour behind) fill the screen, one every 3.4s from a random team, crossfading (1.1s) with a slow 9s push-in. A gradient from the bottom left grounds the type. Top left the brand. Bottom left the team's name (italic 800 caps, up to 6rem), its car and drivers in tracked caps behind a skewed team-colour tick, and a driving tip in fog (the race loading's tips, with the player's own keys). Bottom right one stage line in tracked caps, the italic percentage and a 3px meter in red. When all are in the meter turns green, then the screen fades (0.5s). Reduced motion removes the push-in, the fades and the sweep.

## Do's and Don'ts

### Do:
- **Do** route every identity colour through `--team`; it already updates the 3D rim lights and turntable band along with the CSS.
- **Do** keep F1 red (#e10600) for the one primary action on screen.
- **Do** set labels in uppercase Saira at 0.12–0.22em in muted or dim grey, with values in white beneath or beside them.
- **Do** use tabular numerals for anything that counts or updates.
- **Do** keep plates translucent near-black (0.66–0.86) with hairline borders, and leave the car's centre clear in the garage. A plate that covers the car outright is solid (#090b0f) and the car behind it is held still.
- **Do** turn a choice into a game-menu control (arrow selector, stepper, toggle tiles) with a dim rule note under its name; keep the native field hidden as the source of truth.
- **Do** mark the current choice in white (fill with ink text, or border and stroke), never with a glow.
- **Do** give every 3D or motion effect a Low or reduced-motion path; transitions collapse under `prefers-reduced-motion`.
- **Do** use the shared ease `cubic-bezier(0.16, 1, 0.3, 1)` for state changes (0.2–0.3s for controls, 0.45–0.6s for step and drawer moves).

### Don't:
- **Don't** add `backdrop-filter` to panels; the drawer is the only blurred surface.
- **Don't** introduce a second accent hue, or use green, amber or ping colours as decoration.
- **Don't** fall back to the web-form lobby of three equal dark cards; in the garage the car is the screen, and in the race lobby the three columns keep distinct jobs and widths around the setup panel.
- **Don't** show a native select chevron or number spinner in the lobby.
- **Don't** use the F1 timing colours (purple, personal-best green, yellow) or the pit blue outside timing and pit states.
- **Don't** add a HUD readout that repeats one already on screen (position lives in the timing box, ping behind F3).
- **Don't** put red on borders, headings or panel chrome.

## HUD (in-race overlays)

**North Star: "Edges only, nothing twice."** The race overlays carry the lobby's world onto the track: the same Saira caps, near-black unblurred plates with hairlines, skewed broadcast ticks and team colour for identity. They are an Operate surface read at 300 km/h, so the middle of the screen is the road, and every readout appears once.

- **Placement (the F1 game layout):** timing tower top left (RACE / QUALIFYING, a LAP x / y band, then the five cars around you with full names, ringed tyre letter and gap; T switches gaps, announced by a banner), your timing box top right (S1–S3 strip that fills with timing colours, position / total and the running lap over a team-colour underline, then BEST and PREVIOUS once they exist), the dash bottom centre (the F1 game's: a round near-black backing with no plate edge, the throttle arc on the left and the brake arc on the right filling from the bottom with the pedals the car really used, 15 rev lights across the top, the gear, the speed under it, DRS under that; in the cockpit only the arcs and DRS stay, beside the wheel), the tyre widget bottom right (the compound ring with its wear round it, the compound name and the wear left), the plate-less track map bottom left with the pit-stop card and fastest-lap card above it, the host menu ≡ bottom right, the start lights as five round lamps. Messages stack top centre in `#hud-msgs`; the coach line and entry cue sit above the dash. Car name tags are a dark plate with a team tick and the name in caps.
- **Removed as redundant:** the POS / PING / LAP strip (position lives in the timing box, ping in F3, lap in the tower), AI and help tags in the tower (they stay in the classification), the fastest-lap row and session-best sector times in the dash (the purple card and tower stopwatch say it), the GEAR label, the DRS hint unless DRS can open, the tyre plan until a stop is called, the BOX button for keyboards until called (B), and "PIT LANE" in the session clock (the limiter slab says it).
- **Sizing:** everything inside `#hud` is em from `font-size: clamp(11px, 1.85vh, 17px)`; `--pad` is fixed at 1.4 of that so every edge inset matches. Radii scale with it (0.2–0.6em), which is why HUD radii are em, not the lobby's px steps.
- **Message slab:** plate-deep fill, hairline, and a skewed 0.32em tone tick in front: red for trouble, amber for warnings, pit blue for pit and box, green for good news from the stewards, white for neutral confirmations.
- **Timing colours:** purple session best, green personal best, yellow no improvement, grey invalid; on sector bars, the sector flash, lap times and the tower only.
- **Formation lap:** the tower head reads FORMATION LAP (no LAP band), the timing box shows no lap time, the session bar counts GRID FORMING · 0:30 once the first human is parked. Back at the grid a stop gauge sits above the dash: `P<n>`, a bar filling toward the mark, the distance left; green inside 1 m, alert red past the mark, IN POSITION when held. The player's own grid slot is outlined in their team colour (flat, unlit, pulsing until held).
- **Start lights:** the F1 gantry, five black pods of two lamps each.
- **Pedal arcs:** throttle green (`--go`) and brake red (#ff3b30) are the broadcast's telemetry colours: signals like the timing colours, used nowhere else on the dash.
- **Loading screen** (`#loading`, js/loading.js), from game_init until the player continues: the boot screen's console language. The player's team car (`public/boot/<team>.webp`) full screen with a slow 30s push-in, darkened toward the bottom left and the top right. Top left the brand; top right the circuit outline from the start line, the loaded share drawn in the team colour. Bottom left the circuit's name (italic 800 caps, up to 6rem), the session in tracked caps behind a skewed team-colour tick (length, laps or Qualifying, day or night) and a controls tip, which becomes "Press any key to continue" (italic caps, breathing) once ready. Bottom right the stage line, the italic percentage and a 3px meter, red then green, over the makers (circuit credit, cars, game). The player's car takes no input under it (game3d.js handsOff).
- **Full-screen moments:** classification and session panel are lobby plates (0.92) with a white headline, hairline rows, the pos box inverted for you; the countdown label is a white skewed plate.

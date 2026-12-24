# Angelika's standing Rear Kick «Раз, два!» (#1097)

Game-camera captures from the local preview of this branch. Viewport
1366×768 (mobile capture 360×800 viewport emulation), locale RU, street
difficulty, training dummy in the stand's own training mode. The pinned source
package is `handoff/fighters/angelika/normals-v1` at
`296c881d02e91ff0226b3594fd10f9af1b8e09d4`: the normal-speed
`gifs/rehearsal-kick.gif`, its 4× `gifs/rehearsal-kick-slow.gif`, the
frame-by-frame `audit/rehearsal-kick.jpg` and `audit/rehearsal-kick-overlay.jpg`,
`registration.json`, and the exact source PNGs `poses/idle-a.png`,
`poses/rear-load.png` and `poses/rehearsal-kick.png`. The lossless runtime
ledger is `assets/prototypes/gameplay/angelika-rehearsal-kick-v1/runtime-assets.json`;
the exporter is `assets/prototypes/gameplay/angelika-rehearsal-kick-v1/export_runtime.py`.

| File | Seat / surface | State |
| --- | --- | --- |
| `angelika-rehearsal-kick-windup-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Preparation cel (`rear-load`): bent-knee chamber with the front supporting slipper planted |
| `angelika-rehearsal-kick-contact-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Contact cel (`rehearsal-kick`): the waist-height slipper lands one mid for −12 |
| `angelika-rehearsal-kick-recovery-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Recovery cel: the rear-load return draws while the hit reaction plays |
| `angelika-rehearsal-kick-aftermath-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Usable recovery back on the idle stance |
| `angelika-rehearsal-kick-boundary-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Close contact at the normal 140 px body separation resolves one strike |
| `angelika-rehearsal-kick-guard-p1-1366x768-ru.png` | P1 Angelika vs Boxer | The training dummy's standing guard holds the single mid contact without health damage |
| `angelika-rehearsal-kick-whiff-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Contact cel fired beyond the reach: the chambered preparation, waist-height extension and planted support read cleanly |
| `angelika-rehearsal-kick-whiff-arena-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Whiff aftermath: no health change and the seat returns to idle |
| `angelika-rehearsal-kick-crouch-sweep-route-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Held Down + Rear Kick takes the #1101 crouched rear-kick sweep route; the standing kick itself needs the plain neutral press |
| `angelika-rehearsal-kick-idle-p2-mirrored-1366x768-ru.png` | P2 Angelika vs Boxer | Second seat mirrors the right-facing kit to face left |
| `angelika-rehearsal-kick-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=angelika&id=angelikaRehearsalKick&out=hit` | Registered scene scrubbed to its contact cel (`data-sprite=angelikaRehearsalKick-2`) |
| `angelika-rehearsal-kick-viewer-whiff-1366x768-ru.png` | Viewer `out=whiff` | The same contact drawing with the target clear of the kick |
| `angelika-rehearsal-kick-viewer-hit-side-m1-1366x768-ru.png` | Viewer `&side=-1` | The same contact scene mirrored to the opposite facing |
| `angelika-rehearsal-kick-viewer-whiff-side-m1-1366x768-ru.png` | Viewer `out=whiff&side=-1` | Mirrored isolated contact drawing: bent knee, waist-height extension and front supporting slipper |
| `angelika-rehearsal-kick-touch-p1-360x800-ru.png` | P1 Angelika vs Boxer, touch viewport | Real touch taps on the remappable Rear Kick panel control start the rehearsal kick and land its single contact |

## Animation Viewer hitboxes

Full 1366×768 Russian viewport, 1.5× zoom, frame 23 (the whiff contact cel)
with hitboxes enabled.

- [Before at `9918df42`, facing right](viewer-boxes-before-right.png).
- [After the projection correction, facing right](viewer-boxes-after-right.png).
- [After the projection correction, facing left](viewer-boxes-after-left.png).

The cyan hurtboxes now follow the sprite. The red contact box covers the
slipper in both facings. The browser test checks body and contact height,
mirroring, and the absence of an active box in preparation and recovery.

## Review notes

- Captures regenerated for the current merge head after the four base-conflict
  rounds: the staged Angelika kit now carries nine attacks at rules identity
  150, the plain Light press alternates the granted near/far sides (#1093,
  #1094) and the held Down + Rear Kick press takes the #1101 crouched sweep
  route. The rehearsal kick's own plain-neutral-press route, cels, timing and
  measured contact are unchanged by those merges.
- The exact three approved cels replay `idle-a → rear-load →
  rehearsal-kick → rear-load → idle-a` through the pinned preview rhythm
  (`150 ms` preparation, `90 ms` contact, `140 ms` return), with the held
  contact recoil and Angelika idle settle: combat clip durations `windup
  0.15 s → active 0.09 s → settle 0.10 s → recovery 0.14 s → recovery
  0.10 s`. The windup and both recovery cels stay inactive; the total committed
  clip is `0.58 s` with `0.34 s` after the active window. The three-cel clip
  reuses the exact base `angelika-0.webp` for its opening and registers
  `rear-load` at the pinned scale `0.403` / anchor `99.199, 786` and
  `rehearsal-kick` at `0.269` / `122.015, 1161`.
- The pinned preflight PASS keeps face, hair and slipper identity in the
  approved world ranges for both new cels (`rear-load` face `23.64`,
  hair `58.80`, slipper `53.35`; `rehearsal-kick` face `25.59`, hair
  `68.25`, slipper `52.62` world px). Both declare `projectedSupport: "front"`
  and the supporting slipper stays on the shared ground line
  (`sole_above_anchor` `0.403` and `0.269` world px). The preparation stays
  compact (`front` `205.9`, crown `311.5`) and the contact adds one short
  waist-height extension (`front` `227.3`, crown `308.8`), with the back
  silhouette pulled in from `-35.1` to `-29.6` for the upper-body
  counterbalance.
- The active mid zone (`[193.7, 149.0, 227.3, 193.1]`) is the measured kick
  slipper/ankle around the pinned contact point (`223.3, 178.9` scene px,
  source `[952, 496]`). It covers the marked contact at waist height, reaches a
  body at the shared 140 px separation, and gives a catalog reach of `292.3` px.
  One execution resolves one hit, block or whiff with the shared kick tuning
  (`damage 12, level mid, push 40, hitstun 0.4 s, hitstop 0.05–0.075 s,
  reaction heavy, lift 0`). The planted root declares no advance or slide and
  stays fixed at the arena wall and in close contact.
- The declared Rear Kick button answers the plain neutral grounded standing
  press through the shared standing melee route on the remappable keyboard,
  API-emulated pad (`rearKick` button 3) and DEV touch panel; the held Down +
  Rear Kick press takes the #1101 crouched sweep route, while held sideways or
  Up directions, the guard, airborne presses and undeclared buttons are refused
  before the buffer. The kick never changes the Light hand selector or the
  generic heavy hand, leaves no duplicate damage on Retry, and a partial
  installation without the grant refuses it. The fixed-step suite
  (`tests/angelika-rehearsal-kick.test.ts`) pins the clip registration, pinned
  checksums and lossless ledger, identity scale, planted grounding, active
  window boundaries, state refusals, single contact, guard/whiff recovery,
  boundary and wall behavior, side-selector invariance and fresh-round reset;
  the browser spec (`tests/angelika-rehearsal-kick.spec.ts`) pins the real DEV
  inputs and captures.
- `RULES_IDENTITY_VERSION` is `150`; the public pickers and Story queue keep
  their staged placeholders until #1090, and the named CPU policy stays #1091
  (the neutral CPU seat still starts nothing). No independent visual review has
  been recorded for this head yet.

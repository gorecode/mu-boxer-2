# Angelika crouching Lead Kick «Ноги убери» (#1100)

Integration evidence for the staged Angelika's held Down + Lead Kick
crouching attack. The approved package is
`handoff/fighters/angelika/normals-v1`, pinned at
`296c881d02e91ff0226b3594fd10f9af1b8e09d4`:

- normal GIF `gifs/crouch-slip-nudge.gif`, 4× GIF
  `gifs/crouch-slip-nudge-slow.gif`, frame review
  `audit/crouch-slip-nudge.jpg`, and the exact source sheet
  `source/crouch-kicks.png`;
- registration `registration.json`: `crouch` reuses the #1092 base crouch
  (base anchor `[214, 549]`, scale `0.429`); `low-kick-load` (anchor
  `[419.545, 714]`, scale `0.323`) and `crouch-slip-nudge` (anchor
  `[381.545, 661]`, scale `0.323`, marked contact `[654, 601]`) keep the
  handoff anchors and scales verbatim;
- runtime export script
  `assets/prototypes/gameplay/angelika-crouch-slip-nudge-v1/export_runtime.py`
  and hash ledger
  `assets/prototypes/gameplay/angelika-crouch-slip-nudge-v1/runtime-assets.json`;
- lossless runtime cels
  `scene-lab/public/art/fight/angelika-crouch-slip-nudge-0.webp`
  (byte-identical to the base `angelika-6.webp` crouch),
  `angelika-crouch-slip-nudge-1.webp` and
  `angelika-crouch-slip-nudge-2.webp`, registered in
  `scene-lab/public/art/fight/manifest.json`.

The ledger records source and exported hashes plus decoded RGBA/alpha/opaque
digests. The reused crouch opening keeps both soles on the registered floor
line; the low-kick-load preparation opens both soles (`-37.22 / 39.64` preview
px); the crouch-slip-nudge contact keeps the visible rear supporting sole on
the floor at `registeredSolePreviewPx -37.22` while the working slipper
projects forward near the floor. The measured attack cels stay at or below the
base crouch crown (`226.7` and `209.3` world px vs `230.4`) and below the
standing shoulder band (`235.4`).

## Runtime timing, collision and input

- Clip `angelikaCrouchSlipNudge` (three cels, registered set of three):
  - windup `low-kick-load` (pose 1) `0.07 s`;
  - active `crouch-slip-nudge` (pose 2) `0.07 s`, active window `0.07..0.14 s`;
  - settle recoil holds pose 2 for `0.09 s`;
  - recovery replays `low-kick-load` (pose 1) `0.09 s`, then the reused base
    crouch (pose 0) `0.10 s`; total recovery `0.28 s`, full clip `0.42 s`.
  This follows the pinned preview rhythm (prepare 70 ms → contact 70 ms →
  return 90 ms) with the same readable recoil convention as the other
  three-cel light clips.
- Tuning: damage `9`, level `low`, push `18`, hitstun `0.32`, stop
  `[0.04, 0.065]`, reaction `light`, lift `0`, no `advance` and no `slide` —
  the anchored root stays planted through the whole clip and the contact is a
  clean light hit, not the swept knockdown.
- Marked contact maps to world `(88.0, 19.4)`; the active zone is the measured
  front-slipper contact window at the marked point:
  `left 79.0, bottom 18.4, right 89.3, top 28.4` (short reach `154.3`). The
  visible rear slipper stays on the shared ground line; the preparation,
  recoil and return carry no active box.
- Input: held Down + Lead Kick routes through the shared crouched melee route
  (`stance: crouched, entry: standalone, transition: hold`) on keyboard
  (including remapped Lead Kick), emulated pad and touch. Releasing Down before
  the command returns to the standing toe-nudge route and refuses the crouched
  nudge; releasing Down after startup keeps the committed low clip through
  recovery. Neutral Lead Kick keeps the standing `angelikaToeNudge` grant; the
  crouching route never spends the Light hand selector, the generic
  `crouchSweep` knockdown grant stays absent, and a guard press or airborne
  press starts nothing. No move catalog alternate: one new grant
  `angelikaCrouchSlipNudge`, one declared command button `leadKick`, no
  recipe/series, no extra state or CPU policy. The named CPU proof stays #1091
  and the public release stays #1090.

## Visual capture and tracking

The runtime captures were taken from the local preview at the real DEV fight
stand and Animation Viewer routes with the Playwright clock and real
keyboard/touch input. Composition reference:
`handoff/fighters/angelika/normals-v1/audit/crouch-slip-nudge.jpg`; runtime
cels at their registered anchors and measured boxes vs captures are overlaid
in `comparison-against-pinned-references.png`.

| File | Surface / state |
| --- | --- |
| `comparison-against-pinned-references.png` | Pinned audit sheet, runtime cels at registered world scale with measured envelopes/low shoe zone, and captioned DEV captures |
| `angelika-crouch-slip-nudge-crouch-entry-p1-1366x768-ru.png` | P1 right-facing Angelika enters the declared crouch (`down`) |
| `angelika-crouch-slip-nudge-windup-p1-1366x768-ru.png` | Windup: `low-kick-load` pose 1 |
| `angelika-crouch-slip-nudge-contact-p1-1366x768-ru.png` | Active contact `crouch-slip-nudge` pose 2; single −9 hit against the idle dummy |
| `angelika-crouch-slip-nudge-recovery-p1-1366x768-ru.png` | Recovery begins on the `low-kick-load` return cel |
| `angelika-crouch-slip-nudge-aftermath-p1-1366x768-ru.png` | Down released during recovery; idle restored and root unchanged |
| `angelika-crouch-slip-nudge-held-crouch-p1-1366x768-ru.png` | Held Down returns to crouch pose 6; a held Lead Kick never repeats |
| `angelika-crouch-slip-nudge-guard-refused-p1-1366x768-ru.png` | Held low guard refuses Lead Kick without starting or buffering an action |
| `angelika-crouch-slip-nudge-down-released-startup-p1-1366x768-ru.png` | Down released after startup; committed low contact still plays |
| `angelika-crouch-slip-nudge-low-block-p1-1366x768-ru.png` | Training low guard holds the low contact (health unchanged) |
| `angelika-crouch-slip-nudge-whiff-p1-1366x768-ru.png` | Far whiff at the active cel |
| `angelika-crouch-slip-nudge-whiff-arena-p1-1366x768-ru.png` | Whiff completes with usable recovery and held crouch |
| `angelika-crouch-slip-nudge-idle-p2-mirrored-1366x768-ru.png` | P2 mirrored idle in the second seat |
| `angelika-crouch-slip-nudge-viewer-hit-1366x768-ru.png` | Animation Viewer hit scene at active contact |
| `angelika-crouch-slip-nudge-viewer-whiff-1366x768-ru.png` | Animation Viewer whiff scene at active contact |
| `angelika-crouch-slip-nudge-viewer-hit-side-m1-1366x768-ru.png` | Mirrored facing (`side=-1`) hit at active contact |
| `angelika-crouch-slip-nudge-viewer-whiff-side-m1-1366x768-ru.png` | Mirrored facing (`side=-1`) whiff at active contact |
| `angelika-crouch-slip-nudge-touch-p1-360x800-ru.png` | Mobile touch panel: held Down touch + Lead Kick tap active contact |
| `angelika-crouch-slip-nudge-contact-320x568-ru.png` … `contact-1920x1080-ru.png` | Required viewports: 320×568, 390×844, 844×390 (low landscape), 768×1024, 1366×768, 1920×1080 |
| `angelika-crouch-slip-nudge-contact-1366x768-en.png` | English HUD naming `MOVE YOUR LEGS` at active contact |

## Checks performed

- `cd scene-lab && npm run typecheck` — TypeScript and fighter-handoff check.
- `cd scene-lab && npm run lint` — ESLint clean.
- `cd scene-lab && npm run build` — production Vite build.
- Targeted unit suites (`node --test`): `angelika-crouch-slip-nudge.test.ts`,
  `angelika-fighter.test.ts`, `angelika-toe-nudge.test.ts`,
  `angelika-crouch-shoo.test.ts`, `angelika-shoulder-bump.test.ts`,
  `angelika-far-backhand.test.ts`, `animation-viewer.test.ts`,
  `animation-viewer-preview.test.ts`, `dummy-recorder.test.ts`,
  `sprite-sets.test.ts`, `guide.test.ts` — all passing. The catalog, route,
  pinned hashes and lossless WebPs, measured envelopes and low slipper zone,
  both seats/facings, active/inactive boundaries, short-range boundary,
  standing vs crouching guard, distinct standing toe-nudge and swept-knockdown
  paths, selector/crouch preservation, refusal boundaries, partial grants and
  fresh-round retry are covered.
- Playwright: `tests/angelika-crouch-slip-nudge.spec.ts` (desktop and mobile
  projects), all passing.
- The sparse task checkout leaves four unrelated pre-existing fixture suites
  unable to read their out-of-scope LFS assets (slider audio cues, walk
  preview source frames, worker dirt/shove source PNGs); every suite covering
  this change passed.

## Review notes

- The final runtime captures show the same low crouched identity and front
  slipper flick as the pinned normal/4× GIFs and frame-review board, with the
  visible supporting slipper anchored on the floor line and the working shoe
  leading the low contact; the upper body counters and the free hand stays by
  the support.
- Both facings were reviewed: P1 plays the canonical right-facing kit, P2
  mirrors the same registered envelopes, and the Animation Viewer `side=-1`
  captures mirror the contact/whiff drawings and boxes.
- The active low window is single (one contact event, one block/whiff
  resolution) and the recoil/return leaves a readable recovery window; the
  drawn contact point and phased boxes are matched across source, ledger,
  catalog and runtime geometry tests.
- The public versus/practice pickers, Story `service` placeholder and named
  CPU policy remain unchanged for #1090/#1091.

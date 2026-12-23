# Angelika crouching rear-kick sweep «Сцена закрыта» (#1101)

Integration evidence for the staged Angelika's held Down + Rear Kick crouching
attack. The approved package is `handoff/fighters/angelika/normals-v1`, pinned
at `296c881d02e91ff0226b3594fd10f9af1b8e09d4`:

- normal GIF `gifs/crouch-sweep.gif`, 4× GIF `gifs/crouch-sweep-slow.gif`,
  frame review `audit/crouch-sweep.jpg`, and the exact source sheets
  `source/sweep-load.png` and `source/sweep-contact.png`;
- registration `registration.json`:
  `crouch` reuses the #1092 base crouch (base anchor `[214, 549]`, scale
  `0.429`); `sweep-load` (anchor `[720.3, 1378]`, scale `0.165`) and
  `crouch-sweep` (anchor `[600.048, 1284]`, scale `0.167`, marked contact
  `[1066, 1197]`) keep the handoff anchors and scales verbatim;
- runtime export script
  `assets/prototypes/gameplay/angelika-crouch-sweep-v1/export_runtime.py` and
  hash ledger `assets/prototypes/gameplay/angelika-crouch-sweep-v1/runtime-assets.json`;
- lossless runtime cels `scene-lab/public/art/fight/angelika-crouch-sweep-0.webp`
  (byte-identical to the base `angelika-6.webp` crouch),
  `angelika-crouch-sweep-1.webp` and `angelika-crouch-sweep-2.webp`, registered
  in `scene-lab/public/art/fight/manifest.json`.

The ledger records source and exported hashes plus decoded RGBA/alpha/opaque
digests. Both attack anchors keep both slippers on the registered floor line
(`sole_above_anchor` `0.0` and `0.17` world px), the attack cels stay at or
below the base crouch crown (`225.4` and `212.4` world px vs `230.4`), below
the standing shoulder band edge (`235.4`), and the rear support stays the
registered `projectedSupport: rear` under the folded knee. The pinned
composition, phase order and contact mark are overlaid on the runtime cels and
DEV captures in `comparison-against-pinned-references.png`.

## Runtime timing, collision and input

- Clip `angelikaCrouchSweep` (three cels, registered set of three):
  - windup `sweep-load` (pose 1) `0.14 s`;
  - active `crouch-sweep` (pose 2) `0.09 s`, active window `0.14..0.23 s`;
  - settle recoil holds pose 2 for `0.10 s`;
  - recovery replays `sweep-load` (pose 1) `0.14 s`, then the reused base
    crouch (pose 0) `0.10 s`; total recovery `0.34 s`, full clip `0.57 s`.
  This follows the pinned preview rhythm (load 150 ms → contact 100 ms →
  return 160 ms) on the shared low-sweep row: the slow visible preparation and
  the long recovery distinguish it from the three-cel light clips.
- Tuning: damage `18`, level `low`, push `65`, hitstun `0.65`, stop
  `[0.055, 0.085]`, reaction `down` (the ordinary knockdown and wake-up on a
  clean hit), lift `0`, no `advance` and no `slide` — the anchored root stays
  planted through the whole clip, and the row matches the game's existing
  crouching sweeps (`banditLowSweep`, #1059, `grandmaLowSweep`).
- Marked contact maps to world `(77.8, 14.5)`; the active zone is the measured
  sweeping-slipper contact window at the marked floor-level point:
  `left 73.1, bottom 13.0, right 79.3, top 19.2` (`range = 144.3`). The tip
  stays under the crouched body line, so the real reach is the minimum body
  gap `140`: at that spacing the marked slipper meets the target's low band in
  both facings, and the Animation Viewer stages the honest hit scene at that
  measured spacing. Only a crouching guard holds the low band; the standing
  guard falls. The preparation and return carry no active box.
- Input: held Down + Rear Kick routes through the shared crouched melee route
  (`stance: crouched, entry: standalone, transition: hold`) on keyboard
  (including remapped Rear Kick), emulated pad and touch. Releasing Down
  before the command refuses; releasing Down after startup keeps the committed
  low clip through recovery and then follows the live stance. The plain
  neutral Rear Kick answers nothing while no standing rear kick is staged and
  never moves the standing Light hand selector; the kick never reaches the
  buffer under a held guard, and cancelled and airborne presses leave no
  buffered action.
- No move catalog alternate: one new grant `angelikaCrouchSweep`, one declared
  command button `rearKick` (joining the declared `light`, `heavy` and
  `leadKick`), no recipe/series, no extra state or CPU policy. The named CPU
  proof stays #1091 and the public release stays #1090.

## Visual capture and tracking

The runtime captures were taken from the local preview at the real DEV fight
stand and Animation Viewer routes with the Playwright clock and real
keyboard/touch input. Composition reference:
`handoff/fighters/angelika/normals-v1/audit/crouch-sweep.jpg`; runtime cels at
their registered anchors and measured boxes vs captures are overlaid in
`comparison-against-pinned-references.png`.

| File | Surface / state |
| --- | --- |
| `angelika-crouch-sweep-crouch-entry-p1-1366x768-ru.png` | DEV stand, held crouch pose 6 before the press |
| `angelika-crouch-sweep-windup-p1-1366x768-ru.png` | DEV stand, windup draws `sweep-load` (pose 1) |
| `angelika-crouch-sweep-contact-p1-1366x768-ru.png` | DEV stand, active contact draws pose 2, clean low −18 with the ordinary knockdown at the gameplay camera |
| `angelika-crouch-sweep-recovery-p1-1366x768-ru.png` | DEV stand, recovery returns through `sweep-load` |
| `angelika-crouch-sweep-aftermath-p1-1366x768-ru.png` | DEV stand, Down released during recovery returns to the idle stance after the defender wakes up |
| `angelika-crouch-sweep-held-crouch-p1-1366x768-ru.png` | Held buttons past the clip: one hit, then the held crouch |
| `angelika-crouch-sweep-down-released-startup-p1-1366x768-ru.png` | Down released after startup keeps the committed clip |
| `angelika-crouch-sweep-guard-p1-1366x768-ru.png` | Crouching dummy guard holds the low contact |
| `angelika-crouch-sweep-whiff-p1-1366x768-ru.png` | Far press whiffs, contact empty |
| `angelika-crouch-sweep-whiff-arena-p1-1366x768-ru.png` | Whiff arena framing at the gameplay camera |
| `angelika-crouch-sweep-idle-p2-mirrored-1366x768-ru.png` | Second seat mirrors the right-facing kit to face left |
| `angelika-crouch-sweep-viewer-hit-1366x768-ru.png` | Animation Viewer `hit` at the contact step |
| `angelika-crouch-sweep-viewer-whiff-1366x768-ru.png` | Animation Viewer `whiff` at the contact step |
| `angelika-crouch-sweep-viewer-hit-side-m1-1366x768-ru.png` | Animation Viewer `hit`, mirrored side −1 |
| `angelika-crouch-sweep-viewer-whiff-side-m1-1366x768-ru.png` | Animation Viewer `whiff`, mirrored side −1 |
| `angelika-crouch-sweep-touch-p1-360x800-ru.png` | Touch panel: held Down + Rear Kick tap lands the contact |
| `angelika-crouch-sweep-contact-<WxH>-ru.png` | Contact framed at 320×568, 390×844, 844×390, 768×1024, 1366×768, 1920×1080 |
| `angelika-crouch-sweep-contact-1366x768-en.png` | EN HUD names «Сцена закрыта» as `SCENE CLOSED` |

## Automated checks

- `npm run check` in `scene-lab/` — typecheck, lint, 2887 unit tests (14 new
  in `tests/angelika-crouch-sweep.test.ts`) and the production build.
- `npx playwright test tests/angelika-crouch-sweep.spec.ts` — the 12 browser
  scenarios behind the captures above (desktop and mobile projects).

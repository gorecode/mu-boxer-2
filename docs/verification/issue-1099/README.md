# Angelika crouching rising elbow «В очередь» (#1099)

Integration evidence for the staged Angelika's held Down + Heavy crouching
attack. The approved package is `handoff/fighters/angelika/normals-v1`, pinned
at `296c881d02e91ff0226b3594fd10f9af1b8e09d4`:

- normal GIF `gifs/crouch-elbow.gif`, 4× GIF `gifs/crouch-elbow-slow.gif`,
  frame review `audit/crouch-elbow.jpg`, and the exact source sheet
  `source/crouch-hands.png`;
- registration `registration.json`:
  `crouch` reuses the #1092 base crouch (base anchor `[214, 549]`, scale
  `0.429`); `low-hand-load` (anchor `[269.775, 713]`, scale `0.324`) and
  `crouch-elbow` (anchor `[261.775, 708]`, scale `0.324`, marked contact
  `[553, 256]`) keep the handoff anchors and scales verbatim;
- runtime export script
  `assets/prototypes/gameplay/angelika-crouch-elbow-v1/export_runtime.py` and
  hash ledger `assets/prototypes/gameplay/angelika-crouch-elbow-v1/runtime-assets.json`;
- lossless runtime cels `scene-lab/public/art/fight/angelika-crouch-elbow-0.webp`
  (byte-identical to the base `angelika-6.webp` crouch),
  `angelika-crouch-elbow-1.webp` and `angelika-crouch-elbow-2.webp`, registered
  in `scene-lab/public/art/fight/manifest.json`.

The ledger records source and exported hashes plus decoded RGBA/alpha/opaque
digests. Both attack anchors keep both slippers on the registered floor line
(`sole_above_anchor = 0.324` world px), and the attack cels stay at or below
the base crouch crown (`227.1` and `225.2` world px vs `230.4`), below the
standing shoulder band edge (`235.4`). The pinned composition, phase order and
contact mark are overlaid on the runtime cels and DEV captures in
`comparison-against-pinned-references.png`.

## Runtime timing, collision and input

- Clip `angelikaCrouchElbow` (three cels, registered set of three):
  - windup `low-hand-load` (pose 1) `0.12 s`;
  - active `crouch-elbow` (pose 2) `0.09 s`, active window `0.12..0.21 s`;
  - settle recoil holds pose 2 for `0.09 s`;
  - recovery replays `low-hand-load` (pose 1) `0.12 s`, then the reused base
    crouch (pose 0) `0.10 s`; total recovery `0.31 s`, full clip `0.52 s`.
  This follows the pinned preview rhythm (prepare 120 ms → contact 90 ms →
  return 130 ms) and the readable recoil convention of the crouching-heavy
  row: the visible windup and the longer recovery distinguish it from the
  three-cel light clips.
- Tuning: damage `14`, level `mid`, push `36`, hitstun `0.42`, stop
  `[0.055, 0.085]`, reaction `heavy`, lift `0`, no `advance` and no `slide` —
  the anchored root stays planted through the whole clip, and the heavy row
  matches the game's existing crouching rising heavy (`banditLowRising`,
  #1057).
- Marked contact maps to world `(94.4, 146.4)`; the active zone is the
  measured folded-arm contact window at the marked point — the outer point of
  the elbow, with the other hand below the attack:
  `left 85.3, bottom 137.1, right 98.2, top 155.5` (`range = 163.2`). The hit
  zone follows the elbow instead of the hand; the crouch silhouette and both
  soles stay grounded; the preparation and return carry no active box.
- Input: held Down + Heavy routes through the shared crouched melee route
  (`stance: crouched, entry: standalone, transition: hold`) on keyboard
  (including remapped Heavy), emulated pad and touch. Releasing Down before
  the command refuses; releasing Down after startup keeps the committed low
  clip through recovery and then follows the live stance. The plain neutral
  Heavy keeps its installed standing shoulder bump route (#1095) and never
  moves the standing Light hand selector; Heavy never reaches the buffer
  under a held guard, and cancelled and airborne presses leave no buffered
  action.
- No move catalog alternate: one new grant `angelikaCrouchElbow`, one declared
  command button `heavy` (joining the declared `light` and `leadKick`), no
  recipe/series, no extra state or CPU policy. The named CPU proof stays
  #1091 and the public release stays #1090.

## Visual capture and tracking

The runtime captures were taken from the local preview at the real DEV fight
stand and Animation Viewer routes with the Playwright clock and real
keyboard/touch input. Composition reference:
`handoff/fighters/angelika/normals-v1/audit/crouch-elbow.jpg`; runtime cels at
their registered anchors and measured boxes vs captures are overlaid in
`comparison-against-pinned-references.png`.

| File | Surface / state |
| --- | --- |
| `angelika-crouch-elbow-crouch-entry-p1-1366x768-ru.png` | DEV stand, held crouch pose 6 before the press |
| `angelika-crouch-elbow-windup-p1-1366x768-ru.png` | DEV stand, windup draws `low-hand-load` (pose 1) |
| `angelika-crouch-elbow-contact-p1-1366x768-ru.png` | DEV stand, active contact draws pose 2, clean hit −14 at the gameplay camera |
| `angelika-crouch-elbow-recovery-p1-1366x768-ru.png` | DEV stand, recovery returns through `low-hand-load` |
| `angelika-crouch-elbow-aftermath-p1-1366x768-ru.png` | DEV stand, Down released during recovery returns to the idle stance |
| `angelika-crouch-elbow-held-crouch-p1-1366x768-ru.png` | Held buttons past the clip: one hit, then the held crouch |
| `angelika-crouch-elbow-neutral-shoulder-bump-p1-1366x768-ru.png` | Neutral Heavy keeps its installed standing shoulder bump (#1095) |
| `angelika-crouch-elbow-down-released-startup-p1-1366x768-ru.png` | Down released after startup keeps the committed clip |
| `angelika-crouch-elbow-guard-p1-1366x768-ru.png` | Standing dummy guard holds the mid contact |
| `angelika-crouch-elbow-whiff-p1-1366x768-ru.png` | Far press whiffs, contact empty |
| `angelika-crouch-elbow-whiff-arena-p1-1366x768-ru.png` | Whiff arena framing at the gameplay camera |
| `angelika-crouch-elbow-idle-p2-mirrored-1366x768-ru.png` | Second seat mirrors the right-facing kit to face left |
| `angelika-crouch-elbow-viewer-hit-1366x768-ru.png` | Animation Viewer `hit` at the contact step |
| `angelika-crouch-elbow-viewer-whiff-1366x768-ru.png` | Animation Viewer `whiff` at the contact step |
| `angelika-crouch-elbow-viewer-hit-side-m1-1366x768-ru.png` | Animation Viewer `hit`, mirrored side −1 |
| `angelika-crouch-elbow-viewer-whiff-side-m1-1366x768-ru.png` | Animation Viewer `whiff`, mirrored side −1 |
| `angelika-crouch-elbow-touch-p1-360x800-ru.png` | Touch panel: held Down + Heavy tap lands the contact |
| `angelika-crouch-elbow-contact-<WxH>-ru.png` | Contact framed at 320×568, 390×844, 844×390, 768×1024, 1366×768, 1920×1080 |
| `angelika-crouch-elbow-contact-1366x768-en.png` | EN HUD names «В очередь» as `TO THE QUEUE` |

## Automated checks

- `npm run check` in `scene-lab/` — typecheck, lint, 2859 unit tests (14 new
  in `tests/angelika-crouch-elbow.test.ts`) and the production build.
- `npx playwright test tests/angelika-crouch-elbow.spec.ts` — the 12 browser
  scenarios behind the captures above (desktop and mobile projects).

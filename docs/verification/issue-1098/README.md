# Angelika crouching light palm shove «Не мешай» (#1098)

Integration evidence for the staged Angelika's held Down + Light crouching
attack. The approved package is `handoff/fighters/angelika/normals-v1`, pinned
at `296c881d02e91ff0226b3594fd10f9af1b8e09d4`:

- normal GIF `gifs/crouch-shoo.gif`, 4× GIF `gifs/crouch-shoo-slow.gif`,
  frame review `audit/crouch-shoo.jpg`, and the exact source sheet
  `source/crouch-hands.png`;
- registration `registration.json`:
  `crouch` reuses the #1092 base crouch (base anchor `[214, 549]`, scale
  `0.429`); `low-hand-load` (anchor `[269.775, 713]`, scale `0.324`) and
  `crouch-shoo` (anchor `[283.525, 712]`, scale `0.324`, marked contact
  `[643, 215]`) keep the handoff anchors and scales verbatim;
- runtime export script
  `assets/prototypes/gameplay/angelika-crouch-shoo-v1/export_runtime.py` and
  hash ledger `assets/prototypes/gameplay/angelika-crouch-shoo-v1/runtime-assets.json`;
- lossless runtime cels `scene-lab/public/art/fight/angelika-crouch-shoo-0.webp`
  (byte-identical to the base `angelika-6.webp` crouch),
  `angelika-crouch-shoo-1.webp` and `angelika-crouch-shoo-2.webp`, registered
  in `scene-lab/public/art/fight/manifest.json`.

The ledger records source and exported hashes plus decoded RGBA/alpha/opaque
digests. Both attack anchors keep both slippers on the registered floor line
(`sole_above_anchor = 0.324` world px), and the attack cels stay at or below
the base crouch crown (`227.1` and `226.5` world px vs `230.4`), below the
standing shoulder band edge (`235.4`).

## Runtime timing, collision and input

- Clip `angelikaCrouchShoo` (three cels, registered set of three):
  - windup `low-hand-load` (pose 1) `0.06 s`;
  - active `crouch-shoo` (pose 2) `0.07 s`, active window `0.06..0.13 s`;
  - settle recoil holds pose 2 for `0.08 s`;
  - recovery replays `low-hand-load` (pose 1) `0.09 s`, then the reused base
    crouch (pose 0) `0.10 s`; total recovery `0.27 s`, full clip `0.40 s`.
  This follows the pinned preview rhythm (prepare 60 ms → contact 70 ms →
  return 90 ms) with the same readable recoil convention as the other
  three-cel light clips.
- Tuning: damage `9`, level `mid`, push `18`, hitstun `0.32`, stop
  `[0.04, 0.065]`, reaction `light`, lift `0`, no `advance` and no `slide` —
  the anchored root stays planted through the whole clip.
- Marked contact maps to world `(116.5, 161.0)`; the active zone is the
  measured open-palm contact window at the marked point:
  `left 107.4, bottom 151.6, right 123.9, top 170.1` (`range = 188.9`). The
  crouch silhouette and both soles stay grounded; the preparation and return
  carry no active box.
- Input: held Down + Light routes through the shared crouched melee route
  (`stance: crouched, entry: standalone, transition: hold`) on keyboard
  (including remapped Light), emulated pad and touch. Releasing Down before
  the command refuses; releasing Down after startup keeps the committed low
  clip through recovery and then follows the live stance. Neutral Light never
  starts the crouching shove and leaves the standing Light hand selector
  untouched (the standing Light routes belong to their own grants and are not
  installed on this slice). Guard, cancelled/neutral and airborne presses
  leave no buffered action.
- No move catalog alternate: one new grant `angelikaCrouchShoo`, one declared
  command button `light`, no recipe/series, no extra state or CPU policy. The
  named CPU proof stays #1091 and the public release stays #1090.

## Visual capture and tracking

The runtime captures were taken from the local preview at the real DEV fight
stand and Animation Viewer routes with the Playwright clock and real
keyboard/touch input. Composition reference:
`handoff/fighters/angelika/normals-v1/audit/crouch-shoo.jpg`; runtime cels at
their registered anchors and measured boxes vs captures are overlaid in
`comparison-against-pinned-references.png`.

| File | Surface / state |
| --- | --- |
| `comparison-against-pinned-references.png` | Pinned audit sheet, runtime cels at registered world scale with measured envelopes/palm zone, and captioned DEV captures |
| `angelika-crouch-shoo-crouch-entry-p1-1366x768-ru.png` | P1 right-facing Angelika enters the declared crouch (`down`) |
| `angelika-crouch-shoo-windup-p1-1366x768-ru.png` | Windup: `low-hand-load` pose 1 |
| `angelika-crouch-shoo-contact-p1-1366x768-ru.png` | Active contact `crouch-shoo` pose 2; single −9 hit against the idle dummy |
| `angelika-crouch-shoo-recovery-p1-1366x768-ru.png` | Recovery begins on the `low-hand-load` return cel |
| `angelika-crouch-shoo-aftermath-p1-1366x768-ru.png` | Down released during recovery; idle restored and root unchanged |
| `angelika-crouch-shoo-held-crouch-p1-1366x768-ru.png` | Held Down returns to crouch pose 6; a held Light never repeats |
| `angelika-crouch-shoo-down-released-startup-p1-1366x768-ru.png` | Down released after startup; committed contact still plays low |
| `angelika-crouch-shoo-refused-neutral-p1-1366x768-ru.png` | Neutral Light refused on this staged slice; no shove starts |
| `angelika-crouch-shoo-guard-p1-1366x768-ru.png` | Standing guard holds the mid contact (health unchanged) |
| `angelika-crouch-shoo-whiff-p1-1366x768-ru.png` | Far whiff at the active cel |
| `angelika-crouch-shoo-whiff-arena-p1-1366x768-ru.png` | Whiff completes with usable recovery and held crouch |
| `angelika-crouch-shoo-idle-p2-mirrored-1366x768-ru.png` | P2 mirrored idle in the second seat |
| `angelika-crouch-shoo-viewer-hit-1366x768-ru.png` | Animation Viewer hit scene at active contact |
| `angelika-crouch-shoo-viewer-whiff-1366x768-ru.png` | Animation Viewer whiff scene at active contact |
| `angelika-crouch-shoo-viewer-hit-side-m1-1366x768-ru.png` | Mirrored facing (`side=-1`) hit at active contact |
| `angelika-crouch-shoo-viewer-whiff-side-m1-1366x768-ru.png` | Mirrored facing (`side=-1`) whiff at active contact |
| `angelika-crouch-shoo-touch-p1-360x800-ru.png` | Mobile touch panel: held Down touch + Light tap active contact |
| `angelika-crouch-shoo-contact-320x568-ru.png` … `contact-1920x1080-ru.png` | Required viewports: 320×568, 390×844, 844×390 (low landscape), 768×1024, 1366×768, 1920×1080 |
| `angelika-crouch-shoo-contact-1366x768-en.png` | English HUD naming `MOVE ALONG` at active contact |

## Checks performed

- `cd scene-lab && npm run check` — typecheck, lint, unit suite and build.
- `tests/angelika-crouch-shoo.test.ts` — catalog/route/tuning, pinned hashes
  and lossless WebP certification, measured envelopes and palm zone, both
  seats/facings, fixed-step active/inactive boundaries, guard and whiff,
  stance/hand-selector preservation, refusal boundaries, partial grant and
  fresh-round retry.
- Playwright: `tests/angelika-crouch-shoo.spec.ts` (desktop and mobile
  projects), plus `tests/angelika-fighter.spec.ts` and
  `tests/animation-viewer.spec.ts` (both projects) for the base identity and
  shared viewer surfaces.

## Review notes

- The final runtime captures show the same low crouched identity and open-palm
  gesture as the pinned normal/4× GIFs and frame-review board, with the
  supporting feet anchored on the floor line and the working palm leading the
  contact; the opposite hand stays hanging low near the supporting knee.
- Both facings were reviewed: P1 plays the canonical right-facing kit, P2
  mirrors the same registered envelopes, and the Animation Viewer `side=-1`
  captures mirror the contact/whiff drawings and boxes.
- The active mid window is single (one contact event, one block/whiff
  resolution) and the recoil/return leaves a readable recovery window; the
  drawn contact point and phased boxes are matched across source, ledger,
  catalog and runtime geometry tests.
- The public versus/practice pickers, Story `service` placeholder and named
  CPU policy remain unchanged for #1090/#1091.

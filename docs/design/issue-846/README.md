# Issue #846 — Animator knockout cels stay inside the arena walls

Captures are the real Chromium fight canvas at 1366×768, RU locale, on the
stand (`fight.html`) with the combat camera off and the lineup Boxer versus
Animator. The tested revision is the PR head SHA.

## Placement contract

- `manifest.animator[3]` (fall) and `manifest.animator[4]` (grounded) register
  the measured handoff alpha bounds `[49, 8, 1518, 1005]` and
  `[136, 125, 2043, 673]` on their existing frame registrations; the approved
  scale, anchors and vertical registration are unchanged.
- `fitVisibleX` projects those bounds through the real facing transform and
  clamps only the horizontal draw anchor so the complete silhouette stays
  inside the 1600-wide arena, preserving a 10 px edge margin for the renderer's
  impact/landing shake. Simulation position, contact geometry and floor
  contact stay untouched.
- At the right wall the unmirrored grounded cel now ends at 1590 instead of
  1661.26; the mirrored left-wall projection starts at 10 instead of -61.26.

## Browser evidence

`scene-lab/tests/animator-ko-walls.spec.ts` drives normal fights with real
keyboard input: Boxer's Heavies push the Animator into the right wall; on the
left route the Boxer jumps over and walks it into the left wall before the
Heavy KO. The test intercepts every drawn Animator fall/grounded cel through
the live Canvas 2D transform and asserts the visible bounds stay inside
`[0, 1600]`, the airborne cel stays above the floor and the grounded cel rests
on the floor line. Both routes pass and confirm:

| File | Witness |
| --- | --- |
| `animator-fall-airborne-right-1366x768-ru.png` | Airborne fall cel with the Animator at the right wall (`x = 1385`); both ears and the trailing outline are wholly visible. |
| `animator-grounded-right-1366x768-ru.png` | Grounded finish at the right wall; the complete side silhouette rests on the floor with the right edge inside the arena. |
| `animator-fall-airborne-left-1366x768-ru.png` | Mirrored airborne fall cel at the left wall (`x = 215`); the leading ear remains inside. |
| `animator-grounded-left-1366x768-ru.png` | Mirrored grounded finish at the left wall; the complete silhouette and ear loop remain inside the arena. |

## Automated witnesses

- Unit regression `scene-lab/tests/animator-fighter.test.ts` pins the manifest
  bounds to the handoff registration, projects both cels through `spriteMatrix`
  in both facings at both walls, verifies centre placement keeps the model x,
  and checks floor contact / the registered fall clearance.
- `scene-lab/tests/sprite-sets.test.ts` validates the optional manifest
  `visibleBounds` format and malformed bounds rejection.
- `npm run check` (typecheck, lint, unit tests, production build) and the
  desktop browser suite for `animator-ko-walls.spec.ts`.

## Review notes

- The wide ears and tail no longer touch or cross either canvas edge during
  the airborne fall or the grounded hold; the KO callout still follows the
  usual ending timing.
- The centre stance keeps the exact model x; no approved scale, anchor or
  collision zone changed, and other fighters/poses keep their prior placement.

# Issue #830 — Animator WIP staging evidence

All captures are the real Chromium fight canvas at 1366×768, RU locale, on the
stand (`fight.html`) unless noted. The tested revision is the PR head SHA.

## Registry witnesses (paths)

- Unit (fixed-step, `scene-lab` `node --test`): `scene-lab/tests/animator-fighter.test.ts`
  — registration fields, manifest/ledger certification (SHA-256 of the pinned
  handoff sources and the lossless runtime WebP, `rgba_matches_source`), the
  430 ms → 330 ms idle loop through both transitions, the crouch grant entering
  and releasing through the shared human controls, the ordinary sweep knockdown
  and the KO launch fall/ground transitions with the real model elevation, both
  facing transforms, and the neutral CPU starting nothing on both difficulties.
- Manifest validity: `scene-lab/tests/sprite-sets.test.ts` (the `animator` set
  and its five pinned frames), ledger `assets/prototypes/gameplay/animator-base-v1/runtime-assets.json`.
- Browser (Playwright, `scene-lab/tests/animator-fighter.spec.ts`, desktop
  project): the stand lineup picker staging, the real-input crouch, the KO
  fall/ground captures, the decoded runtime images vs the pinned sources, the
  public picker exclusions, and the Shopfront staging through the story host.

## Screenshots (this directory)

| File | Witness |
| --- | --- |
| `animator-idle-cel0-p2-1366x768-ru.png` | Approved idle cel 0 (color master) drawn on the stand, feet on the ground line. |
| `animator-idle-cel1-p2-1366x768-ru.png` | Approved idle cel 1 (corrected palette) after the 430 ms hold — both idle supports unchanged. |
| `animator-crouch-p1-1366x768-ru.png` | The four-point crouch entered by real held input on the first seat. |
| `animator-idle-mirrored-p1-1366x768-ru.png` | The same registered artwork mirrored on the first seat. |
| `animator-fall-airborne-1366x768-ru.png` | The dedicated airborne fall cel during the ordinary KO, riding the model elevation. |
| `animator-grounded-near-boundary-1366x768-ru.png` | The grounded pose settled exactly on the floor near the right arena boundary, unobstructed. |
| `animator-shopfront-idle-1366x768-ru.png` | Boxer against Animator on the Shopfront through the existing story QA host. |
| `comparison-against-pinned-references.png` | The pinned idle reference (mockup substitution at `d63b20b`) beside the shipped runtime staging, crouch, fall and grounded captures. |
| `palette-samples.json` | The five approved material points sampled from the corrected source cel; the browser decode witness asserts these exact RGBA values in `animator-1.webp`. |

## Review notes

- The two idle cels keep one registration: no root shift between the cels, both
  boot contacts stay on the ground line, the corrected palette reads identically
  on the upper body and the fixed feet.
- The crouch is a clearly low silhouette on the same stage band; the release
  returns to the breathing loop without a delay.
- The airborne fall keeps its registered 31 px boot clearance above the anchor
  while the model flies; the grounded pose never floats above the floor.
- The grounded outline is wide (ears trailing); its contact envelope is clamped
  so the zone stays inside the composition band at the fall-slide targets near
  either boundary — boundary values stay provisional for the stand, as the task
  allows.

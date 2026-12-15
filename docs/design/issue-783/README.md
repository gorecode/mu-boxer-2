# Issue #783 — Film-matched courtyard for the Worker story fight

Evidence for updating the shared `courtyard` arena entry to the approved
`story-v1` Worker handoff art and keeping the real `worker` story encounter
bound to that same location. Captures are from the feature branch at
`3368a16f54100d9120f3f4cc709ad883f6f064a3` (base `main`
`6405cc4f8206a3904e9e53ea70f944f701caa4d2`), Chrome through Playwright at
device scale factor 1, fake clock frozen at the captured state.

## Approved art

- Pin `92e805c77fc2a4fdf8abf4ebd101a70030117d48`,
  `handoff/combat-arenas/story-v1/worker/arena.webp`:
  1600 × 900, SHA-256 `91764d476397806e65fea4c798772d87fae6f7fd218a5a26c0e36afb770421e2`,
  602602 bytes.
- `handoff/combat-arenas/story-v1/worker/thumbnail.webp`:
  640 × 360, SHA-256 `321eb49affda5ffb21638b30ac3685dcfe78304576ddf7a88af921a5741d3ab8`,
  71872 bytes.
- Runtime copies: `scene-lab/public/art/fight/arena.webp` and
  `scene-lab/public/art/fight/arena-thumb.webp` (Git LFS pointers with those
  exact oids and sizes; the previous LFS objects remain stored).

The existing single `courtyard` catalog entry keeps those runtime paths and is
shared by Story (the real `worker` encounter), Versus for human and CPU
lineups, and the standalone/Practice default consumers. No second courtyard
entry was added. The plate keeps the red-white tape and wet concrete patch at
the back, the stoop and Officer's door at right, and the clear dry foreground
lane where both fighters stand at the shared `y = 820` ground anchor. The
concrete footprints remain in the following `precinct` scene.

## Captured runtime states

| Viewport | Locale | State | Full viewport | Actual fight canvas |
| --- | --- | --- | --- | --- |
| 1366×768 | ru | Real production Story Worker fight, spawn fighting frame under the follow camera; both fighters' boots on the dry foreground lane, tape and wet patch behind them, right stoop/door visible | `after/spawn-1366x768-ru-full.png` | `after/spawn-1366x768-ru-canvas.png` (1600×900) |
| 1366×768 | ru | Same live fight with the Boxer walked to the left wall; the follow camera scale/pan changes while both fighters stay on the dry lane and the tape, wet patch and door remain in frame | `after/wall-left-1366x768-ru-full.png` | `after/wall-left-1366x768-ru-canvas.png` (1600×900) |
| 1366×768 | ru | First displayed fight frame after an injected image-load failure and `#retry`; the approved courtyard plate and both fighters render before the HUD countdown callout | `after/retry-first-frame-1366x768-ru-full.png` | `after/retry-first-frame-1366x768-ru-canvas.png` (1600×900) |
| 844×390 | ru | Short landscape of the live Worker fight with the courtyard plate, HUD and touch controls inside the viewport | `after/short-landscape-844x390-ru-full.png` | `after/short-landscape-844x390-ru-canvas.png` (1600×900) |

The browser spec samples the live canvas through the live camera at the floor
`(800, 860)`, wet patch `(760, 660)`, tape `(800, 530)`, door `(1380, 400)`
and stoop `(1350, 620)` world points against the approved plate bytes: the
live pixels match the courtyard plate and the floor point is closer to it than
to the officer-office plate. The same check runs at normal and skipped Worker
cutscene entry, loss retry, in-round restart, image-load retry first frame,
Versus launches and the standalone default.

## Verified by

- `cd scene-lab && npm run check` — typecheck, lint, 1916 unit tests and
  production build passed.
- `npx playwright test tests/worker-courtyard-arena.spec.ts --project=desktop`
  — 6 passed: normal Worker scene end and `scene-skip` enter `courtyard`;
  victory reaches the `precinct` scene; loss retry and in-round restart keep
  `courtyard`; an injected courtyard image failure retries the same id and
  paints the approved first frame; full-raster spawn/left-wall/short-landscape
  captures; production Versus offers and launches the courtyard with RU/EN and
  non-default human/CPU lineups; standalone and Practice default consumers
  paint the shared approved plate.
- `npx playwright test tests/precinct-office-arena.spec.ts tests/arena-catalog.spec.ts --project=desktop`
  — 10 passed, including the Officer office comparison against the updated
  courtyard plate and the shared-loader replay/default checks.
- `npx playwright test tests/game-page.spec.ts --project=desktop` — 10 passed,
  1 existing narrow-screens case skipped.
- `python3 scripts/factory/lfs_gate.py preflight` verified upload
  authorization for the changed LFS pointers.

## Assumptions

- Reusing the existing `art/fight/arena.webp` and `art/fight/arena-thumb.webp`
  paths in place keeps every default consumer and the single `courtyard` id
  without adding a duplicate location; already stored LFS objects are
  preserved.
- The courtyard's `warm-glow`/`motes` stage extras stay on the entry; no
  renderer geometry, camera, combat data, plate crop or logical playing area
  changes were made.
- `assets/prototypes/gameplay/worker-dirt-projectile-previews/source-lock.json`
  now records the newly approved courtyard plate hash so the existing
  byte-identical-art check keeps guarding the remaining integrated art.
- Film continuity (the cutscene before the fight and concrete footprints in the
  following `precinct` scene) is unchanged; the concrete footprints are not
  painted onto the gameplay plate.

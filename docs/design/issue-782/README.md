# Issue #782 — Officer story fight in his office

Evidence for the `precinct-office` arena registration and the `precinct` story
encounter binding. Captures are from the feature branch at
`e0082ffd1d9a0716c6de942d895fd1e40fb026bb` (base `main`
`8286a81339ebd429d283fc0c7d4e32374ebcc0df`), Chrome through Playwright at
device scale factor 1, fake clock frozen at the captured state.

## Approved art

- Pin `0152728d98ab681a6a439265a0bd5bbb96b218e2`,
  `handoff/combat-arenas/foundation-v1/precinct/arena.webp`:
  1600 × 900, SHA-256 `97ce3be66d88aaccda8c13d4967d397a90cf7b95e7395e717d7f036342e15a45`.
- `thumbnail.webp`: 640 × 360, SHA-256
  `7ecf17432c60970fdfc132553ccbf222b7bb9418f4902b49ba4ec47e88496c31`.
- Runtime copies: `scene-lab/public/art/fight/precinct-office.webp` and
  `precinct-office-thumb.webp` (Git LFS, unchanged content).

The rendered frames match the approved plate: open doorway left, archive
cupboard center-left, intact desk/telephone/fan right, concrete footprints on
the floor, and the clear foreground combat lane. The arena has no courtyard
`warm-glow`/`motes` extras; no exterior overlay or courtyard fallback appears in
the fight or Versus captures.

## Captured runtime states

| Viewport | Locale | State | Full viewport | Actual fight canvas |
| --- | --- | --- | --- | --- |
| 1366×768 | ru | Real production Story Officer fight, first fight frame at spawn; both fighters at opening positions, desk/door/cupboard intact | `after/spawn-1366x768-ru-full.png` | `after/spawn-1366x768-ru-canvas.png` (1600×900) |
| 1366×768 | ru | Same fight after walking the Boxer toward the right wall; the Officer backs ahead, the follow camera pans/zooms, and the dog and boots remain readable on the office floor | `after/wall-right-1366x768-ru-full.png` | `after/wall-right-1366x768-ru-canvas.png` (1600×900) |
| 1366×768 | ru | Grounded Boxer crouch kick in the same live fight; boots, dog and low strike read over the floor with the office intact | — | `after/low-kick-1366x768-ru-canvas.png` (1600×900) |
| 844×390 | ru | Short landscape of the live fight screen with the office plate, HUD and touch controls inside the viewport | `after/short-landscape-844x390-ru-full.png` | — |

The browser spec compares the live canvas floor pixel at the camera-mapped
world point against both approved plates: the live pixel is within 30 RGB
distance of the office plate and closer to it than the courtyard plate, at
spawn, wall shift, low kick, story retries, and Versus launch.

## Verified by

- `cd scene-lab && npm run check` — typecheck, lint, 1913 unit tests and
  production build passed.
- `npx playwright test tests/precinct-office-arena.spec.ts --project=desktop`
  — 5 passed: normal cutscene end and skip enter `precinct-office`; Worker
  remains in the courtyard; loss retry, image-load failure retry and the
  in-round restart keep the office; precinct victory continues to `animator`;
  spawn/wall/low-kick/short-landscape captures; production Versus selector
  offers RU «Кабинет участкового» / EN "Officer's Office" for human and CPU
  lineups independently of fighter selection and launches the office plate.
- Existing route/asset/browser coverage re-run on desktop: `arena-catalog`,
  `officer-encounter`, `game-page`, `gamepad-route`, `game-cutscene`,
  `game-cutscene-hold`, `game-lifecycle`, `game-mobile-fight`, `game-shell`,
  `fighter-proof`, and the full affected Versus selector, pad, touch, guide,
  settings, roster and officer move suites. Mobile project selectors passed.
- `python3 scripts/factory/lfs_gate.py preflight` and the factory LFS publish
  gate verified the two new LFS pointers.

## Assumptions

- The office is authored for `story` and `versus` (human and CPU). It is not
  registered for `standalone` or `practice`, whose explicit default remains
  `courtyard`.
- The intact plate is used during the fight; the post-victory broken-desk state
  stays in the existing `animator` scene. Desk, cupboard, door and footprints
  remain background art with no collision or destructive-prop behavior.

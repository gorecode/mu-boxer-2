# Issue #785 — Underpass arena on the Slider story encounter

Evidence for registering the approved Slider story handoff plate and
thumbnail as `underpass` and authoring it on the `slider` encounter through
the shared catalog. Captures are from the feature branch at
`bbd7f5edb556d1ee0d480466d894be21c642a15c` (base `main`
`ecba74fd15756bf290cbdc18044cf3047569dcb6`), Chrome through Playwright at
device scale factor 1, fake clock frozen at the captured state.

## Approved art

- Pin `92e805c77fc2a4fdf8abf4ebd101a70030117d48`,
  `handoff/combat-arenas/story-v1/slider/arena.webp`:
  1600 × 900, SHA-256
  `3a4d9cd11ac142e9c53a36043ddda9912b2717aa70e20ba7faa71110ba0b0575`,
  615066 bytes.
- `handoff/combat-arenas/story-v1/slider/thumbnail.webp`:
  640 × 360, SHA-256
  `bbb645223b0e1d1e925f2eb9a20197d0d325fce7590c902db434960e84c5cef3`,
  64070 bytes.
- Runtime copies: `scene-lab/public/art/fight/underpass.webp` and
  `underpass-thumb.webp` (Git LFS pointers with those exact oids and sizes;
  the previously stored LFS objects remain untouched).

The `underpass` catalog entry carries RU «Подземный переход» and EN
"Underpass", is eligible for `story` and `versus` with both `human` and `ai`
p2 controllers, lets any registered lineup use it, and draws only the shared
renderer layers without the courtyard `warm-glow`/`motes` extras. It reuses the
existing 1600 × 900 stage geometry and presentation defaults.

## Which path provided each witness

- **Stub mapping and continuation:** automated route tests
  `scene-lab/tests/arenas.test.ts` and `scene-lab/tests/game-flow.test.ts`,
  plus the production Story browser tests in
  `scene-lab/tests/underpass-arena.spec.ts`. Those tests seed the shipped saved
  chapter to `slider`, then confirm both natural cutscene end and cutscene skip
  still open the existing stub card (opponent «Неформал», approved message, no
  fight canvas or arena asset request) and `#stub-continue` opens the `service`
  cutscene. The production `slider` encounter remains `kind: 'stub'` with
  `next: 'service'`; only its authored arena is `underpass`.
- **Upgraded fixture real fight host:** `scene-lab/tests/fixtures/proof-underpass.tsx`
  mounts the production `FightScreen`/`createFightApp`, the same real story
  fight host the game page uses. While the shipped burial is a stub, the fixture
  upgrades only the `slider` encounter kind to `fight` with the registered
  test opponent `officer`; the arena still comes from `fightArena('slider')` on
  the shipped route entry. The production `FightScreen` stage-to-arena binding,
  the shipped `ARENAS` catalog and the shared `loadAssets` path therefore
  resolve and load `underpass` with no second selection rule. All fight-canvas
  captures below come from this fixture host path, not from production Story.
  The retry first-frame capture also comes from this fixture: an injected
  `underpass.webp` failure aborts the first request, Retry requests the same id
  again and captures the first displayed frame before the countdown.
- **Real catalog asset in a browser canvas via Versus:** the production
  `VersusSelectScreen` and game flow in `scene-lab/tests/underpass-arena.spec.ts`
  offer «Подземный переход» / "Underpass" to two-human (Worker vs Officer) and
  CPU (Officer vs Boxer) visits, load the 640 × 360 thumbnail in the preview,
  and launch a match whose live Canvas matches the `underpass.webp` plate. This
  path uses the existing production Versus flow, independent of selector UI
  #781 fixture hosts; the upgraded fixture host above also renders the asset
  without any selector UI.
- **Arena independent of seated fighters:** production Versus launches the
  selected `underpass` with two different lineups and controllers;
  `tests/arenas.test.ts` resolves `underpass` for every registered fighter pair
  in both seats and both controllers, and `tests/versus-select.test.ts` verifies
  the catalog list and launch from both two-player and CPU flows.

## Captured runtime states

All captures are from the upgraded `slider` fixture real fight host with the
shipped catalog, RU locale, current camera enabled, full 1600 × 900 raster.

| Viewport | Locale | State | Full viewport | Actual fight canvas |
| --- | --- | --- | --- | --- |
| 1366×768 | ru | Spawn fighting frame under the follow camera; both fighters' boots on the open foreground floor, stair opening left, «МФЦ →» sign, hanging fluorescent tubes | `after/spawn-1366x768-ru-full.png` | `after/spawn-1366x768-ru-canvas.png` (1600×900) |
| 1366×768 | ru | Same live fight after walking the Boxer to the right wall; the follow camera pans/zooms, the sign and tubes stay readable, and the floor remains open | `after/wall-right-1366x768-ru-full.png` | `after/wall-right-1366x768-ru-canvas.png` (1600×900) |
| 1366×768 | ru | First displayed frame after an injected `underpass.webp` load failure and `#retry`; the approved plate and fighters paint before the countdown callout | `after/retry-first-frame-1366x768-ru-full.png` | `after/retry-first-frame-1366x768-ru-canvas.png` (1600×900) |
| 844×390 | ru | Short landscape of the live fight with the underpass plate, HUD and touch/keyboard controls inside the viewport | `after/short-landscape-844x390-ru-full.png` | `after/short-landscape-844x390-ru-canvas.png` (1600×900) |

The browser spec samples the live Canvas through the live camera against the
approved plate bytes: the floor at world `(800, 860)` matches the underpass
plate within tolerance and is closer to it than to the courtyard; the
foreground clearance points at `(360, 875)` and `(1240, 875)` match; the
«МФЦ →» sign `(760, 300)`, hanging fluorescent tube `(730, 125)` and left stair
opening `(160, 470)` match when in frame. The tube point is strictly closer to
the underpass plate than to both the courtyard and officer-office plates. The
spec asserts a 1600 × 900 canvas, `data-camera="on"`, the changed camera scale
or pan at the right wall, that no fight thumbnail is requested, and that the
other arena plates are never requested.

## Verified by

- `cd scene-lab && npm run check` — typecheck, lint, 1929 unit tests and
  production build passed.
- `CAPTURE_ISSUE_785=1 npx playwright test tests/underpass-arena.spec.ts --project=desktop`
  — 5 passed: production Slider natural end and skip keep the stub and reach
  `service`; upgraded-slider fixture real host spawn/right-wall/short-landscape
  captures with floor, foreground, sign, tube, stairs and camera checks; retry
  first-frame capture; production Versus RU/EN human and CPU launches on the
  underpass plate.
- `npx playwright test tests/precinct-office-arena.spec.ts tests/worker-courtyard-arena.spec.ts tests/arena-catalog.spec.ts tests/versus-select.spec.ts tests/versus-arena-select.spec.ts --project=desktop`
  — 31 passed, 1 existing narrow/touch case skipped, including the neighbouring
  arenas, shared-loader fixture and Versus selector layout/scroll/reachability.
- `python3 scripts/factory/lfs_gate.py preflight` verified upload
  authorization before the runtime art was added. The branch is published via
  `python3 scripts/factory/lfs_gate.py publish --base "$(git merge-base origin/main HEAD)" --branch feature/agent-issue-785`,
  which uploads and verifies the two new LFS objects before pushing the Git
  commit.

## Assumptions

- The underpass is authored for `story` and `versus` (human and CPU). It is not
  registered for `standalone` or `practice`, whose explicit default remains
  `courtyard`.
- The approved plate is used unchanged at the current 1600 × 900 logical
  geometry and shared ground anchor `y = 820`; no renderer geometry, camera,
  combat data, plate crop or fixed bystander was added. The stairs, «МФЦ →»
  sign and hanging fluorescent tubes remain background art.
- Production `slider` stays the existing stub with its approved opponent/message
  and continuation to `service`. The fixture upgrade is test-only; no arena
  work for #786–#788 or dummy fights for #792 was started.

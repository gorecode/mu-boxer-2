# Issue #788 — Manager's office arena on the Bandit story encounter

Evidence for registering the approved manager's office story handoff plate and
thumbnail as `mfc-manager-office` and authoring it on the `bandit` encounter
through the shared catalog. Captures are from the feature branch implementation
commit `81f08dcc74348545b7a9351c00e39b2d7676af1f` (base `main`
`0734cad570885205be071c4ce85c86e9a22a3b1c`), Chrome through Playwright at
device scale factor 1, fake clock frozen at the captured state.

## Approved art

- Pin `92e805c77fc2a4fdf8abf4ebd101a70030117d48`,
  `handoff/combat-arenas/story-v1/bandit/arena.webp`:
  1600 × 900, SHA-256
  `0e7dfeaa04a314dad7d9b59ed7a77201a28b9f5c176f046b06a8aaaa3c9b73b3`,
  589862 bytes.
- `handoff/combat-arenas/story-v1/bandit/thumbnail.webp`:
  640 × 360, SHA-256
  `acf01f8876a4adf34f0fb8cb579ac76c3afe308083d9fa3556452b9ab6231033`,
  51880 bytes.
- Runtime copies: `scene-lab/public/art/fight/mfc-manager-office.webp` and
  `mfc-manager-office-thumb.webp` (Git LFS pointers with those exact oids and
  sizes; previously stored LFS objects remain untouched).

The `mfc-manager-office` catalog entry carries RU «Кабинет начальника МФЦ»
and EN "Manager's Office", is eligible for `story` and `versus` with both
`human` and `ai` p2 controllers, lets any registered lineup use it, and draws
only the shared renderer layers without the courtyard `warm-glow`/`motes`
extras. It reuses the existing 1600 × 900 stage geometry and presentation
defaults. The approved plate preserves the window and radiator, cabinet
drawers, bare branches and the phone on the intact desk; the epilogue keeps
ownership of the wrecked-desk reveal and collected forms.

## Which path provided each witness

- **Stub mapping and continuation:** automated route tests
  `scene-lab/tests/arenas.test.ts` and `scene-lab/tests/game-flow.test.ts`,
  plus production Story browser tests in `scene-lab/tests/bandit-arena.spec.ts`.
  They seed the shipped saved chapter to `bandit` and verify both natural
  cutscene end and cutscene skip open the existing stub card (opponent
  «Бандит», approved message, no fight canvas or arena asset request) and
  `#stub-continue` opens the `epilogue` cutscene. Production `bandit` remains
  `kind: 'stub'` with `next: 'epilogue'`; only its authored arena is
  `mfc-manager-office`.
- **Upgraded fixture real fight host:** `scene-lab/tests/fixtures/proof-bandit.tsx`
  mounts the production `FightScreen`/`createFightApp`, the same real story
  fight host the game page uses. While the shipped `bandit` encounter is a stub,
  the fixture upgrades only its encounter kind to `fight` with the registered
  test opponent `officer`; the arena still comes from `fightArena('bandit')` on
  the shipped route entry. The production `FightScreen` stage-to-arena binding,
  the shipped `ARENAS` catalog and the shared `loadAssets` path therefore
  resolve and load `mfc-manager-office` with no second selection rule. All
  fight-canvas captures below come from this fixture host path, not from
  production Story. The retry first-frame capture also comes from this fixture:
  an injected `mfc-manager-office.webp` failure aborts the first request, Retry
  requests the same id again and captures the first displayed frame before the
  countdown advances.
- **Real catalog asset in a browser canvas via Versus:** production Versus in
  `scene-lab/tests/bandit-arena.spec.ts` offers «Кабинет начальника МФЦ» /
  "Manager's Office" to two-human (Worker vs Officer) and CPU (Officer vs Boxer)
  visits, loads the 640 × 360 thumbnail preview, and launches a match whose live
  Canvas matches the `mfc-manager-office.webp` plate. This uses the existing
  production Versus flow, independent of selector UI #781 fixture hosts; the
  upgraded fixture host above also renders the asset without any selector UI.
- **Arena independent of seated fighters:** production Versus launches the
  selected `mfc-manager-office` with two different lineups and controllers;
  `tests/arenas.test.ts` resolves `mfc-manager-office` for every registered
  fighter pair in both seats and both controllers, and
  `tests/versus-select.test.ts` verifies the catalog list and launch for both
  two-player and CPU flows.
- **First displayed image of lead-in or retry:** the upgraded-bandit fixture
  captures the first loaded frame before the clock advances, and separately
  aborts the first `mfc-manager-office.webp` request, retries the same id and
  captures the first displayed frame before the countdown advances.

## Captured runtime states

All captures are from the upgraded `bandit` fixture real fight host with the
shipped catalog, RU locale, current camera enabled, full 1600 × 900 raster,
unless noted.

| Viewport | Locale | State | Full viewport | Actual fight canvas |
| --- | --- | --- | --- | --- |
| 1366×768 | ru | First displayed image of the successful lead-in before the clock advances: loaded manager's office plate, spawn silhouettes, HUD and title callout | `after/lead-in-1366x768-ru-full.png` | `after/lead-in-1366x768-ru-canvas.png` (1600×900) |
| 1366×768 | ru | Spawn fighting frame under the follow camera; both fighters' boots on the open foreground floor, window, bare branches, radiator and cabinet drawers visible | `after/spawn-1366x768-ru-full.png` | `after/spawn-1366x768-ru-canvas.png` (1600×900) |
| 1366×768 | ru | Same live fight after walking the Boxer to the right wall; the follow camera pans/zooms, the intact desk with its phone, window, radiator and drawers stay visible | `after/wall-right-1366x768-ru-full.png` | `after/wall-right-1366x768-ru-canvas.png` (1600×900) |
| 1366×768 | ru | First displayed frame after an injected `mfc-manager-office.webp` load failure and `#retry`; the approved plate and fighters paint before the countdown advances | `after/retry-first-frame-1366x768-ru-full.png` | `after/retry-first-frame-1366x768-ru-canvas.png` (1600×900) |
| 844×390 | ru | Short landscape of the live fight with the plate, HUD, intact desk/phone and touch/keyboard controls inside the viewport | `after/short-landscape-844x390-ru-full.png` | `after/short-landscape-844x390-ru-canvas.png` (1600×900) |
| 1366×768 | ru | Production Versus match launched on the selected `mfc-manager-office` arena (Worker vs Officer) | `after/versus-mfc-manager-office-1366x768-ru-full.png` | live Versus canvas in the page |

The browser spec samples the live Canvas through the live camera against the
approved plate bytes: the floor at world `(800, 860)` matches the manager's
office plate within tolerance and is closer to it than to the courtyard; the
foreground clearance points at `(360, 875)` and `(1240, 875)` match; the window
at `(690, 150)` and radiator at `(650, 520)` match and beat the courtyard; the
bare branches at `(720, 200)` and cabinet drawers at `(1460, 300)` match (the
drawers beat the queue plate); and at the right wall and short landscape the
phone at `(1180, 505)` matches and is closer to the manager's office than to
the officer office. Named scenery points are asserted inside the frame. At
spawn the fixture opponent naturally overlaps the phone on the desk; the
approved plate keeps it intact and the edge capture confirms it visually. The
spec asserts a 1600 × 900 canvas, `data-camera="on"`, the changed camera/pan at
the right wall, that no fight thumbnail is requested, and that the other arena
plates are never requested.

## Verified by

- `cd scene-lab && npm run check` — typecheck, lint, 1933 unit tests and
  production build passed.
- `CAPTURE_ISSUE_788=1 npx playwright test tests/bandit-arena.spec.ts --project=desktop`
  — 5 passed: production Bandit natural end and skip keep the stub and reach
  `epilogue`; upgraded-bandit fixture real host lead-in/spawn/right-wall/short-landscape
  captures with floor, foreground, window/radiator, branches, drawers and phone
  checks; retry first-frame capture; production Versus RU/EN human and CPU
  launches on the `mfc-manager-office` plate.
- `npx playwright test tests/bandit-arena.spec.ts tests/queue-arena.spec.ts tests/underpass-arena.spec.ts tests/shopfront-arena.spec.ts tests/precinct-office-arena.spec.ts tests/worker-courtyard-arena.spec.ts tests/arena-catalog.spec.ts --project=desktop`
  — 35 passed, including the neighbouring arenas, the shared-loader fixture
  and the production Story/Versus paths.
- `python3 scripts/factory/lfs_gate.py preflight` verified upload
  authorization before the runtime art was added. The branch is published via
  `python3 scripts/factory/lfs_gate.py publish --base "$(git merge-base origin/main HEAD)" --branch feature/agent-issue-788`,
  which uploads and verifies the two new LFS objects before pushing the Git
  commit.

## Assumptions

- The manager's office is authored for `story` and `versus` (human and CPU). It
  is not registered for `standalone` or `practice`, whose explicit default
  remains `courtyard`.
- The approved plate is used unchanged at the current 1600 × 900 logical
  geometry and shared ground anchor `y = 820`; no renderer geometry, camera,
  combat data, plate crop or fixed bystander was added. The window and
  radiator, cabinet drawers, bare branches and phone on the intact desk remain
  background art; the epilogue keeps ownership of the wrecked desk and
  collected forms.
- Runtime filenames `art/fight/mfc-manager-office.webp` and
  `art/fight/mfc-manager-office-thumb.webp` follow the catalog id, matching the
  handoff plate and thumbnail unchanged.
- Production `bandit` stays the existing stub with its approved opponent/message
  and continuation to `epilogue`. The fixture upgrade is test-only; no arena
  work for #786 or dummy fights for #792 was started.

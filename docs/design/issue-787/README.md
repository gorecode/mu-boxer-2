# Issue #787 — Public-services queue arena on the Grandma story encounter

Evidence for registering the approved queue story handoff plate and thumbnail
as `mfc-queue` and authoring it on the `queue` encounter through the shared
catalog. Captures are from the feature branch at
`c216b235ac7ffc85231fd831efed417270756187` (base `main`
`d5b35baf234e1f384dafc5becb9a6d690a3d13ed`), Chrome through Playwright at
device scale factor 1, fake clock frozen at the captured state.

## Approved art

- Pin `92e805c77fc2a4fdf8abf4ebd101a70030117d48`,
  `handoff/combat-arenas/story-v1/queue/arena.webp`:
  1600 × 900, SHA-256
  `abc4ea0b3199189edccba8c52edc94dd9c514b41c80990463dd980226a41222e`,
  516062 bytes.
- `handoff/combat-arenas/story-v1/queue/thumbnail.webp`:
  640 × 360, SHA-256
  `50ba6c0f72e67d9d6c1fc28f3b29d6397d0696e91399a12fd49cf0b185840c0c`,
  51970 bytes.
- Runtime copies: `scene-lab/public/art/fight/mfc-queue.webp` and
  `mfc-queue-thumb.webp` (Git LFS pointers with those exact oids and sizes;
  the previously stored LFS objects remain untouched).

The `mfc-queue` catalog entry carries RU «Очередь в МФЦ» and EN
"Public Services Center Queue", is eligible for `story` and `versus` with both
`human` and `ai` p2 controllers, lets any registered lineup use it, and draws
only the shared renderer layers without the courtyard `warm-glow`/`motes`
extras. It reuses the existing 1600 × 900 stage geometry and presentation
defaults. The approved plate keeps the open service window and red 111
indicator beside it; the lunch shutter appears only in the later film and was
not added.

## Which path provided each witness

- **Stub mapping and continuation:** automated route tests
  `scene-lab/tests/arenas.test.ts` and `scene-lab/tests/game-flow.test.ts`,
  plus the production Story browser tests in
  `scene-lab/tests/queue-arena.spec.ts`. Those tests seed the shipped saved
  chapter to `queue`, then confirm both natural cutscene end and cutscene skip
  still open the existing stub card (opponent «Бабка», approved message, no
  fight canvas or arena asset request) and `#stub-continue` opens the `bandit`
  cutscene. The production `queue` encounter remains `kind: 'stub'` with
  `next: 'bandit'`; only its authored arena is `mfc-queue`.
- **Upgraded fixture real fight host:** `scene-lab/tests/fixtures/proof-queue.tsx`
  mounts the production `FightScreen`/`createFightApp`, the same real story
  fight host the game page uses. While the shipped `queue` encounter is a stub,
  the fixture upgrades only its encounter kind to `fight` with the
  registered test opponent `officer`; the arena still comes from
  `fightArena('queue')` on the shipped route entry. The production
  `FightScreen` stage-to-arena binding, the shipped `ARENAS` catalog and the
  shared `loadAssets` path therefore resolve and load `mfc-queue` with no
  second selection rule. All fight-canvas captures below come from this
  fixture host path, not from production Story. The retry first-frame capture
  also comes from this fixture: an injected `mfc-queue.webp` failure aborts
  the first request, Retry requests the same id again and captures the first
  displayed frame before the countdown advances.
- **Real catalog asset in a browser canvas via Versus:** the production
  `VersusSelectScreen` and game flow in `scene-lab/tests/queue-arena.spec.ts`
  offer «Очередь в МФЦ» / "Public Services Center Queue" to two-human
  (Worker vs Officer) and CPU (Officer vs Boxer) visits, load the 640 × 360
  thumbnail in the preview, and launch a match whose live Canvas matches the
  `mfc-queue.webp` plate. This path uses the existing production Versus flow,
  independent of selector UI #781 fixture hosts; the upgraded fixture host
  above also renders the asset without any selector UI.
- **Arena independent of seated fighters:** production Versus launches the
  selected `mfc-queue` with two different lineups and controllers;
  `tests/arenas.test.ts` resolves `mfc-queue` for every registered fighter
  pair in both seats and both controllers, and `tests/versus-select.test.ts`
  verifies the catalog list and launch from both two-player and CPU flows.

## Captured runtime states

All captures are from the upgraded `queue` fixture real fight host with the
shipped catalog, RU locale, current camera enabled, full 1600 × 900 raster,
unless noted.

| Viewport | Locale | State | Full viewport | Actual fight canvas |
| --- | --- | --- | --- | --- |
| 1366×768 | ru | First displayed image of the successful lead-in before the clock advances: loaded queue plate, spawn silhouettes, HUD and title callout | `after/lead-in-1366x768-ru-full.png` | `after/lead-in-1366x768-ru-canvas.png` (1600×900) |
| 1366×768 | ru | Spawn fighting frame under the follow camera; both fighters' boots on the open foreground floor, red 111 indicator and open service window visible | `after/spawn-1366x768-ru-full.png` | `after/spawn-1366x768-ru-canvas.png` (1600×900) |
| 1366×768 | ru | Same live fight after walking the Boxer to the right wall; the follow camera pans/zooms, the red 111 indicator and open service window stay readable, and the floor remains open | `after/wall-right-1366x768-ru-full.png` | `after/wall-right-1366x768-ru-canvas.png` (1600×900) |
| 1366×768 | ru | First displayed frame after an injected `mfc-queue.webp` load failure and `#retry`; the approved plate and fighters paint before the countdown advances | `after/retry-first-frame-1366x768-ru-full.png` | `after/retry-first-frame-1366x768-ru-canvas.png` (1600×900) |
| 844×390 | ru | Short landscape of the live fight with the queue plate, HUD and touch/keyboard controls inside the viewport | `after/short-landscape-844x390-ru-full.png` | `after/short-landscape-844x390-ru-canvas.png` (1600×900) |
| 1366×768 | ru | Production Versus match launched on the selected `mfc-queue` arena (Worker vs Officer) | `after/versus-mfc-queue-1366x768-ru-full.png` | live versus canvas in the page |

The browser spec samples the live Canvas through the live camera against the
approved plate bytes: the floor at world `(800, 860)` matches the queue plate
within tolerance and is closer to it than to the courtyard; the foreground
clearance points at `(360, 875)` and `(1240, 875)` match; the red 111
indicator at `(832, 272)` matches and is closer to the queue plate than to the
courtyard; the open service window at `(985, 240)` matches and is closer to
the queue plate than to the courtyard, officer-office and underpass plates.
The spec asserts a 1600 × 900 canvas, `data-camera="on"`, the changed camera
or pan at the right wall, that no fight thumbnail is requested, and that the
other arena plates are never requested.

## Verified by

- `cd scene-lab && npm run check` — typecheck, lint, 1931 unit tests and
  production build passed.
- `CAPTURE_ISSUE_787=1 npx playwright test tests/queue-arena.spec.ts --project=desktop`
  — 5 passed: production Queue natural end and skip keep the stub and reach
  `bandit`; upgraded-queue fixture real host lead-in/spawn/right-wall/short-landscape
  captures with floor, foreground, red 111 indicator and open service window checks;
  retry first-frame capture; production Versus RU/EN human and CPU launches on
  the `mfc-queue` plate.
- `npx playwright test tests/queue-arena.spec.ts tests/underpass-arena.spec.ts tests/shopfront-arena.spec.ts tests/precinct-office-arena.spec.ts tests/worker-courtyard-arena.spec.ts tests/arena-catalog.spec.ts --project=desktop`
  — 30 passed, including the neighbouring arenas, the shared-loader fixture
  and the production Story/Versus paths.
- `python3 scripts/factory/lfs_gate.py preflight` verified upload
  authorization before the runtime art was added. The branch is published via
  `python3 scripts/factory/lfs_gate.py publish --base "$(git merge-base origin/main HEAD)" --branch feature/agent-issue-787`,
  which uploads and verifies the two new LFS objects before pushing the Git
  commit.

## Assumptions

- The public-services queue is authored for `story` and `versus` (human and
  CPU). It is not registered for `standalone` or `practice`, whose explicit
  default remains `courtyard`.
- The approved plate is used unchanged at the current 1600 × 900 logical
  geometry and shared ground anchor `y = 820`; no renderer geometry, camera,
  combat data, plate crop or fixed bystander was added. The open service
  window, red 111 indicator and chairs remain background art.
- Runtime filenames `art/fight/mfc-queue.webp` and
  `art/fight/mfc-queue-thumb.webp` follow the catalog id, matching the
  handoff plate and thumbnail unchanged.
- Production `queue` stays the existing stub with its approved opponent/message
  and continuation to `bandit`. The fixture upgrade is test-only; no arena
  work for #786/#788 or dummy fights for #792 was started.

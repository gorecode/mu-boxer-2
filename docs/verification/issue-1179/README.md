# Angelika special · Take It from the Top («Сначала», #1179)

## Summary

Integrates Angelika's approved signature special **Take It from the Top («Сначала»)** from `specials-v1` (pinned handoff commit `3eb6ed9ee2bf415e0cae77b00ccbef463edee91f`, whose parent is the task's specified base `9aacf2122a4fcd667e7bdc9c0139f4562f6b6061`; all 42 package entries verified against `SHA256SUMS`). The branch brings the pinned handoff folder in unchanged (`docs(angelika): hand off signature special animations (#1179)`) and adds the five-cel `angelikaStartAgain` clip, standing segment-calibrated combat geometry, the shared relative Back → Forward + Heavy command chord, a pure finite backward/forward model-root path, and the named `angelika` CPU policy integration.

Approved source art, anchors and scales are untouched; exported runtime WebP files are lossless pixel-exact copies (`original.tobytes() == decoded.tobytes()` certified in `export_runtime.py`) and reused base drawings are byte-identical to the base runtime WebP exports.

## Move contract and timing

- **Input**: relative **Back → Forward + Heavy** through `CommandState` (`observeDirections` shared by keyboard, pad and touch command history; same grammar as `grandmaTrolleyWrapChord` / `banditGroundWaveChord`). Held Back, Down, Up, guard or both horizontal directions at press refuse the chord and consume no stamps. Forward may be held or released at the press. A resolved chord consumes all direction stamps (`forwardTap`, `forwardDouble`, `backTap`, `backForward`, `forwardBack` → `-Infinity`) so one sequence starts one special.
- **Legal start**: grounded standing stance only (`meleeRoute` `{ stance: 'standing', entry: 'standalone', transition: 'hold' }`, in `GROUND_ONLY_ATTACKS` and the human `act` ground-only guard). Airborne, crouched or guarding starts are refused by both the human recognizer and the shared `AbilityGate` (`allows` false for all three states). No buffer entry from a refused press.
- **Ordinary routes preserved**: neutral Heavy → `angelikaShoulderBump`, Down + Heavy → `angelikaCrouchElbow`, standing Light alternation `angelikaNearPalm` ↔ `angelikaFarBackhand` (special never moves `lightHand`), all nine normal grants and guide rows unchanged.

| Catalog cel | Phase | Duration (s) | Pose (slot) | Drawing | Active hit |
| --- | --- | --- | --- | --- | --- |
| 0 | `windup` | `0.12` | `1` | `reset-stop` (stop-palm cue) | `[]` |
| 1 | `windup` | `0.12` | `2` | `reset-back` (retreat step into load) | `[]` |
| 2 | `windup` | `0.10` | `2` | `reset-back` (load hold — short jab miss window) | `[]` |
| 3 | `windup` | `0.09` | `3` | `walk-2` (forward return step, inactive lead) | `[]` |
| 4 | `active` | `0.10` | `4` | `reset-slap` (open palm strike) | measured palm zone (1 box) |
| 5 | `settle` | `0.10` | `4` | `reset-slap` recoil (`hit: []`) | `[]` |
| 6 | `recovery` | `0.13` | `1` | `reset-stop` hand-back («Остановка и возврат») | `[]` |
| 7 | `recovery` | `0.20` | `0` | `idle-a` stance («Стойка») | `[]` |

- **Windows**: `windup = 0.43 s`, `active = 0.10 s` (`[0.43, 0.53]`), `recovery = 0.43 s`, total `actionDeadline = 0.96 s`. `strikeAt >= 0` only inside the active cel; non-active cels carry `hit: []` and `registeredDraw` returns no hit boxes outside active.
- **Strike tuning**: `damage = 14` (human clean hit `200 → 186`), `level = 'mid'` (blocked by standing and crouching guard), `push = 40`, `guardPush = 22`, `hitstun = 0.38`, `stop = [0.05, 0.08]`, `reaction = 'heavy'`, `lift = 0` (no launch, no knockdown by itself). Target recovers free before Angelika's own `0.96 s` exit or can punish during her `0.43 s` recovery; `chain` stays `0`, `rt.series` stays `[]`, no recipe names the move and no cancel link out of it starts before natural deadline.
- **Combo budget / wake-up protection**: ordinary `ContactResolver` path (`contacts.ts`) applies finite `sequence` budget (when budget fills, palm lands the shared terminal knockdown), `invulnerable` and `handback` checks refuse contact on protected targets, and `reaction === 'down'` targets are not hit. Block pushes the defender out to spacing with a real counter window (measured in model: defender free `0.167 s` after block and counter jab lands at `~0.26 s` into her recovery, before natural deadline).

## Root path, calibration and honest geometry

- **Root motion** (`src/fight/angelika-start-again.ts`, pure `core` travel `startAgainTravel` + `advanceStartAgainTravel` hooked into `advanceWorkerTravel` for human and policy seats alike):
  - Piecewise-linear signed forward offset along `f.facing` relative to cast-start model root `f.x`:
    `[0, 0] → [0.12, -29.7] → [0.24, -120] → [0.34, -175] → [0.43, -40] → [0.47, +30] → [0.96, +30]` wu.
  - Monotonically non-increasing on `[0, 0.34]` (one backward retreat of `~175` wu into the load), monotonically non-decreasing on `[0.34, 0.47]` (one committed forward return to `+30` wu net), flat afterwards (never rewinds after contact).
  - Moves the **model root `f.x` itself** via `motion.move` — never `f.y` (`f.y` stays `0`, soles stay on floor via floor anchors and bottom hurt band `0`), no sprite `offsetX` or rotation (`offsetX === 0`, `rotation === 0`, `draw.x === f.x` in open space).
  - Walls clamp via `motion.move` to `[arena.minX, arena.maxX]`; forward return steps also cap at the shared `BODY_GAP = 140` separation so she never crosses the opponent; refused displacement is never replayed because each step spends only its own curve delta.
- **Calibration (#1171 segment family)**:
  - `angelikaStartAgain` is a non-crouch `'angelika*'` category → `angelikaSpriteFamily`/`angelikaMoveFamily`/`angelikaGeometryFamily` all return `'stand'`.
  - `calibrateAngelikaFrame` warps each bitmap once (`warmSpriteSegmentWarp` slices) and `combat-data.ts` maps `geometry.angelikaStartAgain` and every cel `hit`/`hurt` through `scaleAngelikaBoxes(..., 'stand')` once; `pose-registration.ts` binds each slot's `contact` to `geometry.angelikaStartAgain[pose]` so drawing, hurt and catalog `cel.hurt` are identical.
  - Reused slots `0` (`idle-a`) and `3` (`walk-2`) are exact base copies: exported lossless WebP `sha256` equals `angelika-0.webp` / `angelika-3.webp` bytes, raw hurt envelopes equal `geometry.angelika` and `geometry.angelikaWalk[1]`, and `reusedFrames` binds `[angelikaStartAgain, 0] → [angelika, 0]` and `[angelikaStartAgain, 3] → [angelika, 3]` (`manifest.angelikaStartAgain[0] === manifest.angelika[0]` object identity after `validateSpriteManifest`).
- **Measured palm zone**: on `reset-slap` raw box `{ left: 115.0, bottom: 190.8, right: 171.3, top: 223.4 }` from the front wrist/palm silhouette out to the measured palm tip, containing both `nearHand` and `impact` sockets in raw and warped space. After `scaleAngelikaBoxes(..., 'stand')` it is `{ left: 197.0, bottom: 354.7, right: 293.4, top: 412.6 }`: inside Boxer's standing mid torso band (`180..450`), with `hit.left - 65 = 132 < BODY_GAP 140` so body separation never makes it overshoot a close target. Calibrated `nearHand` and `impact` and the marked `contact_scene` landmark all lie inside it (asserted in model tests).

## Counterplay evidence (model, real `FightSession` / `PvPRound` fixed steps)

- **Short jab miss on retreat**: at initial gap `280` wu, Boxer short jab (`light` button) pressed at special action time `0.12` or `0.18` produces **zero** jab hits on Angelika in both facings (Angelika HP unchanged, real root retreated `< -90` wu during jab active and live `fighterGeometry` world jab `hit` boxes do not overlap her live `hurt` boxes), and her return palm lands once on Boxer. **Stationary control**: the exact same jab at the same gap hits standing-still Angelika once and deals damage.
- **Longer reachable attack interrupts**: Boxer `rearKick` pressed at `action.time >= 0.14` / `0.22` interrupts while `reset-back` load (pose `2`) is drawn; Boxer jab started at `action.time >= 0.315` lands during `walk-2` entry (pose `3`) before palm active; both cancel `angelikaStartAgain` with zero palm contacts and real HP loss on Angelika. She has no invulnerability frames anywhere.
- **Outside-range whiff**: initial gap `500` → zero contacts, exactly one `miss` event, Boxer HP and position unchanged, control returns at deadline and immediate next neutral Heavy starts `angelikaShoulderBump`.
- **Both walls / separation**: rear-wall starts at `minX + 8` facing `+1` and `maxX - 8` facing `-1` keep `x` strictly inside `[minX, maxX]`; opponent against either wall keeps center gap `>= BODY_GAP` with no side cross and no facing flip mid-action.

## Named `angelika` CPU policy (#1091 brain extended)

- `ANGELIKA_ATTACKS` = all ten attack grants; `ANGELIKA_POLICY_PATHS` adds `['angelikaStartAgain']`; `policyRouteAudit` is `[]` for both seats; `standingPool` / `standingMeasure` for the five standing normals are unchanged so ordinary approach and variety behavior are preserved.
- **Observed pattern (public state only — `p.x`, `p.velocity`, `p.walk`, `p.action`/`moves` timing, never raw player input)**:
  - A visible short-range rush is closing ground walk into `<= 340` wu in front of her or a live startup/active short-range non-launcher melee strike (`move.range <= 360`) in front of her within `380` wu.
  - Episodes close after `rushRelease` lull (`0.50 s` Warmup / `0.38 s` Street) so one continuous rush counts once; episodes stay countable inside `startAgainWindow` (`4.5 s` / `3.6 s`).
  - `approachTime` accumulates continuous closing walk within `560` wu with a `0.22 s` lull grace and resets to `0` after a longer lull.
- **Difficulty offers and same cue**:
  - **Warmup** offers only when `rushCount >= 3` repeated observed short-range rush episodes (a single plain walk-in does **not** offer it — verified by model and live behavior). Longer response intervals and reuse pauses (`startAgainCooldown = 5.0 s`).
  - **Street** offers when `approachTime >= 0.55 s` credible sustained closing approach or `rushCount >= 2` repeated rushes (`startAgainCooldown = 2.8 s`).
  - **Start band**: initial center gap in `[START_AGAIN_MIN_GAP = 215, START_AGAIN_MAX_GAP = 340]` wu (inside where the `-175` retreat clears a short jab and the `+30` return palm reaches). Target must be grounded, standing (`!p.crouch`, not high guard / `blocking`, `stun <= 0`, not down/getup, `invulnerable <= 0`), not mid-action unless already in non-cancellable recovery, and Angelika must be standing with `attackPause <= 0`, `startAgainPause <= 0`, `startAgainResponse <= 0`.
  - **Same cue on both difficulties**: cels/animation speeds/hitboxes are shared in `combat-data.json` with no difficulty override; measured pose sequence `windup:1 > windup:2 > windup:2 > windup:3 > active:4 > settle:4 > recovery:1 > recovery:0` and first active time `0.4333 s` are identical on Warmup and Street.
  - **Real post-special response window**: on action end or interrupt, `observeAction` charges outcome-dependent `startAgainResponse` (`startAgainYield` on hit: `0.6 s` Warmup / `0.32 s` Street; `startAgainBlockYield` on block/whiff: `0.85 s` / `0.5 s`), sets `attackPause >=` that window and `startAgainPause = startAgainCooldown`. While `startAgainResponse > 0`, the policy plants with no fresh guard and no new attacks. Measured time from special end until CPU's next action: block `0.858 s` Warmup vs `0.50 s` Street, whiff `1.86 s` vs `1.50 s` (Warmup larger on both).
  - **Serialization**: all seven new numeric fields (`startAgainPause`, `startAgainResponse`, `rushCount`, `rushWindow`, `rushReleaseLeft`, `approachTime`, `approachLullLeft`) plus `lastKind` union member are in `types.ts`, `state.ts` `initialAngelikaMemory`, and `snapshot.ts` codec; `copyTraining` shallow-spreads them.

## Controllers, contexts, guide/viewer and persistence

- **Human routes**: DEV stand (`fight.html`) keyboard (default and remapped Heavy), gamepad D-pad + Heavy, mobile touch panel fingers (44×44+ targets, rotation repeat); public two-human Versus (`game.html`) both P1 and P2 Angelika facings; Free Practice (`practice.html`) human Angelika.
- **CPU routes**: named `angelika` policy in either CPU `FightSession` seat (`p1` and `p2` in `controllers: { p1/p2: 'ai' }`), `PvPRound` Versus CPU (`p2Controller: 'ai'`), public Versus Against CPU, active Free Practice CPU dummy (`prepareFreePractice(..., 'cpu')` and `practice.html` `[data-mode="cpu"]`), and real Story chapter `service` at `dressing-room` (`game.html` Story route with `mu-boxer.campaign` `stage: 'service'`, verified live in browser on both Warmup and Street). Note: public Versus "Against CPU" picker fixes human on P1 and CPU on P2 (`versus-select.ts` `humanSeats = ['p1']`); CPU on `p1` is covered through the shared `FightSession` CPU-seat route (`angelika-policy.test.ts` precedent).
- **Guide & viewer**: `versus-guide.ts` row `Сначала` / `Take It from the Top` with `steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'heavy' }]` filtered by grant (shows for Angelika); `dummy-recorder` command encoding `[...BACK_FORWARD, relPress('heavy')]`; `ability-labels.ts` label and `hud:moves` RU/EN strings (`СНАЧАЛА` / `TAKE IT FROM THE TOP`). Animation Viewer `workerCopy` label «Сначала», `hit`/`block`/`whiff` scenes at distance `330` for hit/block and across-arena for whiff produce exact `hit -14` / `block 0 damage, guard drop` / `whiff` facts and draw `angelikaStartAgain` slots `1, 2, 3, 4` (plus recovery `1, 0`).
- **Retry / moment / replay round-trips**: browser pause-menu restart carries no stale action and scores once again. Model moment codec (`serializeTrainingSnapshot` → `parseTrainingSnapshot` → `restoreTrainingSnapshot`) at retreat load (`t ∈ [0.2, 0.32]`), return contact (`t >= 0.4`) and post-special response window continues for 360 steps with identical positions, facing, action clocks, contacts and CPU memory/decisions (also `copyTraining` field equality). Live `FightReplayRecorder` files (`serializeFightReplay` → `parseFightReplay` → `checkFightReplay`) for both CPU-chosen and human-chord specials pass with `ok === true` and zero mismatches.
- **Rules identity**: `RULES_IDENTITY_VERSION` bumped `169 → 170` with version comment; all tests pinning version `169` updated to `170`. Any moment recorded under `169` or earlier is rejected by the existing `momentRulesIdentity` check.

## Automated checks run

- `cd scene-lab && npm run check` — `tsc --noEmit`, `node scripts/ci/fighter-handoffs.ts`, `eslint .`, full model suite (`tests/*.test.ts`, all passing including 20 new tests in `tests/angelika-start-again.test.ts`), production `vite build`.
- Browser suites with private ports (`PREVIEW_PORT`/`DEV_PORT` pair), real keyboard/pointer/pad/CDP touch events (no `force: true`, no JS-click):
  - Combined `angelika-*.spec.ts` + `guide*.spec.ts` + `versus-guide*.spec.ts` run across desktop and mobile projects: all existing Angelika and guide/viewer browser suites passed (0 failures among existing specs; new spec had one initial jab-press timing overshoot which was then fixed to the model-verified `0.15 s` press / gap `325 ± 6` setup and verified in subsequent runs).
  - New `tests/angelika-start-again.spec.ts` standalone runs: `9 passed, 9 skipped` across desktop + mobile projects (`--workers=2`), and `8 passed, 1 skipped` on desktop (`--workers=4`).
  - `npm run package:pages` (636 files staged) and `npm run release:smoke -- --port 4795` — release smoke passed (`game route, 8 DEV entries, no 4xx, no pageerrors, archive absent`).
  - Scoped out-of-cone LFS inputs hydrated via `worker_checkout.py hydrate` for local full model/browser checks: `scene-lab/public/audio` (sparse cone add), `walk-keypose-preview/frames`, `worker-move-previews/frames/shove-contact.png`, `worker-dirt-projectile-previews/frames` (`hydratedFiles: 9` LFS files copied from local stores, delta `1,581,056` bytes). All existing tracked verification baseline PNGs restored unchanged after local spec runs.

## Screenshots (inspected visually)

All captures are full-viewport PNGs on the real game camera (`data-camera="on"` where the host enables game camera) under `docs/verification/issue-1179/`, RU unless noted. The exact after head SHA is reported in the PR body. Baseline main SHA: `9aacf2122a4fcd667e7bdc9c0139f4562f6b6061`.

| Evidence | File(s) |
| --- | --- |
| Standing beside Boxer at game camera (facing right P1, facing left P2) | `standing-beside-boxer-facing-right-1366x768-ru.png`, `standing-beside-boxer-facing-left-1366x768-ru.png` |
| Cue `reset-stop` stop-palm, load `reset-back` retreat, clean palm contact `-14` (`ПРИЁМ: СНАЧАЛА`), return to standing | `cue-reset-stop-1366x768-ru.png`, `load-reset-back-1366x768-ru.png`, `clean-palm-contact-1366x768-ru.png`, `control-returned-standing-1366x768-ru.png` |
| Far outside-range whiff active cel | `far-whiff-active-1366x768-ru.png` |
| Public two-human Versus P1 clean contact, P2 standing guard, P2 facing-left clean contact | `versus-p1-clean-palm-1366x768-ru.png`, `versus-guard-blocks-palm-1366x768-ru.png`, `versus-p2-facing-left-clean-palm-1366x768-ru.png` |
| Short jab visibly missing the retreat on public Versus, longer `rearKick` interrupting | `versus-jab-misses-retreat-1366x768-ru.png`, `versus-longer-rearkick-interrupts-1366x768-ru.png` |
| Pad palm contact, touch panel palm contact (`360×800` and after rotation `390×844`) | `pad-palm-contact-1366x768-ru.png`, `touch-palm-360x800-game-camera-ru.png`, `touch-palm-390x844-game-camera-ru.png` |
| Free Practice human chord and active CPU dummy | `free-practice-human-special-1366x768-ru.png`, `free-practice-cpu-special-1366x768-ru.png` |
| Public Versus CPU cue and special | `versus-cpu-cue-1366x768-ru.png`, `versus-cpu-special-1366x768-ru.png` |
| Real Story `service` / `dressing-room` on Warmup and Street (start and active palm) | `story-service-warmup-special-start-1366x768-ru.png`, `story-service-warmup-special-active-1366x768-ru.png`, `story-service-street-special-start-1366x768-ru.png`, `story-service-street-special-active-1366x768-ru.png` |
| Pause guide row «Сначала» | `pause-guide-start-again-1366x768-ru.png` |
| Animation Viewer hit / block / whiff, both facings (`side=1`, `side=-1`) | `viewer-hit-side-1-1366x768-ru.png`, `viewer-hit-side--1-1366x768-ru.png`, `viewer-block-side-1-1366x768-ru.png`, `viewer-whiff-side-1-1366x768-ru.png`, `viewer-whiff-side--1-1366x768-ru.png` |
| Contact framing across `390×844`, `844×390`, `320×568`, `768×1024`, `1366×768`, `1920×1080` and 200% zoom equivalent (`683×384`) | `contact-<width>x<height>-game-camera-ru.png`, `contact-683x384-200pct-zoom-game-camera-ru.png` |
| English HUD contact (`TAKE IT FROM THE TOP`) | `contact-1366x768-en-game-camera.png` |

## Public URLs and expected results after publication

- `https://gorecode.github.io/mu-boxer-2/animations.html?char=angelika&id=angelikaStartAgain&out=hit&side=1` — loads Angelika «Сначала» hit scene (`data-scene="angelika:angelikaStartAgain:hit"`); scrubbing to ~`0.45 s` shows `data-sprite="angelikaStartAgain-4"` (`reset-slap` drawing); target HP drops by `14` by scene end. Also `out=block` (target HP unchanged, guard `< 100`) and `out=whiff` (target HP unchanged), `side=1` and `side=-1`.
- `https://gorecode.github.io/mu-boxer-2/fight.html` — DEV stand with P1 Angelika: Back → Forward + Heavy relative to facing starts `angelikaStartAgain` with technique readout «ПРИЁМ: СНАЧАЛА» and one `-14` mid palm contact after stop-palm cue and backward load step.
- `https://gorecode.github.io/mu-boxer-2/game.html?lang=ru` — Two Players Versus: Angelika on P1 or P2 performs Back → Forward + Heavy on keyboard (`A`→`D`+`K` facing right, `→`→`←`+`Digit2` / held directions relative to facing); Against CPU and Story `service` (`dressing-room`) run named Angelika CPU specials after observed approaches/rushes.
- `https://gorecode.github.io/mu-boxer-2/practice.html` — Free Practice human Angelika runs the chord; switching dummy to Angelika with behavior CPU runs the named policy special on observed approaches.

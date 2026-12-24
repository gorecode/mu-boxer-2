# Grandma Low Tumble («Кувырок под ноги») verification (#1144)

Integration verification for Grandma's special Low Tumble (`grandmaLowTumble`),
using the completed `specials-v2` art package and the #1134 standing scale
calibration. Issue #1144 has no `Independent visual review` section; the
captures below were self-reviewed frame by frame.

## Revisions and source art

- Branch base at claim: `origin/main` `7fc1828ec59346486724e012069d3befaf124f8d`.
  Later non-force merged `origin/main` `6ec74b93a952471ab993f0031f73686ef88adf41`
  (Trolley Ride #1137, which was not yet merged at claim) into this branch, keeping
  both specials' art, rules and CPU routes; combined `RULES_IDENTITY_VERSION` is
  `158`.
- Art source: `handoff/fighters/grandma/specials-v2/` pinned at
  `0fd8cedbf271488e547cea79854be5ff28363e0c` (verified against `SHA256SUMS`).
- Runtime export: `assets/prototypes/gameplay/grandma-low-tumble-v1/export_runtime.py`
  (certified ledger `runtime-assets.json` with source/runtime SHA-256 and decoded
  RGBA hashes). Nine character cels (`crouch`, `roll-tuck`, `crouch`, `idle-a`)
  are exported losslessly (VP8L, pixel-exact RGBA match) to
  `scene-lab/public/art/fight/grandma-low-tumble-{0..8}.webp`.
- No separate prop is drawn or exported for this move: contact belongs to
  Grandma's own curled body (`gear` is empty in the approved timeline).

## Scale, pose registration and geometry coincidence

- Grandma's fighting scale stays at `GRANDMA_SCALE = 1.35` (#1134,
  `scene-lab/src/fight/grandma-scale.ts`): standing `idle-a` hurt top is `457.92`
  world px beside Boxer's `570` (`80.3%`). Draw scale uses `calibrateGrandmaFrame`
  (`manifest scale × 1.35`) and `combat-data.ts` scales `geometry.grandmaLowTumble`
  and `moves.grandmaLowTumble` cels via `scaleBoxes` by the same `1.35`.
- Nine pose slots (`pose`/`frame` `0..8`) bind timeline entries `1..9` (entry `0`
  is the pre-cast stance). Authored angles `rot` are
  `[0, -32, -100, -170, -237, -301, -357, 0, 0]` degrees; canvas rotation is `-rot`
  (rigid forward somersault without mirroring or squash/stretch).
- Root height `f.y` stays `0` for the entire move. Per-pose anchor offset
  (`lowTumbleAnchorDx`, `lowTumbleAnchorLift`) and the 220 px pivot compensation
  in `sprite.ts` place every pose's lowest rotated alpha pixel on the floor
  tangent (`drawn bottom above floor = 0.0–3.0 px` across slots).
- Hurt envelopes are measured on the rotated source alpha; across all 9 slots in
  both facings, `fighterGeometry` hurt boxes coincide with alpha pixels mapped
  through `spriteMatrix` within the 2–3 px envelope margin (`<1 px` tight bound).
- Curled active hurt tops (poses `2..5`, `-100°` to `-301°`) are `201.6`, `256.0`,
  `233.1`, `229.8` world px — low enough to pass beneath real high strike
  geometry — while low attacks and reaching mids still intersect her.

## Timing, contact and input contract

- Cels and phases:
  - `windup` (`0.19 s`): `Подсед` (`120 ms`, `0°`), `Начало кувырка` (`70 ms`, `-32°` toe-off).
  - `active` (`0.26 s`, `0.19–0.45 s`): `-100°`, `-170°`, `-237°`, `-301°` (60/60/60/80 ms).
  - `recovery` (`0.52 s`): `Завершает оборот` (`80 ms`, `-357°`), `Поднимается` (`120 ms` crouch),
    `Стойка и нокдаун` (`320 ms` `idle-a`). Total `LOW_TUMBLE_TOTAL = 0.97 s`.
- One blockable low melee contact on strike slot `0` (`connected` gates once):
  `damage: 16`, `level: 'low'`, `reaction: 'down'`, `lift: 0`, `push: 110`,
  `guardPush: 35`, `hitstun: 0.65`, `stop: [0.055, 0.085]`. Hit box sits on her
  leading low silhouette (`bottom 10.8..top 67.5` world px above floor) and
  overlaps her own drawn front.
- Input is relative Forward → Forward + Light through shared command history
  (`grandmaLowTumbleChord` in `commands.ts`), working for keyboard, pad and touch.
  Held Back, Down, Up, guard, both sides or air refuse it. Order in
  `player-controller.ts` runs Ticket (`Back → Forward + Light`) and Umbrella Pop
  (`Forward → Back + Light`) before Low Tumble; plain Light alternation is
  unchanged outside a resolved chord. Recovery hands back control on her entry
  side (no side transfer, never crosses opponent body `BODY_GAP`).

## Production `grandma` CPU policy

- Short corridor `GRANDMA_TUMBLE_MIN_GAP = 150`, `GRANDMA_TUMBLE_MAX_GAP = 210`
  inside the measured human clean-contact interval (`140..790` px), strictly
  below Trolley Ride's `GRANDMA_TROLLEY_MIN_GAP = 220` (`reach.trolleyRide ≈ 823`
  approach band on main) and Stool Backflip's `[340, 560]` boxed-in retreat
  corridor — a genuinely different, shorter short range with no gap overlap
  with Trolley Ride's CPU corridor.
- Trigger: held standing high guard (`!crouch && blocking`) in front on her
  facing line inside that band. It refuses a held low guard
  (`tumbleLowGuard`), refuses an immediate repeat after a blocked roll
  (`tumbleBlockedRepeat`), never attacks downed/waking/invulnerable targets
  (`targetReady` gate above), and shares `specialPause` / `specialYield`
  (`2.4 s` Warmup, `1.6 s` Street) so a full post-cast response interval passes.
  Low Tumble is part of `isSpecial`, `GRANDMA_ATTACKS` and
  `GRANDMA_POLICY_PATHS`, so unavailable/denied grants fall back to legal
  alternatives.

## Verification summary

- `npm run check` (typecheck + `fighter-handoffs.ts`, full `eslint .`,
  `node --test tests/*.test.ts`, `vite build`): PASS — `3060` model
  tests, 0 failures.
- New model suite `scene-lab/tests/grandma-low-tumble.test.ts` (20 tests):
  - chord input/eligibility/denied histories, Ticket/Queue/Umbrella Pop/Stool
    Backflip and Light-alternation priority, both seats/facings;
  - crouch→roll and roll→stance timing boundaries, progressive `0..8` pose
    sequence, floor tangency (`f.y = 0`) and `spriteMatrix`/hurt coincidence;
  - clean hit `-16` + knockdown, low guard `0 HP` block, whiff, high pass-over
    (`jab`, `leadKick`, `rising`, `backfist`), reachable low (`low`) and reaching
    mid non-trade stops (`spin`), wall/body separation, no invulnerability and
    no side transfer;
  - production CPU policy starts in reproducible fixed-step setups on both
    seats/facings/difficulties, corridor boundaries with positive control,
    low-guard/wake-up/repeat-after-block refusals, missing-grant legal
    alternatives and post-cast response interval;
  - snapshot codec, Free Practice moment (`prepareFreePractice` + `copyTraining`)
    round-trips mid-roll and replay file round-trip (`FightReplayRecorder`)
    continue exact knockdown continuation.
- New browser suite `scene-lab/tests/grandma-low-tumble.spec.ts` (12 scenarios):
  11 desktop scenarios and 1 mobile real-touch scenario pass on final code.
  - Human DEV non-training stand at game camera (`data-camera="on"`): real
    keyboard chord, progressive poses `0..8`, phases `windup → active →
    recovery`, `-16` single contact, knockdown reaction, zero damage to
    Grandma on clean run, movement control return, RU/EN HUD callouts
    («КУВЫРОК ПОД НОГИ» / «LOW TUMBLE»).
  - Priority/denials on browser keyboard: Light alternation, Queue, Ticket,
    Umbrella Pop, Stool Backflip chords preserved; held Back denied; far whiff
    (`gap ≈ 950`) deals 0 and returns control.
  - Emulated standard gamepad (D-pad Right `15` + South Light button `0`)
    starts and lands `-16` at game camera.
  - Public Versus two-human (`game.html`, game camera): P2 low guard `0 HP`
    block + recovery punish; pre-contact low interruption; P2 mirrored chord
    at facing `-1` landing `-16` without crossing to P1's far side; high jab
    pass-over with `0 HP` to Grandma and `-16` landing on Boxer.
  - Public Versus CPU named `grandma`: production CPU Low Tumble start under
    live keyboard high-guard driver, readable startup `>= 170 ms`, low-guard
    `0 HP` answer, usable post-cast idle window (`>= specialYield - 0.16 s`),
    legal alternatives and no Low Tumble repeats into held low guard.
  - Live Story `queue` chapter at `mfc-queue` on `warmup` and `street`, both
    low-guard (`0 HP` block) and clean-hit (knockdown, real HP loss) branches:
    production CPU starts Low Tumble, tell `>= 170 ms`, non-decreasing curled
    poses, post-cast idle window `>= specialYield - 0.16 s`, zero page errors.
  - Free Practice (`practice.html`, intentionally on its training camera
    `data-camera="off"` — named in filenames): human Low Tumble chord and
    active `cpu` dummy Grandma starts Low Tumble with readable tell and
    response interval.
  - Animation Viewer (`animations.html`) `hit`/`block`/`whiff` on both view
    sides `1` and `-1`: `data-sprite` `grandmaLowTumble-*`, `hit` deals `-16`,
    `block` and `whiff` keep target HP; Pause Guide row «Кувырок под ноги».
  - Required viewports `320×568`, `390×844`, `844×390`, `768×1024`, `1366×768`,
    `1920×1080`, live orientation/viewport changes, real 200% browser zoom
    (`body.style.zoom = '200%'`, card fits horizontally, back button inside
    viewport, Escape closes and resumes) and mobile real CDP touch
    (`Input.dispatchTouchEvent`, controls `>= 44×44` CSS px, no force/JS
    clicks) at `360×800` and after resize to `390×844`.
- Sibling and guide regression browser suites on final CPU policy (all green):
  - `grandma-stool-backflip.spec.ts` + `grandma-low-tumble.spec.ts` together:
    21 passed / 0 failed (including Stool Backflip Free Practice CPU, Versus CPU
    and Story CPU on both difficulties).
  - `grandma-ticket.spec.ts`, `grandma-queue.spec.ts`,
    `grandma-umbrella-pop.spec.ts`, `guide-preview.spec.ts`,
    `story-guide-fighter.spec.ts`, `fight-guide.spec.ts`: 52 passed / 0 failed.
  - Earlier `versus-guide-dash.spec.ts` and guide suites also passed.
  - Post-merge (merging `origin/main` `6ec74b93` Trolley Ride #1137) combined run
    of `grandma-low-tumble.spec.ts`, `grandma-trolley-ride.spec.ts` and
    `grandma-stool-backflip.spec.ts`: **30 passed / 0 failed** (30 mobile-project
    skips for desktop-only specs), covering all three CPU policies side by side
    on Warmup and Street, Story, Versus and Free Practice.
  - Post-merge full model suite `node --test tests/*.test.ts`:
    **3081 passed / 0 failed** after merging `origin/main` `37877a62` (Trolley Wrap #1138).


- Trolley Wrap base-conflict merge (`origin/main` `37877a62`, `6ec74b93` → `37877a62`):
  `grandmaTrolleyWrap` is disjoint from Low Tumble on both input (`Back → Forward +
  Heavy` vs `Forward → Forward + Light`) and CPU band (`[460, 700]` vs `[150, 210]`).
  Combined `RULES_IDENTITY_VERSION = 158` with all pins updated. Full model suite:
  **3081 passed / 0 failed**; typecheck, `eslint .` and `vite build` pass; Playwright
  `grandma-low-tumble`, `grandma-near-palm`, `grandma-trolley-wrap` and
  `grandma-trolley-ride` together: **35 passed / 0 failed** (35 project skips).

## Comparison plates (self-reviewed)

1. `plate-poses-approved-vs-runtime.jpg` — all 9 pose slots, both facings
   (`→` and `←`), approved `low-tumble.jpg` cells (left) next to runtime WebPs
   placed by exact `spriteMatrix` scaled to the sheet's `0.2` px-per-`scale`
   zoom (right). Rendered runtime heights match sheet heights within ≤1 px
   rounding on every pose (`53/53, 37/37, 30/30, 38/39, 34/35, 34/34, 37/38,
   53/53, 67/67` px); angles progress `0° → -357° → 0°` monotonically and every
   pose sits tangent to the marked floor line.
2. `plate-arena-staging-approved-vs-game-camera.jpg` — real browser
   `fight.html` non-training game-camera `#arena` frames beside the approved
   `low-tumble-arena.jpg` beats (crouch, toe-off tuck, curled active, contact
   knockdown, uncoil recovery, stance return). Approved arena preview used
   pre-#1134 uncalibrated preview scale; runtime keeps #1134 `1.35`.
3. `plate-scale-and-low-profile-1134.jpg` — standing scale comparison beside
   Boxer plus measured world-height bars (`570` Boxer standing, `457.92`
   Grandma idle, `366` crouch, `201.6–256.0` curled active tops, `67.5` low
   contact top) and a Versus frame showing high jab geometry passing over the
   curled roll.
4. `plate-counterplay-and-cpu.jpg` — eight full `#arena` frames at game camera:
   high pass-over, P2 low-guard `0 HP` block (blue guard arc), low interrupt
   (`-11` on Grandma, `0` on Boxer), jab punishment in recovery (`-9`), P2
   mirrored roll `-16` and uncoil on her own side, Story CPU Street curled roll
   and low-guard block.

## Screenshot index

All full-viewport PNGs live in this directory. Filenames encode host, state,
camera (`game-camera` = `data-camera="on"`, `training-camera` = Free Practice's
`data-camera="off"`), viewport and locale.

- DEV game-camera sequence (1366×768 RU):
  `lt-standing-baseline-*`, `lt-crouch-windup-*`, `lt-toe-off-tuck-*`,
  `lt-curled-roll-start-*`, `lt-low-contact-feet-*`, `lt-uncoil-crouch-recovery-*`,
  `lt-stance-knockdown-return-*`.
- Gamepad and touch:
  `lt-pad-curled-roll-*`, `lt-pad-aftermath-*`,
  `lt-touch-curled-roll-360x800-*`, `lt-touch-aftermath-360x800-*`,
  `lt-touch-390x844-*`.
- Versus two-human counterplay and mirrored facings (1366×768 RU):
  `lt-versus-p2-low-guard-block-*`, `lt-versus-retaliate-after-low-block-*`,
  `lt-versus-interrupted-by-low-*`, `lt-versus-high-passes-over-curl-*`,
  `lt-versus-p2-mirrored-curled-*`, `lt-versus-p2-mirrored-knockdown-*`,
  plus exact-state captures `cp-low-guard-block-*`, `cp-low-interrupt-hit-*`,
  `cp-high-pass-over-curl-*`.
- Production CPU on live hosts:
  - Story `queue` at `mfc-queue` (`lt-story-warmup-*`, `lt-story-street-*` for
    `lowGuard` tell/roll/block/aftermath and `clean` aftermath, 1366×768 RU).
  - Versus CPU (`lt-versus-cpu-roll-*`, `lt-versus-cpu-aftermath-*`, 1366×768 RU).
  - Free Practice human and CPU on training camera
    (`lt-practice-human-curled-roll-training-camera-*`,
    `lt-practice-cpu-curled-roll-training-camera-*`).
- Animation Viewer and guide:
  - `lt-viewer-startup-{hit,block,whiff}-side-{1,-1}-1366x768-ru.png`
  - `lt-viewer-curled-{hit,block,whiff}-side-{1,-1}-1366x768-ru.png`
  - `lt-guide-row-1366x768-ru.png`, `lt-guide-viewport-390x844-ru.png`,
    `lt-guide-viewport-844x390-ru.png`, `lt-guide-200pct-text-390x844-ru.png`
    (real `body` 200% zoom).
- Viewports and English HUD:
  `lt-viewport-{320x568,390x844,844x390,768x1024,1366x768,1920x1080}-game-camera-ru.png`,
  `lt-contact-en-game-camera-1366x768.png`.

## Public Pages URLs after merge/deploy

Base: `https://gorecode.github.io/mu-boxer-2/`.

- `https://gorecode.github.io/mu-boxer-2/animations.html?char=grandma&id=grandmaLowTumble&out=hit&side=1&zoom=1`
  — Animation Viewer stages Low Tumble `hit`: `data-scene="grandma:grandmaLowTumble:hit"`,
  curled frames draw `grandmaLowTumble-2..5`, end target HP = `target-max-hp - 16`.
- `https://gorecode.github.io/mu-boxer-2/animations.html?char=grandma&id=grandmaLowTumble&out=block&side=1&zoom=1`
  and `...&out=whiff...` — blocked and whiffed rolls leave target HP unchanged.
- `https://gorecode.github.io/mu-boxer-2/fight.html` — select «Бабка» (P1) vs «Боксёр»
  (P2), disable training checkbox, start fight: real keyboard `D` tap → `D` tap +
  `J` plays Low Tumble (`→×2 + Light`); clean contact knocks down for `16` HP
  (`200 → 184`), low guard `S+L` blocks for `0` HP, HUD shows «КУВЫРОК ПОД НОГИ»
  (or `LOW TUMBLE` when EN selected).
- `https://gorecode.github.io/mu-boxer-2/game.html` — Versus (`P1+P2`): P1 Grandma
  uses `→×2 + J` against P2 Boxer; Versus vs CPU with Grandma selected rolls
  under a held standing high guard in its short range; Story «Продолжить» from
  chapter `queue` at `mfc-queue` also runs the production `grandma` policy on
  Warmup and Street.
- `https://gorecode.github.io/mu-boxer-2/practice.html` — Free Practice with
  Grandma trainee performs Low Tumble on `Forward → Forward + Light`; Free
  Practice with `cpu` dummy Grandma drives the active CPU Low Tumble.

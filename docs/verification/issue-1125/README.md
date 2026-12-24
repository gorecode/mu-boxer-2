# Bandit Running Headbutt («С разбега», #1125) verification

## Asset binding and ledger

- Source art: pinned owner handoff `handoff/fighters/bandit/specials-v1` at revision `8e40da6592e39c32f3042b4ac9146d1f765c2b79` (`registration.json`, `SHA256SUMS`, `poses/*.png`, `source/run.png`, `source/run-pass.png`). The unchanged handoff files are already in `main` via PR #1136 and are not redrawn or modified here.
- Export script: `assets/prototypes/gameplay/bandit-headlong-v1/export_runtime.py`. It verifies every source PNG hash and source-sheet hash against `SHA256SUMS` (and `idle-a` against base `checksums.sha256` and `approved['idle-a'].sha256`), checks anchor/scale from `registration.json` (`CALIBRATION = 1.0`), exports lossless `VP8L` WebPs `scene-lab/public/art/fight/bandit-headlong-0.webp` .. `4.webp` (`idle-a`, `run-load`, `run-stride`, `run-pass`, `run-hit`), verifies pixel-exact RGBA round-trip and SHA-256 of runtime files, and writes `runtime-assets.json`.
- Registration and pose binding: `banditHeadlong` sprite category (`count = 5`), `reusedFrames` binding `banditHeadlong[0]` to base `bandit[0]` (`idle-a` anchor/scale match byte-exact), `banditClipSets.banditHeadlong`, `BANDIT_POSE_REGISTRATION` `clipSet('banditHeadlong')` with per-pose measured envelopes in `geometry.banditHeadlong`. `run-hit` lunges low (crown `279.3` vs `~350` on upright cels); every cel's lowest solid row is within `0.5` world px of the ground line (`sole_above_anchor` ~0.3–0.5, tolerance 8).

## Collision and fixed-step tuning (`combat-data.json` `banditHeadlong`)

- Forehead hit zone: `left 94..right 128`, `bottom 234..top 265` — strictly inside standing mid band (`184.7..277.8`), contains the measured brow/forehead box and pinned `features.forehead` world point `(118.2, 244.0)`, and is disjoint from the tucked-back hands (`hands_box.right = -14.6`, over 100 px behind the zone).
- Phase cels (total `0.85 s` base duration):
  1. `windup` `0.16 s` `pose 1` (`run-load`), no hit zone, planted coil startup.
  2. `windup` `0.09 s` `pose 2` (`run-stride`), no hit zone, early run.
  3. `windup` `0.06 s` `pose 3` (`run-pass`), no hit zone, early run.
  4. `windup` `0.08 s` `pose 2` (`run-stride`), no hit zone, last run step (`m.windup = 0.39 s` total visible startup before any hit zone).
  5. `active` `0.10 s` `pose 4` (`run-hit`), one terminal mid forehead zone (`m.active = 0.10 s`).
  6. `recovery` `0.22 s` `pose 1` (`run-load`, pinned preview's «Торможение» braking cel), no hit zone.
  7. `recovery` `0.14 s` `pose 0` (`idle-a`), return to base stance (`m.recovery = 0.36 s`).
- Travel budget: `slide: { distance: 222, cels: [1, 2, 3] }` — exact sum of preview run deltas (`210 -> 290 -> 368 -> 432` = `+80 +78 +64 = 222` arena px). `worker-motion.ts` spends `slideTravel` smoothly across the run cels along the committed facing, records spent distance in `action.slide` (snapshot/replay-safe), caps each step at arena walls and the 140 px body gap (a target behind never blocks forward ground), and completes the exact 222.00 px budget on the crossing step.
- Explicit stop/recover: touching the wall or forced body separation before the run budget is spent jumps `action.time` directly to `windup + active` (the braking `run-load` recovery cel, skipping the active terminal cel; a single `miss` still fires at recovery end). Unobstructed completion reaches the terminal forehead cel at the budget stop.
- Outcomes: `damage 16`, `level 'mid'`, `push 52` (~54 px measured clean push), `guardPush 24` (~25 px measured guard push), `hitstun 0.44`, `stop [0.05, 0.08]`, `reaction 'heavy'`, `lift 0` (no launch, no knockdown, no side transfer). Guard deals 0 HP. Post-block defender freedom precedes Bandit's recovery end by >0.15 s of overlap, plus CPU `headlongResponse` open interval after block. Startup load/run interruptibility uses the ordinary reaction/hit path (clears `action` and stops forward momentum on the interrupt frame). Finite-combo recipes and wake-up budgets are untouched (special joins no recipe).

## Human command and hosts

- Input: grounded relative **Forward → Forward + Heavy** (`banditHeadlongChord` on shared `forwardDouble`/`directionWindow` 0.28 s / `specialWindow` 0.25 s grammar; forward held or released at the press; Back, Down, Up, guard, both sides, crouch, and air refused; consumed on chord resolution). `Back → Forward` and `Forward → Back` clear `forwardDouble`, so Belly Shove, future shockwave (`Back → Forward + Heavy`) and red can (`Forward → Back + Heavy`) histories never collide and their stamps stay unconsumed here. Belly Shove (`Back → Forward + Light`), plain Heavy (`banditHeavyDrop`), `Down + Heavy` (`banditLowRising`) and all nine normal slots keep their own routes; Light hand alternation is untouched.
- Controller/mode intent: released `bandit` descriptor grants cover human DEV (`fight.html`), two-human Versus (P1 and P2) and human Free Practice; named `bandit` policy paths/abilities (`['banditHeadlong']` standalone path) drive either CPU Versus seat, active Free Practice CPU and the real Story finale at `mfc-manager-office` (`story.next === 'epilogue'` preserved).
- CPU intent (`bandit-brain.ts`): policy band `[BANDIT_HEADLONG_MIN_GAP = 378, BANDIT_HEADLONG_MAX_GAP = 398]` (strictly inside the measured human clean-hit connecting interval `[~366, ~424]` from the starting gap, with full 222 px run budget), clear wall route (`headlongRouteFits`), `canStart` (`attackPause` budget respected), standing or grounded non-downed target with no invulnerability, and genuine observed player retreat (`targetRetreating` using `p.walk` and away velocity — never pressing into a wall — building `retreatTime` with profile `headlongRetreatSeconds`: Warmup `0.34 s` vs Street `0.22 s`). Otherwise the policy walks in on foot. After hit/block/whiff it charges `headlongCooldown` (5.0 s Warmup / 2.8 s Street) and `headlongResponse` (block yield 1.2 s / 0.85 s, whiff yield 1.3 s / 0.95 s, clean yield 0.95 s / 0.65 s, never below `neutralGap`) during which Bandit plants unguarded and starts nothing. New memory fields (`headlongPause`, `headlongResponse`, `retreatTime`) serialize via `snapshot.ts` and replay via `checkFightReplay`. `RULES_IDENTITY_VERSION` is `154` (bumped by Grandma's Umbrella Pop #1139 on the shared line).

## Assumptions and starting values

- The issue left exact damage/push/block-push durations qualitative inside the move contract; starting values above stay within Bandit's heavy normal/special band (`banditHeavyDrop` 14 / `banditLowSweep` 18 damage) and the preview's root/HP deltas (preview target `tx` moves `+33/+39` px after clean contact; measured clean push is ~54 px including recoil spread, guard push ~25 px).
- GIF/preview timing is illustrative per `mechanics.md`: run cels keep the exact preview 90/60/80 ms durations and 160 ms `run-load`; braking `run-load` uses 220 ms plus 140 ms `idle-a` so a blocked or whiffed headbutt leaves a readable punish window; terminal contact runs 100 ms (12 fixed steps at 120 Hz).
- Viewer `hit`/`block` staging distance is `392` (`src/animation-viewer/scenarios.ts`), inside the human connecting interval so the run completes and its single forehead cel meets the target for both `hit` and `block` (arena-span whiff uses `placeAcrossArena`).

## Verification summary

Post-merge verification on `origin/main` `66ccfbaa` (#1134 Grandma scale and standing body-jab calibration): `npm run check` passed on merged tree, and `tests/bandit-headlong.spec.ts` + `tests/boxer-standing-jab-calibration.spec.ts` ran together on private ports — **21 passed, 0 failed** (`EXIT=0`). Silhouette check updated to the calibrated close body-jab contact (`silhouette-close-jab-contact-1366x768-ru.png`, `-9` damage).

Pre-merge runs on this branch:

- `python3 scripts/factory/lfs_gate.py preflight` passed before asset work.
- `cd scene-lab && npm run check` (typecheck + `fighter-handoffs.ts`, full `eslint`, unit suite, `vite build`) — **passed**, including **2998/2998 unit tests** (`tests/bandit-headlong.test.ts` adds **26 tests**; all existing unit tests updated for version/grant/clip list literals pass).
- New browser suite `tests/bandit-headlong.spec.ts` on private harness ports — **all 10 scenarios pass**:
  - 9 desktop scenarios: non-training DEV keyboard game-camera clean hits (forward neutral and forward held), early-run 0 damage, ~222 px run travel, ordinary Heavy / LowRising / Light routes, blocked/single-hold denials, far whiff; emulated-pad chord; named CPU retreat commitment and keyboard `leadKick` run interrupt; public two-human Versus P1 clean hit, P2 guard block and `leadKick` retaliate, P2 Bandit facing-left chord; Animation Viewer `hit`/`block`/`whiff` in both facings and pause guide row; six required viewports and orientation change; EN HUD label; real Story finale CPU headlong at `mfc-manager-office` plus `win → epilogue`; Boxer vs standing Bandit silhouette/basic-contact matchup check (documented base-v1 high-jab clearance, `leadKick` and low-strike contacts, out-of-range misses).
  - 1 mobile scenario: real CDP touch-finger `Forward → Forward + Heavy` at `360×800` and rotated `390×844` at game camera (`-16` clean contact each time).
- Existing suites re-run on private ports:
  - Pre-existing Bandit `.spec.ts` suites (`bandit-arena`, `bandit-belly-shove`, `bandit-far-straight`, `bandit-fighter`, `bandit-heavy-drop`, `bandit-low-*`, `bandit-near-straight`, `bandit-release`, `bandit-shoe-*`) — **109 passed** in the combined run; the single combined-run failure (`bandit-far-straight` remapped Light art-load `ЗАГРУЗКА РИСУНКОВ…` timeout under concurrent host load) **passed on isolated re-run** together with `guide-preview` and `story-guide-fighter` (`19 passed`, `EXIT=0`).
  - `fight-guide.spec.ts` and `combat-guide-layout.spec.ts` — **32 passed** (`EXIT=0`).
  - `playBandit` helper from `mvp-story-verification-helpers.ts` run directly against the real Story `mfc-manager-office` host on both **Street** and **Warmup** — **both PASS** (KO win, defense and answer recorded).

## Visual evidence index (`docs/verification/issue-1125/`)

All `*-game-camera-*.png` captures are full viewport screenshots with `data-camera="on"` (no training hitbox view). Exact head SHA is recorded in the PR body and URL links.

- `comparison-pinned-vs-game-camera.png` — pinned handoff cels next to runtime game-camera load, run and terminal contact.
- `headlong-load-p1-game-camera-1366x768-ru.png`, `headlong-early-run-p1-game-camera-1366x768-ru.png`, `headlong-contact-p1-game-camera-1366x768-ru.png`, `headlong-recovery-p1-game-camera-1366x768-ru.png`, `headlong-aftermath-p1-game-camera-1366x768-ru.png` — real keyboard P1 at game camera through all phases.
- `headlong-pad-contact-game-camera-1366x768-ru.png` — emulated pad contact.
- `headlong-versus-p1-clean-contact-game-camera-1366x768-ru.png`, `headlong-versus-p1-guard-contact-game-camera-1366x768-ru.png`, `headlong-versus-p2-clean-contact-game-camera-1366x768-ru.png` — public Versus P1 clean, P2 block (`БЛОК`) and mirrored P2 Bandit facing left (`-16`).
- `headlong-whiff-active-game-camera-1366x768-ru.png`, `headlong-whiff-recovery-game-camera-1366x768-ru.png` — far travel-budget whiff and braking recovery.
- `headlong-cpu-windup-before-interrupt-game-camera-1366x768-ru.png`, `headlong-cpu-interrupted-game-camera-1366x768-ru.png` — named CPU run startup and keyboard kick interrupt.
- `headlong-story-cpu-active-mfc-manager-office-game-camera-1366x768-ru.png`, `headlong-story-win-1366x768-ru.png`, `headlong-story-epilogue-1366x768-ru.png` — Story finale office CPU headbutt, win and epilogue.
- Viewports (`data-camera="on"`): `headlong-contact-390x844-game-camera-ru.png`, `headlong-contact-844x390-game-camera-ru.png`, `headlong-contact-320x568-game-camera-ru.png`, `headlong-contact-768x1024-game-camera-ru.png`, `headlong-contact-1366x768-game-camera-ru.png`, `headlong-contact-1920x1080-game-camera-ru.png`, plus `headlong-contact-game-camera-1366x768-en.png` (EN).
- Touch: `headlong-touch-active-360x800-game-camera-ru.png`, `headlong-touch-360x800-game-camera-ru.png`, `headlong-touch-390x844-game-camera-ru.png`.
- Viewer: `headlong-viewer-hit-side-1-1366x768-ru.png`, `headlong-viewer-hit-side--1-1366x768-ru.png`, `headlong-viewer-whiff-side-1-1366x768-ru.png`, `headlong-viewer-whiff-side--1-1366x768-ru.png`.
- Silhouette and basic contact matchup: `silhouette-matchup-standing-idle-1366x768-ru.png`, `silhouette-basic-jab-passes-over-1366x768-ru.png`, `silhouette-lead-kick-contact-1366x768-ru.png`, `silhouette-low-strike-contact-1366x768-ru.png`, `silhouette-out-of-range-miss-1366x768-ru.png` — Boxer vs standing unguarded Bandit on one floor line at `1366×768` RU on public Versus; Bandit silhouette scale/anchor unchanged from base-v1 (high standing jab passes over the 370.9 crown as documented in #1123; low strike and lead kick connect and out-of-range attempts miss).

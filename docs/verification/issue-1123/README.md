# Bandit · Belly Shove («Пузом вперёд», #1123) verification

Pinned art: `handoff/fighters/bandit/specials-v1` at commit
`8e40da6592e39c32f3042b4ac9146d1f765c2b79` (brought into this branch by merging
the operator's `feature/bandit-specials-handoff` commit unchanged). Runtime
export and lossless ledger: `assets/prototypes/gameplay/bandit-belly-shove-v1/`
(`export_runtime.py` → `runtime-assets.json`), four lossless `VP8L` WebP cels in
`scene-lab/public/art/fight/bandit-belly-shove-0..3.webp` and clip registration
`manifest.banditBellyShove` (`[idle-a (reused base), belly-load, belly-hit, belly-out]`).
Exact head SHA and automated check results are recorded in the PR body.

## Move contract verified

- **Human command**: grounded, standing, out of guard — relative **Back → Forward + Light**
  through the shared directional-history recognizer (`banditBellyShoveChord` in
  `commands.ts`, `PlayerCommandSource` in `player-controller.ts`) on keyboard,
  API-emulated pad and real touch input. One sequence consumes its taps and starts
  one `banditBellyShove` execution. Neutral Light keeps its ordinary near/far
  straight alternation (`lightHand` unchanged by the special); Down + Light still
  starts `banditLowStraight`. All nine normal slots remain reachable on their own
  human routes. Held Back, held Down on chord press, held guard, air, expired
  `directionWindow`/`specialWindow`, newer double-forward or Forward → Back history,
  facing rebase and missing grants refuse the chord.
- **Contact and timing**: one active cel (`0.10 s`, `belly-hit` pose 2) after
  interruptible `belly-load` startup (`0.16 s` windup, pose 1), `0.08 s` settle and
  `0.34 s` recovery (`belly-out` pose 3 then `idle-a` pose 0). One blockable `mid`
  contact of `12` damage on clean hit, `reaction: 'light'`, `lift: 0` (no knockdown,
  no launch, no crossing). Clean push `44` (~46 px measured slide), smaller guard
  push (`guardPush: 20`, ~21 px measured slide, ~21 guard meter points spent).
  Bounded root advance `[4, 17, 17, 17, 17]` stops on a block, at body separation
  (140 px minimum root gap) and at both arena walls (`215` / `1385`).
- **Belly-only zone**: calibrated zone `left 50..132, bottom 186..top 244` covers the
  drawn belly window (`belly_box`) and pinned `features.belly` point (`(99.2, 208.2)`)
  and is disjoint from the measured near-hand box, far-hand finger box and
  forehead/head box in both facings (`export_runtime.py` and unit/browser tests).
- **Named `bandit` CPU**: declared path `['banditBellyShove']` (`policyRouteAudit` empty).
  Claims only close gaps (`<= 205`, inside real connecting reach 210 and shorter
  than standing `banditShoePress`/`banditFarStraight` bands) on observed close
  crowding/advance or repeated enemy light presses after a light exchange.
  Deterministic timers and per-seat policy memory fields (`shovePause`,
  `shoveResponse`, `crowdTime`, `lightPresses`, `lightExchange`, `lastLightExec`)
  round-trip through training snapshots and replays (`checkFightReplay` clean).
  Warmup is scarcer than Street (higher crowding/press thresholds, `0.85 s` vs `0.4 s`
  crowding; `4.5 s` vs `2.4 s` reuse cooldowns; longer yields). After a hit, block or
  whiff Bandit plants openly for `shoveResponse` (`>= pacing.neutralGap`), so a block
  leaves a readable response window and a step out earns a punish on both profiles.

## Files in this directory

All full-viewport `*-game-camera-*.png` screenshots were captured with
`combatCameraEnabled: true` and `#arena` `data-camera="on"` verified at capture
time (no training-mode baseline view). `comparison-pinned-vs-game-camera.png`
places the pinned `belly-shove-overlay.jpg` beside four of them. The worker
inspected the captures visually (proportions, scale, ground line, both facings,
belly lead, hands back, controls below/beside the arena without covering bodies).

| File | Viewport | Locale | Host / state | Observed result |
| --- | --- | --- | --- | --- |
| `belly-shove-load-p1-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand (non-training), P1 Bandit, keyboard, windup pose 1 | `belly-load` plant/puff-up, startup active |
| `belly-shove-contact-p1-game-camera-1366x768-ru.png` | 1366×768 | ru | Same host, active pose 2 | One clean belly contact `-12`, callout «ПРИЁМ: ПУЗОМ ВПЕРЁД», defender standing light reaction |
| `belly-shove-recovery-p1-game-camera-1366x768-ru.png` | 1366×768 | ru | Same host, recovery | Return through recovery cel, one contact total |
| `belly-shove-aftermath-p1-game-camera-1366x768-ru.png` | 1366×768 | ru | Same host, clip complete | Dummy HP `-12` once, bounded root step, stance restored |
| `belly-shove-pad-contact-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand (non-training), emulated standard pad, active pose 2 | D-pad Back → Forward + Light (button 0) starts the same shove for `-12` |
| `belly-shove-cpu-windup-before-interrupt-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand (non-training), P2 named CPU `bandit`, human P1 walking pressure, windup | CPU starts `banditBellyShove` in windup |
| `belly-shove-cpu-interrupted-game-camera-1366x768-ru.png` | 1366×768 | ru | Same host after human keyboard `KeyN` lead kick | Startup interrupted before `active`, Bandit HP reduced |
| `belly-shove-versus-p1-clean-contact-game-camera-1366x768-ru.png` | 1366×768 | ru | Public `game.html` Versus two-human, P1 Bandit facing right | Human keyboard chord lands `-12` clean contact |
| `belly-shove-versus-p1-guard-contact-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus, P2 Boxer holding `Digit5` standing guard | `БЛОК`, guard arc shown, 0 HP loss, smaller pushback than clean hit |
| `belly-shove-versus-p2-clean-contact-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus second match, P2 Bandit facing left | Human P2 keyboard chord (`ArrowRight` → `ArrowLeft` + `Digit1`) lands `-12` on P1, mirrored art |
| `belly-shove-whiff-active-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand, far distance (`> 235` gap), active pose 2 | Short reach misses out of range |
| `belly-shove-whiff-recovery-game-camera-1366x768-ru.png` | 1366×768 | ru | Same host, `belly-out` recovery pose 3 after whiff | Recovery plays and returns cleanly, 0 HP damage |
| `belly-shove-contact-320x568-game-camera-ru.png` | 320×568 | ru | DEV stand, active pose 2 | Framed at game camera; touch controls below arena, not over bodies |
| `belly-shove-contact-390x844-game-camera-ru.png` | 390×844 | ru | Same (initial portrait) | Framed at game camera |
| `belly-shove-contact-844x390-game-camera-ru.png` | 844×390 | ru | Same (resized landscape on open screen) | Framed at game camera; controls on side panel |
| `belly-shove-contact-768x1024-game-camera-ru.png` | 768×1024 | ru | Same | Framed at game camera |
| `belly-shove-contact-1366x768-game-camera-ru.png` | 1366×768 | ru | Same | Framed at game camera |
| `belly-shove-contact-1920x1080-game-camera-ru.png` | 1920×1080 | ru | Same | Framed at game camera |
| `belly-shove-contact-game-camera-1366x768-en.png` | 1366×768 | en | DEV stand, active pose 2 | HUD callout «BELLY SHOVE», `-12` contact framed |
| `belly-shove-touch-active-360x800-game-camera-ru.png` | 360×800 | ru | DEV stand on mobile project, real CDP touch fingers, active pose 2 | Touch `left` → `right` → `УДАР` chord lands `-12` |
| `belly-shove-touch-360x800-game-camera-ru.png` | 360×800 | ru | Same, after completion | Dummy HP `-12`, touch targets `>= 44` px wide |
| `belly-shove-touch-390x844-game-camera-ru.png` | 390×844 | ru | Same open touch screen resized to 390×844, second touch chord | Second touch chord lands `-12` again at game camera |
| `belly-shove-viewer-hit-side-1-1366x768-ru.png` | 1366×768 | ru | Animation Viewer `banditBellyShove`, `hit`, `side=1`, contact scrub | `banditBellyShove-2` drawn, `targetHp = maxHp - 12`, root `+17` |
| `belly-shove-viewer-hit-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer `hit`, `side=-1` | Mirrored clip draws `banditBellyShove-2` and hits for `-12` |
| `belly-shove-viewer-whiff-side-1-1366x768-ru.png` | 1366×768 | ru | Viewer `whiff`, `side=1` | Whiff scene draws contact cel with `targetHp == maxHp` |
| `belly-shove-viewer-whiff-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer `whiff`, `side=-1` | Mirrored whiff misses cleanly |
| `belly-shove-story-cpu-active-mfc-manager-office-game-camera-1366x768-ru.png` | 1366×768 | ru | Real Story chapter `bandit` on `game.html`, arena `mfc-manager-office`, named CPU `bandit` | CPU selects and lands Belly Shove at game camera in the manager's office |
| `belly-shove-story-win-1366x768-ru.png` | 1366×768 | ru | Same Story fight won via `winBanditFight` | Existing `win` result and `#fight-continue` preserved |
| `belly-shove-story-epilogue-1366x768-ru.png` | 1366×768 | ru | After clicking `#fight-continue` | Preserved `epilogue` cutscene stage and `#game-scene` `data-scene="epilogue"` |
| `silhouette-matchup-standing-idle-1366x768-ru.png` | 1366×768 | ru | Public Versus `boxer` (P1) vs unguarded `bandit` (P2) standing idle, game camera + HUD | Same floor line (`y = 0` both); Bandit's heavyset head crown (370.9 world px) below Boxer's standing jab height |
| `silhouette-close-jab-contact-1366x768-ru.png` | 1366×768 | ru | Same lineup, real keyboard `KeyJ` standing Light at close gap (~160 px) | After #1134, the close standing Light draws the calibrated `boxer-8` body jab and reaches Bandit for `-9` damage (`90 → 81`), Bandit hurt reaction |
| `silhouette-lead-kick-contact-1366x768-ru.png` | 1366×768 | ru | Same lineup, real keyboard `KeyN` standing Lead Kick (`mid`, `bottom 285..420`) | Boot meets Bandit's upper body; `-15` damage (`81 → 66`), Bandit hurt reaction, HUD «ПРЯМАЯ ПЕРЕДНЕЙ НОГОЙ» |
| `silhouette-low-strike-contact-1366x768-ru.png` | 1366×768 | ru | Same lineup, real keyboard `KeyS+KeyJ` low body strike (`low`, `bottom 153..223`) | Fist meets Bandit's belly/shirt; `-11` damage (`66 → 55`), Bandit hurt reaction, HUD «ПО НОГАМ» |
| `silhouette-out-of-range-miss-1366x768-ru.png` | 1366×768 | ru | Same lineup, both attacks retried out of range (`gap >= 490`) | Both whiff with zero HP change |
| `comparison-pinned-vs-game-camera.png` | composite 1800×1238 | ru | Pinned overlay vs four runtime game-camera panels | Same drawing, scale, floor line and silhouette lead |

### Fighter silhouette and contact (`docs/FIGHTER_CREATION.md`, #1133)

Lineup: Boxer (P1 human keyboard) vs Bandit (P2 human keyboard holding no keys,
standing and unguarded) on public `game.html` Versus (`1366×768`, `ru`, game camera
and HUD, both feet on `y = 0`), head revision recorded in the PR body. Inputs and
observed results are automated in `tests/bandit-belly-shove.spec.ts` (`fighter
silhouette and basic contact matchup check`).

Bandit's approved base-v1 standing silhouette crown is `370.9` world px, so
before #1134 Boxer's standing high `jab` (`hit bottom 420..top 493`, also `cross`
`397` and `heavy` `397`) passed over his head at close range. That silhouette
predates #1123 (#1043 base kit), and #1134 now calibrates Boxer's close standing
Light to the approved `boxer-8` body jab against the upright short opponents
(Angelika, Grandma and Bandit), landing `-9` HP without changing Bandit's art or
hurt envelope. The documented Bandit matchup alternatives in
`docs/verification/issue-1117/README.md` remain: real keyboard `KeyN` (`leadKick`,
mid `285..420`, `-15` HP) and `KeyS+KeyJ` (`low`, `153..223`, `-11` HP) both land
on standing Bandit with visible contact at the struck body part, and the low
strike and kick miss at `gap >= 490`. Bandit's new
`banditBellyShove` hurt envelopes keep crowns `352.6..361.0` on the same scale, and
`leadKick` also hits/interrupts `belly-load` startup (verified above).

## Commands run locally

- `python3 assets/prototypes/gameplay/bandit-belly-shove-v1/export_runtime.py` (hashes, lossless WebP, bounds and ledger certification).
- `npm run typecheck` (`tsc --noEmit` + `fighter-handoffs.ts`), `npm run lint`, `npm test` (`node --test tests/*.test.ts`), `npm run build` (`npm run check`).
- Targeted Playwright on private ports (`PREVIEW_PORT` / `DEV_PORT` unique per run, harness-owned servers):
  - `tests/bandit-belly-shove.spec.ts` — all 9 scenarios pass on their projects (`desktop` and `mobile` touch).
  - `tests/bandit-*.spec.ts` (all existing Bandit browser suites) plus `tests/fight-versus-acceptance.spec.ts` — 101 passed.
  - `tests/lighting-lab.spec.ts` — see PR body for result.

## Local checkout input hydration note

`worker_checkout.py prepare` recorded the before-install byte receipt in
`/home/enikey/projects/mu-boxer-workers/ops/checkout-receipts/`. To run the full
`npm test` suite locally (as CI does from a full checkout), sparse cone added
`scene-lab/public/audio` and `worker_checkout.py hydrate` hydrated 236 remaining
LFS pointer files from read-only local LFS stores (`hydratedBytes: 215136678`,
`allocatedDeltaBytes` reported by hydrate `215085056`). Every Git LFS store
(pool `.git/lfs`, `/var/lib/lfs`, other worktrees) was preserved untouched.

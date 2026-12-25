# Bandit Tumble («Кувырком», rolling knockdown and side transfer) verification (#1128)

Issue: [gorecode/mu-boxer-2#1128](https://github.com/gorecode/mu-boxer-2/issues/1128)
Parent design: [#1119](https://github.com/gorecode/mu-boxer-2/issues/1119)
`RULES_IDENTITY_VERSION` is `162` (bumped from `161`).

## Pinned art and runtime asset ledger

Source package: `handoff/fighters/bandit/specials-v1` pinned at `8e40da6592e39c32f3042b4ac9146d1f765c2b79` (approved `specials-v1` `tumble` preview timeline and `registration.json`, already merged on `main`).

Export script and ledger: `assets/prototypes/gameplay/bandit-tumble-v1/export_runtime.py` and `runtime-assets.json` (regenerates `scene-lab/src/fight/bandit-tumble.ts` and the `banditTumble` entries in `combat-data.json` and `manifest.json`).

- Fixed world scale `CALIBRATION = 1.0` (no per-cel rescaling to fake roll size). Eight pose slots:
  - slot `0` `roll-load` (deep tuck, `rotDeg = 0`, scale `0.426`, source anchor `(311, 697)`): exported lossless to `scene-lab/public/art/fight/bandit-tumble-0.webp` (`sha256` `979ddbceea1bba120eb41d30e9223bb294ced5f87290f1e6936a056854b4daa7`, `rgba_matches_source: true`).
  - slot `1` `roll-tuck` (`rotDeg = -35`, canvas rotation `+35°`, scale `0.448`, source anchor `(339, 617)`): exported lossless to `scene-lab/public/art/fight/bandit-tumble-1.webp` (`sha256` `34f9e0c59b281e444feeeba7440a3c2071f2d6ec98fb27275aa30f0b29e50cbc`, `rgba_matches_source: true`).
  - slots `2..5` `roll-tuck` at `rotDeg = -120, -205, -280, -355` (`canvasDeg = 120, 205, 280, 355`): exact reuse of `banditTumble[1]` via `reusedFrames`; rigid runtime rotation around the source anchor in `sprite.ts`/`spriteMatrix` produces the rotated ball silhouette at each beat.
  - slots `6..7` `crouch` (`rotDeg = 0`): exact reuse of base Bandit frame `bandit[6]` via `reusedFrames` (drawn plain at root `f.x`, `squash = 1`, `rotation = 0`).
- Registration anchor offsets (`anchorDxWorld`, `anchorLiftWorld`) and roll angles were matched by template matching against the decoded approved `tumble` GIF (`gifMatchDiff` `2.54..3.44` on all six roll slots). Every `roll-tuck` beat has its lowest rotated silhouette pixel tangent to the floor (`f.y = 0`, `rootHeightAboveFloor = 0`).
- Measured pre-rotated `hurt` boxes per slot in `combat-data.json` are computed from the same rotated silhouette transform (`spriteMatrix` pivot convention) so drawn body and hurt envelope coincide in both facings (verified by unit test across all 8 cels and both `facing = ±1`).

## Combat, input, roll travel and side-transfer contract

- **Input**: standing grounded relative **Forward → Forward + Lead Kick** (`banditTumbleChord`, `state.forwardDouble` within shared `commands.specialWindow`) through the shared directional-history grammar on keyboard, emulated gamepad and touch panel. Held Back, Down, Up, guard, left+right, airborne or crouching refuse. A matched chord consumes all direction stamps (`forwardTap`, `forwardDouble`, `backTap`, `backForward`, `forwardBack` set to `-Infinity`) so the kick cannot also fire `banditShoeNudge` or a second normal. `meleeRoute` is `{ stance: 'standing', entry: 'standalone', transition: 'hold' }`; no combo recipe includes `banditTumble`; all nine normal slots and sibling specials (`banditShoeNudge` neutral Lead Kick, `banditLowShoe` Down + Lead Kick, Headlong `Forward → Forward + Heavy`, Ground Wave `Back → Forward + Heavy`, Sky Belly `Forward → Back + Rear Kick`, Belly Shove `Back → Forward + Light`) keep their own routes (verified by test).
- **Fixed-step clip and travel (`bandit-tumble.ts`, `combat-data.json` `moves.banditTumble`)**:
  - `windup`: `roll-load` `0.19 s` + `roll-tuck` `-35°` `0.09 s` + `roll-tuck` `-120°` `0.08 s` = `0.36 s` (`windup` preload/tuck, grounded and interruptible).
  - `active`: `0.36..0.53 s` (`0.08 + 0.09 = 0.17 s`) on `roll-tuck` `-120°` and `-205°` (pose slots `3` and `4`), `level: 'mid'`, `damage: 14`, `push: 60`, `guardPush: 20`, `hitstun: 0.85`, `stop: [0.055, 0.085]`, `reaction: 'down'`, `lift: 300`, one symmetric-forward `hit` box `{ left: 90, bottom: 70, right: 170, top: 175 }`. Both active cels share single `strikeAt` index `0`, so there is **one contact per roll** despite multiple active frames.
  - Shared root travel curve `tumbleTravel(t)` (`TRAVEL_TABLE`): `0 → 60.294 → 183.824 → 316.176` over `0..0.36 s`, `416.176` at `0.44`, `455.882` at `0.53`, reaching `473.529` world px at `TUMBLE_ROLL_END = 0.62` and staying flat through `0.62..1.12` crouch recovery. `advanceTumbleTravel` (`worker-motion.ts`) spends only `travel(t) - travel(t - dt)` per step, so travel refused by a wall or body separation is never replayed.
  - Clean hit starts the existing bounded side-transfer `s.transfer` (`duration: 0.62`, `peak: 190`, `clearance: 200`, landing band `low: 350`, `high: 1250`, `shift: 0`) via `startTumbleTransfer` in `contacts.ts` **only** when `!plan.terminal && b.hp > 0` and `tumbleSwapSlots(a.x, action.time, dir)` is non-null:
    - Bandit finishes his remaining curve travel (`attackerEndX = fromX + dir * (tumbleTravel(0.62) - tumbleTravel(t))`).
    - Victim lands `TUMBLE_SWAP_CLEARANCE = 200` px behind him on Bandit's entry side (`victimEndX = attackerEndX - dir * 200`), separated past `TUMBLE_BODY_GAP = 140`.
    - Target resolves to `reaction: 'down'` (`getup` staged `airborne → down`), wakes up naturally under shared finite-combo / `sequence` / `handback` protections, and both fighters face each other after transport release.
  - **Wall / unavailable-swap fallback**: if `tumbleSwapSlots` returns `null` (either landing outside arena bounds or outside `[350, 1250]`, or landing separation below `BODY_GAP`), the clean hit resolves as an ordinary same-side knockdown with **no** `s.transfer` and no side swap.
  - **Guard / whiff / interrupt / recovery**: standing guard and crouching guard both hold the `mid` hit for `0` HP (guard cost from `guardPush`/guard meter, `БЛОК СТОЯ`/`БЛОК` banner). Any block cuts `action.time` straight to `0.62` (`crouch` recovery start), zeroes remaining roll travel and never starts transfer. Far whiff runs the full curve and settles flat in `crouch` (`0.09 s` `-355°` + `0.17 s` + `0.33 s` crouch = `0.59 s` recovery, total `1.12 s`). Early startup interrupt before `0.36 s` deals `0` damage and transfers nobody. Pause, hitstop, training moment save/load mid-transfer (including target `getup` state, added to `snapshot.ts` `p2.getup` round-trip) and retry preserve or cleanly reset pending transport (`action` and `transfer` restored together; retry clears both).

## Named `bandit` policy and controller seats

- Policy route in `bandit-brain.ts` includes `banditTumble` and `policyAbilities` exposes it in both `p1` and `p2` AI seats with `controllers` named `bandit` (reachable-grant audit empty; grants vs live eligibility vs policy choice verified separately).
- Corridor `BANDIT_TUMBLE_MIN_GAP = 290` to `BANDIT_TUMBLE_MAX_GAP = 460` world px, target in front, `tumbleCastSwapSlots(me.x, p.x, me.facing)` non-null.
- Observed position-swap value read (`tumbleSwapValueNow`): requires `tumbleCastSwapHasValue` (after swap Bandit has the better back-wall position than target and than now, margin `120` px) and `!targetRetreating()`. `tumbleValue` ripens only on that observed geometry (`+dt` while held, `-2*dt` decay on strike/not-free, reset `0` outside corridor or on `getup`); `tumbleHold` holds spacing while `tumbleValue > 0` even during `attackPause`, while `tumbleReady` still requires `attackPause <= 0`, `tumbleThink <= 0`, `tumbleValue >= pacing.tumbleValueSeconds` (`0.65 s` Warmup / `0.35 s` Street), `AbilityGate.allows` and shared melee request legality.
- Pacing and anti-repeat: `tumbleCooldown` `4.8 s` Warmup / `2.6 s` Street, `tumbleChance` `0.45`/`0.85` on replayable `rngState` think draws every `0.4`/`0.25 s`, `tumbleDefeatLimit = 2` consecutive non-hit outcomes (reset on hit), post-resolution `tumbleResponse` (`tumbleBlockYield` `1.8 s`/`1.3 s`, `tumbleWhiffYield` `1.2 s`/`0.9 s`, `tumbleYield` `1.0 s`/`0.75 s`, all `>= neutralGap`) blocks fresh guard and attacks and yields the punish window. Tumble and Running Headbutt also share the repeat-approach budget (`approachPause`, `approachRepeatPause` `3.4`/`1.8 s`, `approachUses`/`approachBudget` `4`, `approachYield` `5.0`/`2.8 s`) so Bandit cannot spam approach specials back-to-back. All new policy memory fields (`tumblePause`, `tumbleResponse`, `tumbleValue`, `tumbleThink`, `tumbleDefeats` and shared approach fields) round-trip through snapshots and replays.
- Controller seats covered: human non-training DEV stand, public Versus two-human in both seats (`boxer` vs `bandit` and `bandit` vs `boxer`), human Free Practice, named `bandit` CPU in Versus P2 AI seat on `game.html` (browser) and both `p1`/`p2` AI seats on fixed-step model (unit), active Free Practice CPU (`dummy = 'cpu'`) running its policy on `practice.html`, and real Story finale `bandit` at `mfc-manager-office` on `game.html` with win → epilogue path preserved.

## Assumptions and deliberate tuning values

- `damage: 14` and companion numbers (`push: 60`, `guardPush: 20`, `hitstun: 0.85`, `stop: [0.055, 0.085]`) are integration starting values chosen from sibling specials (`14` Ground Wave and Sky Belly, `12`/`16` Belly Shove/Headlong) and `reaction: 'down'`, `lift: 300` for the rolling knockdown and bounded transfer arc.
- Preview somersault angles `rotDeg` `[0, -35, -120, -205, -280, -355, 0, 0]` come directly from the approved `tumble` timeline; beat durations follow the preview non-opening beats (`190/90/80` tuck, `80/90` active, `90/170/330` recovery) with `windup` extended to `0.36 s` so the tuck completes before the single `0.17 s` active window.
- Worktree prepared with `worker_checkout.py prepare` before-install byte receipt (`/home/enikey/projects/mu-boxer-workers/ops/checkout-receipts/issue-1128-kimi-flash-f7d0659e-35f5-460c-9a25-fbcc484c1265.json`), `withinBudget: false` on the shared lightweight profile just like sibling tasks (#1125/#1126/#1127); 9 CI reference LFS PNGs hydrated per `pages.yml` list and `scene-lab/public/audio` added to sparse cone for existing sound tests. All Git LFS stores untouched and preserved.
- `snapshot.ts` extended with optional `p2.getup` parse/serialize/restore round-trip because Tumble transfers leave the victim in `getup` while transport/action state is restored mid-moment; existing moment files without `getup` parse unchanged (`RULES_IDENTITY_VERSION` `161` → `162`).

## Automated and browser checks

- `cd scene-lab && npm run check` (runs `tsc --noEmit`, `scripts/ci/fighter-handoffs.ts`, `eslint .`, `node --test tests/*.test.ts`, `vite build`): **passed**, **3159 tests / 3159 pass / 0 fail** (includes 23 new `bandit-tumble.test.ts` cases and updated Bandit grant/viewer/`RULES_IDENTITY_VERSION` tests).
- New browser suite `tests/bandit-tumble.spec.ts` on private harness servers (`PREVIEW_PORT`/`DEV_PORT` serving this worktree with ownership markers, `data-camera="on"` on game-camera hosts):
  - Full run across `desktop` and `mobile` projects: **12 passed / 0 failed / 12 project-filtered skips** (`11` desktop scenarios + `1` mobile touch scenario).
- Regression browser suites on private harness servers (desktop project, same worktree build):
  - `bandit-fighter.spec.ts`, `bandit-headlong.spec.ts`, `bandit-sky-belly.spec.ts`, `bandit-release.spec.ts`, `training-snapshot.spec.ts`, `boxer-specials.spec.ts`, `bandit-low-rising.spec.ts`, `bandit-low-shoe.spec.ts`, `bandit-low-straight.spec.ts`, `bandit-low-sweep.spec.ts`: **80 passed / 0 failed / 6 project-filtered skips**.

## Capture manifest (full viewport, locale `ru` unless noted)

All 47 PNG screenshots are stored in this directory and were inspected visually. Game-camera hosts assert `data-camera="on"`; Free Practice `practice.html` uses its standard practice layout (`cameraEnabled: false` by host design).

| File | Viewport | Locale | Host / route | State demonstrated |
| --- | --- | --- | --- | --- |
| `tumble-tuck-p1-facing-right-game-camera-1366x768-ru.png` | 1366×768 | ru | Non-training stand `fight.html`, P1 keyboard | Deep `roll-load` tuck windup (`t < 0.19 s`), HUD «КУВЫРКОМ» |
| `tumble-roll-rotate-p1-facing-right-game-camera-1366x768-ru.png` | 1366×768 | ru | Non-training stand `fight.html`, P1 keyboard | Early `roll-tuck` rotation (`-35°` beat) at unchanged scale |
| `tumble-roll-p1-facing-left-game-camera-1366x768-ru.png` | 1366×768 | ru | Non-training stand `fight.html`, P1 facing left (`-1`) | Forward somersault mirrored on leftward facing, correct roll direction |
| `tumble-transfer-flight-p1-facing-right-game-camera-1366x768-ru.png` | 1366×768 | ru | Non-training stand `fight.html`, P1 keyboard | Clean hit launch into `s.transfer` arc (`transfer` active) |
| `tumble-transfer-p1-facing-left-game-camera-1366x768-ru.png` | 1366×768 | ru | Non-training stand `fight.html`, P1 facing `-1` | Side transfer while facing left, victim carried over Bandit |
| `tumble-crouch-recovery-p1-facing-right-game-camera-1366x768-ru.png` | 1366×768 | ru | Non-training stand `fight.html`, P1 keyboard | Planted `crouch` recovery (`0.62..1.12 s`), zero further roll travel |
| `tumble-swapped-awake-p1-facing-right-game-camera-1366x768-ru.png` | 1366×768 | ru | Non-training stand `fight.html`, P1 keyboard | After release and natural wake-up, sides swapped and fighters face each other |
| `tumble-versus-clean-roll-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P1 Bandit keyboard | Human chord roll in Versus at game camera |
| `tumble-versus-transfer-arc-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human | Clean hit transfer arc over Bandit with `-14` damage tag |
| `tumble-versus-standing-block-stopped-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P2 standing guard (`Digit5`) | Standing guard stops roll immediately into `crouch` recovery, `0` HP lost, `transfer` never starts |
| `tumble-versus-whiff-recovered-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P2 at far gap | Far whiff completes curve and recovers cleanly with `0` transfer |
| `tumble-versus-p2-facing-left-roll-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P2 Bandit facing left (`Arrow*`) | P2 human relative chord mirrored facing `-1` |
| `tumble-versus-p2-facing-left-transfer-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P2 Bandit facing `-1` | P2 clean hit side transfer from facing-left cast |
| `tumble-startup-interrupted-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P1 real jab interrupt | Real startup interrupt before `0.36 s`, no roll damage and no transfer |
| `tumble-denied-input-clean-nudge-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human P1 Bandit | Denied inputs (guard/Down/Back-held Lead Kick, airborne, etc.) refuse Tumble; clean neutral Lead Kick still gives `banditShoeNudge` |
| `tumble-pad-roll-game-camera-1366x768-ru.png` | 1366×768 | ru | Non-training stand, emulated `navigator.getGamepads()` pad | Pad D-pad Forward → Forward + Lead Kick starts Tumble |
| `tumble-pause-mid-transfer-game-camera-1366x768-ru.png` | 1366×768 | ru | Non-training stand pause during `s.transfer` | Pause freezes pending transfer at exact `transfer-time` and positions |
| `tumble-training-restored-pending-transfer.png` | 1366×768 | ru | Training panel moment save during pending transport, load mid-transfer | Restored moment resumes the same pending transport (`p2.getup` round-trip) |
| `tumble-training-restored-landed-game-camera-1366x768-ru.png` | 1366×768 | ru | Training panel after restored transport completes | Restored transport lands once (`-14` total, sides swapped) |
| `tumble-retry-clean-game-camera-1366x768-ru.png` | 1366×768 | ru | Stand `#pause-restart` retry mid-roll/transfer | Retry clears `action` and `transfer` cleanly to round start |
| `tumble-viewer-hit-roll-side-1-1366x768-ru.png`, `tumble-viewer-hit-roll-side--1-1366x768-ru.png` | 1366×768 | ru | Animation Viewer `id=banditTumble`, `out=hit`, `side=1` / `-1` | Active roll beat and `hit` outcome (`-14` HP) in both facings |
| `tumble-viewer-block-tuck-side-1-1366x768-ru.png`, `tumble-viewer-block-tuck-side--1-1366x768-ru.png` | 1366×768 | ru | Animation Viewer `out=block`, `side=1` / `-1` | Standing guard outcome (`0` HP loss) in both facings |
| `tumble-viewer-whiff-tuck-side-1-1366x768-ru.png`, `tumble-viewer-whiff-tuck-side--1-1366x768-ru.png` | 1366×768 | ru | Animation Viewer `out=whiff`, `side=1` / `-1` | Whiff recovery (`crouch`) in both facings |
| `tumble-pause-guide-ru-1366x768.png` | 1366×768 | ru | Pause guide «Кувырком» | RU guide lists Tumble and Forward → Forward + Lead Kick with limit text |
| `tumble-roll-game-camera-1366x768-en.png` | 1366×768 | en | Stand English locale | English HUD `TUMBLE` during roll at game camera |
| `tumble-pause-guide-en-1366x768.png` | 1366×768 | en | Pause guide English locale | English `Tumble` entry and `Forward → Forward + Lead Kick` command |
| `tumble-viewport-320x568-live-roll-ru.png` | 320×568 | ru | Stand live resize mid-roll | Roll sprite and HUD framed within viewport, `data-camera="on"` |
| `tumble-viewport-390x844-portrait-ru.png` | 390×844 | ru | Stand live resize (orientation change) | Portrait framing after live resize |
| `tumble-viewport-844x390-landscape-ru.png` | 844×390 | ru | Stand live resize to low landscape | Low landscape framing after orientation change |
| `tumble-viewport-768x1024-tablet-ru.png` | 768×1024 | ru | Stand live resize to tablet portrait | Tablet portrait framing |
| `tumble-viewport-1920x1080-wide-ru.png` | 1920×1080 | ru | Stand live resize to wide desktop | Wide desktop framing |
| `tumble-cpu-stand-guarded-roll-game-camera-1366x768-ru.png` | 1366×768 | ru | Named `bandit` CPU on non-training stand, player holds `KeyL` | Player standing guard blocks CPU Tumble for `0` HP; screenshot shows block arc, `БЛОК` popup and Bandit's immediate cut to planted `crouch` recovery (`worker-tumble-response > 0.6` verified, player punish follows) |
| `tumble-cpu-stand-hit-transfer-game-camera-1366x768-ru.png` | 1366×768 | ru | Named `bandit` CPU on non-training stand, stationary target | CPU clean hit transfers target over rolling Bandit ball (`transfer === 'player'`, `-14` tag) |
| `tumble-cpu-stand-hit-landed-game-camera-1366x768-ru.png` | 1366×768 | ru | Named `bandit` CPU on non-training stand after transport | Sides swapped (`player-x > worker-x`, `0` extra damage during transport) and target knocked down naturally |
| `tumble-versus-cpu-p2-start-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus CPU P2 (`data-p2-controller="ai"`) on `game.html` | Named `bandit` policy starts Tumble on P2 AI seat (`P2 · Бандит · КУВЫРКОМ`) |
| `tumble-free-practice-human-roll.png` | 1366×768 | ru | Free Practice (`practice.html`) `player=bandit`, `dummy=boxer`, `mode=idle` | Human keyboard chord in Free Practice rolls into idle dummy (`-14` HP verified) |
| `tumble-free-practice-cpu-active.png` | 1366×768 | ru | Free Practice `player=boxer`, `dummy=bandit`, `mode=cpu` | Active Free Practice CPU Bandit (`dummy = 'cpu'`) runs named policy actions on practice host |
| `tumble-story-cpu-roll-mfc-manager-office-game-camera-1366x768-ru.png` | 1366×768 | ru | Real Story finale `mfc-manager-office` on `game.html` | Named `bandit` CPU rolls in manager office arena at game camera |
| `tumble-story-cpu-later-mfc-manager-office-game-camera-1366x768-ru.png` | 1366×768 | ru | Real Story finale `mfc-manager-office` | Follow-up beat / later transport state in Story finale |
| `tumble-story-win-1366x768-ru.png` | 1366×768 | ru | Real Story finale after player wins | Story win panel (`#fight-continue`) preserved after Tumble-capable fight |
| `tumble-story-epilogue-1366x768-ru.png` | 1366×768 | ru | Real Story epilogue cutscene | Epilogue scene («Сегодня я выиграл.») reached from Story win |
| `tumble-touch-360x800-roll-ru.png` | 360×800 | ru | Mobile touch panel (Pixel 7 mobile project), real Playwright `.tap()` fingers | Real finger taps Forward → Forward → Lead Kick on touch buttons (`>= 44` px targets inside viewport) start Tumble; roll at game camera and «ПРИЁМ: КУВЫРКОМ» |
| `tumble-touch-390x844-roll-ru.png` | 390×844 | ru | Mobile touch panel after live portrait resize | Touch Tumble repeat after resize (`data-camera="on"`), clean `-14` contact |
| `tumble-touch-844x390-landscape-roll-ru.png` | 844×390 | ru | Mobile touch panel after landscape orientation change | Landscape touch layout and roll at game camera |

## Public verification after merge and Pages publication

1. `https://gorecode.github.io/mu-boxer-2/fight.html` — pick `Бандит` for P1 and `Боксёр` for P2, start fight. Press Forward → Forward + Lead Kick (facing right: `D`, release, `D`, release, `N` within command window). Expected: Bandit tucks, somersaults forward one full turn at unchanged scale with HUD «КУВЫРКОМ» and lands one mid `-14` body hit on a stationary target; on clean hit the target flies over him into ordinary knockdown, natural wake-up and swapped sides. Standing guard (`L`) blocks it for `0` HP and stops Bandit in front into `crouch` recovery with a punish window; a far whiff or early hit never transfers anyone; near a wall without room for both landing slots a clean hit knocks down on the same side. Neutral `N` still performs «Туфля» (`banditShoeNudge`).
2. `https://gorecode.github.io/mu-boxer-2/game.html` — Versus (`P1`/`P2` human or CPU with `Бандит`) and Story finale at `mfc-manager-office`. Human Tumble works from both facings and both seats; in Versus vs CPU and Story finale, named Bandit CPU occasionally opens Tumble from mid-range position-swap setups, while guarding yields a visible recovery window. Winning the Story finale still opens the win panel and then the epilogue.
3. `https://gorecode.github.io/mu-boxer-2/practice.html` — Pause → «СВОБОДНАЯ ПРАКТИКА» → choose player `Бандит`, dummy `Боксёр`, resume: human Tumble knocks down and swaps sides with training reset/save-load working. Choose player `Боксёр`, dummy `Бандит`, mode `CPU`: active CPU runs Bandit policy.
4. `https://gorecode.github.io/mu-boxer-2/animations.html?char=bandit&id=banditTumble&out=hit` — Animation Viewer `Бандит` → «Кувырком»: `out=hit` deals `14` HP, `out=block` keeps HP full, `out=whiff` misses and recovers in `crouch` (also with `side=-1`).

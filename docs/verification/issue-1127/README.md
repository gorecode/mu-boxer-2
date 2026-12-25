# Bandit Sky Belly («Пузом с потолка», Offscreen belly drop) verification (#1127)

Issue: [gorecode/mu-boxer-2#1127](https://github.com/gorecode/mu-boxer-2/issues/1127)
Parent design: [#1119](https://github.com/gorecode/mu-boxer-2/issues/1119)
`RULES_IDENTITY_VERSION` is `161` (bumped from `160`).

## Pinned art and runtime asset ledger

Source package: `handoff/fighters/bandit/specials-v1` pinned at `8e40da6592e39c32f3042b4ac9146d1f765c2b79` (already merged on `main`).

Export script and ledger: `assets/prototypes/gameplay/bandit-sky-belly-v1/export_runtime.py` and `runtime-assets.json`.
- Runtime clip `banditSkyBelly` (`count = 5`, pose order `idle-a`, `crouch`, `drop-ascent`, `drop-descent`, `drop-land`):
  - frame `0` (`idle-a`) and frame `1` (`crouch`): exact reused base Bandit frames `bandit[0]` and `bandit[6]`, bound through `reusedFrames` and verified byte-identical in registration; hurt envelopes equal `geometry.bandit` and `geometry.banditStates[6]`.
  - frame `2` (`drop-ascent`): `poses/drop-ascent.png`, anchor `(198, 722)`, scale `0.515`, `CALIBRATION = 1.0`, measured band hurt boxes; crown `365.1` world px vs idle `371.3` px (`<= 12` px difference — unchanged world body scale).
  - frame `3` (`drop-descent`): `poses/drop-descent.png`, anchor `(527, 410)`, scale `0.448`, belly socket `(+9.9, +5.8)` relative to root; belly-first horizontal body used for hidden hold and visible re-entry.
  - frame `4` (`drop-land`): `poses/drop-land.png`, anchor `(475, 311)`, scale `0.443`, belly on floor (`bottom = 0`); carries the single active landing hit zone.
- Landing-dust VFX `banditDustFx` (`vfx/bandit-landing-dust.webp` from `fx/landing-dust.png`, `920x161` RGBA):
  - Anchor `(460, 161)` (bottom-center on floor) and world scale `0.32`, verified by template-matching decoded handoff `sky-belly.gif` frame 9 (`center = (568, 422)` = `(ex, ey)` in `previewTimeline`, `previewScale ≈ 0.215` at `worldToPreviewPx = 0.68`).
  - Drawn at `(landingX, arena.ground + 4)` with a visual-only alpha tail of `0.34 s` measured from `action.time - touchdown`, so pause, hitstop, moment restore and replay place it identically and interruption clears it with the action.
  - Registered in `ABILITY_EFFECT_SETS` for `banditSkyBelly` so every host and viewer loads it with the Bandit lineup.
- Every `.webp` runtime file is lossless and pixel-exact (`rgba_matches_source: true`, `runtime_sha256`, `decoded_rgba_sha256`, `source_sha256` and `source_sheet_sha256` verified against handoff `SHA256SUMS` and `source/drop.png`).

## Combat, input, flight and CPU contract

- **Input**: standing grounded relative **Forward → Back + Rear Kick** (`banditSkyBellyChord`) through the shared directional-history grammar on keyboard, emulated pad and CDP touch. Held Back at press is legal; held Forward, Down, Up, guard or both left+right refuse. A resolved chord consumes all direction stamps; `meleeRoute` is `standing / standalone / hold`, no combo recipe includes `banditSkyBelly`, Light hand selector is untouched, and no `'jump'` grant is added. All nine normal slots and sibling specials keep their own routes (`banditShoePress` neutral Rear Kick, `banditLowSweep` Down + Rear Kick, Belly Shove `Back → Forward + Light`, Running Headbutt `Forward → Forward + Heavy`, Ground Wave `Back → Forward + Heavy`).
- **Fixed-step clip and flight (`sky-belly.ts`, catalog `moves.banditSkyBelly`)**:
  - `crouch` preload `0.18 s` (`windup`, grounded `y = 0`, interruptible).
  - `drop-ascent` three climb cels `0.08 + 0.09 + 0.10 s` (`windup`, `y` climbs `0 → 110 → 430 → 975` world px): at `y = 975` the full sprite rect bottom is above every bounded camera viewport top while `camera` excludes airborne Sky Belly from `seatEnvelope` / `fighterExtent` (`offscreenFlightOff`), keeping the camera on the arena.
  - **Exit snapshot**: at `ascentEnd = 0.45 s` `action.sky.landing` snapshots `legalSkyLandingX(other.x)` clamped to `[arena.minX, arena.maxX]` and is never overwritten afterwards.
  - **Locked floor marker**: drawn on the floor plane before fighters from `skyBellyMarker(f)` (pure function of `action.time` and `action.sky.landing`) from `ascentEnd` until `touchdown` — announced before visible descent and held for `0.97 s`. Marker ellipse radius `124` px exceeds the `100` px landing hit half-width so outside the ring is outside the hit zone.
  - **Hidden marker hold**: `0.75 s` at `y = 975` (`t` from `0.45` to `1.20`); no hit zone and measured `hurt` envelopes sit above `y + 0` so there is no contact above screen.
  - **Visible belly-first descent**: three `drop-descent` cels `0.07 + 0.08 + 0.07 s` (`t` from `1.20` to `1.42`) bring `y` through `640 → 300 → 0` with zero-pop touchdown at `touchdown = 1.42 s` (`m.windup = 1.42 s`). Root X holds `landing` for all airborne `t < touchdown`; from touchdown onward body separation owns ground X.
  - **One small landing hit**: single `active` `drop-land` cel `0.14 s`, `level = 'overhead'`, `damage = 14`, `push = 60`, `guardPush = 24`, `hitstun = 0.65`, `stop = [0.05, 0.08]`, `reaction = 'down'`, `lift = 0`, one symmetric hit box `[-100, 0, 100, 200]` around `landingX`. `strikeAt` exposes strike `0` only in `[touchdown, touchdown + 0.14)`. Standing guard (`b.blocking && !b.crouch`) blocks for `0` HP (`guard` cost `27`); crouching guard fails; target standing directly on `landingX` still guards when facing it (`facingAttacker` `>= 0` for `banditSkyBelly` only). Clean hit gives ordinary knockdown and natural wake-up under shared finite-combo (`sequence`) and `handback` protections.
  - **Clear recovery**: `crouch` `0.22 s` + `idle-a` `0.39 s` (`m.recovery = 0.61 s`, total action `2.17 s`).
- **Cleanup and codec**: because marker and landing dust read only live `action` state, interruption, KO and fresh retry clear them with `action = null` and require no separate hazard sweep. Training `setDummy` resets airborne worker height to `0` when dropping Sky Belly; `previewAction` stages any cel at its exact flight height. `action.sky` is validated and round-tripped by `snapshot.ts` (`x0`, `landing` in wall bounds; other kinds with `sky` refused; `copyAction` clones it). `RULES_IDENTITY_VERSION = 161`. Existing offscreen `animatorEdgeReturn` keeps its own flight, `edgeReturnHeight`, camera convention and tests unchanged.
- **Named `bandit` CPU policy** (`bandit-brain.ts`):
  - Declared route `['banditSkyBelly']` in `BANDIT_POLICY_PATHS` (policy route audit empty; policyAbilities includes `banditSkyBelly` on both seats).
  - Mid-range gap band `[255, 410]` px (disjoint from close Belly Shove `<= 205` and Ground Wave standoff `>= 430`). Claims Sky Belly only after an observed visible neutral lull (`skyLull` accumulating while both fighters are free, non-crouched, non-blocking, not attacking and the target is stationary `|p.velocity| <= 20` at mid range — moving/retreating/wall-pushing targets reset lull to `0` and release the hold immediately).
  - Street also uses stationary patterns (`skyStill >= 0.4 s` vs `skyLull >= 0.85 s`); sampled replayable `rngState` draws every `skyThinkInterval` (`0.25`/`0.45 s`) with `skyChance` (Street `0.85`, Warmup `0.35`). Warmup is scarce (`skyLullSeconds = 1.5 s`, `skyCooldown = 7.0 s` vs Street `3.4 s`).
  - Shared exit/landing conditions via `AbilityGate.allows`/`requestMelee` plus grounded, unprotected (`!down`, `!getup`, `!invulnerable`) target in front and legal wall-clamped landing X. Avoids repeating after `skyDefeatLimit = 2` consecutive non-hit outcomes (blocked or whiffed), reset on clean hit.
  - Full marker-to-land window (`0.97 s`) is never shortened for the player. Post-resolution `skyPause` reuse cooldown and open planted `skyResponse` response window (`skyBlockYield` `2.05`/`2.5 s`, `skyWhiffYield` `1.05`/`1.4 s`, `skyYield` `0.75`/`1.0 s` >= `neutralGap`) with no fresh guard or attack until elapsed. Crowd/light-press credit does not pre-bank during `skyResponse` so Belly Shove cannot hijack the response interval. All six new memory fields (`skyPause`, `skyResponse`, `skyLull`, `skyStill`, `skyDefeats`, `skyThink`) serialize through snapshots and replays.
  - Controller seats covered: human DEV stand, public Versus (both seats) and Free Practice; named `bandit` policy in either Versus CPU seat (`p1` and `p2`), active Free Practice CPU (`dummy = 'cpu'`) and real Story finale `bandit` at `mfc-manager-office` with preserved round and epilogue path.

## Assumptions and deliberate tuning values

- Proposed input Forward → Back + Rear Kick comes from issue/mechanics; `14` damage and exact damage/push numbers are integration starting values chosen from `mechanics.md` ("one small landing hit") and sibling specials (`14` Ground Wave, `12`/`16` Belly Shove/Headlong).
- Hidden marker hold is `0.75 s` instead of the preview's `0.37 s` (`marker-to-land = 0.97 s` instead of `0.59 s`). Empirical fixed-step sweeps showed that at `0.59 s` a Boxer walking out of the locked center still has trailing walk-stride leg hurt boxes inside the landing zone (`0/16` escapes); at `0.97 s` (`markerRadius`/`hit` half-widths `124`/`100`) walk-out escapes cleanly even with a `0.25 s` human reaction delay (`8/8` across phases) while stationary hits and standing blocks remain `8/8`. All other beat durations (preload `180 ms`, ascent `80/90/100 ms`, descent `70/80/70 ms`, landing `140 ms`, crouch `220 ms`, idle `390 ms`) match the pinned preview non-opening beats.
- Clean landing uses `reaction: 'down'` with `lift: 0` matching the preview's `target: 'down'` knockdown staging while retaining the shared natural wake-up and finite-combo protections.
- Scoped worktree preparation recorded its before-install receipt (`worker_checkout.py prepare`), with `withinBudget: false` on the shared profile just like sibling tasks (#1124/#1125/#1126); scoped test fixture LFS hydration added 9 fixture PNGs (`~1.6 MB` delta) matching CI's `pages.yml` LFS list and `scene-lab/public/audio` added to sparse cone for existing sound-asset unit tests.

## Automated and browser checks

- `cd scene-lab && npm run check` — TypeScript `tsc --noEmit`, `scripts/ci/fighter-handoffs.ts`, ESLint, full unit suite (**3136 tests / 3136 pass / 0 fail**, including 20 new `bandit-sky-belly.test.ts` cases and updated Bandit grant/scene/rules-identity tests), Vite build: **passed**.
- New browser suite `tests/bandit-sky-belly.spec.ts` on private harness servers (`PREVIEW_PORT`/`DEV_PORT` serving this worktree with ownership markers, `data-camera="on"`): **12/12 scenarios pass** (11 desktop + 1 mobile touch, 0 failed, 0 flaky).
- Regression browser suites on private harness servers (same worktree build):
  - `bandit-release.spec.ts`, `bandit-ground-wave.spec.ts` (#1126 Story epilogue + wave routes), `animator-edge-return.spec.ts` (existing offscreen move art/camera path): all passed (batch 1 had 30 pass; its single viewer-list expectation in `bandit-fighter.spec.ts` was updated and re-verified in batch 2).
  - Batch 2 (`--workers=3`): `bandit-fighter.spec.ts`, `bandit-low-rising.spec.ts`, `bandit-low-shoe.spec.ts`, `bandit-low-straight.spec.ts`, `bandit-low-sweep.spec.ts`, `bandit-belly-shove.spec.ts`, `bandit-headlong.spec.ts`, `animator-edge-return-release.spec.ts`, `animator-edge-return-open.spec.ts` -> **77 passed / 0 failed / 77 project-filtered skips** (including all edge-return open/release game-host scenarios and all sibling Bandit special browser suites).

## Capture manifest (full viewport, game camera on, locale `ru` unless noted)

All screenshots are stored in this directory and were inspected visually.

| File | Viewport | Locale | Host / route | State demonstrated |
| --- | --- | --- | --- | --- |
| `sky-preload-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand non-training, P1 keyboard | Grounded `crouch` preload (`t < 0.17 s`), HUD «ПУЗОМ С ПОТОЛКА» |
| `sky-ascent-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand non-training, P1 keyboard | `drop-ascent` climb in frame at unchanged world scale |
| `sky-marker-hidden-offscreen-p1-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand non-training, P1 keyboard | Full sprite exited above viewport, Bandit completely invisible, locked floor marker ring on floor under target before descent, camera on arena |
| `sky-descent-belly-first-p1-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand non-training, P1 keyboard | Visible belly-first `drop-descent` re-entry clearly below HUD above target |
| `sky-landing-impact-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand non-training, P1 keyboard | `drop-land` landing contact, approved landing-dust puffs, `-14` damage number and HP bar |
| `sky-versus-hit-landing-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human P1 Bandit | Clean stationary hit landing at game camera (`-14` HP verified once, natural wake-up) |
| `sky-versus-walkout-marker-lock-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P2 real `Arrow*` walk-out | Locked marker held at original X while target walks away outside the marker ring; `0` damage taken |
| `sky-versus-standing-block-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P2 standing block (`Digit5`) | Standard standing guard blocks overhead landing for `0` HP |
| `sky-versus-p2-facing-left-descent-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human (`boxer` vs `bandit`), P2 keyboard | P2 Bandit facing `-1` on relative Forward → Back + Rear Kick descent (clean `-14` verified on P1) |
| `sky-startup-interrupted-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P1 jab (`KeyJ`) | Real preload interruption: P2 HP reduced, never locks exit X, `0` drop damage to P1 |
| `sky-denied-input-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human P1 Bandit | Denied guard-held, Down-held and airborne Rear Kick inputs: none start Sky Belly |
| `sky-pad-marker-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand emulated gamepad (`getGamepads`) | Pad D-pad Forward → Back + Rear Kick starts drop and shows marker |
| `sky-after-pause-descent-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand paused then resumed mid-air | Pause froze airborne elevation/time/marker; resume continues to visible descent |
| `sky-retry-clean-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand pause restart (`#pause-restart`) mid-air | Retry mid-flight cleanly resets elevation, action and marker |
| `sky-training-restored-landed-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV training panel save/load moment | Moment saved during locked marker hold restored exact airborne `y` and lock X, released cleanly to landing |
| `sky-cpu-marker-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand named `bandit` CPU on P2 | Named CPU started Sky Belly from observed mid-range lull |
| `sky-viewer-{hit,block,whiff}-side-{1,-1}-1366x768-ru.png` (6 files) | 1366×768 | ru | Animation Viewer `out=hit/block/whiff`, `side=1/-1` | `drop-descent` whole-frame viewer staging; end HP/guard match `14` / block / `0` outcomes |
| `sky-descent-game-camera-1366x768-en.png` | 1366×768 | en | DEV stand English HUD | English HUD «SKY BELLY DROP» |
| `sky-viewport-320x568-ru.png`, `sky-viewport-844x390-ru.png`, `sky-viewport-1920x1080-ru.png` | 320×568, 844×390, 1920×1080 | ru | DEV stand resized live (also 390×844, 768×1024, 1366×768 checked) | `data-camera="on"` and arena fits within viewport bounds, lock preserved during resize |
| `sky-story-cpu-marker-mfc-manager-office-game-camera-1366x768-ru.png` | 1366×768 | ru | Real Story finale `mfc-manager-office` | Named `bandit` CPU dropped offscreen with marker on manager office floor |
| `sky-story-win-1366x768-ru.png`, `sky-story-epilogue-1366x768-ru.png` | 1366×768 | ru | Real Story finale | Win screen (`#fight-continue`) and epilogue cutscene (`data-scene="epilogue"`) preserved |
| `sky-touch-360x800-marker-ru.png`, `sky-touch-360x800-aftermath-ru.png`, `sky-touch-390x844-game-camera-ru.png` | 360×800, 390×844 (mobile) | ru | Touch panel real CDP fingers | Real touch Forward → Back + Rear Kick, marker on floor, clean aftermath and repeat after orientation resize; touch targets ≥ 44 px |

## Public verification after merge and Pages publication

1. `https://gorecode.github.io/mu-boxer-2/game.html` — Versus with Bandit (`Бандит`) on P1: press Forward → Back + Rear Kick (facing right: `D` then `A` then `M`). Expected: Bandit crouches and vaults completely off the top of the screen without camera chasing him; a bright gold ring marker appears on the floor at the locked landing spot and never moves afterwards; Bandit drops belly-first onto that spot with floor dust and one `-14` overhead landing hit on a stationary target (with knockdown and natural wake-up). Stepping outside the marker before landing avoids all damage; standard standing guard blocks it for `0` HP while crouching guard is hit. Pause guide «Пузом с потолка» lists Forward → Back + Rear Kick.
2. `https://gorecode.github.io/mu-boxer-2/animations.html?char=bandit&id=banditSkyBelly&out=hit` — Animation Viewer `bandit` → «Пузом с потолка»: approved `drop-ascent`, `drop-descent` and `drop-land` cels at unchanged scale with floor marker and landing dust; `out=hit` deals `14` HP, `out=block` keeps HP full and spends guard meter, `out=whiff` (target walking out) deals `0` damage (also with `side=-1`).
3. `https://gorecode.github.io/mu-boxer-2/` — Story finale (`bandit` at `mfc-manager-office`): holding a stationary mid-range neutral lull leads named CPU Bandit to use Sky Belly; winning the bout still continues to the epilogue cutscene.

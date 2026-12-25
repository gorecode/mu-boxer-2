# Bandit Ground Wave («Взрывная волна») verification (#1126)

Issue: [gorecode/mu-boxer-2#1126](https://github.com/gorecode/mu-boxer-2/issues/1126)
PR: [gorecode/mu-boxer-2#1153](https://github.com/gorecode/mu-boxer-2/pull/1153)
Implementation commit: `055b61fb8df9a177e1294d5778bbc10207e67766` (evidence commit adds only screenshots/README and spec list isolation).
Base `main` at branch start: `f421297b1644be4aa3fe239b7b2e4c768bc20173`. `RULES_IDENTITY_VERSION` is `160` (bumped again on merge with `main`'s Umbrella Flight, which also claimed `159`).

## Pinned art and runtime asset ledger

Source package: `handoff/fighters/bandit/specials-v1` pinned at `8e40da6592e39c32f3042b4ac9146d1f765c2b79` (`feature/bandit-specials-handoff`), already merged on `main`.

Export script and ledger: `assets/prototypes/gameplay/bandit-ground-wave-v1/export_runtime.py` and `runtime-assets.json`.
- Runtime clip `banditGroundWave` (`count = 4`) follows the pinned `ground-wave` preview pose order (`idle-a`, `slam-load`, `slam-hit`, `slam-hit`, `crouch`, `crouch`, `idle-a`):
  - frame `0`: `poses/idle-a.png`, byte-exact reused base `idle-a` (`anchor` 420,1518, `scale` 0.245, bound via `reusedFrames` to `bandit[0]`); hurt envelope equals `geometry.bandit`.
  - frame `1`: `poses/slam-load.png` (both fists raised overhead), `anchor` 284,721, `scale` 0.474, `CALIBRATION = 1.0`, measured per-band hurt boxes, sole `0.474` world px above ground line.
  - frame `2`: `poses/slam-hit.png` (both knuckles on floor; `features.fist-near` height `8.8` px and `features.fist-far` height `7.3` px), `anchor` 276,525, `scale` 0.487, measured low hurt envelope (`crown` `248.4` px), sole `0.487` px.
  - frame `3`: `poses/crouch.png`, byte-exact reused base `crouch` (`anchor` 256,572, `scale` 0.451, bound via `reusedFrames` to `bandit[6]`); hurt envelope equals `geometry.banditStates[6]`.
- Wave FX layer `banditWaveFx` (`vfx/bandit-wave.webp` from `fx/wave.png`, `694x133` RGBA):
  - Anchor `(347, 133)` (bottom-center on floor) and world scale `1/3` (`0.333333`) recovered by template-matching the decoded handoff `ground-wave.gif` frame at `ex = 470`, `ey = 422` (`worldToPreviewPx = 0.68`).
  - Drawn at `1/3` scale on the floor plane (`y = 0`) in a low layer before fighters so wave pixels never cover legs or knuckles (handoff `review.md` rule).
  - Every `.webp` runtime file is lossless and pixel-identical to its source PNG on decode (`rgba_matches_source: true`), with `source_sha256`, `source_sheet_sha256` (checked against `SHA256SUMS`), `runtime_sha256` and `decoded_rgba_sha256` recorded.

## Combat and CPU contract

- **Input**: standing grounded relative `Back → Forward + Heavy` (`banditGroundWaveChord`) on keyboard, emulated pad and CDP touch. Consumes all direction stamps on start. All nine normal slots and sibling specials (`banditBellyShove` `Back → Forward + Light`, `banditHeadlong` `Forward → Forward + Heavy`) keep their own routes.
- **Clip and release**: `slam-load` windup `0.26 s` (interruptible) → `slam-hit` active `0.12 s` (knuckles touch floor at `t = 0.26 s`) → `slam-hit` settle `0.10 s` → `crouch` recovery `0.10 + 0.13 s` → `idle-a` recovery `0.14 s` (total clip `0.75 s`, both feet planted). Every cel has `hit: []` and the kind is registered in `RANGED_ATTACK_IDS`, so the cast never creates a melee hit at the fists. `validateCombatData` cross-checks `projectile.banditWave.release === windup`, `ttl > clip duration`, `ttl * forwardSpeed >= range` and `hitNear < hitFar`.
- **Floor hazard (`projectile.banditWave`)**: origin `launchAhead = 153` px ahead of caster root (`(382 - 278) / 0.68`), speed `1390` px/s along committed facing, travel `range = 780` px (clamped so wave never exceeds range), `ttl = 1.2 s`, `level = 'low'`, `damage = 14` (human owner; AI scaled by `difficultyProfiles`), `hitstun = 0.36`, `push = 46`, `guardPush = 18`, hit box `hitNear = -95` .. `hitFar = 110` and `0..hitTop (48)` above floor.
  - One contact per wave: on clean hit or low block (`f.blocking && f.crouch` and wave in front) contact eligibility ends immediately (`resolved = true`, `resolvedAt = age`) and a visual-only `fade` (`0.16 s`) plays; `handback` emits `suppressed` with 0 damage.
  - Standing guard (`f.blocking && !f.crouch`) does not block `low` -> clean `-14` hit. Low guard blocks for `0` HP, guard meter cost `27`, smaller push and `+1` blocked counter.
  - Airborne (`y > 0`), downed, getup-state and invulnerable targets are skipped and the wave flies on past them.
  - Despawns on arena wall (`reason: 'arena'`) or range/TTL (`reason: 'ttl'`) with no wall reflection. Lives on the unfrozen fight clock (pause and hitstop pass `dt = 0`) and finishes its lifecycle even if Bandit is hit after emission. Cleared by `Projectiles.clearForRound()` (KO/round end), fresh retry sessions, `restoreVitals`, `stageFreePractice` and `previewAction`. Contacts are gathered in `Projectiles.collect()` before any damage is applied in `ContactResolver.resolve()`.
- **Named `bandit` CPU policy**: observes sustained mid/far standoff (`BANDIT_WAVE_MIN_GAP = 430` .. `BANDIT_WAVE_MAX_GAP = 860`, disjoint from Belly Shove `< 205` and Headlong `378..398`), holds spacing while standoff ripens (`waveStandoffSeconds` Street `0.8`, Warmup `1.4`), samples on policy `rngState` (`waveChance` Street `0.85`, Warmup `0.6`, `waveThinkInterval` `0.25`/`0.4 s`), refuses into held low guard and onto protected targets, and avoids repeating after `waveDefeatLimit = 2` consecutive non-hit wave outcomes (blocked or jumped-over/missed), reset on clean hit. After resolution it charges `waveCooldown` (Street `3.0`, Warmup `5.5` s) and a planted post-wave response window (`waveBlockYield` `2.05`/`2.5` s >= `neutralGap`, sized so a low-blocking Boxer can also close from floor-wave standoff and punish after the cast clip ends) with no fresh guard or attack until elapsed. All five new memory fields (`wavePause`, `waveResponse`, `waveStandoff`, `waveDefeats`, `waveThink`) and `lastKind` serialize through snapshots and replays.

## Automated checks run

- `cd scene-lab && npm run check` (TypeScript `tsc --noEmit`, `fighter-handoffs.ts`, ESLint over the repo, full `node --test tests/*.test.ts` unit suite including 23 new `bandit-ground-wave.test.ts` cases and the updated Bandit/rules/grant/sprite/manifest/recorder tests, Vite build): **passed**.
- `cd scene-lab && PREVIEW_PORT=43197 DEV_PORT=43198 npx playwright test tests/bandit-ground-wave.spec.ts tests/bandit-fighter.spec.ts` (private preview/dev servers with ownership tokens on ports `43197`/`43198` serving this worktree's build, `data-camera="on"` on non-training routes): **passed** after final spec adjustments (`bandit-ground-wave.spec.ts`: 11 desktop + 1 mobile touch scenarios; `bandit-fighter.spec.ts` re-verified on the touched stand and full run earlier).

## Capture manifest (full viewport, game camera on, locale `ru` unless noted)

All screenshots below are stored in this directory and were inspected visually.

| File | Viewport | Locale | Host / route | State demonstrated |
| --- | --- | --- | --- | --- |
| `wave-load-p1-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand non-training, keyboard P1 Bandit facing right | `slam-load` (`pose 1`, windup) fists raised overhead, HUD «ВЗРЫВНАЯ ВОЛНА» |
| `wave-knuckle-release-p1-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand non-training, keyboard P1 | `slam-hit` (`pose 2`, active) both knuckles touching floor, wave born at knuckles |
| `wave-travel-p1-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand non-training, keyboard P1 | Low wave travelling along floor toward Boxer on committed heading |
| `wave-aftermath-p1-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand non-training | Post-lifecycle cleanup and recovery to stance |
| `wave-versus-p1-travel-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P1 Bandit | Clean contact route at game camera (P2 HP verified `-14` once) |
| `wave-versus-low-block-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human | Low block answer: P2 crouching guard blocks wave for `0` HP; standing guard verified to fail (`-14`) |
| `wave-versus-airborne-crossing-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human | Airborne crossing answer: P2 jumped over wave on real `Digit6` input, `0` HP damage |
| `wave-versus-p2-facing-left-slam-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human (`boxer` vs `bandit`), P2 keyboard | P2 Bandit facing left (`-1`) on `slam-hit` pose from relative Back → Forward + Heavy |
| `wave-versus-p2-facing-left-wave-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P2 keyboard | P2 wave travelling left toward P1 (clean `-14` verified) |
| `wave-startup-interrupted-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P1 `KeyJ` jab | Real startup interruption during windup: P2 HP damaged, zero waves emitted |
| `wave-denied-input-game-camera-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human | Denied guard-held and Down-held Heavy inputs: no Ground Wave and zero waves |
| `wave-cpu-load-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand named `bandit` CPU on p2 | Named CPU `slam-load` after sustained standoff |
| `wave-cpu-wave-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand named `bandit` CPU on p2 | Named CPU emitted wave on real host |
| `wave-pad-wave-game-camera-1366x768-ru.png` | 1366×768 | ru | DEV stand emulated pad (`getGamepads`) | Pad D-pad Back → Forward + Heavy starts wave |
| `wave-viewer-hit-side-1-1366x768-ru.png` | 1366×768 | ru | Animation Viewer (`side=1`, `out=hit`) | Whole-frame viewer wave flight on `slam-hit`; end HP `-14` |
| `wave-viewer-block-side-1-1366x768-ru.png` | 1366×768 | ru | Animation Viewer (`side=1`, `out=block`) | Whole-frame viewer low-block route; end HP full, guard meter spent |
| `wave-viewer-whiff-side-1-1366x768-ru.png` | 1366×768 | ru | Animation Viewer (`side=1`, `out=whiff`) | Viewer whiff (target behind committed heading), `0` damage |
| `wave-viewer-{hit,block,whiff}-side--1-1366x768-ru.png` | 1366×768 | ru | Animation Viewer (`side=-1`) | Mirrored actor seat variants of hit/block/whiff with same HP/guard outcomes |
| `wave-contact-game-camera-1366x768-en.png` | 1366×768 | en | DEV stand English HUD | English HUD «GROUND WAVE» on wave |
| `wave-viewport-320x568-ru.png`, `wave-viewport-844x390-ru.png`, `wave-viewport-1920x1080-ru.png` | 320×568, 844×390, 1920×1080 | ru | DEV stand resized live | `data-camera="on"` and arena within viewport bounds (also 390×844, 768×1024, 1366×768 verified) |
| `wave-story-cpu-wave-mfc-manager-office-game-camera-1366x768-ru.png` | 1366×768 | ru | Real Story finale `mfc-manager-office` | Named CPU `bandit` released floor wave in manager office |
| `wave-story-win-1366x768-ru.png` | 1366×768 | ru | Real Story finale | Player win screen after CPU wave route, `#fight-continue` visible |
| `wave-story-epilogue-1366x768-ru.png` | 1366×768 | ru | Real Story finale | Epilogue cutscene after win (`data-stage="epilogue"`, `data-scene="epilogue"`) |
| `wave-touch-360x800-game-camera-ru.png` | 360×800 (mobile) | ru | Touch panel CDP fingers | Real touch Back → Forward + Heavy cast, wave layer on floor, touch targets ≥ 44 px |
| `wave-touch-360x800-aftermath-ru.png`, `wave-touch-390x844-game-camera-ru.png` | 360×800, 390×844 (mobile) | ru | Touch panel after orientation/viewport resize | Clean recovery and repeated touch chord after resizing already-open screen |

## Public verification after merge and Pages publication

After `swarm-watch` confirms Pages publication of the merge SHA, check:

1. `https://gorecode.github.io/mu-boxer-2/game.html` — Versus: pick Bandit (`Бандит`) on P1 (`Back → Forward + Heavy`, default `A` → `D` + `K` facing right, or `ArrowLeft`/`ArrowRight` relative when facing left on P2). Expected: Bandit raises both fists, slams knuckles to floor and emits one low floor wave; one unguarded target loses `14` HP once; crouching block holds it for `0` HP while standing guard is hit; jumping clears it without damage; «Взрывная волна» appears in pause guide.
2. `https://gorecode.github.io/mu-boxer-2/animations.html?char=bandit&id=banditGroundWave&out=hit` — Animation Viewer `bandit` → «Взрывная волна»: `slam-load` and `slam-hit` drawings with the low wave layer sprite; `out=block` blocks for `0` HP and `out=whiff` deals `0` damage (same for `side=-1`).
3. `https://gorecode.github.io/mu-boxer-2/` — Story «Продолжить» at Bandit finale chapter (`bandit`, arena `mfc-manager-office`): standing idle at mid/far spacing lets named CPU Bandit release Ground Wave; defeating Bandit still continues to the epilogue cutscene.

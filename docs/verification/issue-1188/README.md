# Angelika special · Last Dance («Последний танец», #1188)

## Provenance

- **Runtime source revision of all screenshots and browser runs in this folder**: `c6485971fd76e90a4bca469489157d2a4101a96c` (PR #1192 branch `feature/agent-issue-1188`).
- Branch was adopted by `kimi-flash` `[kimi-flash-f7d0659e-35f5-460c-9a25-fbcc484c1265]` from minimax-m4's last commit `78b96fa3d88996761504deb219208ceefdbf89c5` via non-force `adopt:` (`0f456c8425a867bc4022bc0bd7701256f14916f1`), merged with `origin/main` (`50bf179cecbad7205c34aa820f0d40147a50e14b`, Lash Backhand #1186) and fixed. Predecessor's worktree at `.../issue-1188-minimax-m4-...` was left untouched.
- Pinned art pack: `handoff/fighters/angelika/ankle-hook-v2` from commit `48c450fe36382c64204b782a6417c97dab5f8c03` (all 25 `SHA256SUMS` entries unchanged).
- **Independent visual review has not been performed on this revision.** This folder is the author's played evidence package for an independent visual pass; self-review is not a substitute and merge must wait for a qualifying independent pass on the exact head SHA.

## Pinned art and silhouette checks

- Runtime set `angelikaLastDance` registers 3 slots:
  - slot `0` (`idle-a`): pixel-exact equal to `public/art/fight/angelika-0.webp` (bound via `reusedFrames` to `['angelika', 0]`), so return to idle has zero scale or drawing jump.
  - slot `1` (`cast`): pixel-exact equal to pinned `handoff/fighters/angelika/ankle-hook-v2/poses/cast.png` (lossless WebP, size `571x870`, native registration `anchor [220, 866], scale 0.32`).
  - slot `2` (`b-load` / tug drawing): pixel-exact equal to `public/art/fight/angelika-overhead-crack-3.webp` (approved `b-load` gather, `anchor [203, 964], scale 0.326`, bound via `reusedFrames` to `['angelikaOverheadCrack', 3]`).
- Approved `widths.txt` proportions are untouched by pixel scaling changes (`v2 cast` hair `72.96 (+5.4%)`, robe `129.92 (-4.6%)`; `v2 pull (approved load)` hair `71.72 (+3.6%)`, robe `135.29 (-0.6%)` against `idle` hair `69.22`, robe `136.17`). The low cast stance height (`870 px` canvas at `0.32` registration) is reduced relative to idle (`1548 px` at `0.206`) without changing the fighter's scale.
- `python3 assets/prototypes/gameplay/angelika-last-dance-v1/export_runtime.py` was re-run after merging `main`: regeneration of `angelika-last-dance-paths.ts`, `manifest.json` (`angelikaLastDance` entry), `combat-data.json` (`geometry` and `moves` entries) and `runtime-assets.json` was byte-identical (zero diff on all four files), and its pixel-equality assertions between reused drawings and runtime images passed.
- Every authored free lash plus closed ring measures the fixed `195` preview px (`WHIP_LASH_LENGTH_PX`), and `whipDraw` returns root-relative `ring` points whose centre matches `LAST_DANCE_ANKLES` (`< 0.5` world unit tolerance in unit tests) and whose first point meets the lash tip.

## Move and CPU contract on this revision

- **Command precedence (grounded standing Angelika)**: complete relative **Down → Back + Heavy** starts `angelikaLastDance` first (with Back held or released at press), then **Back → Forward + Heavy** keeps `angelikaStartAgain` when a newer Forward closes the history, held **Down + Heavy** keeps `angelikaCrouchElbow`, plain **Back + Heavy** without the Down history keeps #1186 `angelikaLashBackhand`, and neutral **Heavy** keeps #1185 `angelikaOverheadCrack`. Airborne press, held guard, Up, both-side directions refuse without an action. Shared direction history means keyboard, remapped keyboard, standard pad and touch use the same recognizer.
- **Stages and contact**: interruptible windup (`draw` `b-load`, `cast` low key), one active low catch (`latch`, `0.10 s` window from `0.21 s` to `0.31 s`), brief latch/cinch (`0.31–0.38 s`), one committed tug (`0.38–0.48 s`, `b-load` tug key with loop tracking the caught ankle), release at `0.48 s` (loop cleared before floor impact, one damage application `12` human / `ceil(12 * damageScale)` CPU = `8` Warmup, `12` Street), standard ballistic knockdown via `motion.flight` and ordinary `getup` (`airborne` until floor landing, then standard `down` hold and `getup` rise) on the same side with wall and `LAST_DANCE_MAX_PULL = 220` / `LAST_DANCE_BODY_GAP = 140` bounds. Low guard blocks with ordinary block response and zero HP damage, never latches; standing guard does not block this `low` level cast; jumping, downed, protected, invulnerable, withdrawing or out-of-range (outer or inner miss) rivals are not caught and leave a retracting, punishable whiff recovery. Pause and hitstop freeze latch positions and clock; interruption before the committed tug frees the rival without damage; training resets (`restoreVitals`, `stageExchange`, `setDummy`, `stageFreePracticeMarks`) and round end/Retry clear `lastDance` state synchronously.
- **Named production `angelika` CPU**: on a calm grounded **crouching, unguarded** rival inside `[310, 420]` forward ankle corridor it holds its stance and accumulates `lastDanceRead` while its post-cast `lastDancePause` (`6 s` Warmup, `3.5 s` Street) and shared `heavyPause`/`attackPause` run, then starts Last Dance from its standing route (`0.85 s` read on Warmup, `0.45 s` on Street). It never targets a held low guard, standing rival (so round-start standing openers stay seed-varied and approaches close on foot) or protected/waking rival, and never loops over wake-up protection. No round-seed gate is used, so Story `service` (`dressing-room`), both Versus CPU seats and active Free Practice CPU (seed `0`) all reach Last Dance through the same `AngelikaBrain` policy.

## Verification runs on this source tree

- `npm run check` in `scene-lab/` — exit `0` (`tsc --noEmit` + `fighter-handoffs.ts`, `eslint .`, `npm test` **3363 tests / 3363 pass / 0 fail**, `vite build`).
- `node --test tests/angelika-last-dance.test.ts` — **19 / 19 pass** (fixed-step command precedence in both facings, fixed rope length and `whipDraw` ankle ring anchors, bounded same-side pull at walls in both facings, whiff/block punishability on real strikes, hitstop and pause freeze, wake-up protection refusal and training/KO reset, saved Practice snapshot codec and `copyTraining` round-trip after loop attach with frame-exact tug/release/positions/get-up comparison, live replay `checkFightReplay` with zero mismatches, guide and Animation Viewer scene outcome contracts, Free Practice CPU deterministic start, carried multiple CPU Last Dance exchanges with low-guard and jump answers on both difficulties, three roster target proportions).
- `PREVIEW_PORT=24391 DEV_PORT=24392 npx playwright test tests/angelika-last-dance.spec.ts --project=desktop --project=mobile --workers=2` on `C1` — **9 passed** (8 desktop tests + 1 mobile touch test, 9 intentional cross-project skips, `0` failures), private `--strictPort` harness servers on our own checkout.

## Evidence index (all paths relative to this folder)

- **Side-by-side reference comparison**: `gif-vs-runtime-comparison.jpg` — top row approved `ankle-hook-hit.gif` steps 2 (cast), 3 (latch), 5 (pull), 7 (fall/land beat), 9 (down); bottom row matching runtime browser beats from this run.
- **Core keyboard sequence at game camera (`1366x768`, RU, Street, DEV stand)**:
  - `last-dance-cast-low-1366x768-ru.png` — low cast windup pose (`cast` key).
  - `last-dance-latch-loop-1366x768-ru.png` — closed loop on Boxer's leading ankle (`latched`, `cast` key).
  - `last-dance-tug-pull-1366x768-ru.png` — committed tug (`tugging`, `b-load` pose `2`) with loop on leading ankle.
  - `last-dance-release-loop-off-before-floor-1366x768-ru.png` — release boundary (`released`), loop detached.
  - `last-dance-detached-fall-1366x768-ru.png` — detached standard knockdown fall (no loop).
  - `last-dance-grounded-hold-1366x768-ru.png` — grounded hold on floor on the same side, no loop, one `-12` damage.
- **Defensive outcomes and punish (public two-human Versus, real keyboard on both seats, RU)**:
  - `versus-low-guard-blocks-last-dance-1366x768-ru.png` — low guard with block arc and «БЛОК», no latch.
  - `versus-last-dance-aerial-miss-1366x768-ru.png` — jumping Boxer above the low cast, no latch.
  - `versus-last-dance-out-of-range-whiff-1366x768-ru.png` — outer whiff beyond forward ankle band.
  - `versus-last-dance-inner-whiff-active-1366x768-ru.png` and `versus-last-dance-whiff-punish-recovery-1366x768-ru.png` — inner out-of-range miss and real rival Light punish inside the remaining whiff recovery.
- **Both facings and second target proportions (public two-human Versus)**:
  - `versus-p1-last-dance-tug-boxer-1366x768-ru.png` — P1 Angelika facing right vs Boxer.
  - `versus-p1-last-dance-bandit-loop-1366x768-ru.png` — second active roster target Bandit (different proportions), loop on leading ankle.
  - `versus-p2-facing-left-last-dance-tug-1366x768-ru.png` and `versus-p2-facing-left-last-dance-down-1366x768-ru.png` — P2 Angelika facing left vs Boxer, mirrored tug and same-side fall.
- **Remapping, pad, touch, locale and guide**:
  - `pad-last-dance-latch-1366x768-ru.png` — emulated standard pad D-pad Down → D-pad Left + Heavy (buttons 13 → 14 + 2).
  - `touch-last-dance-loop-360x800-ru.png` — Pixel 7 mobile project, real CDP multi-touch fingers on `down` → `left` + `heavy` controls (`>= 44×44` CSS px, center reachability checked).
  - `last-dance-latch-1366x768-en.png` — EN locale with `LAST DANCE` technique label.
  - Remapped Heavy `KeyH` and pause guide entry («Последний танец» with remapped `H` binding and sibling «Наотмашь») are asserted in the same test.
- **CPU entry points and difficulties**:
  - `story-service-warmup-cpu-last-dance-latch-1366x768-ru.png` / `-down-1366x768-ru.png` — Story `service` (`dressing-room`) Warmup CPU clean catch and knockdown (`8` scaled damage asserted).
  - `story-service-warmup-cpu-last-dance-evasion-1366x768-ru.png` — Story Warmup second exchange: real `KeyI` jump on cue evades CPU cast without latch or HP loss.
  - `story-service-street-cpu-last-dance-latch-1366x768-ru.png` / `-down-1366x768-ru.png` — Story `service` (`dressing-room`) Street CPU clean catch and knockdown (`12` damage asserted).
  - `story-service-street-cpu-last-dance-low-block-1366x768-ru.png` — Story Street second exchange: low guard on cue blocks CPU cast («НИЗКИЙ БЛОК», block arc, no latch, no HP loss).
  - `versus-cpu-last-dance-latch-1366x768-ru.png` — public Versus against CPU (`angelika` opponent), CPU cast latch.
  - `free-practice-cpu-last-dance-latch-1366x768-ru.png` — active Free Practice CPU dummy `angelika` (`cpu` mode), CPU cast latch without seed gate.
  - Note: CPU runs pin the host's own `roundSeed` draw at the round boundary to `1` for determinism (all other `Math.random` consumers stay real, standard pattern of `animator-opening-seeds.spec.ts`); Last Dance policy itself does not read the round seed, and Free Practice runs with its natural `roundSeed` (`undefined`) session.
- **Viewports, orientation, 200% zoom and Animation Viewer**:
  - `last-dance-loop-320x568-ru.png`, `last-dance-loop-390x844-ru.png`, `last-dance-loop-844x390-ru.png`, `last-dance-loop-768x1024-ru.png`, `last-dance-loop-1366x768-ru.png`, `last-dance-loop-1920x1080-ru.png`, `last-dance-loop-683x384-200pct-zoom-ru.png` — arena fully inside viewport, loop on ankle, controls clear of bodies.
  - `viewer-last-dance-latch-1366x768-ru.png`, `viewer-last-dance-tug-1366x768-ru.png` and `viewer-last-dance-{latch,tug}-390x844-ru.png` — `animations.html?char=angelika&id=angelikaLastDance` with assets loaded, playback paused at latch (`0.25 s`) and tug (`0.42 s`) beats; non-blank canvas verified by pixel sampling.

## Known comparisons against the preview for the independent reviewer

1. **Opponent reaction art**: per handoff `README.md` ("In game, use each roster fighter's contact geometry, pose registrations and standard knockdown/get-up... they do not prescribe universal opponent sprites") and issue ("Route other fighters through their registered terminal reaction and standard landing/get-up"), the caught rival uses the shared `reaction: 'heavy'` off-balance lean during hold/tug and the engine's standard knockdown fall and grounded `down` pose rather than the preview's bespoke `boxer-stumble` / `boxer-land` preview drawings. In the preview GIF `latch` and `cinch` keep the target in idle stance until `pull`, whereas runtime uses the off-balance lean from the catch. Please judge whether that is acceptable within the standard-reaction rule.
2. **Root anchor vs rope translation**: Angelika's model root stays planted in simulation (no preview root `x` retreat), and the caught rival's root is aligned so its own contact-geometry ankle socket sits on the authored ankle point of the live cel (bounded by `LAST_DANCE_MAX_PULL` and walls). Because `b-load` is drawn with its native registration, the tug drawing's painted hand anchor sits at hip height while the lash travels from that hand down to the retracted loop on the ankle; rope length, loop continuity and ankle tracking are preserved (unit-tested), but judge the visual match of the tug line against GIF step 5 at the gameplay camera.
3. **Loop layering**: the loop's far half is drawn before the caught rival's sprite and the near half with the caster's whip (`render.ts`). In some draw orders (caster drawn before rival) verify with your eyes that both halves still read as wrapping the ankle; see the supplied full-resolution frames.

## Public URLs and expected results (after merge and publication, not yet verified live)

- `https://gorecode.github.io/mu-boxer-2/game.html`:
  - Versus → two players (`two` mode): Angelika on P1 or P2 performs **Down → Back + Heavy** relative to facing; loop latches leading ankle, tug pulls once, Boxer/Bandit falls on the same side with `12` HP loss and gets up normally. Plain Back + Heavy still performs Lash Backhand; Back → Forward + Heavy still Take It from the Top; neutral Heavy still Overhead Crack; low guard blocks Last Dance with no latch.
  - Versus → against CPU with `angelika`: CPU uses Last Dance on crouching unguarded ankle-range openings with longer intervals on Warmup than Street.
  - Story `service` (`dressing-room`): Angelika CPU uses Last Dance on Warmup and Street under the contract above.
- `https://gorecode.github.io/mu-boxer-2/practice.html`:
  - Human Angelika can perform Last Dance in Free Practice; active CPU dummy `angelika` (`cpu` mode) uses Last Dance on calm crouching unguarded ankle-band openings. Pause guide lists «Последний танец» (`Last Dance` in EN) once with the Down → Back + Heavy recipe.
- `https://gorecode.github.io/mu-boxer-2/fight.html`:
  - Selecting Angelika for P1 runs the standalone fight with the same input contract and Last Dance HUD technique label («ПОСЛЕДНИЙ ТАНЕЦ» / `LAST DANCE`).
- `https://gorecode.github.io/mu-boxer-2/animations.html?char=angelika&id=angelikaLastDance`:
  - Animation Viewer opens `angelikaLastDance` («Последний танец») for Angelika and renders the cast, closed ankle loop and tug frames without errors.

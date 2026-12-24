# Grandma Stool Backflip («Табуретка и сальто») verification (#1142)

Integration verification for Grandma's special Stool Backflip
(`grandmaStoolBackflip`), using the completed `specials-v2` art package and the
#1134 standing calibration. No independent visual review is required by the
issue; the captures below were self-reviewed frame by frame at the game camera.

## Revisions and source art

- Issue pin / specification base: `176be84` (task text); branch base at claim
  `origin/main` `4dac1b1b514ab38c7b6fe10caba30fc03f8cac4e`.
- Art source: `handoff/fighters/grandma/specials-v2/` at commit
  `0fd8cedbf271488e547cea79854be5ff28363e0c`, included unchanged in this branch so
  the source links and `SHA256SUMS` are self-contained.
- Runtime export: `assets/prototypes/gameplay/grandma-stool-backflip-v1/export_runtime.py`
  (certified ledger `runtime-assets.json`). Ten character cels are exported to
  lossless `scene-lab/public/art/fight/grandma-stool-backflip-{0..9}.webp` and
  verified pixel-exact against the decoded handoff GIF frames and
  `SHA256SUMS`. The prop is exported separately to
  `scene-lab/public/art/fight/vfx/stool.webp` (`stoolProjectile`, one frame) with
  its registered center socket anchor `(438, 469)` and calibrated scale
  `0.209402`. Character and prop remain separate images in separate sprite sets.

## Calibration, scale and pose registration

- Grandma scale stays at the #1134 calibration `GRANDMA_SCALE = 1.35`
  (`scene-lab/src/fight/grandma-scale.ts`): standing hurt top `457.92` against
  Boxer's `570` (`80.3%`). Draw frame scale is `calibrateGrandmaFrame` (× `1.35`)
  and hurt boxes use `scaleBoxes` — the same factor, never warped by rotation.
- Move set `grandmaStoolBackflip` registers 10 pose slots (`pose`/`frame`
  `0..9`) matching the 10 beat cels. Per-pose backward-turn angles (degrees):
  `[0, 0, 0, 17, 82, 174, 258, 326, 0, 0]` (canvas rotation is negative for a
  backward somersault, never reversing `f.facing`). `f.x` and `f.y` carry the
  smooth world root path so rear-wall clamping clamps travel without touching
  scale or rotation.
- Hurt envelopes (`geometry.grandmaStoolBackflip`) are measured per pose and
  transformed by `spriteMatrix` around the same anchor, so drawn silhouette and
  hurt envelope coincide at every pose and facing (unit test «drawn anchor and
  hurt geometry coincide at every pose and facing...»).

## Game contract and confirmed tuning

- Input: relative **Forward → Back + Heavy** through the shared command history
  (`grandmaStoolBackflipChord` in `commands.ts`, Grandma Heavy branch in
  `player-controller.ts`). Back may be held at Heavy press; Forward held at
  press, held Down, Up, Block, airborne, crouching, slow taps without history,
  and missing grant are refused without ghost casts.
- Priority: placed after Queue in the Grandma Heavy branch. Plain neutral
  Heavy (`grandmaDoublePalm`), Queue (`grandmaQueue`), Ticket (`grandmaTicket`),
  Down+Heavy (`grandmaLowRise`), palms and kicks all keep their routes (proved
  in model tests and in the browser stand test).
- Cels (10 durations summing to `1.24s`):
  `[0.14, 0.12, 0.14, 0.07, 0.08, 0.08, 0.08, 0.07, 0.13, 0.33]`.
  - `windup` (placement + mount + seat perch): 3 cels, `0.40s` to take-off
    separation. Perch root elevation is flat at `186.26` world px and root
    travel flat at `+116.379` world px during `[0.26, 0.40]s` (both feet on the
    stool seat while the stool stays fixed on the floor).
  - `active` (take-off push + airborne flip cels): 4 cels (`0.40s` → `0.71s`).
    Stool separates once at `action.time >= 0.40s`, changing `ground` → `active`
    flight with the same `id`.
  - `recovery` (landing crouch + stance return): 3 cels (`0.71s` → `1.24s`).
    Touchdown at `0.78s` (`f.y = 0` from `0.78s` onward); grounded recovery and
    full control return after `1.24s`.
- Travel: root `f.x` advances to `+116.379` on mount then retreats to
  `-309.569` world px behind cast root at landing (facing direction). Rear
  walls clamp `f.x` with no crushing, scale warp or cel-rotation reversal.
- Stool placement and projectile (`combatData.projectile.stool`):
  - Floor placement: `launchAhead = 119.126` ahead of cast root, center socket
    `launchHeight = 98.838` above ground (`y` is center height above floor).
  - Flight: ballistic low arc `forwardSpeed = 900`, `upSpeed = 620`,
    `gravity = 1500`, clockwise tumble `spin = 13.5` rad/s, `ttl = 1.5s`,
    contact `radius = 40`, `level = 'mid'`, `damage = 10`, `hitstun = 0.32s`,
    `push = 40`, `stop = [0.04, 0.065]`, `maxActivePerOwner = 1`.
  - One outcome per stool: one clean blockable contact (`10` damage, ordinary
    push/reaction, never launch or knockdown from the flip — the backward flip
    itself deals `0` and its cels all carry `hit: []`), or a standing/crouching
    guard block for `0` HP, or clean miss cleanup. After rising, it is consumed
    on its first floor return (`y <= launchHeight`), on arena wall bounds, or
    at `ttl`. Pre-launch interruption (hit, stun, reaction, down, round end,
    lost execution) removes the floor stool on the next `Projectiles.step`
    before contacts resolve and never spawns a flight; an already separated
    flight is independent of later owner interruption.

## Controller and context routes

All routes use the shared ability grant, ability gate and projectile model:

| Route | Proof |
| --- | --- |
| DEV non-training stand (`fight.html`) human keyboard | Browser test: real `KeyD` → `KeyA` + `KeyK`, placement, mount, perch (`player-y > 150`, flat ground stool x), one separation, full backward turn without facing flip, forward stool travel vs backward root travel, grounded recovery, `-10` HP, cleanup, control return |
| Emulated standard gamepad (`navigator.getGamepads`) | Browser test: D-pad 15 → D-pad 14 + Heavy button 2 after pad activation; same `-10` contact and stool cleanup |
| Touch panel (real CDP `Input.dispatchTouchEvent`) | Mobile browser test at `360×800` and after live resize to `390×844`; touch targets ≥ 44×44 CSS px asserted; both casts land `-10` |
| Public Versus two human — both seats and facings | Browser test: P2 Grandma facing `-1` (`ArrowLeft` → `ArrowRight` + `Digit2`) lands `-10` on P1; P1 `KeyL` standing guard blocks stool for `0` HP and punishes during recovery. Model test also covers P1 Grandma human chord and mirrored P2. |
| Pre-launch interruption in public Versus | Browser test: P1 jab during placement/perch removes floor stool (`data-stool-ground` → `0`), `0` flights ever spawn, `0` damage to P1, P2 regains movement after hitstun. Model tests cover placement, mount and perch interruptions and post-launch independence. |
| Public Versus CPU (`#versus-mode-cpu`, `data-p2-controller="ai"`) | Browser test drives P1 with real keys to box Grandma and open her corridor; production `grandma` policy starts `grandmaStoolBackflip` at game camera with tell `>= 330ms`, one stool separation, `0` HP on guard and `>= specialYield` post-cast idle window |
| Free Practice (`practice.html`) human and active CPU | Browser test: human Grandma chord separates stool and returns control (`idle` dummy); switching dummy to `cpu` mode lets active CPU `grandma` start Stool Backflip with readable tell and usable recovery. Free Practice uses its fixed training camera (`cameraEnabled: false` by design). |
| Story `queue` chapter at `mfc-queue` (`game.html`) | Live Story player with real keyboard on both `warmup` and `street`: production `grandma` chooses and starts Stool Backflip under pressure. Both profiles pass readable tell (`>= 330ms`, measured `~400ms`), single separation, `0` HP on guard block, and post-cast idle window (`>= specialYield - 0.16s`; `2.4s` Warmup / `1.6s` Street authored reuse-yield). |
| Animation Viewer (`animations.html`) and Pause Guide | Browser test: all `hit`/`block`/`whiff` outcomes in `side=1` and `side=-1`, `data-scene` and `data-side` match, `grandmaStoolBackflip-2` on seat perch at `0.33s`, end-of-scene HP is `maxHp - 10` for `hit` and `maxHp` for `block` and `whiff`. Pause guide row «Табуретка и сальто» with `→ ← + K` selects and previews. |

In Animation Viewer the default `1.5x` view scale crops around the actor's upper
body (standard viewer behavior); press «ВЕСЬ КАДР» or pass `&zoom=1` to view the
whole 1600×900 arena including the floor stool, flying stool and Boxer. Viewer
screenshots in this folder were captured with `&zoom=1`.

## Production `grandma` CPU intent and boundaries

- Intent: retreat-and-throw when boxed near her rear wall and the challenger is
  in a plausible corridor. Thresholds in `grandma-brain.ts`:
  `GRANDMA_STOOL_MIN_GAP = 340`, `GRANDMA_STOOL_MAX_GAP = 560`,
  `GRANDMA_STOOL_BOXED_WALL_MAX = 150` rear-wall distance.
- Target must be standing, unguarded, on her facing line (`targetFacingLine`),
  with `specialPause <= 0`, `canStart` (attack pause ready or target recovering),
  `complete('grandmaStoolBackflip')` gate and `stoolClear()` (no placed or flying
  stool of her own).
- Measured clean-hit interval of the flying stool against standing Boxer is
  `~200..960` world px, so the CPU corridor `[340, 560]` lies strictly inside
  the connecting interval (also tested at exact corridor boundary gaps).
- Commitment and fairness: shares `specialPause` and `specialYield` with
  Grandma's other specials (`2.4s` Warmup / `1.6s` Street); not an unconditional
  universal escape (fails when target guards, crouches, stands out of corridor,
  is offline from facing, or Grandma is not near her rear wall). When denied,
  she chooses her normal legal moves; standard finite combos and wake-up
  behavior are unchanged (`RULES_IDENTITY_VERSION` bumped `153 → 154` for the
  rules-bearing registration/grant/cel changes).

## Continuation, moments and replay

- Snapshot codec round-trips `stool` (`ground` + `active`) and validates
  ownership, execution identity, grants and non-overlap invariants.
  Round-trip proved at floor placement, mid-perch (standing on the stool) and
  mid-flight with exact subsequent continuation and rejection of forged
  snapshots.
- Free Practice moment round-trip and a real serialized `FightReplay` file
  (`serializeFightReplay` → `parseFightReplay` → `checkFightReplay`) preserve
  in-flight stool continuation and exact outcome determinism.

## Commands and results

Run from `scene-lab/` on local Node/Chromium (`/usr/bin/google-chrome`) with
private ports (never `MU_BOXER_REUSE_SERVERS`):

- `npm run check` — exit 0: `tsc --noEmit`, fighter handoffs ledger check,
  `eslint .`, **3029 unit tests passed, 0 failed**, production `vite build`
  succeeded. (`tests/grandma-stool-backflip.test.ts` contributes 21 tests.)
- `PREVIEW_PORT=4475 DEV_PORT=4476 npx playwright test tests/grandma-stool-backflip.spec.ts --workers=2`
  — **10 passed, 10 project-skipped** (9 desktop + 1 mobile touch scenarios; the
  complementary project skips each by design). No page errors in any scenario.
- Regression browser suites:
  `PREVIEW_PORT=4477 DEV_PORT=4478 npx playwright test tests/grandma-queue.spec.ts tests/grandma-ticket.spec.ts tests/guide-preview.spec.ts tests/story-guide-fighter.spec.ts --workers=2`
  — **22 passed, 16 project-skipped, exit 0**.

## Visual evidence index

Comparison plates (composed locally from full-viewport captures and pinned
sheets):

- `comparison-pinned-vs-game-camera.png` — pinned `audit/stool-backflip.jpg`
  against six game-camera beats from placement to `-10` landing recovery.
- `comparison-scale-vs-boxer-1134.png` — #1134 standing baseline beside P1
  placement/perch and P2 mirrored Versus perch at unchanged calibrated scale.

Full-viewport screenshots (`1366×768` unless noted, RU locale, `data-camera="on"`
unless filename states `training-camera`):

- DEV stand keyboard sequence (`stool-*-p1-game-camera-1366x768-ru.png`):
  `place`, `mount`, `perch`, `separation-launch`, `backflip-in-air`,
  `landing-recovery`, `aftermath-clean`, plus far whiff `whiff-flight` and
  `whiff-clean`.
- Pad (`stool-pad-*-game-camera-1366x768-ru.png`), touch (`360×800` and `390×844`
  `stool-touch-*`), public Versus P2 facing left (`stool-versus-p2-*`), guard
  block and retaliation (`stool-versus-p1-guard-*`, `stool-versus-p1-retaliate-*`),
  pre-launch interruption (`stool-interrupted-prelaunch-game-camera-1366x768-ru.png`).
- Live CPU routes: Story `mfc-queue` `stool-story-{warmup,street}-*-mfc-queue-*`
  (perch tell, stool launch/flight, aftermath), public Versus CPU
  `stool-versus-cpu-*-game-camera-*` at game camera, Free Practice
  `stool-practice-*-training-camera-*` on Free Practice's fixed training camera.
- Guide (`stool-guide-row-1366x768-ru.png`), viewer perch and flip frames
  (`stool-viewer-perch-*` and `stool-viewer-flip-*` for `hit`/`block`/`whiff` in
  both `side=1` and `side=-1`), English HUD callout
  (`stool-contact-game-camera-1366x768-en.png`, «STOOL BACKFLIP»), and viewports
  `320×568`, `390×844`, `844×390`, `768×1024`, `1366×768`, `1920×1080`
  (`stool-viewport-*-game-camera-ru.png`, including live orientation changes on
  the open fight screen).

## Public URLs and expected results

After merge to `main` and GitHub Pages publication at
`https://gorecode.github.io/mu-boxer-2/`:

- `https://gorecode.github.io/mu-boxer-2/fight.html` — DEV stand, choose Grandma
  as P1, non-training fight, at neutral press relative Forward → Back + Heavy
  (default keys `D` tap → hold `A` + `K`): stool appears on the floor ahead,
  Grandma hops on with both feet on its seat for ~0.14s, kicks it forward once
  at 0.40s and somersaults backward without taking or dealing flip damage; the
  stool tumbles toward Boxer on a low arc, deals one 10-damage hit (0 HP on
  guard), or misses and disappears on floor/edge, and Grandma recovers on the
  ground before regaining control. Plain `K`, Forward → Forward + `K` (Queue),
  Back → Forward + `J` (Ticket) and Down + `K` still perform their own moves.
- `https://gorecode.github.io/mu-boxer-2/game.html` — Versus → Two Players, P1
  Boxer vs P2 Grandma: P2 relative Forward → Back + Heavy (when facing left:
  `ArrowRight` tap → hold `ArrowLeft` + `Digit2`) runs the mirrored special
  facing left. P1 holding guard (`L`) blocks the stool for 0 HP and can punish
  Grandma's landing recovery. In Story `queue` chapter (`mfc-queue`), pressing
  Grandma toward her rear wall and standing ~340–560px away unguarded can draw
  her Stool Backflip on both Warmup and Street with a visible stool tell and a
  punishable landing recovery.
- `https://gorecode.github.io/mu-boxer-2/practice.html` — Free Practice: pick
  Grandma as player to cast Stool Backflip with keyboard/pad/touch; or pick
  Boxer player and Grandma dummy in CPU mode and box her near a wall to see the
  CPU use Stool Backflip.
- `https://gorecode.github.io/mu-boxer-2/animations.html?char=grandma&id=grandmaStoolBackflip&out=hit&side=1&zoom=1`
  — Animation Viewer scene «Табуретка и сальто»: `out=hit` deals 10 target HP
  (`190 / 200` for Boxer), `out=block` and `out=whiff` leave target HP unchanged,
  `side=1` and `side=-1` mirror cleanly. Pause guide «Приёмы: Бабка» lists
  «Табуретка и сальто» under punches with `→ ← + K`.

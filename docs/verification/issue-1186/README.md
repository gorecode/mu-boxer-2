# Angelika heavy whip · Lash Backhand («Наотмашь», #1186)

## Summary

Integrates Angelika's approved **Lash Backhand** («Наотмашь») as her standing directional **Back + Heavy Hand**
whip normal from the pinned `handoff/fighters/angelika/whip-v1` package (commit
`080badcaa6caa463d7c6927c63aac35d1eea69b3`, branch `feature/angelika-whip-v1-handoff`, already brought into
`main` by #1185; every consumed pose and asset verified against the package `SHA256SUMS`). It reuses the common
whip path representation, handle-anchor registration, fixed lash length, facing mirror transform and crack tip cue
from `scene-lab/src/fight/angelika-whip.ts` and `FightRenderer.angelikaWhip` delivered by #1185.
The pinned generator `docs/design/angelika-overhead-crack-v1/generate_whip_module.py` is updated and re-run so it
regenerates `angelika-whip.ts` (including `angelikaLashBackhand`) byte-for-byte.

The four exported runtime WebP files are lossless, pixel-exact copies certified in
`assets/prototypes/gameplay/angelika-lash-backhand-v1/export_runtime.py`; slot `0` (`idle-a`) is byte-identical to
the base `angelika-0.webp` and bound to its registration. Approved source art, anchors and scales are untouched.

## Move contract and timing

- **Input**: relative **Back + Heavy Hand** while grounded, standing and out of the guard
  (`meleeRoute` `{ stance: 'standing', entry: 'standalone', transition: 'hold' }`, in `GROUND_ONLY_ATTACKS` and the
  human airborne guard). Held in `ANGELIKA.grants`, `ANGELIKA_ATTACK_IDS`, `ATTACK_IDS` and pose registration.
- **Preserved routes and priority**:
  - **Neutral Heavy** → `angelikaOverheadCrack` (unchanged, including right after releasing Back — the Angelika
    branch never reads the Boxer `backfist` modifier stamp).
  - **Back → Forward + Heavy** → `angelikaStartAgain` chord keeps its precedence when Forward is not Back-held at
    the press and consumes its own direction stamps; returning to held Back + Heavy starts Lash Backhand.
  - **Down + Heavy** (with or without Back) → `angelikaCrouchElbow`; crouch holds through its recovery.
  - Refused without buffer or action: Forward + Heavy, Up + Heavy, both-side + Heavy, held guard + Heavy, airborne
    press, and a press made from the held crouch. Holding Back alone still retreats normally; pressing Heavy at the
    end of retreat starts Lash Backhand and the root stays planted from that point.
  - Heavy never moves the standing Light alternation. `DummyRecorder` encodes the move as `[relative Back, Heavy]`.

| Catalog cel | Phase | Duration (s) | Pose (slot) | Drawing | Whip step | Active hit |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | `windup` | `0.13` | `1` | `b-load` | 1 (`b-draw`, hip) | `[]` |
| 1 | `windup` | `0.13` | `2` | `b-back` | 2 (`b-back`, shoulder turn) | `[]` |
| 2 | `windup` | `0.07` | `3` | `b-strike` | 3 (`b-wrap`, hand leads, lash lags) | `[]` |
| 3 | `active` | `0.08` | `3` | `b-strike` | 4 (`hit`, torso crack) | authored tip zone (1 box) |
| 4 | `settle` | `0.09` | `3` | `b-strike` | 5 (`b-drop`, tip drops, inert) | `[]` |
| 5 | `recovery` | `0.11` | `1` | `b-load` | 6 (`b-recover`, gather to hip) | `[]` |
| 6 | `recovery` | `0.40` | `0` | `idle-a` | `null` (stance return, no whip) | `[]` |

- **Windows**: `windup = 0.33 s` (readable 3-drawing tell), `active = 0.08 s` (`[0.33, 0.41]`), `recovery = 0.60 s`,
  total `1.01 s`, from the approved `timeline.json` steps 1..7. `strikeAt` is `>= 0` only inside the active cel.
- **Strike tuning**: `damage = 14`, `level = 'mid'` (standing guard blocks), `push = 36`, `hitstun = 0.42`,
  `stop = [0.055, 0.085]`, `reaction = 'heavy'`, `lift = 0` — same heavy-hand values as #1185. No `advance` or `slide`:
  both supports stay on the ground line (all `sole_above_anchor` within `±8` wu) and the root `x` never moves on any
  step, hit, block or whiff.
- **Combo budget**: `chain = 0`, no combo recipe names the move.

## Whip contract and authored contact geometry

`WHIP_CLIPS.angelikaLashBackhand` registers `concept: 'backhand'`, `set: 'angelikaLashBackhand'`,
`celSteps: [1, 2, 3, 4, 5, 6, null]` and each drawing's own pinned `grip` from `registration.json`:
`b-load [181, 469]`, `b-back [35, 395]`, `b-strike [786, 780]` (slot `0` `idle-a` draws no whip).

- Every backhand lash polyline measures the fixed authored `195` preview px (`386.14` calibrated wu), starting at the
  handle end (`11` preview px along `handleAxis`). `whipGripWorld` maps each drawing's grip through `ANGELIKA_X_SCALE`
  and the standing segment curve — verified per cel in model tests and visually on screenshots.
- Facing mirror stays in the shared renderer (`f.x + f.facing * localX`); model tests assert horizontal symmetry
  about the root and browser tests prove facing-left P2 hits with the mirrored lash.
- The tip cue (`draw.crack`) is true only on catalog cel `3` (whip step `4`); cels `0..2` and recoil cels `4..5` draw
  no tip cue, cel `6` draws no whip, and cels `4..5` are inert.

**Authored tip zone**: last quarter of crack step 4's lash arc plus a `12` wu pad, mapped back through the inverse
standing curve (`whipTipZoneRaw('backhand', 4, grip)`):

- Raw ledger: `{ left: 237.5, bottom: 162.6, right: 298.4, top: 201.1 }`
- Calibrated: `{ left: 406.8, bottom: 300.8, right: 511.1, top: 373.3 }`
- **Measured standing Boxer torso hit band**: center-to-center **`345..575` wu** (`345` and `575` connect; `335` inner
  overshoot and `590` outer band whiff once each). Contact point `y ≈ 337` wu sits inside the `180..450` torso band.
- **Separation from Overhead Crack**: Lash Backhand's hit zone tops at `373.3` wu while Overhead Crack's starts at
  `480.9` wu — **zero vertical overlap**. Load silhouettes also differ: backhand hip load grip height `298.4` wu and
  behind-back shoulder turn (`grip x = -183.7` wu) vs Overhead's overhead raise (`grip y = 530.9` wu); crack tip is
  level with the waist grip (`|tipY - gripY| < 5` wu) vs Overhead's angled high crack. A deep crouching target
  (envelope top `265` wu) is below the cast's tip band and is never touched.

## Named `angelika` CPU policy

`angelikaLashBackhand` is installed in `ANGELIKA_ATTACKS`, `ANGELIKA_STANDING_ATTACKS` and `ANGELIKA_POLICY_PATHS`
(`['angelikaLashBackhand']`), declared in `AngelikaReaches.lashBackhand` and charged by `isHeavyCommitment` to the
shared `heavyPause` reuse pause (`pacing.heavyYield`: `1.5 s` on Warmup, `1.0 s` on Street, followed by a planted
response window).

In `AngelikaBrain.step`, before the weighted standing pool (after `angelikaStartAgain` and the crouching/guard
branches), the policy selects Lash Backhand on a **visible torso-line opening** when:

- the target is stuck in a whiffed strike's recovery (`targetRecovering`), grounded, standing and unguarded
  (`!upperLineClosed()` — never into a raised guard, crouch, air, down or getup);
- center-to-center `gap` is inside `BACKHAND_TORSO_POLICY_MIN_GAP = 352` .. `BACKHAND_TORSO_POLICY_MAX_GAP = 470` wu
  (inside the measured `345..575` torso hit band and below Overhead Crack's outer opening band);
- `canStart`, `readySoon` (`heavyPause <= 0`) and the explicit anti-repeat guard `memory.lastKind !== 'angelikaLashBackhand'`
  all hold. Two consecutive Lash Backhand executions without an intervening Angelika action cannot start.

## Evidence

### Model (`tests/angelika-lash-backhand.test.ts`, 13 tests)

- Catalog/route/windows/tuning/non-overlap, `SHA256SUMS`/lossless WebP/envelope ledger certification, fixed lash arc,
  per-drawing grips, crack-only tip cue, inert recoil, mirror symmetry, load/contact silhouette contrast with
  Overhead Crack.
- Normal `PvPRound` fixed steps in both seats and both facings: Back + Heavy vs neutral Heavy, retreat + Back + Heavy,
  Start Again chord priority, crouch elbow preservation, buffer-safe refusals, dummy recorder record/playback on both
  facings; clean hit, standing blocks, inner/outer whiffs, full recoil duration on whiff, whiff and block punish
  windows (`rearKick` lands inside her recovery); pause/resume, windup interruption, moment codec and `copyTraining`
  continuity, and zero-mismatch live replay.
- Policy: installed route + clean `policyRouteAudit`, deterministic legal start and one hit on three strike-recovery
  openings (`leadKick`, `jab`, `heavy`) across both difficulties, both seats and both facings, refusals into guard and
  outside `352..470`, and pure from-countdown live matches with zero position/action staging.
- Seeded multi-exchange matches (`openSeq` of 8 varied strike-recovery openings at varied torso gaps plus held-guard
  probes before every exchange) in **one continuous `FightSession`** on Warmup and Street, seeds `11` and `42`, for
  Story `service`/`dressing-room`, Versus CPU seat `p2`, Versus CPU seat `p1` and active Free Practice CPU:
  each match starts Lash Backhand 6–8 times on all three opening strike types, uses 5–7 distinct moves, never starts
  two back-to-back (`maxConsecutive = 1`), never violates `heavyPause`, never throws into guard, starts inside
  `352..470` and resolves at most one contact per execution.
- Viewer scene outcome contract: `hit` (`hit:angelikaLashBackhand`, damage 14, one action), `block` (`block:...`, 0
  damage), `whiff` (`miss:`, 0 damage).

### Browser (`tests/angelika-lash-backhand.spec.ts`, 7 scenarios across desktop + mobile projects)

Real keyboard, remapped Heavy (`KeyH` while `KeyK` unbound), API-emulated standard pad (`D-pad Left + Heavy`) and
CDP multi-touch (`Back` held + `Heavy` tap) routes; public two-human Versus for P1 facing right and P2 facing left
with clean `-14` hits, neutral Heavy staying Overhead Crack and P2 standing guard blocking (`БЛОК`, HP unchanged);
pause guide row (`Наотмашь`, `←` and `K`) and RU/EN HUD (`НАОТМАШЬ` / `LASH BACKHAND`); full-viewport sweep at
`320×568`, `390×844`, `844×390`, `768×1024`, `1366×768`, `1920×1080`, orientation changes on the open page and
`683×384` (200% zoom equivalent of `1366×768`). All screenshots were inspected by the implementer: grip on the hand,
fixed-length lash aligned, both supports planted, tip cue on the torso at the crack, no overlap with touch controls.

Named CPU starts through the real entry points with real keyboard openings only (no position or action injection):

- Public Versus Against CPU on Street: CPU starts Lash Backhand and lands `-14`.
- Active Free Practice CPU (`practice.html`, dummy `angelika`, mode `cpu`): CPU starts after real backward-jump
  spacing and lands `-14` (tracked minimum HP before Free Practice auto-heal).
- Real Story `service` at `dressing-room` on Warmup and Street: CPU starts and lands `10` on Warmup and `14` on Street.

Issue #1186 does not declare **Independent visual review**.

## Checks run

From `scene-lab/`:

- `npm run check` — typecheck (`tsc --noEmit` + `fighter-handoffs.ts`), ESLint, **3344 / 3344 unit tests passed**, Vite
  production build — green.
- `PREVIEW_PORT=4317 DEV_PORT=4318 npx playwright test tests/angelika-lash-backhand.spec.ts tests/angelika-overhead-crack.spec.ts tests/angelika-shoulder-bump.spec.ts`
  — 18 passed, 18 cross-project skips — green (includes all 7 Lash Backhand scenarios).
- `PREVIEW_PORT=4317 DEV_PORT=4318 npx playwright test tests/angelika-crouch-elbow.spec.ts tests/angelika-start-again.spec.ts`
  — 21 passed, 21 cross-project skips — green. Historical screenshot baselines rewritten by these sibling runs were
  restored to `HEAD` and are not part of this PR.

## Screenshots

| State | Screenshot |
| --- | --- |
| Windup shoulder-turn load (`b-back`) | ![windup](backhand-windup-b-back-1366x768-ru.png) |
| Active body-line crack (`b-strike`, RU) | ![crack](backhand-crack-b-strike-1366x768-ru.png) |
| Active crack, English HUD | ![en](backhand-contact-1366x768-en.png) |
| P1 Versus active | ![p1](versus-p1-backhand-active-1366x768-ru.png) |
| P2 facing-left Versus active (mirror) | ![p2](versus-p2-facing-left-backhand-active-1366x768-ru.png) |
| Standing guard block | ![block](versus-standing-guard-blocks-backhand-1366x768-ru.png) |
| Remapped / pad active | ![pad](pad-backhand-active-1366x768-ru.png) |
| Touch active `360×800` | ![touch](touch-backhand-active-360x800-ru.png) |
| Versus CPU start | ![versus-cpu](versus-cpu-backhand-1366x768-ru.png) |
| Free Practice CPU start | ![practice-cpu](free-practice-cpu-backhand-1366x768-ru.png) |
| Story `dressing-room` Warmup CPU start | ![story-warmup](story-service-warmup-backhand-1366x768-ru.png) |
| Story `dressing-room` Street CPU start | ![story-street](story-service-street-backhand-1366x768-ru.png) |
| `320×568` / `390×844` / `844×390` / `768×1024` / `1920×1080` / 200% zoom | see `backhand-active-*-ru.png` in this folder |

## Assumptions recorded

- **Input**: the issue proposes Back + Heavy Hand. The recognizer binds held relative Back + Heavy from the standing
  stance on ground (Forward/Up/both-side directions refuse, matching Angelika's other non-chord standing routes).
  Forward → Back + Heavy naturally ends with Back held and also starts Lash Backhand; Back → Forward + Heavy keeps
  `angelikaStartAgain` because Back is not held at its press and the chord runs first.
- **Policy band**: CPU starts Lash Backhand inside `352..470` wu on strike-recovery openings (within its physical
  `345..575` torso hit band), leaving longer upper-line openings to Overhead Crack and preventing the two whips from
  competing on the same start window.
- **Damage / level**: reuses the heavy-hand `14` / `mid` tuning of #1185 so either standing guard holds it, a crouching
  target sits below the authored tip band, and Warmup scales it to `10` on both human and CPU routes.

## Public verification URLs (after publication)

- `https://gorecode.github.io/mu-boxer-2/fight.html` — select Angelika vs Boxer: holding Back + Heavy Hand shows
  `ПРИЁМ: НАОТМАШЬ` and one waist-height whip crack; neutral Heavy shows `ХЛОПОК СВЕРХУ`; pause guide lists «Наотмашь»
  with `← + K`.
- `https://gorecode.github.io/mu-boxer-2/game.html` — Versus (Angelika): Back + Heavy Hand vs neutral Heavy Hand route
  separation in both seats/facings; Versus Against CPU with Angelika and Story `service` (dressing room) CPU Angelika
  start Lash Backhand on torso-line openings on Warmup and Street.
- `https://gorecode.github.io/mu-boxer-2/practice.html` — Free Practice dummy Angelika set to active CPU mode starts
  Lash Backhand when offered torso-line recovery openings.

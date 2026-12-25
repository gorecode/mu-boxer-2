# Red '9' can and small recovery (#1130) — verification evidence

Branch: `feature/agent-issue-1130` (local work branch `feature/work-1130-kimi-flash-f7d0659e-35f5-460c-9a25-fbcc484c1265`).
Worker: `kimi-flash` (`kimi-flash-f7d0659e-35f5-460c-9a25-fbcc484c1265`).
Pinned art source: `handoff/fighters/bandit/specials-v1` at `8e40da6592e39c32f3042b4ac9146d1f765c2b79` (links in #1130).

All screenshots below are full-viewport Playwright captures at game camera on the
production preview bundle (emulated browser viewports, emulated standard gamepad
and CDP touch — not physical phone/pad hardware). The committed set is the curated
key frames; `scene-lab/tests/bandit-nine-can.spec.ts` writes its full 35-frame set
to this directory on each run. No pre-existing screenshot baselines were updated.

## Assumptions and tuning choices

- Clip cels use exact preview beat lengths for the sequence: `can-draw` 260 ms windup,
  `can-tear` 320 ms windup, `can-heal` 270 ms active (no strike zone, `hit: []`) and
  reused base `idle-a` recovery 210 + 220 = 430 ms (total clip 1.28 s). The leading
  380 ms idle stance in the preview is stance before start and is not part of the move.
- Completion frame is the start of the `can-heal` active cel: `action.time >= completion`
  with `completion = windup = 0.58 s`, cross-checked in `combat-data` and `banditNineCan.completion`.
- Heal amount is `8%` of max HP rounded to integer HP (`Math.round(90 * 0.08) = 7` at Bandit's
  90 max HP) and capped at missing HP (`min(maxHp - hp, amount)`), paid once via
  `VitalityComponent.heal`. One charge per round is spent at reveal (start of `can-draw`);
  full HP refuses the common gate without spending charge.
- Charge and pending heal live on `Fight.banditNineCan.seats` and are serialized by both
  `snapshot.ts` (`banditNineCan` plus `canStandoff`/`canThink`/`canResponse` policy memory)
  and `copyTraining`. `advanceBanditNineCan` settles after gathered contacts apply so a
  hit on or before the completion step interrupts before heal.
- Left-facing art: `banditNineCanLeft` set binds the supplied `can-draw-left`, `can-tear-left`,
  `can-heal-left` drawings (`drawFaces: "left"` in `registration.json` `directionalOverrides`).
  Drawn with canvas `scaleX = 1` when model `f.facing === -1` so the body faces left and the
  white `9` is never mirrored; hurt boxes are measured from those PNGs and stored mirrored into
  right-facing local convention so `fighterGeometry` returns exact image-space world envelopes.
- CPU policy: named `bandit` policy considers `banditNineCan` strictly below `cpuHpShare` (`0.5`)
  with unspent charge inside `BANDIT_CAN_MIN_GAP = 420` .. `BANDIT_CAN_MAX_GAP = 470` after an
  observed settled separation read (`canStandoffSeconds`: 0.6 s Street / 1.2 s Warmup) and
  sampled draws on the policy `rngState` (`canChance` 0.85 Street / 0.4 Warmup). Corridor bounds
  were chosen empirically: an attentive real-input player reacting after 0.15 s closes on foot
  and interrupts before heal across the entire 420–470 corridor (tested at 420, 435, 450, 465,
  470), while passive/slow opponents allow completion. Too close (`< 420`) falls through to
  ordinary neutral tools; Ground Wave priority is preserved below half HP and Ground Wave
  unchanged above half HP or after charge spent. Post-cast `canResponse` + `attackPause` leave
  a readable unguarded response window. One charge per round prevents loops by construction.
- Free Practice (`practice.html`) keeps its existing `FreePracticeTrainer` vitals restoration
  at neutral boundaries (restores HP to max between exchanges). Its browser check covers human
  full-HP refusal, active Free Practice CPU named-policy activity and the visible charge badge;
  policy selection/start for active Free Practice CPU below half HP is witnessed in fixed-step
  unit tests via `prepareFreePractice(..., 'cpu')`. Versus CPU and Story finale CPU live-host
  witnesses play down Bandit's HP with real keyboard combat, create separation with real
  back-dodge/walk and observe policy-chosen starts, heals and the preserved win → epilogue path.

## Automated checks run locally

- `npm run check` (`scene-lab/`) — typecheck (`tsc --noEmit` + `fighter-handoffs.ts`), ESLint,
  unit tests (**3226 pass, 0 fail**, including 21 new `bandit-nine-can.test.ts` tests and all
  updated rules-identity 166 pins) and `vite build`: exit 0.
- `python3 scripts/factory/lfs_gate.py preflight` — Git LFS upload authorization verified;
  runtime WebP files are LFS-tracked and verified pixel-exact against the pinned PNGs.
- `npx playwright test tests/bandit-nine-can.spec.ts --workers=2` (both `desktop` and `mobile`
  projects, private preview/dev ports `4437`/`4438` from this worktree) — **14 passed,
  14 expected project skips** (13 desktop + 1 mobile test).
- Sibling browser regression: `bandit-fighter.spec.ts`, `bandit-low-rising.spec.ts`,
  `bandit-low-shoe.spec.ts`, `bandit-low-straight.spec.ts`, `bandit-low-sweep.spec.ts`
  (**50 passed**, 50 project skips) and guide specs `fight-guide.spec.ts`, `game-guide.spec.ts`,
  `combat-guide-layout.spec.ts` (passed together with `bandit-fighter.spec.ts` prior to its
  expected-list update; `bandit-fighter.spec.ts` re-run green after list update).

## Committed frames

| File | Viewport | Locale | State |
| --- | --- | --- | --- |
| `can-denied-full-hp-game-camera-1366x768-ru.png` | 1366x768 | RU | Before / refusal: full HP 90/90 on stand; Forward → Back + Heavy refused, charge badge stays 1 |
| `can-draw-right-game-camera-1366x768-ru.png` | 1366x768 | RU | Human keyboard completion sequence on Versus: can-draw from jacket, charge spent (badge 0) |
| `can-tear-right-game-camera-1366x768-ru.png` | 1366x768 | RU | Human keyboard sequence: can-tear mouth gag before completion, charge badge 0 |
| `can-heal-right-game-camera-1366x768-ru.png` | 1366x768 | RU | After / completion: can-heal lower dented can at completion frame with +7 heal float, charge badge 0 |
| `can-draw-left-unmirrored-game-camera-1366x768-ru.png` | 1366x768 | RU | Facing -1 (P2 Bandit): banditNineCanLeft:0 can-draw-left drawn unflipped, white 9 upright |
| `can-tear-left-unmirrored-game-camera-1366x768-ru.png` | 1366x768 | RU | Facing -1: banditNineCanLeft:1 can-tear-left drawn unflipped |
| `can-heal-left-unmirrored-game-camera-1366x768-ru.png` | 1366x768 | RU | Facing -1: banditNineCanLeft:2 can-heal-left lowered dented can with upright 9 and +7 heal float |
| `can-second-chord-denied-game-camera-1366x768-ru.png` | 1366x768 | RU | Second Forward → Back + Heavy after recovery refused (one charge per round), HP unchanged |
| `can-interrupted-defensive-answer-game-camera-1366x768-ru.png` | 1366x768 | RU | Intended defensive answer: opponent crouching low strike lands before completion, interrupting without heal while charge stays spent |
| `can-whiff-answer-heals-game-camera-1366x768-ru.png` | 1366x768 | RU | Opponent answer from >600 px whiffs; Bandit completes heal after pause/resume |
| `can-pause-mid-sequence-1366x768-ru.png` | 1366x768 | RU | Pause overlay mid-sequence: action time and HP frozen across 1.2 s of clock |
| `can-pad-heal-game-camera-1366x768-ru.png` | 1366x768 | RU | Emulated gamepad D-pad Forward → Back + Heavy (buttons 15 → 14 + 2) completes heal |
| `can-cpu-stand-heal-game-camera-1366x768-ru.png` | 1366x768 | RU | Named bandit CPU on non-training stand selects and completes Red 9 can after real damage and separation |
| `can-versus-cpu-heal-game-camera-1366x768-ru.png` | 1366x768 | RU | Named bandit CPU in Versus CPU seat (data-p2-controller=ai) completes heal on real Versus host |
| `can-story-cpu-heal-mfc-manager-office-game-camera-1366x768-ru.png` | 1366x768 | RU | Real Story finale at mfc-manager-office: named CPU heals from can (42/90 HP, +7 float) |
| `can-story-epilogue-1366x768-ru.png` | 1366x768 | RU | Story finale win → epilogue path preserved after CPU used can charge |
| `can-training-imported-pending-heal.png` | 1440x1200 | RU | Imported moment file restores frozen mid-sequence pending heal, spent charge and exact HP |
| `can-free-practice-cpu-active.png` | 1366x768 | RU | Active Free Practice CPU (mode=cpu) runs named bandit policy with visible can charge badge |
| `can-pause-guide-punches-1366x768-ru.png` | 1366x768 | RU | Pause guide Punches tab lists Красная девятка with K (Heavy) command |
| `can-viewer-heal-side-1-1366x768-ru.png` | 1366x768 | RU | Animation Viewer whiff-only scene draws banditNineCan-2 at can-heal cel |
| `can-viewport-320x568-en.png` | 320x568 | EN | 320×568 EN viewport with live cast and 9 CAN badge |
| `can-viewport-844x390-en.png` | 844x390 | EN | 844×390 landscape EN viewport framed at game camera |
| `can-touch-heal-360x800-game-camera-ru.png` | 360x800 | RU | Mobile project real CDP touch Forward → Back + Heavy completes heal |
| `can-touch-spent-denied-390x844-ru.png` | 390x844 | RU | After rotation to 390×844 portrait, second real touch chord refused with spent charge |
| `can-touch-844x390-landscape-ru.png` | 844x390 | RU | Touch screen rotated to 844×390 landscape stays framed with controls reachable |

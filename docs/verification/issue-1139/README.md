# Grandma · Umbrella Pop («Раскрыть зонт», #1139) verification

Pinned art: `handoff/fighters/grandma/specials-v2` at commit
`0fd8cedbf271488e547cea79854be5ff28363e0c` (brought into the branch by
cherry-picking the operator's handoff commit unchanged). Runtime export and
lossless ledger: `assets/prototypes/gameplay/grandma-umbrella-pop-v1/`
(`export_runtime.py` → `runtime-assets.json`). Four lossless `VP8L` WebP files
live in `scene-lab/public/art/fight/` with separate character and prop images:

- Character clip `grandmaUmbrellaPop`: `grandma-umbrella-pop-0.webp`
  (`umb-ready`, pose 0, 455×705, anchor 255,700, scale 0.48) and
  `grandma-umbrella-pop-1.webp` (`umb-press`, pose 1, 588×705, anchor 282,700,
  scale 0.466). Runtime drawing applies the #1134 ×1.35 Grandma calibration.
- Shared props: `umbrella-closed.webp` (745×141, grip anchor 75,36, calibrated
  scale 0.37491321) and `umbrella-open.webp` (723×673, grip anchor 366,604,
  calibrated scale 0.39919874), each calibrated from the pinned `previewWidth`
  at the 0.58 preview camera and the same ×1.35 calibration. The model test
  verifies the pinned SHA-256 sums, lossless RGBA equality, manifest entries
  and the `umb-press` grip socket `(553,214)` shared by the closed and open
  props. `RULES_IDENTITY_VERSION` is bumped to 154.

## Move contract verified

- **Human command**: grounded standing relative **Forward → Back + Light**
  through the shared directional-history recognizer
  (`grandmaUmbrellaPopChord` in `commands.ts`, `PlayerCommandSource` in
  `player-controller.ts`) on keyboard, API-emulated standard pad and real CDP
  touch fingers, in both seats and both facings. One sequence consumes its taps
  and starts one execution. Held Forward, held Down/Up, held guard and airborne
  states refuse it; Down + Light keeps the crouching palm; plain Light keeps the
  ordinary near/far palm alternation; Back → Forward + Light still starts Ticket
  No. 111; Forward → Forward + Heavy still starts The Queue Starts Here. All
  existing Grandma grants remain reachable.
- **Timing and prop track**: six cels from the handoff timeline:
  `0.14 s umb-ready windup closed@36`, `0.11 s umb-press windup closed@1`,
  `0.04 s umb-press bloom open@-90 (canopy width ×0.55)`, `0.10 s active
  open@-90`, `0.10 s settle open@-90`, `0.12 s recovery umb-ready closed@37`.
  Windup 0.29 s, active 0.10 s, recovery 0.22 s. The closed/open prop follows
  the live cel around the one hand grip socket; it draws only while the action
  is live and clears on completion, whiff, guard, interruption and pausing.
- **Contact**: one blockable mid canopy pulse, `15` damage, `push: 80`,
  `guardPush: 35`, `hitstun: 0.5`, `stop: [0.06, 0.09]`, `reaction: 'heavy'`,
  `lift: 0`, no `advance`, no recipe extending it. Measured active hit zone
  `[left 135, bottom 163.62, right 411.615, top 451.845]` comes from the pinned
  canopy envelope calibrated by #1134. Repeated overlap during the opening
  scores once; a standing guard takes 0 HP and a smaller push; a far target
  (`gap 560`) and an airborne target at `y 460` take no damage; a crouching
  grounded target is still inside the chest-height band; the heavy reaction
  settles into finite neutral control and the target can start a normal move.
- **Shared umbrella contract**: `scene-lab/src/fight/umbrella.ts` owns
  `UmbrellaState` (`{ player, worker } × { availability: 'held' | 'away' }`),
  `initialUmbrellaState`, `umbrellaReady`, `setUmbrellaAvailability`,
  `resetUmbrellaState`, `isUmbrellaAction`, `UMBRELLA_PROPS` (both prop sets
  and all pinned sockets), `UMBRELLA_POP_TRACK` and the pure renderer view
  `umbrellaPropForFighter`. The shared ability gate refuses every umbrella
  action while its seat's umbrella is `away`; round end and the Free Practice
  boundary reset both slots to `held`. Training snapshots serialize/parse the
  optional `umbrella` field (legacy files default to both held) and keep
  prop/slot state through a mid-bloom restore. The same slot and prop pair are
  ready for the follow-up umbrella actions (#1140/#1141/#1143).
- **Named `grandma` CPU**: `grandma-brain.ts` declares `grandmaUmbrellaPop` on
  its policy path and chooses it before the ordinary palm mix when a grounded,
  unguarded, standing challenger is observed advancing (`walk` + velocity toward
  Grandma) inside the short canopy band `GRANDMA_UMBRELLA_MIN_GAP = 150` … 
  `GRANDMA_UMBRELLA_MAX_GAP = 440`, inside measured reach 464.615, with the
  shared special reuse window open and the umbrella held. It shares
  `specialPause`/`attackPause` with Ticket and Queue (`specialYield` 2.4 s on
  Warmup, 1.6 s on Street). A deliberately held guard, a stationary challenger,
  out-of-band distance, missing grant and an `away` umbrella start no canopy pop
  and keep legal normal/special alternatives. Fixed-step tests cover both seats,
  both difficulty profiles, band edges (149.99 / 150.01 / 439.99 / 441), a
  blocked pulse answered by a normal move inside the committed fold-away
  recovery, the real Queue Story setup at `mfc-queue` and the real replay file.
  Browser tests drive the production CPU through both live public routes: Story
  `queue` at `mfc-queue` on Warmup and Street, and active Free Practice with the
  named CPU dummy.

## Visual evidence

All full-viewport captures were taken from the built preview with the game
camera (`#arena` `data-camera="on"`) unless noted; exact head SHA and check
results are recorded in the PR body.

| File | Viewport | Locale | Host / state | Observed result |
| --- | --- | --- | --- | --- |
| `comparison-pinned-vs-game-camera.png` | 1640×1801 composite | ru | Pinned `audit/umbrella-pop.jpg` at `0fd8cedb` above four runtime game-camera panels | Closed/open forms, held grip, #1134 silhouette scale and floor line match the pinned sheet and Boxer matchup |
| `handle-position-before-after-bloom.png` | 880×378 composite | ru | Identical runtime crop rectangle before bloom (`closed@1`) and after (`open@-90`) | Same hand/arm pose and fixed hook socket; canopy expands from the same handle |
| `umbrella-pop-startup-closed-1366x768-ru.png` | 1366×768 | ru | DEV stand (non-training), P1 Grandma keyboard, windup cel 0 | HUD «РАСКРЫТЬ ЗОНТ», closed umbrella held diagonally ahead at chest height |
| `umbrella-pop-handle-prebloom-closed-1366x768-ru.png` | 1366×768 | ru | Same host, windup cel 1 | Closed umbrella presented horizontally directly ahead before the bloom |
| `umbrella-pop-bloom-1366x768-ru.png` | 1366×768 | ru | Same host, 40 ms bloom cel `open@-90:0.55` | Compressed open canopy opening sideways in front of Grandma |
| `umbrella-pop-contact-active-1366x768-ru.png` | 1366×768 | ru | Same host, active cel `open@-90:1` | Open canopy meets Boxer frontally, `-15`, heavy reaction, no knockdown |
| `umbrella-pop-fold-recovery-1366x768-ru.png` | 1366×768 | ru | Same host, recovery cel `closed@37` | Canopy folds back to the closed umbrella along the same hand |
| `umbrella-pop-aftermath-1366x768-ru.png` | 1366×768 | ru | Same host, clip complete | Prop cleared, control returned, Boxer HP exactly `-15`, stance restored |
| `umbrella-pop-pad-contact-1366x768-ru.png` | 1366×768 | ru | DEV stand, API-emulated standard pad, D-pad right → left + Light (button 0) | Same umbrella pop and clean `-15` canopy contact |
| `umbrella-pop-versus-p2-facing-left-startup-1366x768-ru.png` | 1366×768 | ru | Public `game.html` Versus two-human, Boxer P1 vs Grandma P2 facing left | Human P2 keyboard chord starts the closed-prop startup mirrored |
| `umbrella-pop-versus-p2-facing-left-contact-1366x768-ru.png` | 1366×768 | ru | Same Versus match, active cel | Mirrored facing-left canopy lands clean `-15` and visible push on P1 Boxer |
| `umbrella-pop-versus-p2-guard-block-1366x768-ru.png` | 1366×768 | ru | Same Versus match, P1 Boxer holding standing guard | `БЛОК` guard arc, 0 HP damage, guard meter drops, push smaller than the clean hit |
| `umbrella-pop-versus-interrupted-1366x768-ru.png` | 1366×768 | ru | Same Versus match, P1 quick jab interrupts P2 windup | Action and prop cleared, slot stays `held`, no canopy damage; fresh chord works afterwards |
| `umbrella-pop-viewer-hit-side-1-1366x768-ru.png` | 1366×768 | ru | Animation Viewer `grandmaUmbrellaPop`, `hit`, `side=1`, contact scrub | `grandmaUmbrellaPop-1` active cel drawn, target HP `maxHp − 15` |
| `umbrella-pop-viewer-hit-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer `hit`, `side=-1` | Mirrored clip hits for `−15` |
| `umbrella-pop-viewer-whiff-side-1-1366x768-ru.png` | 1366×768 | ru | Viewer `whiff`, `side=1` | Contact cel drawn with target HP unchanged |
| `umbrella-pop-viewer-whiff-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer `whiff`, `side=-1` | Mirrored whiff misses cleanly; `block` outcome also asserted with 0 HP change in the same test (no separate image) |
| `umbrella-pop-guide-entry-1366x768-ru.png` | 1366×768 | ru | Pause guide, punches tab | One «Раскрыть зонт» row with `J` and `→ › ← + J`, alongside preserved Ticket and Queue rows |
| `umbrella-pop-contact-320x568-game-camera-ru.png` | 320×568 | ru | DEV stand, game camera, active contact, resized open touch screen | Arena and contact framed; touch controls below arena, no body overlap |
| `umbrella-pop-contact-390x844-game-camera-ru.png` | 390×844 | ru | Same open screen, initial portrait | Framed contact at game camera |
| `umbrella-pop-contact-844x390-game-camera-ru.png` | 844×390 | ru | Same open screen, rotation to landscape | Arena left, touch controls side panel; no body overlap |
| `umbrella-pop-contact-768x1024-game-camera-ru.png` | 768×1024 | ru | Same open screen, tablet portrait | Framed contact at game camera |
| `umbrella-pop-contact-1366x768-game-camera-ru.png` | 1366×768 | ru | Same open screen, desktop | Framed contact at game camera |
| `umbrella-pop-contact-1920x1080-game-camera-ru.png` | 1920×1080 | ru | Same open screen, full desktop | Framed contact at game camera |
| `umbrella-pop-contact-683x384-200pct-zoom-game-camera-ru.png` | 683×384 | ru | DEV stand, 200% browser-zoom equivalent of 1366×768 | Arena, active canopy and side controls remain readable and reachable |
| `umbrella-pop-contact-game-camera-1366x768-en.png` | 1366×768 | en | DEV stand, active contact, English HUD | HUD callout «UMBRELLA POP», `−15` contact framed |
| `umbrella-pop-touch-active-360x800-game-camera-ru.png` | 360×800 CSS | ru | Mobile project, real CDP touch fingers Forward → Back → УДАР, active contact | Touch targets ≥44 px, active canopy lands `−15` |
| `umbrella-pop-touch-390x844-game-camera-ru.png` | 390×844 CSS | ru | Same open touch screen resized to 390×844, second touch chord | Rotation keeps the framed game camera and the second chord lands `−15` |
| `umbrella-pop-story-queue-cpu-warmup-tell-1366x768-ru.png` | 1366×768 | ru | Real Story `queue` chapter, arena `mfc-queue`, Warmup, named CPU | Reached-closed umbrella tell of the CPU Umbrella Pop in the live Story fight |
| `umbrella-pop-story-queue-cpu-warmup-block-1366x768-ru.png` | 1366×768 | ru | Same Warmup Story run, open canopy contact | Live keyboard guard blocks the CPU pulse with guard arc and 0 HP loss |
| `umbrella-pop-story-queue-cpu-warmup-answer-1366x768-ru.png` | 1366×768 | ru | Same Warmup Story run, fold-away recovery | Live player lands an ordinary rear kick inside the committed recovery (`−21`) |
| `umbrella-pop-story-queue-cpu-street-tell-1366x768-ru.png` | 1366×768 | ru | Same real Story `queue` chapter, Street, named CPU | Same readable closed-umbrella tell on Street |
| `umbrella-pop-story-queue-cpu-street-block-1366x768-ru.png` | 1366×768 | ru | Same Street Story run, open canopy contact | Standing guard holds the CPU canopy on Street without HP damage |
| `umbrella-pop-story-queue-cpu-street-answer-1366x768-ru.png` | 1366×768 | ru | Same Street Story run, recovery | Ordinary normal-move answer lands in the fold-away window on Street |
| `umbrella-pop-free-practice-cpu-tell-1366x768-ru.png` | 1366×768 | ru | `practice.html` Free Practice, human Boxer vs active CPU dummy Grandma | Named CPU policy starts Umbrella Pop; closed-umbrella tell visible (camera deliberately off in Free Practice) |
| `umbrella-pop-free-practice-cpu-block-1366x768-ru.png` | 1366×768 | ru | Same Free Practice CPU run, open canopy contact | Human Boxer guard blocks the CPU canopy with 0 HP loss |
| `umbrella-pop-free-practice-cpu-answer-1366x768-ru.png` | 1366×768 | ru | Same Free Practice CPU run, recovery | Boxer normal rear-kick answer lands inside the CPU fold-away recovery |
| `umbrella-pop-free-practice-human-1366x768-ru.png` | 1366×768 | ru | `practice.html` Free Practice, human Grandma trainee vs idle Boxer dummy | Real keyboard chord starts Umbrella Pop and lands `−15` with the approved art |

## Automated coverage

- `scene-lab/tests/grandma-umbrella-pop.test.ts` (11 tests) covers the catalog,
  grants, pinned checksums/ledger/lossless WebP/runtime manifest, fixed-grip
  prop track, interruption prop/slot reset and fresh chord, chord priority on
  both seats/facings, clean/guard/whiff/airborne/crouch and single contact,
  finite heavy-recovery return to normal control, umbrella availability
  gate/round/free-practice reset, named CPU start in both seats/facings and both
  difficulties, policy guards/stationary/out-of-range/missing-grant/band
  boundaries/blocked answer inside recovery, live Queue Story both profiles with
  and without the grant, snapshot round-trip mid-bloom and legacy default,
  real replay file reproduction and Free Practice moment copy round-trip.
- `scene-lab/tests/grandma-umbrella-pop.spec.ts` (8 project-applicable tests:
  7 desktop + 1 mobile, with 8 skipped counterpart-project guards) drives real
  browser keyboard, API-emulated pad and real CDP touch input, public Versus
  two-human P1/P2, Animation Viewer and pause guide, all required viewports,
  rotation, English HUD, the 200% zoom equivalent, live Queue Story CPU on both
  profiles, and active Free Practice CPU dummy plus human trainee.
- `npm run check` from `scene-lab/` passed after merging current `main`:
  typecheck (`tsc --noEmit` + `fighter-handoffs`), ESLint, model tests `3019`
  pass / `0` fail, production build.
- Browser run after merging current `main`:
  `PREVIEW_PORT=4317 DEV_PORT=4318 npx playwright test
  tests/grandma-umbrella-pop.spec.ts tests/bandit-headlong.spec.ts` — 36 tests,
  `18` passed / `18` skipped by existing project guards / `0` failed, including
  the merged Bandit Running Headbutt suite as a shared-file regression check.
- Browser runs used private harness ports `PREVIEW_PORT=4317 DEV_PORT=4318`
  with `MU_BOXER_PAGE_ORIGIN=http://127.0.0.1:4317` and
  `MU_BOXER_DEV_ORIGIN=http://127.0.0.1:4318`, and verified the served checkout
  build; no temporary config is committed.

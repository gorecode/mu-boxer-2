# Grandma · Trolley Ride («Наезд на тележке», #1137) verification

Pinned art: `handoff/fighters/grandma/specials-v2` at commit
`0fd8cedbf271488e547cea79854be5ff28363e0c`. Runtime export and lossless ledger:
`assets/prototypes/gameplay/grandma-trolley-ride-v1/` (`export_runtime.py` →
`runtime-assets.json`). Three lossless `VP8L` character WebPs and one separate
prop WebP live in `scene-lab/public/art/fight/`:

- Character clip `grandmaTrolleyRide`: `grandma-trolley-ride-0.webp`
  (`cart-mount`, pose 0, 483×712, anchor 272,707, scale 0.495),
  `grandma-trolley-ride-1.webp` (`cart-ride`, pose 1, 501×675, anchor 208,670,
  scale 0.455) and `grandma-trolley-ride-2.webp` (reused `idle-a`, pose 2,
  817×1364, anchor 425,1357, scale 0.25). Runtime drawing applies the #1134
  ×1.35 Grandma calibration.
- Shared prop `trolley.webp` (`cart`, 1436×997, floor socket `457,999`, runtime
  scale `0.30796753` = pinned `previewWidth 190 / (0.58 × 1436) × 1.35`), drawn
  as its own `trolley` sprite category, not baked into any character cel.
  `TROLLEY_PROPS` exposes the pinned sockets `floor [457,999]`, `deck [457,783]`,
  `grip [698,33]` and `front [1431,724]` for later trolley actions.
- The unit test verifies the pinned SHA-256 sums, pixel-exact RGBA equality,
  manifest entries, calibrated hurt envelopes and the `trolley` prop's
  independent dimensions. `RULES_IDENTITY_VERSION` is bumped to 156 (combined with Stool Backflip and Umbrella Pop after merging current main).

## Move contract verified

- **Human command and priority**: grounded standing relative **Forward →
  Forward + Lead Kick** through the shared directional-history recognizer
  (`grandmaTrolleyRideChord` in `commands.ts`, `PlayerCommandSource` in
  `player-controller.ts`) on real keyboard, API-emulated standard pad and real
  CDP touch fingers, in both seats and both facings. Held guard, held Down/Up,
  both sides, crouching and airborne states refuse it; Down + Lead Kick keeps
  the crouching nudge; plain Lead Kick keeps `grandmaScuff`; Back → Forward +
  Light still starts Ticket No. 111; Forward → Forward + Heavy still starts The
  Queue Starts Here; Forward → Back + Light still starts Umbrella Pop. All
  existing Grandma grants remain reachable.
- **Timing and prop track**: nine cels from the pinned timeline, excluding only
  the 280 ms lead-in idle: `0.17 s windup cart-mount@mount` (pose 0),
  `0.10 s windup cart-ride@ride` (pose 1), `0.08 + 0.07 + 0.07 + 0.09 s active`
  (pose 1, one low front hit zone each), `0.10 s settle ride@ride` (braking),
  `0.13 s recovery cart-mount@mount` (step-off, pose 0), `0.32 s recovery
  idle-a@free` (parked cart beside returned stance, pose 2). Windup `0.27 s`,
  active `0.31 s`, recovery `0.55 s`. Staged gear offsets are the pinned
  preview-camera offsets scaled by ×1.35: `mount 30.1`, `ride 12.9`,
  `free 57.7` raw world px ahead of the rider root. The prop draws behind the
  fighters, follows the live cel, and clears with the action on completion,
  interruption, guard, whiff, pausing or missing art state.
- **Contact, guard and knockdown**: one blockable low trip, `18` damage,
  `level: 'low'`, `push: 70`, `guardPush: 32`, `hitstun: 0.65`,
  `stop: [0.06, 0.09]`, `reaction: 'down'`, `lift: 0`, no `advance`, no combo
  recipe. Measured low front zone `{left: 120, bottom: 0, right: 236, top: 130}`
  follows the cart front at low-body height and scales with the #1134 ×1.35
  calibration to `{left: 162, bottom: 0, right: 318.6, top: 175.5}`. A clean
  trip enters the ordinary `down` reaction and finite wake-up; a held
  crouching low guard blocks once with 0 HP damage and the smaller guard push;
  a standing high guard does not hold the low trip; an airborne target is
  missed; repeated contact across the active cels scores only once; no
  invulnerability or side swap is granted.
- **Mounted travel and stop conditions**: `slide.distance = 334.5` raw world px
  (×1.35 = `451.575`), spent across active cels `[2, 3, 4, 5]` through
  `worker-motion.ts` while both feet are off the floor (root `y = 0`, drawn on
  the deck). The root does not move during the mount/settle/recovery windup and
  step-off. Contact, low guard block, wall or the shared 140 px body gap stops
  travel early (braking cel then step-off recovery) and stores spent distance in
  `action.slide`; an unobstructed far target receives the full cap and plays the
  parked-cart recovery; never slides through either actor or a wall.
- **Shared owned trolley / busy contract**: `scene-lab/src/fight/trolley.ts`
  owns `TrolleyState` (`{ player, worker } × { availability: 'ready' | 'busy' }`),
  `initialTrolleyState`, `trolleyReady`, `setTrolleyAvailability`,
  `resetTrolleyState`, `isTrolleyAction`, `TROLLEY_PROPS`, `TROLLEY_RIDE_TRACK`
  and the pure renderer view `trolleyPropForFighter`. The shared ability gate
  refuses every trolley action while its seat's trolley is busy; the active
  ride owns the slot, interrupted actions release it, and manual busy slots stay
  busy until their owner releases them so later Trolley Wrap can share the same
  cart. Round end, training reset and Free Practice marks reset both slots to
  ready. Training snapshots serialize/parse the optional `trolley` field
  (legacy files load both slots ready) and preserve busy state through a
  mid-ride restore and Free Practice moment copy.
- **Named `grandma` CPU**: `grandma-brain.ts` declares `grandmaTrolleyRide` on
  its policy path and chooses it before ordinary alternatives for a grounded,
  retreating or exposed target inside the committed approach band
  `GRANDMA_TROLLEY_MIN_GAP = 220` … `reach.trolleyRide = 823.175` (which
  includes the authored slide), with the shared special reuse pause open and
  the trolley slot ready. After merging current main, the narrower Umbrella Pop
  and boxed-in Stool Backflip corridors retain priority; Stool Backflip handles
  a retreating/exposed challenger boxed against the rear wall in its 340..560
  band, while Trolley Ride covers the rest of its approach band (the policy
  cases stage gap 600 outside the Stool corridor; the live Story and Free
  Practice runs drive around gap 760). It stops selecting the ride against a demonstrated
  crouching low guard, keeps legal normal/special alternatives when the move is
  denied or the trolley is busy, shares `specialPause`/`attackPause` with the
  other specials, and leaves a usable recovery answer window on both Warmup and
  Street. Fixed-step tests cover both seats/facings, both profiles,
  `GRANDMA_TROLLEY_MIN_GAP ± 0.02` and `reach.trolleyRide ± 0.02` band
  boundaries, retreating/exposed targets, low guard, blocked answer inside
  step-off recovery, unavailable/busy fallthrough and replay of a real recorded
  round.
- **Art and browser routes**: human input works in DEV stand, public Versus
  both seats and Free Practice; the Animation Viewer and pause guide list the
  move; fixed-step tests cover the named CPU in both seats and difficulty
  profiles, and browser runs cover it in active Free Practice and the live
  Story `queue` chapter at `mfc-queue`. Story browser runs verify the tell,
  low-guard block and ordinary answer during recovery on both difficulty
  profiles, and assert legal CPU alternatives on the live route.

## Visual evidence

All full-viewport captures were taken from the built preview unless noted;
exact head SHA and check results are recorded in the PR body.

| File | Viewport | Locale | Host / state | Observed result |
| --- | --- | --- | --- | --- |
| `comparison-pinned-vs-game-camera.png` | 1500×2319 composite | ru | Pinned `audit/trolley-ride.jpg` at `0fd8cedb` above four DEV game-camera arena panels | Mount, ride, low contact/knockdown and step-off phases match the pinned sheet, ×1.35 Grandma scale and standing Boxer reference |
| `trolley-ride-mount-windup-1366x768-ru.png` | 1366×768 | ru | DEV stand, game camera, keyboard P1 Grandma Forward → Forward + Lead Kick, cel 0 | One-foot `cart-mount` windup, separate tartan trolley staged ahead, HUD «НАЕЗД НА ТЕЛЕЖКЕ», slot `busy` |
| `trolley-ride-active-ride-1366x768-ru.png` | 1366×768 | ru | Same host, active ride cel 1 | Both feet on the deck, `cart@ride` prop travels with the mounted pose, HP unchanged |
| `trolley-ride-contact-1366x768-ru.png` | 1366×768 | ru | Same host, clean low contact | One `-18` trip, Boxer `down`, visible push, single contact |
| `trolley-ride-step-off-recovery-1366x768-ru.png` | 1366×768 | ru | Same host, recovery cel 7 | Distinct one-foot step-off `cart@mount` pose over the same owned cart |
| `trolley-ride-parked-recovery-1366x768-ru.png` | 1366×768 | ru | Same host, recovery cel 8 | Cart parked at `cart@free`, returned `idle-a` stance, recovery tails visible |
| `trolley-ride-aftermath-1366x768-ru.png` | 1366×768 | ru | Same host, action cleared and wake-up finished | Prop cleared, slot `ready`, Boxer neutral, travel within cap |
| `trolley-ride-whiff-1366x768-ru.png` | 1366×768 | ru | Same host, far target beyond band | Full-cap ride whiffs, parked-cart recovery plays, zero damage, slot `ready` |
| `trolley-ride-pad-contact-1366x768-ru.png` | 1366×768 | ru | DEV stand, API-emulated standard pad, D-pad right ×2 + Lead Kick | Same mounted ride and clean `-18` knockdown |
| `trolley-ride-versus-p2-facing-left-startup-1366x768-ru.png` | 1366×768 | ru | Public `game.html` Versus two-human, Boxer P1 vs Grandma P2 facing left | Mirrored P2 mount windup and staged cart |
| `trolley-ride-versus-p2-facing-left-contact-1366x768-ru.png` | 1366×768 | ru | Same Versus match, active contact | Facing-left P2 lands clean `-18` knockdown on P1 with visible push |
| `trolley-ride-versus-p2-low-guard-block-1366x768-ru.png` | 1366×768 | ru | Same Versus match, P1 crouching low guard | Low guard blocks the trip without HP loss and smaller push |
| `trolley-ride-versus-interrupted-1366x768-ru.png` | 1366×768 | ru | Same Versus match, P1 quick jab interrupts P2 mount | Action and prop cleared, slot `ready`, zero trip damage; fresh chord works later |
| `trolley-ride-viewer-hit-side-1-1366x768-ru.png` | 1366×768 | ru | Animation Viewer `grandmaTrolleyRide`, `hit`, `side=1` | Active pose `grandmaTrolleyRide-1`, target HP `maxHp − 18` |
| `trolley-ride-viewer-hit-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer `hit`, `side=-1` | Mirrored clip hits for `-18` |
| `trolley-ride-viewer-whiff-side-1-1366x768-ru.png` | 1366×768 | ru | Viewer `whiff`, `side=1` | Contact cel drawn with target HP unchanged; block outcome also asserted with 0 HP change |
| `trolley-ride-viewer-whiff-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer `whiff`, `side=-1` | Mirrored whiff misses cleanly |
| `trolley-ride-guide-entry-1366x768-ru.png` | 1366×768 | ru | Pause guide, kicks tab | One «Наезд на тележке» row with `N` and `→ ×2`, alongside preserved special rows |
| `trolley-ride-contact-1366x768-game-camera-ru.png` | 1366×768 | ru | Responsive loop, desktop 1366×768 re-shoot | Framed contact at game camera |
| `trolley-ride-contact-1920x1080-game-camera-ru.png` | 1920×1080 | ru | Same open screen, full desktop | Framed contact at game camera |
| `trolley-ride-contact-320x568-game-camera-ru.png` | 320×568 | ru | Same open screen, small phone portrait | Arena, contact and controls remain readable without body overlap |
| `trolley-ride-contact-390x844-game-camera-ru.png` | 390×844 | ru | Same open screen, portrait | Framed contact at game camera |
| `trolley-ride-contact-844x390-game-camera-ru.png` | 844×390 | ru | Same open screen, rotation to landscape | Arena left, controls side panel, no overlap |
| `trolley-ride-contact-768x1024-game-camera-ru.png` | 768×1024 | ru | Same open screen, tablet portrait | Framed contact at game camera |
| `trolley-ride-contact-683x384-200pct-zoom-game-camera-ru.png` | 683×384 | ru | 200% browser-zoom equivalent of 1366×768 | Arena, active ride/contact and controls remain readable and reachable |
| `trolley-ride-contact-game-camera-1366x768-en.png` | 1366×768 | en | DEV stand, active ride, English HUD | HUD callout «TROLLEY RIDE», framed game camera |
| `trolley-ride-touch-active-360x800-game-camera-ru.png` | 360×800 CSS | ru | Mobile project, real CDP touch fingers Forward → Forward + Lead Kick | Touch controls ≥44 px, mounted active ride at game camera |
| `trolley-ride-touch-390x844-game-camera-ru.png` | 390×844 CSS | ru | Same open touch screen rotated to 390×844, second touch chord | Framed low contact knockdown and controls reachable |
| `trolley-ride-story-queue-cpu-warmup-tell-1366x768-ru.png` | 1366×768 | ru | Real Story `queue` chapter, arena `mfc-queue`, Warmup, named CPU | Readable mounted tell in live Story fight |
| `trolley-ride-story-queue-cpu-warmup-block-1366x768-ru.png` | 1366×768 | ru | Same Warmup Story run, live keyboard low guard | Live guard blocks the CPU low trip with 0 HP loss |
| `trolley-ride-story-queue-cpu-warmup-answer-1366x768-ru.png` | 1366×768 | ru | Same Warmup Story run, step-off recovery | Live player lands ordinary rear kick inside recovery |
| `trolley-ride-story-queue-cpu-street-tell-1366x768-ru.png` | 1366×768 | ru | Same real Story `queue` chapter, Street, named CPU | Same readable mounted tell on Street |
| `trolley-ride-story-queue-cpu-street-block-1366x768-ru.png` | 1366×768 | ru | Same Street Story run, live keyboard low guard | Low guard holds the CPU ride on Street without HP damage |
| `trolley-ride-story-queue-cpu-street-answer-1366x768-ru.png` | 1366×768 | ru | Same Street Story run, recovery | Ordinary normal-move answer lands in step-off recovery on Street |
| `trolley-ride-free-practice-cpu-tell-1366x768-ru.png` | 1366×768 | ru | `practice.html` Free Practice, human Boxer vs active CPU dummy Grandma | Named CPU policy starts Trolley Ride; mounted tell visible (Free Practice camera deliberately off) |
| `trolley-ride-free-practice-cpu-block-1366x768-ru.png` | 1366×768 | ru | Same Free Practice CPU run, low guard | Human Boxer low guard blocks the CPU trip with 0 HP loss |
| `trolley-ride-free-practice-cpu-answer-1366x768-ru.png` | 1366×768 | ru | Same Free Practice CPU run, recovery | Boxer normal rear-kick answer lands inside recovery |
| `trolley-ride-free-practice-human-1366x768-ru.png` | 1366×768 | ru | `practice.html` Free Practice, human Grandma trainee vs idle Boxer dummy | Real keyboard chord starts Trolley Ride with pinned art |

## Automated coverage

- `scene-lab/tests/grandma-trolley-ride.test.ts` (11 tests) covers catalog,
  grants and rules identity; pinned checksums/lossless ledger/manifest/prop
  registration; nine-cel prop track, interruption clearing and fresh chord;
  both seats/facings chord, refusals and preserved priorities; clean low trip,
  low/high guard, single hit, knockdown/wake-up and no invulnerability/side
  swap; travel cap, walls, shared body gap and no slide-through; slot busy gate,
  manual busy persistence and round/training resets; mid-ride snapshot +
  Free Practice copy round-trip and real replay reproduction; named CPU
  selection in both seats/profiles, band boundaries, low-guard refusal,
  unavailable/busy alternatives and recovery answer on both profiles.
- `scene-lab/tests/grandma-trolley-ride.spec.ts` (9 tests: 8 desktop + 1 mobile,
  with 9 skipped counterpart-project guards) drives real browser keyboard,
  API-emulated pad and real CDP touch input, public Versus two-human P1/P2,
  Animation Viewer and pause guide, all required viewports, rotation, English
  HUD, the 200% zoom equivalent, live Queue Story CPU on both difficulty
  profiles, and active Free Practice CPU dummy plus human trainee. On both
  Warmup and Street the live Story run also asserts that the CPU used ordinary
  legal alternatives outside the Trolley Ride selection.
- `cd scene-lab && npm run check` passed on the merged main revision: typecheck
  (`tsc --noEmit` + `fighter-handoffs`), ESLint, `npm test` (3051 tests,
  3051 passed, 0 failed) and production build.
- Browser run after final edits:
  `PREVIEW_PORT=4317 DEV_PORT=4318 MU_BOXER_PAGE_ORIGIN=http://127.0.0.1:4317 MU_BOXER_DEV_ORIGIN=http://127.0.0.1:4318 npx playwright test tests/grandma-trolley-ride.spec.ts`
  — 18 tests reported across desktop/mobile projects, 9 passed, 9 skipped by
  the existing project guards, 0 failed.
- Browser runs used private harness ports `4317/4318` and verified the served
  checkout build; no temporary config is committed.
- After merging current main, the full Trolley Ride and Umbrella Pop browser
  suites passed (17 passed / 17 project-guard skips), and the combined Stool
  Backflip + Trolley Ride policy regression runs passed: the three affected
  Stool Backflip live CPU tests (`live Story queue chapter`, `Versus CPU named`,
  `Free Practice routes human chord`) plus Trolley Ride Story/Free Practice and
  mobile touch (8 passed / 6 project-guard skips). The replay refused-replacement
  regression passed on both projects after waiting for arena art readiness.

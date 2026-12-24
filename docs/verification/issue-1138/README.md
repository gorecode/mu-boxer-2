# Grandma · Trolley Wrap («Тележка кругом», #1138) verification

Pinned art: `handoff/fighters/grandma/specials-v2` at commit
`0fd8cedbf271488e547cea79854be5ff28363e0c` (unchanged in the branch).
Runtime export and lossless ledger:
`assets/prototypes/gameplay/grandma-trolley-wrap-v1/` (`export_runtime.py` →
`runtime-assets.json`). Three lossless `VP8L` character WebPs and the shared
owned tartan cart prop live in `scene-lab/public/art/fight/`:

- Character clip `grandmaTrolleyWrap`, pose/frame `0..2`:
  - `grandma-trolley-wrap-0.webp` (`cart-mount`, pose 0, 483×712,
    anchor `272,707`, scale `0.495`, exact reuse of Trolley Ride's pose 0
    registration);
  - `grandma-trolley-wrap-1.webp` (`cart-release`, pose 1, 736×671,
    anchor `406,666`, scale `0.48`, serves both the release cel and the
    short catch-stop beat as `cart-catch`);
  - `grandma-trolley-wrap-2.webp` (`umb-throw-catch`, pose 2, 543×664,
    anchor `228,659`, scale `0.485`, catch-ready gesture).
- Shared prop `trolley.webp` (`cart`, 1436×997, floor socket `457,999`,
  runtime scale `0.30796753`), the **same** `trolley` sprite category owned by
  Trolley Ride (#1137); no duplicate prop or baked-in character cel. The prop
  sockets `floor`, `deck`, `grip`, `front` and the calibrated `TROLLEY_PROPS`
  contract are shared unchanged. Runtime drawing applies the #1134 ×1.35
  Grandma calibration (`calibrateGrandmaFrame` and `scaleBoxes`); Boxer stays
  at the standing baseline.
- The unit test verifies the pinned SHA-256 sums, pixel-exact RGBA equality,
  manifest entries, calibrated hurt envelopes, ledger timing/geometry and
  shared prop hashes. `RULES_IDENTITY_VERSION` is bumped to 157 because the
  catalog, grant, chord, route and policy mechanics changed.

## Move contract verified

- **Human command and priority**: grounded standing relative **Back →
  Forward + Heavy** through the shared directional-history recognizer
  (`grandmaTrolleyWrapChord` in `commands.ts`, Grandma Heavy branch in
  `player-controller.ts`) on real keyboard in DEV stand, public Versus both
  seats/bearings and Free Practice, API-emulated standard pad (D-pad left →
  right + Heavy) and real CDP touch fingers. Held guard, Down, Up, both sides,
  crouch, airborne and a missing grant refuse the chord; Down + Heavy keeps
  `grandmaLowRise`; plain Heavy keeps `grandmaDoublePalm`; Back → Forward +
  Light keeps Ticket No. 111; Forward → Forward + Heavy keeps The Queue Starts
  Here; Forward → Back + Light keeps Umbrella Pop; Forward → Back + Heavy keeps
  Stool Backflip; Forward → Forward + Lead Kick keeps Trolley Ride; plain
  Lead Kick keeps the scuff. All existing Grandma grants remain reachable.
- **Push timeline and pinned art**: three cels from the pinned timeline,
  `windup 0.16s/pose 0`, `active 0.09s/pose 1`, `recovery 0.07s/pose 1`, total
  `0.32s`; the absolute release boundary is `0.25s` and is validated against
  the cel boundary. The push advances `48.276` calibrated world px during
  release/recovery (`advance [0, 48.276, 48.276]`) and deals `0` melee damage
  (empty hit zones; the independent trolley owns all contact).
- **Independent grounded trolley route** (`combatData.projectile.trolleyWrap`,
  `Projectiles.stepTrolleyWraps`): at the release boundary the shared cart
  spawns `81.466` ahead of the owner at its floor socket. Outbound speed
  `3497.347` px/s carries it along its committed bearing past the target;
  the whole cart exits beyond the far screen edge (`route.x ± cartBehind`, with
  `cartBehind 140.741` and full footprint `cartAhead 301.5`). It waits
  off-screen for `transitDelay 0.22s`, re-enters from the opposite edge at
  `x = -cartAhead` or `width + cartAhead` on the same bearing, returns at
  `2775.199` px/s to the catch socket near the owner's **current** position
  and facing, then holds the pinned catch beats (`catchPrep 0.1s` pose 2,
  `catchStop 0.14s` pose 1) before clearing and releasing the shared slot.
  A finite `ttl 4s` safely cleans an impossible straggler and emits the
  `ttl` expire event.
- **Contact, guard and knockdown**: only the outbound leg gathers contact,
  once per use, through the shared low zone (`hitNear 144.585`,
  `hitFar 301.185`, `hitTop 175.5`): `18` damage, `level: 'low'`, `push 70`,
  `hitstun 0.65`, `stop [0.06, 0.09]`, `reaction: 'down'` with ordinary finite
  wake-up. A held crouching low guard (`blocking && crouch`) blocks with `0` HP
  damage, `reaction: 'guard'`, guard cost `18+13` and the smaller `guardPush
  32`; a standing high guard does not hold the low trip; an airborne target is
  missed. Hit, block or miss never cuts the route short; the return is
  harmless (no contact gathering on `return`/`catch`).
- **Owner motion, facing, knockdown, corners**: catch uses the owner's current
  `x + facing * parkAhead`; facing reversal suppresses only the catch gesture
  (the route still completes); an owner downed at catch stays in the ordinary
  knockdown/wake-up path; both arena corners keep the catch on-screen and
  finish cleanly. Direct unit scenarios cover both seats/facings, both
  bearings, owner movement/facing change, knockdown at catch, corners and TTL.
- **Shared busy slot**: `scene-lab/src/fight/trolley.ts` owns both seats'
  `availability: 'ready' | 'busy'`, `wraps`, `trolleyReady`,
  `setTrolleyAvailability`, `resetTrolleyState`, `trolleyWrapCatchPose` and the
  prop views. The push owns the same slot as Trolley Ride; an independent
  route keeps the slot busy after push recovery, and the shared ability gate
  refuses **both** Trolley Wrap and Trolley Ride until the cart catches or
  expires. Interruption before release cancels the push, spawns no route and
  returns the slot ready; manual busy state persists until released. Round
  end, training/practice staging and Free Practice boundaries reset the shared
  state.
- **Continuation, moments and replay**: snapshot codec round-trips
  `trolley.wraps` and `trolley.slots` with ownership, phase, time/age, x,
  contacted and busy invariants; legacy snapshots without the field load both
  slots ready and no routes. Fixed-step tests cover restore during off-screen
  transit with exact subsequent continuation through return/catch, Free
  Practice `copyTraining` / moment round-trip and a real serialized
  `FightReplay` (`serializeFightReplay` → `parseFightReplay` →
  `checkFightReplay`) of a live Trolley Wrap exchange. The browser test also
  exports a real training moment JSON while frozen in `transit`, reloads the
  page, imports it through the real file chooser and resumes to the same
  return/catch and slot release.

## Named production `grandma` CPU

- Policy path declares `grandmaTrolleyWrap`; candidate added to the standing
  special pool at `!targetCrouching && !advancing && targetStanding` inside the
  inclusive grounded band `GRANDMA_TROLLEY_WRAP_MIN_GAP = 460` …
  `GRANDMA_TROLLEY_WRAP_MAX_GAP = 700`, with `specialReady`, `canStart`,
  `complete('grandmaTrolleyWrap')` and `trolleyReady(state, seat)`. Weight
  `4 * penalty` competes by seed with existing standing specials (Ticket weight
  `3`); the shared reuse pause and pacing are preserved. It does not select
  Wrap while the shared cart slot is busy (including a returning route), does
  not repeat because a returning cart is near the opponent, and falls through
  to legal normal/special alternatives when the grant is missing or the slot is
  busy.
- Fixed-step unit tests cover both seats, both facings/onLeft layouts, both
  difficulties (`warmup`, `street`), inclusive band boundaries
  `460 ± 0.02` / `700 ± 0.02`, advancing-target exclusion, busy-slot refusal
  with legal alternatives, missing-grant fallthrough, no second Wrap while the
  route is busy/returning, response window `>= specialYield - 0.12s`, and an
  active Free Practice CPU dummy (`prepareFreePractice`, `FreePracticeTrainer`)
  that starts Wrap, blocks nothing itself (player low guard blocks), survives
  the free-practice boundary through catch and releases the slot.
- Live browser verification: the production CPU starts Trolley Wrap under a
  live keyboard player in the real Story `queue` chapter at `mfc-queue` on both
  `warmup` and `street`, and in public Versus CPU. The driver keeps an
  unguarded standstill in the Wrap band, records the push windup tell, holds
  the real crouching low guard through the outbound contact, starts a legal
  normal move during the post-cast recovery window and observes legal Ticket
  alternatives before Wrap. Tests assert tell `>= 200ms` (release at 250ms) and
  post-cast idle `>= specialYield − 0.16s` (`2.24s` Warmup / `1.44s` Street),
  and record no Wrap restart while the shared route is busy. The browser Free
  Practice test covers the human trainee chord with pinned art; the active
  Free Practice CPU dummy route is covered by the fixed-step Free Practice
  model test above because the practice marks stage the pair at gap 230,
  outside Wrap's 460..700 band.

## Visual evidence

All captures are full-viewport screenshots from the built preview
(`MU_BOXER_PAGE_ORIGIN` / private harness ports `4317/4318`, verified checkout
servers). Arena camera is `data-camera="on"` unless stated; Free Practice uses
its fixed training camera by design. Exact final head SHA and check results are
recorded in the PR body.

Comparison plates:

- `comparison-pinned-vs-game-camera.png` — pinned `audit/trolley-wrap-arena.jpg`
  at `0fd8cedb` above six DEV/Versus game-camera beats (push startup, release,
  low trip, same-bearing return, catch-ready, mirrored P2 low-guard block).
- `comparison-scale-vs-boxer-1134.png` — P1 facing +1, P2 facing -1 in public
  Versus, catch-ready beside Boxer and live Story CPU windup at unchanged ×1.35
  Grandma calibration and shared trolley prop scale.

| File (under `docs/verification/issue-1138/`) | Viewport | Locale | Host / state | Observed result |
| --- | --- | --- | --- | --- |
| `wrap-push-windup-1366x768-ru.png` | 1366×768 | ru | DEV stand, P1 Grandma keyboard Back → Forward + Heavy | `cart-mount` push windup, shared tartan cart staged ahead, HUD «ТЕЛЕЖКА КРУГОМ», slot `busy` |
| `wrap-outbound-push-1366x768-ru.png` | 1366×768 | ru | Same host, release boundary | Cart leaves the push on its rightward bearing, HP unchanged during push |
| `wrap-contact-knockdown-1366x768-ru.png` | 1366×768 | ru | Same host, outbound low contact | One −18 trip, Boxer `down`, push visible, route still outbound |
| `wrap-return-reentry-1366x768-ru.png` | 1366×768 | ru | Same host, return leg | Cart re-enters from the opposite left edge on the same rightward bearing; one down already accounted |
| `wrap-catch-ready-1366x768-ru.png` | 1366×768 | ru | Same host, catch phase | Pinned catch-ready drawing near owner, route about to clear |
| `wrap-aftermath-slot-ready-1366x768-ru.png` | 1366×768 | ru | Same host after catch/wake-up | Cart cleared, shared slot `ready`, Boxer neutral |
| `wrap-busy-release-fresh-chord-1366x768-ru.png` | 1366×768 | ru | DEV stand priorities test | Busy slot refuses both trolley moves while route active; fresh chord works after return |
| `wrap-pad-contact-1366x768-ru.png` | 1366×768 | ru | DEV stand, API-emulated standard pad | D-pad Back → Forward + Heavy lands the same −18 trip |
| `wrap-versus-p2-facing-left-startup-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, Boxer P1 vs Grandma P2 facing −1 | Mirrored P2 push startup with pinned cart |
| `wrap-versus-p2-facing-left-contact-1366x768-ru.png` | 1366×768 | ru | Same Versus match, outbound contact | Facing-left P2 lands clean −18 knockdown on P1 |
| `wrap-versus-catch-moving-owner-1366x768-ru.png` | 1366×768 | ru | Same Versus match, owner walks during route | Catch follows the moving owner's front socket |
| `wrap-versus-p2-low-guard-block-1366x768-ru.png` | 1366×768 | ru | Same Versus match, P1 crouching low guard | Low guard holds the low cart: 0 HP loss, smaller guard push, route continues |
| `wrap-versus-interrupted-prelaunch-1366x768-ru.png` | 1366×768 | ru | Same Versus match, quick jab interrupts push windup | Action and staged cart cleared, no route spawned, slot `ready`, no damage |
| `wrap-guide-row-1366x768-ru.png` | 1366×768 | ru | Pause guide, punches tab | One «Тележка кругом» row with `← → + K`; use/limit text visible |
| `wrap-viewer-{windup,route}-{hit,block,whiff}-side-{1,-1}-1366x768-ru.png` | 1366×768 | ru | Animation Viewer `grandmaTrolleyWrap`, both sides | Windup `grandmaTrolleyWrap-0`, active route frame with cart; end HP `maxHp − 18` for hit, `maxHp` for low-guard block and whiff |
| `wrap-contact-{320x568,390x844,844x390,768x1024,1366x768,1920x1080}-game-camera-ru.png` | listed sizes | ru | Responsive loop on one open fight/resized screen | Contact framed with readable HUD and controls at every required viewport |
| `wrap-contact-game-camera-1366x768-en.png` | 1366×768 | en | DEV stand, English HUD | HUD callout «TROLLEY WRAP», framed contact |
| `wrap-contact-683x384-200pct-zoom-game-camera-ru.png` | 683×384 | ru | 200% browser-zoom equivalent | Cart, knockdown and controls remain readable/reachable |
| `wrap-touch-active-360x800-game-camera-ru.png` | 360×800 CSS (945×2100 px) | ru | Mobile project, real CDP touch fingers Back → Forward + Heavy | Touch targets ≥44 CSS px, same −18 trip at game camera |
| `wrap-touch-390x844-game-camera-ru.png` | 390×844 CSS (1024×2216 px) | ru | Same open touch fight after resize/rotation | Fresh touch chord lands the low trip again |
| `wrap-story-queue-cpu-{warmup,street}-{windup,outbound,block,after}-1366x768-ru.png` | 1366×768 | ru | Real Story `queue` chapter at `mfc-queue`, named CPU | Readable push tell, outbound cart, live low-guard block, recovery interior and legal follow-up on both difficulties |
| `wrap-versus-cpu-{windup,outbound,block,after}-1366x768-ru.png` | 1366×768 | ru | Public Versus CPU named Grandma at game camera | Same named policy, tell, low-guard block, usable recovery window and legal alternative |
| `wrap-free-practice-human-1366x768-ru.png` | 1366×768 | ru | `practice.html` Free Practice, human Grandma vs idle Boxer | Real chord pushes the pinned cart and lands one −18 trip (training camera off by design) |
| `wrap-training-moment-transit-frozen-1280x1500-ru.png` | 1280×1500 | ru | DEV training panel, exported moment frozen in transit | Training panel shows frozen off-screen transit state and saved moment status |
| `wrap-training-moment-restored-catch-1280x1500-ru.png` | 1280×1500 | ru | Fresh page after importing the same moment file | Route continues from transit to return/catch and releases the shared slot |

## Automated coverage

- `scene-lab/tests/grandma-trolley-wrap.test.ts` (9 tests) covers catalog,
  grants, rules identity 157, pinned checksums/lossless ledger/manifest/shared
  trolley prop; human chord both seats/facings, refusals and all preserved
  priorities; independent outbound/transit/return/catch lifecycle with exit and
  re-entry geometry, same bearing, transit delay, catch beats, control return
  after push recovery; clean low trip/knockdown/wake-up, low guard block, high
  guard failure, single outbound contact, hit/guard/miss entering return and
  harmless return; owner motion/facing change/knockdown at catch, corners and
  TTL; shared busy slot disabling both moves, interruption-before-release,
  snapshot/Free Practice/replay continuation; named CPU policy both seats,
  difficulties, band boundaries, advancing exclusion, busy/no-grant
  alternatives, response window and no restart while route busy; active Free
  Practice CPU dummy; pause guide/viewer catalog/HUD labels.
  Existing unit pins across other fighter suites were updated for
  `RULES_IDENTITY_VERSION = 157`; two older Grandma chord tests
  (`grandma-double-palm.test.ts`, `grandma-stool-backflip.test.ts`) now isolate
  or intentionally cover the new Back → Forward + Heavy chord, and
  `grandma-trolley-ride.test.ts` snapshots include `trolley.wraps`.
- `scene-lab/tests/grandma-trolley-wrap.spec.ts` (11 tests: 10 desktop +
  1 mobile; 11 project-guard skips) drives real keyboard, API-emulated pad and
  CDP touch, both bearings/seats, public Versus two-human, Animation Viewer and
  pause guide, all required viewports + rotation + English HUD + 200% zoom,
  live Story `queue` CPU on Warmup and Street, public Versus CPU, Free Practice
  human route and a real training-moment export/import during off-screen
  transit.
- `cd scene-lab && npm run check` passed after final edits: typecheck
  (`tsc --noEmit` + `fighter-handoffs`), ESLint, `npm test` (**3060 tests,
  3060 passed, 0 failed**) and production `vite build`.
- Browser runs after final edits used private harness ports and explicit
  origins (`PREVIEW_PORT=4317 DEV_PORT=4318 MU_BOXER_PAGE_ORIGIN=http://127.0.0.1:4317 MU_BOXER_DEV_ORIGIN=http://127.0.0.1:4318`;
  second concurrent suite used `4327/4328`), verifying the served checkout
  build; no temporary config is committed:
  - New `tests/grandma-trolley-wrap.spec.ts`: **11 passed, 11 skipped, 0
    failed**.
  - Regression `tests/grandma-trolley-ride.spec.ts` (#1137): **9 passed, 9
    skipped**.
  - Regression `tests/grandma-umbrella-pop.spec.ts` (#1139): **8 passed, 8
    skipped**.
  - Regression `tests/grandma-stool-backflip.spec.ts` (#1142): **10 passed, 10
    skipped**.
  - Regression `tests/grandma-queue.spec.ts`, `tests/grandma-ticket.spec.ts`,
    `tests/guide-preview.spec.ts`, `tests/story-guide-fighter.spec.ts`:
    **22 passed, 16 skipped**.

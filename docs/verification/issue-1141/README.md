# Grandma · Umbrella Boomerang («Зонт-бумеранг», #1141) verification

Pinned art: `handoff/fighters/grandma/specials-v2` at commit
`0fd8cedbf271488e547cea79854be5ff28363e0c`. Runtime export and lossless
ledger: `assets/prototypes/gameplay/grandma-umbrella-boomerang-v1/`
(`export_runtime.py` → `runtime-assets.json`). Four lossless `VP8L` WebP
files live in `scene-lab/public/art/fight/` and stay separate from the shared
umbrella prop image:

- Character clip `grandmaUmbrellaBoomerang`: `grandma-umbrella-boomerang-0.webp`
  (`umb-throw-load`, pose 0, 562×706, anchor 259,701, scale 0.485),
  `grandma-umbrella-boomerang-1.webp` (`umb-throw-send`, pose 1, 647×692,
  anchor 283,687, scale 0.478),
  `grandma-umbrella-boomerang-2.webp` (`umb-throw-catch`, pose 2, 543×664,
  anchor 228,659, scale 0.485; reuses `grandmaTrolleyWrap[2]` registration) and
  `grandma-umbrella-boomerang-3.webp` (`umb-press`, pose 3, 588×705,
  anchor 282,700, scale 0.466; reuses `grandmaUmbrellaPop[1]` registration).
  Runtime drawing applies the #1134 ×1.35 Grandma fighting-scale calibration.
- Shared closed prop from #1139 stays the owned separate image
  `umbrella-closed.webp` (745×141, grip 75,36). The throw and catch sockets are
  computed from the authored hand grips and the shared closed prop centre at
  rotations 16° and 12°, so the released prop leaves and returns to the hand
  without a jump. `UMBRELLA_BOOMERANG_TRACK` pins the windup cel `closed@158:1`,
  the send cel `closed@16:1` and the follow-through cel with no hand prop (the
  independent route owns it); the shared umbrella availability slot holds the
  same owner and refuses all three other umbrella actions (Pop, Flight, Poke)
  and Boomerang itself while the umbrella is away.

The model suite exact-checks pinned SHA-256 sums, lossless RGBA equality,
manifest entries, #1134 calibrated hurt envelopes, both arc height curves,
catch poses and the shared availability contract. `RULES_IDENTITY_VERSION` is
bumped to 164, combining the merged #1128 Bandit Tumble line with this special.

## Move contract verified

- **Human command**: grounded standing relative **Back → Forward + Rear Kick**
  through the shared directional-history recognizer
  (`grandmaUmbrellaBoomerangChord` in `commands.ts` and `PlayerCommandSource`)
  on keyboard, API-emulated standard pad and real CDP touch fingers, in both
  seats and both facings. One sequence consumes its taps and starts one
  throw; forward may still be held or released at the press. Held guard,
  crouch, Down/Up, both sides, stale history, missing grants and an away
  umbrella refuse it. Plain Rear Kick keeps the Clear the Way boot, Poke
  (`Back → Forward + Lead Kick`), Pop (`Forward → Back + Light`), Flight
  (`Forward → Back + Rear Kick`), Trolley Wrap, Stool Backflip, Low Tumble,
  Ticket No. 111, Queue and the remaining routes keep their priorities.
- **Clip, release and flight**: three cels — `0.16 s` windup `umb-throw-load`
  (prop `closed@158:1`), `0.06 s` active `umb-throw-send` (`closed@16:1`) and
  `0.06 s` recovery `umb-throw-send` — with the shared 0.22 s release boundary
  spawning the route and marking the slot away; the root action ends at 0.28 s
  so Granny has control back while the umbrella is still flying. Root advance
  raw `[0, 29.31, 29.31]` (×1.35 calibrated). The route is a single entity with
  one id across outbound, inbound and catch. The shallow outbound arc bows
  below its chord and turns at the clamped arena reach (`turnHeight 489.352`);
  the reverse starts on a visibly higher return lane (`returnLaneHeight
  551.359`, `returnMidHeight 514.49`, `returnApproachHeight 429.021`) through
  `inboundTime 0.33` before homing to the owner's current catch socket
  (`catchAhead 290.245`, `catchHeight 302.933`). While inbound the catch pose
  follows the owner's current facing and position (walking and turning tested);
  `catchPrep 0.06` + `catchStop 0.1` hold the pinned catch gesture, then the
  route clears and restores the shared slot to held. Cleanup is finite at
  arena edge clamps, `ttl 2.5`, KO and Retry; interrupting before release spawns
  no route and leaves the slot held.
- **Contacts and outcomes**: outbound and inbound each offer at most one
  blockable mid contact from their swept path (`radius 55`); the sweep is
  tagged with its leg and `outboundContacted` / `inboundContacted` prevent any
  extra hit when reversing. Clean contact deals 12 HP with light ordinary
  reaction (`hitstun 0.42`, `stop [0.05, 0.075]`, `push 50`) and the route
  keeps flying; standing guard blocks either leg with zero HP damage, guard
  push 24 and the shared guard meter cost, and both legs can be blocked in one
  throw. Shared sequence hand-back suppresses contacts during protected
  recovery, and terminal knockdown/wake-up paths stay standard.
- **Named `grandma` CPU**: `grandma-brain.ts` adds `grandmaUmbrellaBoomerang`
  to `GRANDMA_ATTACKS`, `GRANDMA_POLICY_PATHS`, the shared special pause and the
  umbrella gate. It competes by seed in the existing standing specials pool in
  the outward opening band `GRANDMA_BOOMERANG_MIN_GAP = 760` …
  `GRANDMA_BOOMERANG_MAX_GAP = 920` (weight 4 beside Ticket's weight 3),
  above the 740 px default round-opening gap so the deterministic Ticket
  opening and the Trolley Wrap corridor stay intact, without assuming the
  return hit. Seed 1 picks Boomerang at gap 800 and Trolley Wrap at 600; seed 0
  picks Ticket at 800; out-of-band gaps never pick it. Denied grants and an
  away umbrella fall through to legal alternatives. Runs cover both seats,
  both difficulties, active Free Practice CPU dummy and the live Queue Story
  chapter; browser tests cover the live Story `mfc-queue` CPU on Warmup and
  Street and public Versus CPU. Both Story difficulty runs observe a readable
  windup tell before release, a live guard holding both legs with HP unchanged,
  a live Rear Kick answer inside the shared special recovery interval
  (`specialYield` 2.4 s Warmup / 1.6 s Street) and a legal CPU alternative
  after the pause, with no second throw while the umbrella is away. The browser
  test pins the production host's per-round `Math.random` seed to `0.2`; after
  the deterministic 740 px opening Ticket and a live airborne spacing move to
  roughly 800 px (the CPU plants on an airborne target), the next standing
  draw selects Boomerang while the policy runs unmodified against real live
  keyboard input.
- **Snapshots, replay and Free Practice**: model tests serialize and restore a
  mid-inbound training snapshot, continue it in Free Practice and replay the
  real chord; forged/legacy boomerang state is rejected or defaults empty. A
  real downloaded training moment exported while inbound (route phase
  `inbound`, slot `away`) imports on a fresh page into the same inbound state
  and continues through catch to restore the slot to `held`.
- **Viewer, guide and HUD**: pause guide lists «Зонт-бумеранг» /
  `← › → + M` (English `UMBRELLA BOOMERANG`), selecting it shows the full
  use/limit copy; the Animation Viewer offers `grandmaUmbrellaBoomerang` with
  hit, block and whiff outcomes in both facings at full-frame zoom, showing the
  pinned throw and catch drawings while hit reduces HP, block keeps HP and
  whiff keeps HP. HUD technique copy shows «ЗОНТ-БУМЕРАНГ» / `UMBRELLA
  BOOMERANG`; live HUD data exposes the shared slot, route phase/position/time
  and catch pose for keyboard, pad and touch hosts.

## Visual evidence

Full-viewport captures were taken from the built preview servers owned by the
browser harness (`PREVIEW_PORT=4317 DEV_PORT=4318`, `npm run build` first) with
the game camera (`#arena` `data-camera="on"`) unless noted. Exact head SHA and
check results are recorded in the PR body. Screenshots are raw full-page PNGs
without cropping; no secrets or credentials appear.

| File | Viewport | Locale | Host / state | Observed result |
| --- | --- | --- | --- | --- |
| `boomerang-before-1366x768-ru.png` | 1366×768 | ru | DEV stand, Grandma P1 facing Boxer, before the chord | Neutral stand in the outward band; empty prop, held umbrella slot |
| `boomerang-windup-1366x768-ru.png` | 1366×768 | ru | Same stand, windup cel `closed@158:1` | Closed umbrella raised overhead in `umb-throw-load`; HUD «ПРИЕМ: ЗОНТ-БУМЕРАНГ» |
| `boomerang-release-1366x768-ru.png` | 1366×768 | ru | Same stand, send cel `closed@16:1` | Folded umbrella thrown forward from the release pose |
| `boomerang-outbound-1366x768-ru.png` | 1366×768 | ru | Same stand, route outbound | Spinning closed umbrella visibly on the shallow outbound arc |
| `boomerang-contact-outbound-1366x768-ru.png` | 1366×768 | ru | Same stand, outbound contact | Outbound leg lands its single 12 HP mid contact and the umbrella continues |
| `boomerang-return-high-lane-1366x768-ru.png` | 1366×768 | ru | Same stand, inbound high lane | Reversal leg readable on the visibly higher return lane before reaching Boxer |
| `boomerang-catch-1366x768-ru.png` | 1366×768 | ru | Same stand, route catch phase | Grandma catches the umbrella in the pinned catch-hand gesture |
| `boomerang-aftermath-1366x768-ru.png` | 1366×768 | ru | Same stand after catch and cleanup | Both 12 HP legs landed (24 total); prop cleared, slot held, control returned |
| `boomerang-pad-outbound-contact-1366x768-ru.png` | 1366×768 | ru | DEV stand, API-emulated standard pad | Pad Back → Forward + Rear Kick throws and lands the outbound contact |
| `boomerang-versus-p2-facing-left-outbound-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P2 Grandma facing left | Mirrored outbound contact pushes Boxer left and lands its leg |
| `boomerang-versus-p2-facing-left-return-1366x768-ru.png` | 1366×768 | ru | Same Versus match, inbound leg | Mirrored return leg visible above Boxer; both legs land (−24 total) |
| `boomerang-versus-guard-both-legs-1366x768-ru.png` | 1366×768 | ru | Same Versus match, P1 holds standing guard | Both blockable legs held by guard with zero HP loss and paid guard meter |
| `boomerang-versus-catch-moving-owner-1366x768-ru.png` | 1366×768 | ru | Same Versus match, P2 walked while the umbrella was away | Catch point tracks the moved owner hand; busy slot refuses other umbrella actions |
| `boomerang-versus-interrupted-1366x768-ru.png` | 1366×768 | ru | Same Versus match, P1 jab interrupts P2 windup | Action cancelled before release; no route, slot held, no damage |
| `boomerang-guide-entry-1366x768-ru.png` | 1366×768 | ru | Pause guide, punches tab, selected «Зонт-бумеранг» | Row shows `← › → + M`, preview and use/limit copy including return-lane and slot notes |
| `boomerang-viewer-windup-1366x768-ru.png` | 1366×768 | ru | Animation Viewer `grandmaUmbrellaBoomerang`, hit, side 1, full-frame zoom | Windup cel `grandmaUmbrellaBoomerang-0` with raised closed umbrella |
| `boomerang-viewer-hit-side-1-1366x768-ru.png` | 1366×768 | ru | Viewer hit, side 1, step 60 | High reversal point with spinning umbrella and hit Boxer (−12) |
| `boomerang-viewer-hit-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer hit, side −1 | Mirrored high reversal and hit Boxer (−12) |
| `boomerang-viewer-block-side-1-1366x768-ru.png` | 1366×768 | ru | Viewer block, side 1 | Umbrella turn above guarding Boxer; target HP unchanged |
| `boomerang-viewer-block-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer block, side −1 | Mirrored block staging; target HP unchanged |
| `boomerang-viewer-whiff-side-1-1366x768-ru.png` | 1366×768 | ru | Viewer whiff, side 1 | Target stands behind the throw bearing; clean whiff with HP unchanged |
| `boomerang-viewer-whiff-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer whiff, side −1 | Mirrored whiff with HP unchanged |
| `boomerang-viewer-catch-hit-side-1-1366x768-ru.png` | 1366×768 | ru | Viewer hit, side 1, catch step | Pinned catch gesture catches the returning umbrella in hand |
| `boomerang-viewer-catch-hit-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer hit, side −1, catch step | Mirrored catch gesture |
| `boomerang-viewer-catch-block-side-1-1366x768-ru.png` | 1366×768 | ru | Viewer block, side 1, catch step | Catch gesture with blocked target; HP unchanged |
| `boomerang-viewer-catch-block-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer block, side −1, catch step | Mirrored catch gesture; HP unchanged |
| `boomerang-viewer-catch-whiff-side-1-1366x768-ru.png` | 1366×768 | ru | Viewer whiff, side 1, catch step | Clean whiff catch gesture; HP unchanged |
| `boomerang-viewer-catch-whiff-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer whiff, side −1, catch step | Mirrored clean catch; HP unchanged |
| `boomerang-active-320x568-game-camera-ru.png` | 320×568 | ru | DEV stand, game camera, resized open screen | Arena, returning lane, HUD and touch buttons fit at the smallest viewport |
| `boomerang-active-390x844-game-camera-ru.png` | 390×844 | ru | Same open screen portrait | Full arena and HUD framed, touch controls below without overlap |
| `boomerang-active-844x390-game-camera-ru.png` | 844×390 | ru | Same open screen rotated landscape | Arena framed at left, touch controls side panel, returning umbrella visible |
| `boomerang-active-768x1024-game-camera-ru.png` | 768×1024 | ru | Same open screen tablet portrait | Full silhouette and HUD framed |
| `boomerang-active-1366x768-game-camera-ru.png` | 1366×768 | ru | Same open screen desktop | Full active route and arena HUD framed |
| `boomerang-active-1920x1080-game-camera-ru.png` | 1920×1080 | ru | Same open screen full desktop | Full-width framing with game camera on |
| `boomerang-active-game-camera-1366x768-en.png` | 1366×768 | en | DEV stand, English locale HUD | English `UMBRELLA BOOMERANG` HUD and English controls/prompt labels |
| `boomerang-active-683x384-200pct-zoom-game-camera-ru.png` | 683×384 | ru | 200% browser-zoom equivalent CSS viewport | Returning route, HUD and arena remain framed and reachable |
| `boomerang-touch-active-360x800-game-camera-ru.png` | 360×800 | ru | Mobile touch project, real CDP fingers | Touch Back → Forward + Rear Kick flies the route; two legs land (−24) |
| `boomerang-touch-rotated-844x390-game-camera-ru.png` | 844×390 | ru | Same mobile touch screen rotated open | Fresh fingers repeat the chord after rotation and land the route again |
| `boomerang-story-queue-cpu-warmup-tell-1366x768-ru.png` | 1366×768 | ru | Live Story `mfc-queue`, Warmup CPU, Boomerang startup | Named Grandma CPU winds up the throw with a readable closed-umbrella tell |
| `boomerang-story-queue-cpu-warmup-block-1366x768-ru.png` | 1366×768 | ru | Same Story Warmup run, live guard | Live Boxer guard holds the boomerang leg with HP unchanged |
| `boomerang-story-queue-cpu-warmup-answer-1366x768-ru.png` | 1366×768 | ru | Same Story Warmup run, CPU recovery | Live Boxer normal Rear Kick starts and lands inside the recovery window |
| `boomerang-story-queue-cpu-warmup-alternative-1366x768-ru.png` | 1366×768 | ru | Same Story Warmup run, after recovery | CPU follow-up legal alternative action after the shared special pause |
| `boomerang-story-queue-cpu-street-tell-1366x768-ru.png` | 1366×768 | ru | Live Story `mfc-queue`, Street CPU, Boomerang startup | Readable tell on the Street difficulty profile |
| `boomerang-story-queue-cpu-street-block-1366x768-ru.png` | 1366×768 | ru | Same Story Street run, live guard | Guard holds both legs with zero HP loss |
| `boomerang-story-queue-cpu-street-answer-1366x768-ru.png` | 1366×768 | ru | Same Story Street run, CPU recovery | Live normal answer starts in the shorter Street recovery window |
| `boomerang-story-queue-cpu-street-alternative-1366x768-ru.png` | 1366×768 | ru | Same Story Street run, after recovery | Legal CPU alternative follows the shared special pause |
| `boomerang-versus-cpu-tell-1366x768-ru.png` | 1366×768 | ru | Public Versus CPU, named Grandma policy, Boomerang startup | Readable throw windup under live keyboard pressure at the game camera |
| `boomerang-versus-cpu-block-1366x768-ru.png` | 1366×768 | ru | Same Versus CPU run, live guard | Boxer standing guard blocks the boomerang with HP unchanged |
| `boomerang-versus-cpu-answer-1366x768-ru.png` | 1366×768 | ru | Same Versus CPU run, CPU recovery | Live normal answer starts during the response window |
| `boomerang-versus-cpu-alternative-1366x768-ru.png` | 1366×768 | ru | Same Versus CPU run, after recovery | CPU follows with a legal standing-pool alternative |
| `boomerang-free-practice-human-1366x768-ru.png` | 1366×768 | ru | Free Practice, Grandma human trainee vs idle Boxer dummy | Real keyboard chord throws the boomerang and lands on the dummy |
| `boomerang-training-moment-inbound-frozen-1280x1500-ru.png` | 1280×1500 | ru | Training page, freeze after export while inbound | Frozen inbound state with exported moment (`routes.player.phase = inbound`, slot `away`) |
| `boomerang-training-moment-restored-catch-1280x1500-ru.png` | 1280×1500 | ru | Fresh-page import of the exported moment, resumed | Restored inbound route reaches catch, returns the slot to `held` |

## Commands and results

- `cd scene-lab && npm run check` — typecheck, lint, model/unit tests
  (including the 9-test `tests/grandma-umbrella-boomerang.test.ts` suite) and
  production build passed.
- `cd scene-lab && PREVIEW_PORT=4317 DEV_PORT=4318 npx playwright test tests/grandma-umbrella-boomerang.spec.ts`
  — all 10 project-applicable browser tests passed (desktop: 9, mobile: 1);
  the other 10 project skips are intentional per-project guards.

The final check and browser rerun after the last source change are recorded in
the PR body.

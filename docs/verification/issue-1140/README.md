# Grandma · Umbrella Poke («Укол зонтом», #1140) verification

Pinned art: `handoff/fighters/grandma/specials-v2` at commit
`0fd8cedbf271488e547cea79854be5ff28363e0c`. Runtime export and lossless
ledger: `assets/prototypes/gameplay/grandma-umbrella-poke-v1/`
(`export_runtime.py` → `runtime-assets.json`). Three lossless `VP8L` WebP
files live in `scene-lab/public/art/fight/` and stay separate from the shared
umbrella prop image:

- Character clip `grandmaUmbrellaPoke`: `grandma-umbrella-poke-0.webp`
  (`umb-ready`, pose 0, 455×705, anchor 255,700, scale 0.48),
  `grandma-umbrella-poke-1.webp` (`umb-press`, pose 1, 588×705, anchor 282,700,
  scale 0.466) and `grandma-umbrella-poke-2.webp` (`umb-thrust`, pose 2,
  785×678, anchor 349,673, scale 0.477). Runtime drawing applies the #1134
  ×1.35 Grandma calibration; poses 0/1 also keep their registered reuse of
  `grandmaUmbrellaPop[0]` / `grandmaUmbrellaPop[1]`.
- Shared closed prop from #1139 stays the owned separate image
  `umbrella-closed.webp` (745×141, grip 75,36). `UMBRELLA_POKE_TRACK` pins the
  five gameplay cel rotations `[17, 7, 0, 4, 30]` with `closed` prop and
  bloom 1; `UMBRELLA_POKE_POSE_GRIPS` pins the hand sockets `[398,335]`,
  `[553,214]`, `[748,202]` and follows the hand through the whole clip. The
  shared umbrella availability slot holds the same owner and refuses Poke while
  the umbrella is away or owned by another umbrella action.

The model test exact-checks pinned SHA-256 sums, lossless RGBA equality,
manifest entries, #1134 calibrated hurt envelopes, the five-cel prop track and
the shared grip/availability contract. `RULES_IDENTITY_VERSION` is bumped to
162, combining this branch with Bandit's Ground Wave (#1126) and Bandit's Offscreen belly drop (#1127) from `main`.

## Move contract verified

- **Human command**: grounded standing relative **Back → Forward + Lead Kick**
  through the shared directional-history recognizer (`grandmaUmbrellaPokeChord`
  in `commands.ts`, `PlayerCommandSource` in `player-controller.ts`) on
  keyboard, API-emulated standard pad and real CDP touch fingers, in both seats
  and both facings. One sequence consumes its taps and starts one execution;
  the chord works with the forward direction still held at the press or
  released. Held guard, crouch, Down/Up, both sides, stale history and missing
  grants refuse it. Plain Lead Kick keeps the standing scuff, Down + Lead Kick
  keeps the low nudge, Back → Forward + Light keeps Ticket No. 111, plain
  Light keeps the palm routes, Forward → Back keeps Umbrella Pop, double
  Forward + Heavy keeps The Queue Starts Here, and the remaining special
  priorities are preserved.
- **Clip and timing**: five cels from the pinned timeline — `0.16 s` windup
  `umb-ready` (0.24 s total windup with the press), `0.08 s` windup
  `umb-press`, `0.09 s` active `umb-thrust` (0.24 s startup, 0.09 s active,
  0.23 s recovery, 0.56 s total). The closed umbrella steps in and extends
  horizontally into one tip-only mid contact: damage 15, push 60, guardPush 28,
  hitstun 0.46 s, stop `[0.055, 0.085]`, heavy reaction, lift 0. The root
  advance follows the staged timeline net step-in into the monotonic cumulative
  contract: raw `[0, 34.483, 43.103, 43.103, 43.103]`, runtime ×1.35 → max
  58.189 calibrated px. Startup and recovery deal no damage; interrupting
  clears the action and prop while keeping the shared slot held; a fresh chord
  works after recovery.
- **Tip-only zone and outcomes**: active hit zone raw
  `{left:326.7, bottom:182.6, right:386.7, top:254.6}` derived from the
  `umb-thrust` grip socket `[748,202]` + shared closed prop tip offset and
  calibrated ×1.35 to `{left:441.045, bottom:246.51, right:522.045,
  top:343.71}`. Clean medium-range tip hit deals one 15 HP hit and pushes the
  target 60; standing guard blocks the mid tip with no HP loss, pays guard cost
  and smaller push 28; shaft-only close overlap and far whiff miss cleanly with
  zero damage; pre-contact interruption clears the prop and deals nothing.
  Empirical clean gaps `440…640` px checked in model fixtures; the CPU band
  below sits inside that interval.
- **Named `grandma` CPU**: `grandma-brain.ts` declares `grandmaUmbrellaPoke` on
  both seats' policy paths and includes it in `GRANDMA_ATTACKS`,
  `GRANDMA_POLICY_PATHS` and the shared special pause (`specialYield` 2.4 s
  Warmup / 1.6 s Street). It checks a step (`advancing`) or punishes a whiff
  (`whiffRecovering`) inside the tip band
  `GRANDMA_POKE_MIN_GAP = 450` … `GRANDMA_POKE_MAX_GAP = 580`, with a standing
  unguarded target on the facing line when `specialReady`, `canStart` and
  `readySoon('grandmaUmbrellaPoke', gap, reach)` pass. It is ordered after the
  existing Pop, boxed Stool and Flight corridors and before Trolley Ride, so
  those priorities keep their outcomes. Stationary/idle, guarding, crouching,
  away-umbrella, missing-grant, recovery-pause and out-of-band conditions
  refuse it and keep legal alternatives (Pop, Stool, Ticket, Queue, Trolley
  Ride/Wrap, low kit). Unit checks cover both seats, both difficulties,
  advancing and whiff fixtures, readable recovery and boundary refusals; live
  browser tests cover public Versus CPU, Warmup and Street Story `mfc-queue` and
  active Free Practice CPU.
- **Snapshots, replay and Free Practice**: model tests serialize and restore a
  mid-thrust training snapshot (including Poke state and held umbrella slot),
  reject forged/legacy slot records, record and replay the real chord with
  identical result and continue Free Practice across round-trip boundaries.
- **Viewer, guide and HUD**: pause guide lists «Укол зонтом» / `← › → + N`
  (English `UMBRELLA POKE`), selecting it shows the full use/limit copy; the
  Animation Viewer offers `grandmaUmbrellaPoke` with hit, block and whiff
  outcomes in both facings, scrubbing to `grandmaUmbrellaPoke-2` during active
  contact; hit gives -15, block keeps HP and whiff keeps HP. HUD technique copy
  shows «УКОЛ ЗОНТОМ» / `UMBRELLA POKE`.

## Visual evidence

Full-viewport captures were taken from the built preview servers owned by the
browser harness (`PREVIEW_PORT=4317 DEV_PORT=4318`, `npm run build` first) with
the game camera (`#arena` `data-camera="on"`) unless noted. Exact head SHA and
check results are recorded in the PR body. Screenshots are raw full-page PNGs
without cropping; no secrets or credentials appear.

| File | Viewport | Locale | Host / state | Observed result |
| --- | --- | --- | --- | --- |
| `poke-before-1366x768-ru.png` | 1366×768 | ru | DEV stand, Grandma P1 facing Boxer, before the chord | Neutral stand at tip distance; no umbrella motion, full HUD |
| `poke-startup-ready-1366x768-ru.png` | 1366×768 | ru | Same stand, first cel `closed@17:1` | Closed umbrella raised in the ready pose, HUD «ПРИЕМ: УКОЛ ЗОНТОМ» |
| `poke-step-1366x768-ru.png` | 1366×768 | ru | Same stand, press cel `closed@7:1` | Root steps in with the closed umbrella pressed forward |
| `poke-contact-1366x768-ru.png` | 1366×768 | ru | Same stand, active cel `closed@0:1` | Horizontal tip thrust connects at medium range; target shows −15 and heavy reaction |
| `poke-retract-1366x768-ru.png` | 1366×768 | ru | Same stand, settle cel `closed@4:1` | Umbrella retracts while the target is pushed away |
| `poke-recovery-fold-1366x768-ru.png` | 1366×768 | ru | Same stand, recovery cel `closed@30:1` | Folding recovery pose, prop still attached to the hand |
| `poke-aftermath-1366x768-ru.png` | 1366×768 | ru | Same stand after recovery | Prop cleared, umbrella slot still held, one clean 15 HP result total |
| `poke-pad-contact-1366x768-ru.png` | 1366×768 | ru | DEV stand, API-emulated standard pad | Gamepad Back → Forward + Lead Kick lands the same tip contact |
| `poke-versus-p2-facing-left-contact-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, P2 Grandma facing left | Mirrored tip thrust lands −15 and clean push |
| `poke-versus-guard-block-1366x768-ru.png` | 1366×768 | ru | Same Versus match, P1 holds standing guard | Tip impacts guard; HP unchanged, guard meter cost paid, smaller push |
| `poke-versus-interrupted-1366x768-ru.png` | 1366×768 | ru | Same Versus match, P1 jab interrupts P2 startup | Action and prop cleared, slot held, interrupted tip deals no damage |
| `poke-versus-cpu-tell-1366x768-ru.png` | 1366×768 | ru | Public Versus CPU, named Grandma policy, Poke startup | Readable closed-umbrella tell under live keyboard pressure |
| `poke-versus-cpu-block-1366x768-ru.png` | 1366×768 | ru | Same Versus CPU run, active tip | Live Boxer guard blocks the tip with no HP damage |
| `poke-versus-cpu-answer-1366x768-ru.png` | 1366×768 | ru | Same Versus CPU run, CPU recovery | Live Boxer normal answer lands during the response window |
| `poke-guide-entry-1366x768-ru.png` | 1366×768 | ru | Pause guide, punches tab, selected «Укол зонтом» | Row shows `← › → + N`, preview, use and limit copy with shaft/guard notes |
| `poke-viewer-hit-side-1-1366x768-ru.png` | 1366×768 | ru | Animation Viewer `grandmaUmbrellaPoke`, hit, side 1 | Active `grandmaUmbrellaPoke-2` contact with target HP reduced 15 |
| `poke-viewer-hit-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer hit, side −1 | Mirrored active contact with target HP reduced 15 |
| `poke-viewer-block-side-1-1366x768-ru.png` | 1366×768 | ru | Viewer block, side 1 | Guard impact at contact, target HP unchanged |
| `poke-viewer-block-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer block, side −1 | Mirrored block staging, target HP unchanged |
| `poke-viewer-whiff-side-1-1366x768-ru.png` | 1366×768 | ru | Viewer whiff, side 1 | Contact cel with no target overlap, target HP unchanged |
| `poke-viewer-whiff-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer whiff, side −1 | Mirrored whiff, target HP unchanged |
| `poke-story-queue-cpu-warmup-tell-1366x768-ru.png` | 1366×768 | ru | Live Story `mfc-queue`, Warmup CPU, Poke startup | Named Grandma CPU starts Poke with readable closed-umbrella tell |
| `poke-story-queue-cpu-warmup-block-1366x768-ru.png` | 1366×768 | ru | Same Story Warmup run, active tip | Live Boxer guard holds the tip, HP unchanged, guard cost visible |
| `poke-story-queue-cpu-warmup-answer-1366x768-ru.png` | 1366×768 | ru | Same Story Warmup run, CPU recovery | Live Boxer normal Rear Kick answers for −21 |
| `poke-story-queue-cpu-street-tell-1366x768-ru.png` | 1366×768 | ru | Live Story `mfc-queue`, Street CPU, Poke startup | Readable tell on Street profile |
| `poke-story-queue-cpu-street-block-1366x768-ru.png` | 1366×768 | ru | Same Story Street run, active tip | Guard holds the Street tip with no HP damage |
| `poke-story-queue-cpu-street-answer-1366x768-ru.png` | 1366×768 | ru | Same Story Street run, CPU recovery | Live normal answer lands in the response window |
| `poke-free-practice-cpu-tell-1366x768-ru.png` | 1366×768 | ru | Free Practice, Boxer trainee vs active Grandma CPU dummy, startup | Named CPU dummy starts Umbrella Poke after the whiff bait |
| `poke-free-practice-cpu-block-1366x768-ru.png` | 1366×768 | ru | Same Free Practice run, active tip | Trainee guard blocks the tip; HP unchanged, guard meter pays cost |
| `poke-free-practice-cpu-answer-1366x768-ru.png` | 1366×768 | ru | Same Free Practice run, answer | Trainee Rear Kick lands for −21 during the CPU opening |
| `poke-free-practice-human-1366x768-ru.png` | 1366×768 | ru | Free Practice, Grandma human trainee vs idle Boxer dummy | Real keyboard chord thrusts the tip and lands −15 |
| `poke-active-320x568-game-camera-ru.png` | 320×568 | ru | DEV stand, game camera, resized open screen | Arena, tip thrust, HUD label and touch buttons fit at smallest viewport |
| `poke-active-390x844-game-camera-ru.png` | 390×844 | ru | Same open screen portrait | Full tip thrust framed, touch controls below without overlap |
| `poke-active-844x390-game-camera-ru.png` | 844×390 | ru | Same open screen rotated landscape | Arena framed at left, touch controls side panel, tip visible |
| `poke-active-768x1024-game-camera-ru.png` | 768×1024 | ru | Same open screen tablet portrait | Full silhouette and HUD framed |
| `poke-active-1366x768-game-camera-ru.png` | 1366×768 | ru | Same open screen desktop | Full tip thrust and target reaction framed |
| `poke-active-1920x1080-game-camera-ru.png` | 1920×1080 | ru | Same open screen full desktop | Full-width framing with game camera on |
| `poke-active-game-camera-1366x768-en.png` | 1366×768 | en | DEV stand, English locale HUD | `MOVE: UMBRELLA POKE`, English guard labels and prompt |
| `poke-active-683x384-200pct-zoom-game-camera-ru.png` | 683×384 | ru | 200% browser-zoom equivalent CSS viewport | Tip strike and HUD remain framed and reachable |
| `poke-touch-active-360x800-game-camera-ru.png` | 360×800 | ru | Mobile touch project, real CDP fingers | Back → Forward + Lead Kick tip hit at the game camera |
| `poke-touch-rotated-844x390-game-camera-ru.png` | 844×390 | ru | Same mobile touch screen rotated open | Fresh fingers repeat the chord after rotation; repeated tip hit lands |

## Commands and results

- `cd scene-lab && npm run check` (typecheck, lint, unit tests, build)
- `cd scene-lab && PREVIEW_PORT=4317 DEV_PORT=4318 npx playwright test tests/grandma-umbrella-poke.spec.ts --project=desktop`
- `cd scene-lab && PREVIEW_PORT=4317 DEV_PORT=4318 npx playwright test tests/grandma-umbrella-poke.spec.ts --project=mobile`

The model suite includes `scene-lab/tests/grandma-umbrella-poke.test.ts`; the
browser suite includes keyboard, emulated pad, real touch, JSON snapshots,
replays, guide/viewer, responsive/rotation/locale/zoom and live CPU routes.
Full results are re-run and recorded on the PR after the final commit.

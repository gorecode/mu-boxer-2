# Grandma · Umbrella Flight («Перелёт на зонте», #1143) verification

Pinned art: `handoff/fighters/grandma/specials-v2` at commit
`0fd8cedbf271488e547cea79854be5ff28363e0c`. Runtime export and lossless
ledger: `assets/prototypes/gameplay/grandma-umbrella-flight-v1/`
(`export_runtime.py` → `runtime-assets.json`). Four lossless `VP8L` WebP files
live in `scene-lab/public/art/fight/` with separate character and prop images:

- Character clip `grandmaUmbrellaFlight`: `grandma-umbrella-flight-0.webp`
  (`flight-land`, pose 0, 410×576, anchor 153,571, scale 0.483),
  `grandma-umbrella-flight-1.webp` (`flight-up`, pose 1, 338×704, anchor
  184,699, scale 0.501), plus registered reuse frames for the fold and stance
  return: pose 2 reuses `grandmaUmbrellaPop[0]` (`umb-ready`) and pose 3 reuses
  `grandma[0]` (`idle-a`), so every approved drawing keeps one registration.
  Runtime drawing applies the #1134 ×1.35 Grandma calibration.
- Shared props from #1139 stay separate from the character: `umbrella-open.webp`
  (723×673, grip 366,604) and `umbrella-closed.webp` (745×141, grip 75,36).
  `UMBRELLA_FLIGHT_POSE_GRIPS` pins the four hand sockets `[375,69]`, `[303,35]`,
  `[398,335]`, `[425,1357]`; the canopy follows the hand through `open@0`,
  `open@-7`, `open@-10` (steering), `open@6` (descent), `open@7` (landing),
  `closed@48` (fold) and clears on the stance return. The model test verifies
  pinned SHA-256 sums, lossless RGBA equality, manifest entries, #1134 scaled
  hurt envelopes and the shared prop sets. `RULES_IDENTITY_VERSION` is bumped
  to 159 (combined with #1144 Low Tumble after merging `origin/main`).

## Game-camera altitude resolution

The preview-stage heights stay recorded in the ledger `timelineHeights` for
reference. The calibrated upright flight pose plus the overhead open canopy
spans about 690 px above the 820 px arena floor, so the preview apex (582 px)
would push the canopy and then the body outside the 1600×900 game camera. The
live tuning resolves the bounded vertical band inside the game viewport:
`steerSpeed 700`, `climbSpeed 180`, `floorAltitude 20`, `liftoffAltitude 56`,
`ceiling 140`. The combat camera framing now includes the shared umbrella prop
bounds (all umbrella actions) and a flight floor-shadow extent, so the full
canopy, held grip, character silhouette and floor shadow stay visible at every
altitude; the model test and comparison/composite captures verify this.

## Move contract verified

- **Human command**: grounded standing relative **Forward → Back + Rear Kick**
  through the shared directional-history recognizer
  (`grandmaUmbrellaFlightChord` in `commands.ts`, `PlayerCommandSource` in
  `player-controller.ts`) on keyboard, API-emulated standard pad and real CDP
  touch fingers, in both seats and both facings. `FightInput.buttons` carries
  the still-held attack buttons through device input, pair input, replay and
  the CPU flight driver; a quick tap flies the full bounded airtime while
  holding Rear Kick from the chord through lift-off arms release. One sequence
  consumes its taps and starts one execution. Held Forward, Down, Up, guard,
  both sides and stale history refuse it; Down + Rear Kick keeps the low sweep,
  plain Rear Kick keeps the boot, Forward → Back + Light keeps Umbrella Pop,
  Forward → Back + Heavy keeps Stool Backflip, Back → Forward + Light keeps
  Ticket No. 111 and Forward → Forward + Heavy keeps The Queue Starts Here.
- **Clip and timing**: eight cels from the handoff timeline:
  `0.13 s flight-land windup open@0` (open above the head), `0.08 s flight-up
  windup open@0`, `0.08 s flight-up windup open@-7` (liftoff), `1.2 s flight-up
  active open@-10` (bounded steering), `0.2 s flight-up active open@6`
  (descent), `0.13 s flight-land settle open@7`, `0.10 s umb-ready recovery
  closed@48` (fold) and `0.15 s idle-a recovery` (stance). Startup 0.29 s,
  steering 1.2 s, descent 0.2 s, total 2.07 s. The clip is in
  `RANGED_ATTACK_IDS` and every cel has no hit zone: flight deals zero contact
  damage (`damage 0`, `push 0`, `hitstun 0`), verified on clean crossings, CPU
  flights and viewer whiffs.
- **Steering, bounds and landing**: during the steering window horizontal and
  vertical directions move her at 700 px/s and 180 px/s, clamped to the legal
  arena walls (`minX 215` … `maxX 1385`) and altitude band (`20` … `140`). She
  crosses the rival without body separation or damage, flips facing to the
  rival, and can pass behind them. Neutral timeout and holding Right/Up reach
  the ceiling and either wall; holding Down reaches the floor band; release
  after an armed hold, or the airtime cap, starts descent at the current
  horizontal destination with horizontal velocity cleared, then lands at that
  point. Startup open/liftoff and the grounded landing pose are interruptible
  by ordinary normals; interruption clears the action, prop and live flight
  record, the body falls cleanly and a fresh chord works. KO/round end still
  resolves to a clean result.
- **Hand-back and shared umbrella slot**: the result facing follows the rival
  so ordinary inputs and Ticket No. 111 (Back → Forward + Light relative to the
  new facing) start immediately after recovery and hit for 6. The seat's single
  umbrella slot (`held` / `away`) gates flight through the shared ability gate;
  flight keeps the owned umbrella held in hand and the slot resets at round end
  and Free Practice boundaries. Training snapshots serialize/validate the live
  `umbrellaFlight` slots (legacy files load idle; forged records without a live
  action or grant are rejected) and restore mid-steering/mid-descent states
  step-for-step. The real recorded replay file includes held `rearKick` changes
  and reproduces the same steering, release descent and landing.
- **Named `grandma` CPU**: `grandma-brain.ts` declares
  `grandmaUmbrellaFlight` on its policy path with the shared special reuse
  pause (`specialYield 2.4 s` Warmup / `1.6 s` Street). It chooses a useful
  legal relocation point (`grandmaFlightDestinationX`, 180 px clearance behind
  the rival with a 165 px minimum gap, fallback open side) when a grounded
  standing unguarded challenger is inside the mid-range band
  `GRANDMA_FLIGHT_MIN_GAP = 580` … `GRANDMA_FLIGHT_MAX_GAP = 660` while
  advancing (or pinned against an arena wall without a live action). Stationary
  free, retreating, crouching, guarding, missing-grant and away-umbrella states
  refuse it, preserving the existing Umbrella Pop, Stool Backflip, Trolley
  Ride, Trolley Wrap, Ticket and Queue openings and their legal alternatives.
  CPU steering climbs to the ceiling, flies to the destination, releases to land
  and then waits the shared pause before a follow-up; both seats and difficulty
  profiles pass the fixed-step start/relocation/window checks. Live browser
  runs verify a readable ~288 ms lift-off tell, legal landing inside the arena,
  no contact damage, no immediate follow-up, a usable response interval and a
  live player normal move inside the window for Story `mfc-queue` Warmup and
  Street, public Versus CPU, and active Free Practice CPU dummy.
- **Viewer and guide**: both list `grandmaUmbrellaFlight` / «Перелёт на зонте» /
  `→ › ← + M` (English `UMBRELLA FLIGHT`). Because flight has no contact
  damage, the Animation Viewer offers the honest **whiff** outcome only; both
  facings scrub to `grandmaUmbrellaFlight-1` at airborne altitude and leave the
  target HP untouched. The guide row is selectable and shows the full use/limit
  copy with the shared umbrella note.

## Visual evidence

Full-viewport captures were taken from the built preview with the game camera
(`#arena` `data-camera="on"`) unless noted; exact head SHA and check results are
recorded in the PR body.

| File | Viewport | Locale | Host / state | Observed result |
| --- | --- | --- | --- | --- |
| `comparison-pinned-vs-game-camera.png` | 1640×2687 composite | ru | Pinned `audit/umbrella-flight.jpg` at `0fd8cedb` above four runtime game-camera panels | Startup, ceiling steering, descent and landing silhouettes match the pinned source sheet and Boxer scale with full canopy and floor shadow |
| `flight-startup-open-above-head-1366x768-ru.png` | 1366×768 | ru | DEV stand, P1 Grandma keyboard, open cel | HUD «ПЕРЕЛЁТ НА ЗОНТЕ», open canopy above head while holding the handle |
| `flight-steering-high-over-rival-shadow-1366x768-ru.png` | 1366×768 | ru | DEV stand, P1 Grandma holding Right + Up across Boxer | Full canopy, pose 1, crossed behind/rival facing flipped, floor shadow in frame |
| `flight-descent-shadow-1366x768-ru.png` | 1366×768 | ru | Same flight after releasing held Rear Kick | Descent at current horizontal destination with visible floor shadow |
| `flight-landing-open-right-wall-1366x768-ru.png` | 1366×768 | ru | Same flight landing at legal right wall | Grounded open landing pose at `x=1385` |
| `flight-fold-recovery-1366x768-ru.png` | 1366×768 | ru | Same flight recovery cel | Closed umbrella folding along the same hand |
| `flight-ticket-followup-1366x768-ru.png` | 1366×768 | ru | Returned control facing left | Back → Forward + Light follow-up Ticket hit |
| `flight-left-wall-low-landing-1366x768-ru.png` | 1366×768 | ru | DEV stand, holding Left + Down to the floor band | Low steering stays at/above `floorAltitude` and lands at legal left wall |
| `flight-pad-steering-1366x768-ru.png` | 1366×768 | ru | DEV stand, API-emulated standard pad | D-pad Forward → Back + held Rear Kick releases early while steering |
| `flight-versus-p2-facing-left-crossing-1366x768-ru.png` | 1366×768 | ru | Public Versus two-human, Boxer P1 vs Grandma P2 facing left | P2 chord crosses over P1 to the left wall, facing updates to right, 0 HP loss |
| `flight-versus-p2-landing-open-1366x768-ru.png` | 1366×768 | ru | Same Versus match | Open landing pose at left wall with control returning |
| `flight-versus-p2-ticket-followup-1366x768-ru.png` | 1366×768 | ru | Same Versus match after landing | Correct facing right enables P2 Ticket follow-up hitting P1 for 6 |
| `flight-versus-interrupted-1366x768-ru.png` | 1366×768 | ru | Same Versus match, P1 jab interrupts P2 startup | Action/prop/flight cleared, body falls cleanly, fresh chord works afterwards |
| `flight-viewer-whiff-side-1-1366x768-ru.png` | 1366×768 | ru | Animation Viewer `grandmaUmbrellaFlight`, `whiff`, `side=1` | Airborne `grandmaUmbrellaFlight-1`, whiff-only picker, target HP unchanged |
| `flight-viewer-whiff-side--1-1366x768-ru.png` | 1366×768 | ru | Viewer `whiff`, `side=-1` | Mirrored airborne flight, same whiff-only staging |
| `flight-guide-entry-1366x768-ru.png` | 1366×768 | ru | Pause guide, punches tab, selected «Перелёт на зонте» | Row shows `→ › ← + M`, use/limit copy and preview |
| `flight-steer-320x568-game-camera-ru.png` | 320×568 | ru | DEV stand, game camera, resized open screen | Arena, canopy and controls reachable without body overlap |
| `flight-steer-390x844-game-camera-ru.png` | 390×844 | ru | Same open screen portrait | Framed flight at game camera |
| `flight-steer-844x390-game-camera-ru.png` | 844×390 | ru | Same open screen rotated landscape | Arena left, touch controls side panel, full canopy framed |
| `flight-steer-768x1024-game-camera-ru.png` | 768×1024 | ru | Same open screen tablet portrait | Full flight silhouette framed |
| `flight-steer-1366x768-game-camera-ru.png` | 1366×768 | ru | Same open screen desktop | Full flight silhouette and shadow framed |
| `flight-steer-1920x1080-game-camera-ru.png` | 1920×1080 | ru | Same open screen full desktop | Full flight silhouette and shadow framed |
| `flight-steer-683x384-200pct-zoom-game-camera-ru.png` | 683×384 | ru | 200% browser-zoom equivalent of 1366×768 | Arena, flight and controls remain readable/reachable |
| `flight-steer-game-camera-1366x768-en.png` | 1366×768 | en | DEV stand, English HUD | HUD callout `UMBRELLA FLIGHT`, full flight framed |
| `flight-touch-crossing-360x800-game-camera-ru.png` | 945×2100 CSS 360×800 | ru | Mobile project, real CDP touch fingers Forward → Back → Rear Kick | Touch controls ≥44 px; cross-over via real held touch direction, facing flipped, 0 HP loss |
| `flight-touch-airborne-390x844-game-camera-ru.png` | 1024×2216 CSS 390×844 | ru | Same open touch screen resized to 390×844 | Second touch chord and airborne capture after rotation |
| `flight-story-queue-cpu-warmup-tell-1366x768-ru.png` | 1366×768 | ru | Real Story `queue` chapter, arena `mfc-queue`, Warmup CPU | Open-umbrella lift-off tell before steering |
| `flight-story-queue-cpu-warmup-steer-1366x768-ru.png` | 1366×768 | ru | Same Warmup Story run | CPU steering relocation with canopy and floor shadow |
| `flight-story-queue-cpu-warmup-descent-1366x768-ru.png` | 1366×768 | ru | Same Warmup Story run | CPU release descent at its chosen legal destination |
| `flight-story-queue-cpu-warmup-landing-1366x768-ru.png` | 1366×768 | ru | Same Warmup Story run | CPU open landing pose |
| `flight-story-queue-cpu-warmup-after-1366x768-ru.png` | 1366×768 | ru | Same Warmup Story run, recovery window | CPU hand-back interval followed by legal next action |
| `flight-story-queue-cpu-street-tell-1366x768-ru.png` | 1366×768 | ru | Same Story chapter, Street CPU | Same readable tell on Street |
| `flight-story-queue-cpu-street-steer-1366x768-ru.png` | 1366×768 | ru | Same Street Story run | Full canopy and shadow while relocating |
| `flight-story-queue-cpu-street-descent-1366x768-ru.png` | 1366×768 | ru | Same Street Story run | Descent at chosen destination |
| `flight-story-queue-cpu-street-landing-1366x768-ru.png` | 1366×768 | ru | Same Street Story run | Open landing pose |
| `flight-story-queue-cpu-street-after-1366x768-ru.png` | 1366×768 | ru | Same Street Story run | Recovery interval and live player answer verified |
| `flight-versus-cpu-tell-1366x768-ru.png` | 1366×768 | ru | Public Versus CPU, named grandma | Readable lift-off tell at game camera |
| `flight-versus-cpu-steer-1366x768-ru.png` | 1366×768 | ru | Same Versus CPU run | CPU mid-range relocation with full canopy |
| `flight-versus-cpu-descent-1366x768-ru.png` | 1366×768 | ru | Same Versus CPU run | Descent |
| `flight-versus-cpu-landing-1366x768-ru.png` | 1366×768 | ru | Same Versus CPU run | Legal landing pose |
| `flight-versus-cpu-after-1366x768-ru.png` | 1366×768 | ru | Same Versus CPU run | Post-flight hand-back and next action |
| `flight-free-practice-human-1366x768-ru.png` | 1366×768 | ru | `practice.html` Free Practice, human Grandma vs idle Boxer | Human chord crosses/steers against the practice dummy with full canopy |
| `flight-free-practice-cpu-tell-1366x768-ru.png` | 1366×768 | ru | Free Practice, human Boxer vs active CPU dummy Grandma | Active CPU starts flight at the wall-pinned mid band; full canopy tell |
| `flight-free-practice-cpu-steer-1366x768-ru.png` | 1366×768 | ru | Same Free Practice CPU run | CPU steering with canopy and floor shadow |
| `flight-free-practice-cpu-descent-1366x768-ru.png` | 1366×768 | ru | Same Free Practice CPU run | Descent |
| `flight-free-practice-cpu-landing-1366x768-ru.png` | 1366×768 | ru | Same Free Practice CPU run | Open landing |
| `flight-free-practice-cpu-after-1366x768-ru.png` | 1366×768 | ru | Same Free Practice CPU run | Recovery window and next action |
| `flight-training-moment-steering-frozen-1280x1500-ru.png` | 1280×1500 | ru | DEV training, frozen mid-steering, exported moment | `umbrellaFlight` record and airborne steering pose in live view |
| `flight-training-moment-restored-landing-1280x1500-ru.png` | 1280×1500 | ru | Fresh page imports the exported moment and continues to landing | Restored live flight starts release descent and lands cleanly |

## Automated coverage

- `scene-lab/tests/grandma-umbrella-flight.test.ts` (10 tests) covers the
  catalog, grants, policy paths, pinned checksums/ledger/lossless WebP/runtime
  manifest/#1134 calibration, chord priority and denied states on both
  seats/facings, manual neutral timeout and early release, wall/altitude bounds,
  startup/landing/mid-flight interruption, zero contact damage, crossing and
  facing update, KO/round-end cleanup, snapshot/descent restore, Free Practice
  moment copy, real serialized replay reproduction with held buttons, named CPU
  policy in both seats/difficulties and boundaries/denied alternatives/priority
  preservation, released `mfc-queue` Story route, and the game-camera prop/shadow
  framing at the altitude ceiling.
- `scene-lab/tests/grandma-umbrella-flight.spec.ts` (11 project-applicable tests:
  10 desktop + 1 mobile, with 11 skipped counterpart-project guards) drives real
  keyboard, API-emulated pad and real CDP touch input, public Versus two-human
  P2 facing left and CPU route, Animation Viewer whiff-only staging and pause
  guide, all required viewports/rotation/English HUD/200% zoom, live Story
  Queue CPU on Warmup and Street, active Free Practice human + CPU, and the
  exported/imported training moment continuation.
- `npm run check` from `scene-lab/` passed after merging `origin/main`
  (#1144 Low Tumble): typecheck (`tsc --noEmit` + `fighter-handoffs`), ESLint,
  model tests `3091` pass / `0` fail, production build.
- Browser run after merging `origin/main`: `PREVIEW_PORT=4317 DEV_PORT=4318
  MU_BOXER_PAGE_ORIGIN=http://127.0.0.1:4317
  MU_BOXER_DEV_ORIGIN=http://127.0.0.1:4318 npx playwright test
  tests/grandma-umbrella-flight.spec.ts tests/grandma-low-tumble.spec.ts` —
  44 entries, `22` passed / `22` skipped by existing project guards / `0`
  failed (`grandma-umbrella-flight.spec.ts` alone: `11` passed / `11` skipped).
  Private harness ports with ownership markers verified the served checkout
  build; no temporary config is committed.

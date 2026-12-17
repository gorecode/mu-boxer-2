# Issue #887 — Animator two-paw claw pounce release

Release of `animatorClawPounce` on top of the #886 registered four-pose set and
the merged #884 Air Wheel art/pose slice. Air Wheel activation remains with
#885; the two moves have separate registered clips and input routes.

## Contract

- **Input and guide:** held Up + Light from a grounded standing Animator
  (`W/↑ + J` by default, pad/mobile `↑ + УДАР`) starts `animatorClawPounce`.
  The shared controls guide lists the recipe; the Animator touch panel exposes
  `up` alongside the shared controls. Plain Light alternation, crouch kick and
  rear-kick high kick keep their routes.
- **Flight:** 0.15 s low-crouch windup (`pose 1`), 0.7 s parabolic flight while
  holding the exact `windup` cel (`pose 2`), one 1/120 s touchdown `slash` cel
  (`pose 3`), `slash` recovery 0.1167 s and crouch recovery 0.26 s. Open-space
  root motion is 420 px peak elevation and 560 px forward displacement,
  measured from the shared action clock; `motion.move` and the 140 px body gap
  clamp walls and bodies. `slide` records the spent displacement for snapshots.
- **One committed contact:** the shared claw zone
  `{ left: 160, bottom: 117.9, right: 274.8, top: 241.1 }` is live on the flight
  and touchdown cels as one strike index. The first eligible contact on ascent,
  descent or touchdown resolves once (20 damage, mid, push 90, hitstun 0.45,
  stop [0.065, 0.09], heavy, lift 0). A block consumes the same single strike.
  On the contact step the drawing switches to `slash` (`pose 3`) and stays
  there through hitstop and until landing; an unspent touchdown plays the same
  slash once, resolving only a legal landing contact or a whiff. Ordinary hit
  interruption clears the action so gravity and reactions proceed normally.
- **Pose and rendering:** `registeredDraw` and the hurt resolver follow the
  registered `animatorClawPounce` pose set; frame 3 holds on the hit step.
  Recovery has no active hitbox.
- **Named CPU:** `ANIMATOR_ROUTES` gains priority-9 `clawPounce` for a standing
  target in the approach band above high-kick range and within
  `range + pounce.distance`, or as a punish against a recovering target in the
  same reach. Crouching/airborne targets, absent grants and excessive distance
  are negative choices; consecutive pounces do not start back-to-back.
  Reachability declarations include the route; both CPU seats use it.
- **State:** pause, hitstop, retry, snapshot restore and replay carry the flight
  and `slide` state; `RULES_IDENTITY_VERSION` is 82 (81 is the merged Air
  Wheel registration).

## Chromium Canvas evidence

Captured from the tested PR head in `/home/enikey/projects/mu-boxer-workers/worktrees/deepseek-9a3273cf-632e-4066-b9e5-f61af7a62b00/scene-lab` with `PREVIEW_PORT=4871 DEV_PORT=4872 npx playwright test tests/animator-claw-pounce-release.spec.ts`.

| File | Viewport / project | Locale | State |
| --- | --- | --- | --- |
| `practice-keyboard-ascent-1366x768-ru.png` (+ `-canvas.png`) | 1366×768 desktop | ru | Public Practice free Animator vs idle Boxer; real keyboard W+J starts pounce; `windup` cel (`pose 2`) in flight (`y > 150`), root advanced. |
| `practice-keyboard-contact-1366x768-ru.png` (+ `-canvas.png`) | 1366×768 desktop | ru | Same run on the contact step: `slash` (`pose 3`) visible in air, Boxer HP 180/200 after one 20-damage strike; returns to stance after recovery. |
| `practice-touch-flight-360x800-ru.png` | 360×800 mobile | ru | Public Practice free Animator; real two-finger touch `up` + `light`; Up button visible in the panel; `pose 2` flight at `y > 100`. |
| `animator-story-host-pounce-1366x768-ru.png` | 1366×768 desktop | ru | Story QA host (`tests/fixtures/animator-shopfront.html`) through the real fight screen; CPU Animator opens its Shopfront approach with the pounce and holds `pose 2` in flight. |
| `story-cpu-ascent-1366x768-ru-canvas.png` / `.png` | 1366×768 desktop | ru | Public `game.html` with `mu-boxer.campaign` at stage `animator`; Story CPU Animator on Shopfront; held `pose 2` at `y > 250`. |
| `story-cpu-descent-contact-1366x768-ru-canvas.png` / `.png` | 1366×768 desktop | ru | Same Story fight: CPU pounce contact after the apex (`t >= 0.5`), `slash` at `y > 100`, Boxer HP 180/200 on Street, later touchdown observed. |
| `stage-ascent-contact-1600x900.png` | 1600×900 desktop | ru | Scoped production stage (`tests/fixtures/animator-claw-pounce-stage.html`), real `PvPRound`, catalog and Shopfront `FightRenderer`; gap 520 ascent contact, `pose 3`, target HP 180. |
| `stage-descent-contact-1600x900.png` | 1600×900 desktop | ru | Scoped stage; gap 740 descent contact, `pose 3`, target HP 180. |
| `stage-mirrored-contact-1600x900.png` | 1600×900 desktop | ru | Scoped stage; Animator in p2 facing left, gap 520 contact, `pose 3`, root moved left, target HP 180. |
| `stage-flight-apex-1600x900.png` | 1600×900 desktop | ru | Scoped stage open arc near apex: `y > 400`, exact `windup` (`pose 2`) held, target untouched (HP 200). |
| `stage-empty-landing-1600x900.png` | 1600×900 desktop | ru | Scoped stage at empty touchdown: `y = 0`, `slash` (`pose 3`) plays once, target HP 200, no hit event. |

Visual review: the action reads as the low crouch, high forward arc holding
the paws-behind windup drawing, full-claw slash facing the target at contact,
and grounded slash at empty touchdown; the HUD confirms a single 20-point
Street hit, and the touch controls remain reachable around the Canvas.

## Verification

- `npm run check` — typecheck, ESLint (including architecture boundaries),
  all 2101 unit tests and production build passed.
- `node --test tests/animator-claw-pounce-runtime.test.ts` — catalog and arc
  validation, grounded Up+Light input in both seats, preserved controls,
  measured 560×420 parabola and wall/body caps, ascent/descent/blocked/touchdown
  single-resolution, pose changes on contact and through hitstop, response
  window and whiff punish, mid-flight interruption, pause/hitstop/retry,
  snapshot and replay.
- `node --test tests/animator-policy.test.ts` — fixed-step declaration witness
  and policy route audit, pounce approach/punish choice, negative cases,
  bounded Warmup/Street sustained encounters with readable blocking response,
  and both CPU seats.
- `PREVIEW_PORT=4871 DEV_PORT=4872 npx playwright test tests/animator-claw-pounce-release.spec.ts tests/animator-claw-pounce.spec.ts tests/animator-air-wheel.spec.ts`
  — 10 passed, 6 skipped (project/desktop-mobile filtering); includes the
  public Practice keyboard/touch smoke, public Story Shopfront CPU pounce,
  scoped stage captures, and the #886/#884 art regressions.

# Issue #885 — Animator Air Wheel release

Release of `animatorAirWheel` on top of the #884 registered six-cel set,
approved `handoff/animator/air-wheel-v1` cels/storyboard/GIFs at `aa8ebc69`
and the existing Animator. The move is one grounded standing special for human
players and the named `animator` CPU in Story P2 and both supported
Versus/Practice CPU seats.

## Contract

- **Input and guide:** double Forward (relative to facing) + Lead Kick from a
  grounded standing Animator (`→ ×2 + N` for default P1 keyboard, equivalent
  pad direction double-tap + Lead Kick, real touch two Forward taps + the
  shared Lead Kick button) starts `animatorAirWheel` through the existing
  directional history. The shared move guide/pause reference prints the recipe.
  Down + Lead Kick keeps the #842 crouch kick, Rear Kick keeps the #849 high
  kick, Up + Light keeps the #887 claw pounce, plain Light keeps the existing
  left/right alternation, and a crouched, airborne or guarded press never
  stores a delayed Air Wheel.
- **Hop and cels:** grounded `spring` compression (0.15 s windup) then one
  bounded forward hop with parabola height 245 and forward budget 420, peaking
  between the boots and returning to the floor at the final
  `animatorAirWheel` landing cel. All six approved drawings play in order:
  `spring → near-kick → rising-far → far-kick → return-near → folded spring →
  four-point landing`; the final landing cel starts at 0.65 s and both strike
  windows close by 0.50 s, before landing. Shared `motion.move`/wall/body
  separation caps travel and `action.slide` records spent displacement; an
  ordinary hit interrupts the action and normal physics carries the fall.
- **Two independent boots:** the measured near-leg zone
  `{left 58.9, bottom 29.8, right 242.5, top 147.6}` resolves strike 0 (12
  damage, mid, push 60, hitstun 0.40, stop [0.05, 0.075]) and the higher far
  boot zone `{left 78, bottom 144.6, right 234.1, top 278.5}` resolves strike 1
  (14 damage, high, push 90, hitstun 0.45, stop [0.06, 0.085]); reaction
  `heavy`, lift 0. Existing multi-strike bookkeeping allows at most one
  resolution per boot per execution; guard, hit and whiff are evaluated
  independently at each real contact (blocking the near boot can be followed by
  the far boot hitting if guard drops, and a far-window-only hit resolves once).
  The landing recovery is vulnerable: a full whiff leaves no Air Wheel damage
  and the Boxer's lead kick interrupts the landing recovery as a real punish.
- **Named CPU and bounded reuse:** `ANIMATOR_ROUTES` gains `airWheel`
  (priority 13) for a standing target just beyond the high-kick band and inside
  the measured far-boot contact reach (593.1), outside the high-kick band and
  outside pounce priority range. The route is compiled into
  `ANIMATOR_POLICY_PATHS`/`ANIMATOR_POLICY_ABILITIES` and `policyRouteAudit`;
  it refuses crouching/airborne/reeling/out-of-range targets and a missing
  grant. The route waits one free step where both seats have no action,
  reaction, stun or recovery stop, so the free-practice safe boundary stays
  available for re-staging/swapping seats. After a start it cannot repeat
  consecutively and observes a 2.5 s reuse interval; Warmup and Street
  sustained pressure keep ordinary routes, one real held block, and a real
  Rear Kick punish while the Air Wheel stays bounded. The existing high-kick
  witness at its own band is preserved.
- **State and rules:** pause, hitstop, retry, training snapshot continuation
  and replay carry the hop/slide/contact state; `RULES_IDENTITY_VERSION` is 83.

## Chromium Canvas evidence

Captured from the tested PR head in
`/home/enikey/projects/mu-boxer-workers/worktrees/deepseek-9a3273cf-632e-4066-b9e5-f61af7a62b00/scene-lab`
with `PREVIEW_PORT=4891 DEV_PORT=4892 npx playwright test tests/animator-air-wheel-release.spec.ts`.

| File | Viewport / project | Locale | State |
| --- | --- | --- | --- |
| `practice-keyboard-windup-1366x768-ru.png` (+ `-canvas.png`) | 1366×768 desktop | ru | Public Practice free Animator vs idle Boxer; real keyboard double Forward + N starts the Air Wheel; grounded spring compression (`pose 0`, `y = 0`), HUD 200/200 Boxer. |
| `practice-keyboard-near-boot-1366x768-ru.png` (+ `-canvas.png`) | 1366×768 desktop | ru | Same run: airborne near boot (`pose 1`, `y > 120`), Boxer still untouched before the contact. |
| `practice-keyboard-far-boot-1366x768-ru.png` (+ `-canvas.png`) | 1366×768 desktop | ru | Same run: high far boot contact (`pose 3`), both independent strikes resolved 12 + 14, Boxer 174/200 and HUD «2 УДАРА ПОДРЯД · −26 HP». |
| `practice-keyboard-landing-1366x768-ru.png` (+ `-canvas.png`) | 1366×768 desktop | ru | Same run: planted four-point landing (`pose 5`, `y = 0`) after both windows closed; returns to idle. |
| `practice-touch-air-wheel-360x800-ru.png` | 360×800 mobile | ru | Public Practice free Animator; real two-finger-pipeline touch taps Forward ×2 + Lead Kick (`ПЕРЕДНЯЯ НОГА · N` visible with all direction/attack controls); airborne kick on the Canvas. |
| `story-cpu-windup-1366x768-ru.png` (+ `-canvas.png`) | 1366×768 desktop | ru | Public `game.html` Story stage `animator` on Shopfront; player Boxer walked to the wall, held guard and punished the high-kick windup with a real Rear Kick; CPU Animator (219/240 after the punish) answers from the legal advancing gap with the grounded Air Wheel windup (`pose 0`, `y = 0`). |
| `story-cpu-far-boot-contact-1366x768-ru.png` (+ `-canvas.png`) | 1366×768 desktop | ru | Same Story fight: CPU Air Wheel far boot (`pose 3`, `worker-contacts` includes `1`) meets the held guard at action time ≥ 0.35 s; Boxer stays 200/200 HP and guard drops to 73 %; visible answer window and block feedback. |
| `story-cpu-landing-1366x768-ru.png` (+ `-canvas.png`) | 1366×768 desktop | ru | Same Story fight: CPU lands planted in the four-point cel (`pose 5`, `y = 0`) on Shopfront. |

Visual review: the grounded spring compression, airborne near boot, higher far
boot and four-point landing all read on the real Shopfront Canvas in order; the
near and far boots are visibly at distinct heights, the mouse/boxer guard
feedback and 73 % guard meter confirm the blocked far boot, and the mobile
touch controls remain visible and reachable around the canvas. No approved
drawing was regenerated or repainted.

## Verification

- `npm run check` — typecheck, ESLint (including architecture boundaries),
  all unit tests and production build passed.
- `node --test tests/animator-air-wheel-runtime.test.ts` — hop tuning
  validation, mirrored double-forward command precedence and preserved
  attacks/guide/touch routes, open-space x/y flight in both seats/facings,
  body/wall caps, two-contact hit/damage, held guard, independent near-block /
  far-hit, far-window-only hit, late-guard response window, full whiff with
  real landing punish, hitstop/pause/interruption/retry, training snapshot
  continuation and replay.
- `node --test tests/animator-policy.test.ts` — production-policy witness for
  every Animator scoring grant in both seats and facings, route audit, Air
  Wheel legal/negative setups, bounded Warmup/Street pressure with real block
  and Rear Kick punish, Story P2/Versus/Practice CPU starts, and the
  free-practice safe-boundary witness after an exchange.
- `PREVIEW_PORT=4891 DEV_PORT=4892 npx playwright test tests/animator-air-wheel-release.spec.ts`
  — 3 passed, 3 skipped (project filtering): public Practice keyboard and
  touch, shared guide, and public Story Shopfront CPU Air Wheel with captures.

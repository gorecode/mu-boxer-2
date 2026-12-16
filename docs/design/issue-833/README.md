# Issue #833 — Animator guards and crouched-hit evidence

All captures are the real Chromium fight canvas, RU locale, on the stand
(`fight.html`) with the registered `animator` identity staged on the first
seat; the tested revision is the PR head SHA. The screenshots are the
`.arena-shell` element (868 × 488) at a 1366 × 768 viewport.

## Registry witnesses (paths)

- Unit (fixed-step, `scene-lab` `node --test`): `scene-lab/tests/animator-fighter.test.ts`
  — the guard and crouched-hit registration bindings and their measured
  envelopes; the certified `animator-defense-v1` ledger (SHA-256 of the pinned
  `movement-defense-v1` sources, lossless VP8L runtime WebP, `rgba_matches_source`);
  the shared guard control drawing the two distinct approved guards and
  returning through the #830 crouch to idle on both seats and facings; a real
  blocked low attempt (block event, guard meter spent, blockLow pose, no
  crouched-hit context); an unblocked low hit that entered from crouch drawing
  the dedicated cel through the whole reaction even after the established
  crouch reset, with pose contact geometry, damage and both facings; a standing
  hit, a guarded low and a guard break keeping the shared fallback; and a
  knockdown keeping the #830 fall/ground poses with the context cleared before
  the next exchange.
- Manifest validity: `scene-lab/tests/sprite-sets.test.ts` (the `animator`
  set with its eight pinned frames), ledger
  `assets/prototypes/gameplay/animator-defense-v1/runtime-assets.json`.
- Browser (Playwright, `scene-lab/tests/animator-fighter.spec.ts`, desktop
  project): the guard transitions under real keyboard input, the touch panel
  smoke route (pointer-held block plus held down, release to crouch and idle),
  and the unblocked low hit capture on the Shopfront canvas. The Boxer's low
  stages through the training preview because the shipped stand has no CPU
  boxer policy and no second human seat; the staged move runs the real contact
  pipeline against the crouched Animator.

## Screenshots (this directory)

| File | Witness |
| --- | --- |
| `animator-guard-high-p1-1366x768-ru.png` | Held guard under real keyboard input: the standing guard cel — both mitts over the temples, the ears pinned back — on the mirrored first seat. The blue arc is the renderer's own guard indicator (`render.ts` guard overlay), not a test overlay. |
| `animator-guard-low-p1-1366x768-ru.png` | Down held with the guard: the distinct crouching guard cel — the mask at the floor, both mitts over the head. |
| `animator-low-hit-crouched-p1-1366x768-ru.png` | An actual unblocked Boxer low against the crouched Animator: the dedicated hurt-low cel — the mask and shoulders jerked back, the free mitt dropped, the rear supports still low on the floor — with the ordinary damage applied (90 → 79). |

## Review notes

- Both guards keep the approved anchors and scale of the pinned handoff; the
  mirrored first seat and the unmirrored second seat draw the same registered
  artwork (asserted in the unit suite and the second-seat browser staging).
- The crouching guard silhouette stays low (envelope top below 300 logical px);
  the standing guard collides with its own three-band measured envelope.
- The crouched hit reads as a recoil, not a knockdown: the supports stay on the
  floor line and the pose returns to the ordinary crouch under held down once
  the reaction settles.
- The measured contact envelopes come from the pinned source cels themselves
  (alpha ≥ 128 silhouette banded by height, mapped through the handoff anchor
  and scale): guard-high bands at 130/300/495.1, guard-low at 135/217.3,
  hurt-low at 200/348.6 logical px.

# Issue #842 — Animator crouching two-foot kick evidence

The four approved cels come from the owner-selected earlier B preview pinned at
[`handoff/animator/crouch-kick-b-v2`](../../../handoff/animator/crouch-kick-b-v2/README.md)
revision `63da09036d42861544196ddaeac58fed46765425` (source cels, registration,
checksums and both preview GIFs). The export ledger is
[`animator-crouch-kick-integration/runtime-assets.json`](../../../assets/prototypes/gameplay/animator-crouch-kick-integration/runtime-assets.json);
`export_runtime.py` verifies the pinned hashes, writes pixel-exact lossless WebP
at the handoff's own anchors and scales, and measures each cel's contact
envelope on the Animator's shared world-height splits.

## Runtime registration

- Runtime order: `kick-b-lean` → `kick-b-load` → `kick-b-press` →
  `kick-b-extend`, at Animator poses 19–22 after the #843 claw-swipe cels
  (the kick joined the shared set after #843 landed on main; the pin and its
  registration are unchanged).
- Each cel keeps its pinned handoff anchor and scale (lean/load 0.77,
  press/extend 0.62) on the shared root: the anchor rests on the normal floor
  line, so the mitts stay planted at the root while the boots drive forward.
  The reach comes from the staged drawings — the extend boot tip measures
  615.7 px forward — and the root is planted; no advance is declared.
- The command is the existing crouch + Lead Kick convention (Down + N on
  keyboard, the shared pad button, the shared touch crouch + kick buttons): a
  declared Lead Kick route that resolves the grounded Down press to
  `animatorCrouchKick` through the shared melee route table (`crouched`,
  standalone, hold) and the shared gate. A standing or airborne press keeps the
  plain Worker mapping, whose kick kinds stay ungranted refusals.
- The staged cadence plays as authored: lean 120 ms, load 120 ms, press 100 ms
  build the push, the extend holds the one 180 ms two-boot contact, and the
  return replays press 90 ms, load 100 ms, lean 130 ms back into the crouch.
  The GIF's standing entrance and tail are presentation holds and are not
  staged. The GIF's stage placements (per-frame anchor x) are preview staging,
  not game movement.
- The contact zone follows the drawn boots: `{left 450, bottom 100,
  right 615.7, top 290}` on the extend cel only — one melee zone, one contact
  per use, both boots resolving together. The zone starts at the boots' base,
  so a target pressed against the mitts sits behind the strike.
- The outcome copies the existing grounded crouch kick (#680) as the provisional
  tuning reference: damage 13, `low` level, push 35, hitstun 0.34,
  stop [0.045, 0.07], an ordinary `light` reaction, no lift, no launcher.
- The measured boot tip exceeds the former ±600 combat-local box bound, so the
  catalog's box bound and the editor's `celLimits` widen to ±650; no approved
  drawing was scaled or repainted.
- `RULES_IDENTITY_VERSION` bumps to 74 (the combined identity after #843's
  73). WIP scope holds: `picker: false`,
  `roster: false`, no named CPU policy — the stand's neutral CPU starts nothing.

## Automated witnesses

From `scene-lab/`:

- `node --test tests/animator-crouch-kick.test.ts` covers the certification
  ledger, the registration bindings, activation from the held crouch in both
  seats and facings, standing/airborne refusal, both contact boundaries
  (catalog range and the point-blank band behind the boots), the legal low
  guard and the standing guard pass, the one-resolution two-boot window, the
  contact-frame/drawing agreement, hitstop, held/released Down recovery,
  whiff and pushback, the shared commands of the other fighters, the training
  moment round-trip, the guide/touch/viewer exposure and the rules identity.
- The full `npm run check` also covers the shared registry, editor/profile
  limits, snapshot codecs and the per-fighter guide projections.
- `npx playwright test tests/animator-crouch-kick.spec.ts` drives the real
  Chromium Canvas on Shopfront with live keyboard input, the training standing
  guard, the DEV viewer's hit/block/whiff outcomes with a real held low guard,
  and the touch stand with a real multi-touch crouch + kick gesture.

The captures are generated from the PR head. The PR records its exact SHA and
check results.

## Captures

Desktop captures use a 1366 × 768 CSS viewport, RU locale and Shopfront; the
touch capture uses the mobile project's 390 × 844 viewport. The live stand and
viewer stages both face the actor right, so the comparison mirrors the live
extend frame to the pinned preview's own facing (the #832 convention).

| File | State |
| --- | --- |
| `animator-kick-extend-p1-1366x768-ru.png` | Full viewport at the two-boot extend contact on the stand, mirrored (P1 faces right): both boots reach the target's low band. |
| `animator-kick-push-off.png` | Native Canvas raster at the push-off cel (pose 17): both mitts planted behind, boots driving forward. |
| `animator-kick-extend.png` | Native Canvas raster at the extend contact cel (pose 18). |
| `animator-kick-return-crouch.png` | The registered crouch resumed after recovery with Down held. |
| `animator-kick-low-guard-p1-1366x768-ru.png` | The always-guarding training dummy reads the live low line, crouches under the kick and keeps it out. |
| `viewer-animator-kick-hit.png` | DEV viewer hit outcome on the real model at the move's own contact distance. |
| `viewer-animator-kick-block.png` | DEV viewer block outcome against the partner's real held low guard. |
| `viewer-animator-kick-whiff.png` | DEV viewer whiff outcome at the far distance. |
| `animator-kick-touch-390x844-ru.png` | The shared touch crouch + Lead Kick buttons driving the same kick, returning into the held crouch. |
| `comparison-against-pinned-kick-b.jpg` | The pinned v2 contact still beside the live extend frame at one scale; the live side is mirrored to the pinned facing for the comparison only. |

## Visual review notes

The pinned registration and all live captures were inspected together: the
silhouette of the extend cel matches the pinned v2 contact still (both mitts on
the floor behind the body at an angle, both boots reaching forward together),
the per-cel anchors put the mitts on the shared floor line through lean → load
→ press → extend → press → load → lean, the character's scale stays consistent
across the two pinned scales (mitt width measured equal), and the facing flip
mirrors both art and contact geometry. The live extend frame lands the boots on
the target's low band, the push-off reads as the same load behind the planted
mitts, and the return path plays the same push back into the crouch. No
approved drawing was regenerated or repainted.

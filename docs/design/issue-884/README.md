# Issue #884 — Animator Air Wheel art and pose registration evidence

The owner-approved Air Wheel package is pinned at
[`handoff/animator/air-wheel-v1`](../../../handoff/animator/air-wheel-v1/README.md)
(revision `aa8ebc696321ac8eb7361bf6d8bc188cd8d4a0ad`). The six left-facing RGBA
sources are verified against the package `SHA256SUMS` and the handoff
registration; the reproducible exporter
`assets/prototypes/gameplay/animator-air-wheel-v1/export_runtime.py` writes
pixel-exact lossless WebP frames, and its `runtime-assets.json` ledger records
source/runtime SHA-256, the converted registration, the measured alpha
envelopes, the two extended-leg strike zones and the landing contact
inspection.

This is the art/pose slice only: production grants, input and CPU selection
ship with the companion release task #885. The Animator's grants, commands,
touch inputs and named CPU policy are untouched, and no combo recipe names the
move; the recorded-move encoding stays explicitly empty for it.

## Runtime registration

| Cel | Source | Size | Anchor | Scale | Clip role / duration |
| --- | --- | --- | --- | --- | --- |
| 0 | `spring.png` | 768×512 | (443, 465) | 0.765 | Windup 70 ms + 80 ms — takeoff rise |
| 1 | `near-kick.png` | 768×512 | (391, 473) | 0.765 | Active 150 ms — first strike, extended patched near leg |
| 2 | `rising-far.png` | 768×512 | (384, 498) | 0.765 | Settle 80 ms — the leg exchange, non-striking |
| 3 | `far-kick.png` | 768×512 | (402, 501) | 0.765 | Active 120 ms — second strike, the far boot |
| 4 | `return-near.png` | 768×512 | (379, 462) | 0.765 | Recovery 80 ms — retraction |
| 5 | `landing.png` | 768×512 | (376, 462) | 0.765 | Recovery 180 ms — the four-point landing |

The clip stages spring → near-kick → rising-far → far-kick → return-near →
spring (folded descent) → landing, then the ordinary stance takes over; the
approved idle (scale 0.414, anchor (504.5, 1516)) and the four-point crouch
(scale 0.422, anchor (785, 1005)) are reused from the registered base set with
their existing bindings. `RULES_IDENTITY_VERSION` is 80: the catalog gains the
clip, envelopes and zones as art/pose data while every grant, command and CPU
decision stays exactly as shipped.

## Anchor conversion (preview staging → the shared renderer convention)

The pinned registration stages airborne cels by the pelvis anchor and the
landing by the floor contact, while the shared renderer maps one manifest
anchor per cel to the fighter root — the support point that rests on the floor
when grounded and carries the fighter's height while airborne. Every airborne
cel therefore keeps the pinned pelvis anchor x and moves the anchor to that
cel's own support line, the lowest visible pixel of the drawing
(`sole_above_anchor = 0`, the same convention the grounded Animator cels and
the #849 high kick register). The landing cel keeps its pinned floor anchor.

The converted registration reads the pinned preview `frameSchedule` as one
smooth leap arc of root heights above the floor:
80.1 → 191.1 → 240.5 → 245.5 → 214.6 → 159.8 → 131.2 → 72.1 → 0. The root
leaves the floor at takeoff, peaks between the two kicks, never dips below the
floor and returns exactly onto it at the four-point landing. Both the exporter
and `scene-lab/tests/animator-air-wheel.test.ts` re-derive this arc from the
committed artifacts.

## Strike zones and the landing contact inspection

- The first strike rides the extended patched near leg of the near-kick cel:
  `{left 58.9, bottom 29.8, right 242.5, top 147.6}` — measured from that
  leg's alpha silhouette in the window x [60, 314], y [276, 460], clear of the
  tucked far boot (which stays behind the zone's rear edge) and of the balance
  mittens.
- The second strike rides the higher far boot of the far-kick cel:
  `{left 78, bottom 144.6, right 234.1, top 278.5}` — measured in the window
  x [80, 300], y [110, 330], clear of the folded near leg below.
- The exchange, retraction, folded descent and landing are non-striking
  drawings: they carry no hit zone.
- Landing inspection (where the mittens and boots meet the floor): the second
  mitten is the deepest contact at the registered floor line (source y 463 on
  the pinned anchor y 462); the first mitten and both boots rest 11–12 world
  px above it exactly as drawn — the hands absorb the fall while the folded
  feet stay clear of the floor. `boot_rest_world_px` is recorded in the ledger
  and asserted in the test.

## Provisional combat tuning (art/pose slice)

The schedule needs a catalog move to stage, so it carries provisional family
values pending #885's production tuning: the first strike damage 12 at `mid`
level, the second damage 14 at `high`, push 60/90, hitstun 0.40/0.45, stop
[0.05, 0.075] / [0.06, 0.085], `reaction` heavy, `lift` 0 (not a launcher).
Both strikes block like every `mid`/`high` melee. These values are not
production grants — nothing in the game resolves the move yet.

## Automated witnesses

From `scene-lab/`:

- `node --test tests/animator-air-wheel.test.ts` — source and runtime
  checksum certification, converted registration and support-line anchors,
  measured hurt bands and both strike zones, the landing contact inspection,
  the leap-arc derivation, clip/registration bindings, both facings through
  the shared resolver, the two-strike resolution windows, and the art/pose
  boundary (no grant, no command route, no recipe).
- `npx playwright test tests/animator-air-wheel.spec.ts` — the scoped staging
  fixture below: the real manifest, the real lossless WebP assets, the shared
  pose registration resolver and the real Shopfront `FightRenderer` at normal
  scale in both facings.

## Browser captures (this directory)

All captures are the fixture's 1600×900 canvas at normal scale (raster 1,
reduced motion so stills carry no strike-arc cue), Shopfront, from the tested
PR head SHA. The staging positions are the pinned preview's `frameSchedule`
converted through the runtime anchors.

| File | Witness |
| --- | --- |
| `air-wheel-storyboard-comparison.png` | The six pinned storyboard panels beside the runtime captures: loaded crouch, takeoff, first boot, exchange, second boot and the grounded landing. |
| `air-wheel-loadedCrouch-facing-left.png` | The reused approved crouch on the floor at the staged approach. |
| `air-wheel-takeoff-facing-left.png` | The compact tucked spring just off the floor (root 80.1). |
| `air-wheel-firstBoot-facing-left.png` | The patched near boot extended to the target at the apex approach (root 240.5). |
| `air-wheel-exchange-facing-left.png` | The non-striking leg exchange (root 214.6). |
| `air-wheel-secondBoot-facing-left.png` | The far boot riding high at the descent (root 159.8). |
| `air-wheel-landing-facing-left.png` | The four-point landing with the root on the floor; mittens at the floor line, boots resting as drawn. |
| `air-wheel-secondBoot-facing-right.png` | The mirrored facing through the same resolver: the identical source, anchor and scale. |
| `air-wheel-idle-scale-reference.png` | The rendered approved idle at the floor for the visual scale comparison. |
| `air-wheel-idle-scale-reference-mirrored.png` | The same idle at the mirrored facing. |

## Visual review

The captures were reviewed against the pinned storyboard and GIF: the loaded
crouch, takeoff, both alternating boots, the exchange and the four-point
landing read in order; the rabbit's mask, costume and limb scale stay
consistent with the rendered idle and planted crouch at both facings; the
boots do not grow between the cels; the airborne root follows the leap arc and
the landing puts the mitten contact on the floor line. The storyboard's
recoiling Boxer illustrates the contact outcome; the fixture keeps the target
at its staged position because reactions are production behavior (#885). No
approved drawing was regenerated or repainted — the WebP encodings are
pixel-exact lossless copies of the pinned sources, verified byte-for-byte
against the decoded source RGBA in the exporter and re-certified by hash in
the node test.

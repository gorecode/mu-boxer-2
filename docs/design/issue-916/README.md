# Issue #916 — Animator crouch-jump bite cels

Registration of the owner-approved handoff `handoff/animator/hop-bites-v1`
(revision `d33fe3aa025c6743227cf23c35325460c48f26f7`, all `SHA256SUMS`
verified). The art slice registers the drawings and their measured geometry;
the grants, input and CPU selection belong to the companion runtime task #917.

## Registered sets

Two separately registered four-cel pose paths, each reusing the canonical
grounded crouch as its launch pose and the identical recovery tuck that the
#895 edge-return registration already owns:

| Set | Index | Pose | Source | Size | Anchor (support line) | Scale |
| --- | --- | --- | --- | --- | --- | --- |
| `animatorHopDart` | 0 | crouch | `feral-base-v1/frames/crouch.png` (approved runtime `animator-2.webp`) | 1536×1024 | (785, 1005) | 0.422 |
| `animatorHopDart` | 1 | dartOpen | `hop-bites-v1/frames/dartOpen.png` | 740×842 | (414, 822) | 0.445 |
| `animatorHopDart` | 2 | dartBite | `hop-bites-v1/frames/dartBite.png` | 855×691 | (622, 668) | 0.445 |
| `animatorHopDart` | 3 | tuck | `edge-return-v3/frames/exit.png` (approved runtime `animator-edge-return-2.webp`) | 660×815 | (234, 796) | 0.49 |
| `animatorHopRise` | 0 | crouch | `feral-base-v1/frames/crouch.png` (approved runtime `animator-2.webp`) | 1536×1024 | (785, 1005) | 0.422 |
| `animatorHopRise` | 1 | riseOpen | `hop-bites-v1/frames/riseOpen.png` | 672×740 | (390, 717) | 0.457 |
| `animatorHopRise` | 2 | riseBite | `hop-bites-v1/frames/riseBite.png` | 641×769 | (284, 746) | 0.477 |
| `animatorHopRise` | 3 | tuck | `edge-return-v3/frames/exit.png` (approved runtime `animator-edge-return-2.webp`) | 660×815 | (234, 796) | 0.49 |

The four handoff cels are pixel-exact lossless WebP; the reused cels are byte
copies of the approved runtime drawings. Every cel keeps its pinned per-source
scale and support-line anchor (`sole_above_anchor` 0 for all eight: the pinned
anchor sits on the lowest visible pixel row, the same convention the Air Wheel
and edge-return sets use). No cel is resized, re-anchored or cropped. No
intentional registration adjustment was made against the handoff.

The exporter `assets/prototypes/gameplay/animator-hop-bites-v1/export_runtime.py`
writes the cels, the manifest entries, the catalog geometry and the ledger
`runtime-assets.json`; re-running it is idempotent.

## Head scale (world units, without ears or teeth)

The handoff pins the skull span per pose; the world head width rides the pinned
scale. The canonical crouch is 347 px × 0.422 = 146.4; the approved band used
by the size check (#893) is 144.0–149.0:

| Cel | Skull span | Scale | World width |
| --- | --- | --- | --- |
| crouch (canonical) | 347 | 0.422 | 146.4 |
| dartOpen | 329 | 0.445 | 146.4 |
| dartBite | 328 | 0.445 | 146.0 |
| riseOpen | 320 | 0.457 | 146.2 |
| riseBite | 307 | 0.477 | 146.4 |
| tuck (shared, #895) | 301 | 0.49 | 147.5 |

All eight cels sit inside the band; the negative control shrinks every cel by
0.82 (≈18 %) and every shrunken width (≈120–121) falls below the band, so the
check detects the size regression #893 fixed.

## Jaw contact envelopes

Measured visible fangs (pale-ivory connected groups, brightness ≥ 175 and
channel spread ≤ 40 — tighter than the ground-bites rule so the pink fur
highlights of the airborne cels stay out of the bounds), in the shared root
convention — forward positive, mirrored facing identical with the sign flipped:

| Clip | Pose | Fangs forward | Fangs height | Contact envelope (`jaw`) |
| --- | --- | --- | --- | --- |
| dart | dartBite | 181.1..229.6 | 161.1..183.3 | left 181.1, bottom 161.1, right 237.6, top 183.3 |
| rise | riseBite | 50.6..97.3 | 272.4..299.1 | left 50.6, bottom 272.4, right 105.3, top 299.1 |

Each envelope covers the measured fangs and extends 8 world px past the leading
tip. The two contacts are distinct silhouettes: the dart bite closes clearly
further forward than the rise bite (right 237.6 vs 105.3) at a lower height
(top 183.3 vs 299.1), and the rise bite closes clearly above the dart bite.
The open jaws carry measured fangs but no contact envelope; the recovery tuck
and the crouch carry none.

## Fixed-camera captures (real renderer, Shopfront arena, 1600×900)

`scene-lab/tests/fixtures/animator-hop-bites-stage.{html,ts}` stages both
chains through the shipped manifest, the shared pose registration resolver and
the real `FightRenderer`, following the pinned preview schedule beat by beat
(the staged root, its elevation and the action time come from the ledger
`previewStaging` record; the Boxer witness stands at the pinned cue point and
is the game sprite, while the GIF comparison draws its own hand-drawn boxer).
All 13 beats per variant are staged and asserted; the committed files document
the key beats:

- `hop-bites-dart-beat-00-crouch-1600x900.png` — the canonical crouch launch.
- `hop-bites-dart-beat-01-dartOpen-1600x900.png` — the open dart jaw mid-flight.
- `hop-bites-dart-beat-06-dartBite-1600x900.png` — the forward contact jaw.
- `hop-bites-dart-beat-07-dartBite-1600x900.png` — the recoil beat.
- `hop-bites-dart-beat-09-tuck-1600x900.png` — the shared recovery tuck.
- `hop-bites-dart-beat-12-crouch-1600x900.png` — the crouched landing.
- `hop-bites-rise-beat-0*` … — the same beats for the rising bite
  (`05-riseBite` is its contact beat).
- `hop-bites-dart-bite-mirrored-1600x900.png`,
  `hop-bites-rise-bite-mirrored-1600x900.png` — both contacts in the mirrored
  facing.
- `hop-bites-canvas-comparison-dart-contact-3200x900.png`,
  `hop-bites-canvas-comparison-rise-contact-3200x900.png` — the pinned
  fixed-scale comparison rebuilt on Canvas: variant A left half, variant B
  right half, both at the unchanged world scale and floor.
- `hop-bites-gif-frame-dart-contact.png`,
  `hop-bites-gif-frame-rise-contact.png` — the corresponding frames of the
  pinned GIF comparison (decoded with PIL for this record).

The spec `scene-lab/tests/animator-hop-bites.spec.ts` asserts every staged
beat: the resolved cel, its manifest registration, the anchor at the pinned
preview coordinates, the mirrored facing at the mirrored root, and the
rendered fangs inside the recorded source window against the ledger bounds in
both facings (tolerance 10 world px for the renderer's resampling). The pinned
GIFs are verified structurally in `scene-lab/tests/animator-hop-bites.test.ts`:
13 frames at 1040×427, per-frame delays equal to the pinned holds in 10 ms
units, and the slow encoding reusing every frame's compressed data
byte-identically at four times the delays.

## Evidence paths

- Exporter (Python/PIL): handoff checksums, pixel-exact lossless WebP, alpha
  bounds, hurt bands, pose bounds in both facings, skull spans, fang detection
  and jaw envelopes — `assets/prototypes/gameplay/animator-hop-bites-v1/`.
- Unit tests (Node): registration resolution, manifest and geometry equality,
  ledger checksums, reused runtime bytes, head-size band and the 18 % control,
  jaw envelope mirroring and distinctness, GIF structure —
  `scene-lab/tests/animator-hop-bites.test.ts`.
- Browser evidence (Playwright/Chromium Canvas): staged beats, anchors, both
  facings, rendered fangs — `scene-lab/tests/animator-hop-bites.spec.ts`.
- Visual review: the captures above were reviewed by the implementing agent
  against the pinned GIF frames.

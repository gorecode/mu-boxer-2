# Issue #907 — Animator standing and crouching Light bite cels

Registration of the owner-approved v3 handoff `handoff/animator/ground-bites-v3`
(revision `c098995783bb54118030cfba7519849109c6e13b`, all `SHA256SUMS` verified).
The art slice registers the drawings and their measured geometry; the catalog
move, grants, input and strike zones belong to the companion release task #908.

## Registered sets

Two separately registered three-cel pose paths, each reusing the canonical
Animator idle or crouch as its neutral pose:

| Set | Index | Pose | Source | Size | Anchor (floor) | Scale |
| --- | --- | --- | --- | --- | --- | --- |
| `animatorStandingBite` | 0 | idle | `feral-base-v1/frames/idle-0.png` (approved runtime `animator-0.webp`) | 1024×1536 | (504.5, 1516) | 0.414 |
| `animatorStandingBite` | 1 | open jaw | `ground-bites-v3/frames/standingOpen.png` | 1024×1536 | (504.5, 1516) | 0.414 |
| `animatorStandingBite` | 2 | snapped bite | `ground-bites-v3/frames/standingBite.png` | 1142×1378 | (588, 1288) | 0.48 |
| `animatorCrouchingBite` | 0 | crouch | `feral-base-v1/frames/crouch.png` (approved runtime `animator-2.webp`) | 1536×1024 | (785, 1005) | 0.422 |
| `animatorCrouchingBite` | 1 | open jaw | `ground-bites-v3/frames/crouchingOpen.png` | 1536×1024 | (785, 1005) | 0.422 |
| `animatorCrouchingBite` | 2 | snapped bite | `ground-bites-v3/frames/crouchingBite.png` | 1559×1009 | (843, 873) | 0.425 |

The four handoff cels are pixel-exact lossless WebP; the two neutral cels are
byte copies of the approved runtime drawings. Every cel keeps its pinned
per-source scale and floor anchor (`sole_above_anchor` 0; the crouching open jaw
sits one source pixel below the pinned anchor, like the canonical crouch
drawing). No cel is resized, re-anchored or cropped: the enlarged teeth are part
of the approved drawing.

The exporter `assets/prototypes/gameplay/animator-ground-bites-v3/export_runtime.py`
writes the cels, the manifest entries, the catalog geometry and the ledger
`runtime-assets.json`; re-running it is idempotent.

## Head, shoulder and support comparison (world units, shared root)

| Chain | Pose | Head width | Nose forward | Shoulder forward | Supports forward |
| --- | --- | --- | --- | --- | --- |
| standing | idle / open | 144.9 | 87.1 | −75.6 | 137.7, −135.4 |
| standing | bite | 146.9 | 202.6 | 28.3 | 137.3, −145.9 |
| crouching | crouch / open | 146.4 | 176.0 | 37.1 | 253.0, 120.9, −151.1 |
| crouching | bite | 146.6 | 245.7 | 92.2 | 266.1, 126.2, −158.5 |

- Head width (exclusive of teeth and ears, from the manual landmarks) stays
  inside the approved v3 bands: 144.9–146.9 standing, 146.4–146.6 crouching.
- The open jaw does not move the body: its landmarks, supports and registration
  are identical to the canonical stance.
- The snap carries torso, neck and head forward together (nose +115.4 standing,
  +69.7 crouching; shoulder +103.9 / +55.1) while every support stays within
  13.1 world px of its planted position — the authored lean, no sliding root.
- The rejected v2 scales (`previousStanding` 0.61, `previousCrouching` 0.485)
  put the same head pixels at 213.5 / 168.3 world units and inflate the stance
  spread beyond the planted tolerance, so the check used here detects the size
  regression (#893).

## Jaw contact bounds

Measured visible fangs (pale-ivory groups inside the manual head window), in the
shared root convention — forward positive, mirrored facing identical with the
sign flipped:

| Chain | Pose | Forward | Height | Contact envelope (`jaw`) |
| --- | --- | --- | --- | --- |
| standing | open | 46.6 … 102.9 | 370.1 … 421.9 | — |
| standing | bite | 158.4 … 216.0 | 345.6 … 376.3 | left 158.4, bottom 345.6, right 224.0, top 376.3 |
| crouching | open | 124.5 … 190.3 | 105.9 … 161.2 | — |
| crouching | bite | 193.8 … 257.6 | 86.7 … 115.2 | left 193.8, bottom 86.7, right 265.6, top 115.2 |

The contact envelope covers the measured fangs and extends 8 world px past the
leading tip, the same margin the claw pounce uses. The standing jaw rides the
upper body band; the crouching jaw rides the low band. The browser spec reads
the same fangs back from real Canvas pixels in both facings.

## Captures

All captures in this directory are the scoped fixture's 1600×900 Shopfront
canvas at normal scale on one unchanged camera, from this branch:

- `ground-bites-standing-neutral-1600x900.png`, `…-open-…`, `…-bite-…`
- `ground-bites-crouching-neutral-1600x900.png`, `…-open-…`, `…-bite-…`
- `ground-bites-standing-bite-mirrored-1600x900.png`,
  `ground-bites-crouching-bite-mirrored-1600x900.png` — the same registered
  drawings on the mirrored first seat.

## Art-slice boundary

No catalog attack, grant, command route or combo recipe names either chain. The
playable Animator kit, the production policy and every shipped move witness are
untouched; `RULES_IDENTITY_VERSION` 87 covers the added catalog geometry.

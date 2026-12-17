# Issue #886 — Animator two-paw claw pounce artwork and poses

The owner-approved v3 package is pinned at
[`handoff/animator/claw-pounce-v3`](../../../handoff/animator/claw-pounce-v3/README.md)
(revision `9521fdd8f9ba491b722d561faa01097e97a24009`). `SHA256SUMS`
passes for the whole handoff. The reproducible exporter
`assets/prototypes/gameplay/animator-claw-pounce-v3/export_runtime.py`
writes the separate four-pose `animatorClawPounce` set and its
`runtime-assets.json` ledger records source/runtime SHA-256 hashes, decoded
pixel digests, registration, alpha bounds, hurt bands and claw geometry. No
approved drawing was regenerated or repainted.

## Registered move-specific pose set

The new set carries the exact windup and slash sources alongside the existing
approved idle and crouch drawings, in the v3 registration order:

| Pose | Drawing | Source | Runtime | Size | Foot-line anchor | Scale | Hurt bands |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | idle | `feral-base-v1/frames/idle-0.png` (`1800ec00`) | `animator-claw-pounce-0.webp` (exact copy of `animator-0.webp`) | 1024×1536 | (504.5, 1516) | 0.414 | existing idle envelope |
| 1 | crouch | `feral-base-v1/frames/crouch.png` (`1800ec00`) | `animator-claw-pounce-1.webp` (exact copy of `animator-2.webp`) | 1536×1024 | (785, 1005) | 0.422 | existing crouch envelope |
| 2 | windup | `claw-pounce-v3/frames/windup.png` (`49304713…`) | `animator-claw-pounce-2.webp` (pixel-exact lossless WebP) | 820×887 | (475, 798) | 0.515 | 3 measured alpha bands |
| 3 | slash | `claw-pounce-v3/frames/slash.png` (`543f008d…`) | `animator-claw-pounce-3.webp` (pixel-exact lossless WebP) | 954×887 | (580, 814) | 0.515 | 3 measured alpha bands |

- All four manifest frames equal the v3 `registration.json` poses; idle and
  crouch reuse the approved runtime drawings byte-for-byte and keep their
  existing measured envelopes unchanged.
- The three measured hurt envelopes are:
  - windup: `[-74.2..101.5 × 0..130]`, `[-133.4..172.5 × 130..300]`,
    `[-148.3..134.4 × 300..369.3]`
  - slash: `[-79.8..207.5 × 0..130]`, `[-115.4..266.8 × 130..300]`,
    `[-148.8..149.3 × 300..375.9]`
- The registry maps the set to `animatorClawPounceCount = 4` in
  `sprite-sets.ts`, the `animatorClawPounce` loader file pattern, the
  `ANIMATOR_POSE_REGISTRATION` clip and the
  `combatData.geometry.animatorClawPounce` table. `RULES_IDENTITY_VERSION`
  bumps to 80 because the catalog geometry and pose set change.
- The windup and slash sources keep the provided left-facing scale 0.515 and
  their alpha-classified silhouette bounds; both visible crowns stay close
  (369.3 vs 375.9 world px) with the same head and mitten proportions as the
  approved art.

## Foot-line anchors and preview placement

`registration.json` anchors are measured on the visible foot line: for windup
and slash `anchorY` equals the bottom of the visible alpha bounds (and for the
approved idle and crouch too), so `sole_above_anchor = 0`. The shared renderer
places the frame anchor at `(f.x, arena.ground - f.y)` (`drawSpriteDraw` /
`spriteMatrix`), so the same slash drawing appears in the air at the v3 rise or
descent roots and sits on the floor at touchdown with `f.y = 0`. Both airborne
poses share the 0.515 scale and the common anchor baseline; the standard facing
transform mirrors both normally. With the v3 preview path (`start x=1350`,
`apex x=1070 / elevation 420`, `landing x=790 / elevation 0`) the complete
visible art remains inside the 1600×900 arena at the upper and horizontal
extremes.

## Eligible contact geometry (for companion release #887)

- **Windup** is not an active strike: it carries no `hit` zone. Its two visible
  mitten clusters sit behind the root with only partial claws:
  - upper: forward range `-126.69..-113.815`, height `218.875..249.26`
  - lower: forward range `-122.055..-109.695`, height `137.505..173.04`
- **Slash** is the committed strike with two visible full claw fans forward
  (1,167 and 1,550 ivory claw pixels versus 130 and 168 partial windup pixels):
  - upper full claw tip: leading alpha forward `266.77`, ivory tip `264.195`,
    height `186.43..241.02`
  - lower full claw tip: leading alpha forward `229.175`, ivory tip `226.085`,
    height `117.935..176.645`
- Because the shared melee catalog allows one active hit box per cel, the
  committed strike's one contact zone covers both full claw fans and extends
  8.03 px beyond the furthest leading tip:
  `{ left: 160, bottom: 117.9, right: 274.8, top: 241.1 }` (the eventual
  `range` would read `274.8 + 65 = 339.8`). The ledger carries this box and
  both claw-tip measurements under `hit` and `clawTips` for #887.
- Runtime action timing, input handling and named CPU use are intentionally
  absent from this change: no move, grant, command or CPU route was added.

## Preview captures and visual review

Captured through the real `FightRenderer` on the Shopfront plate in scoped
Chromium (`tests/animator-claw-pounce.spec.ts`, fixture
`tests/fixtures/animator-claw-pounce-preview.html`), 1600×900 native canvas,
RU document locale, desktop project. The fixture adds a preview-only cel table
only because the production pounce action belongs to #887.

| File | State |
| --- | --- |
| `animator-claw-pounce-idle-1600x900.png` | Approved idle at the v3 start position (`x=1350`, ground). |
| `animator-claw-pounce-crouch-1600x900.png` | Approved crouch at the v3 start position (`x=1350`, ground). |
| `animator-claw-pounce-windup-apex-1600x900.png` | Windup at the upper extreme (`x=1070`, elevation 420): both mittens behind the back with partial claws, full ears/boots in frame. |
| `animator-claw-pounce-slash-apex-1600x900.png` | Slash at the upper extreme (`x=1070`, elevation 420): both mittens forward with full claws, complete silhouette. |
| `animator-claw-pounce-windup-right-1600x900.png` | Windup at the right horizontal extreme (`x=1350`, elevation 109.37): full art inside the right edge. |
| `animator-claw-pounce-slash-landing-1600x900.png` | Slash at the left horizontal extreme / grounded touchdown (`x=790`, elevation 0): grounded strike silhouette with complete claws. |
| `animator-claw-pounce-slash-rise-contact-1600x900.png` | Exact v3 rise contact (`x=1277.2`, elevation 190.01, Boxer at 1031.52). |
| `animator-claw-pounce-windup-descent-1600x900.png` | Exact v3 descent windup (`x=862.8`, elevation 190.01, Boxer at 616.48). |
| `animator-claw-pounce-windup-mirrored-p1-1600x900.png` | Mirrored p1 facing: windup at elevation 420. |
| `animator-claw-pounce-slash-mirrored-p1-1600x900.png` | Mirrored p1 facing: grounded slash. |
| `comparison-against-pinned-v3.jpg` | Top: pinned v3 storyboard panels; bottom: the corresponding captures from this change. |

Visual review against the pinned v3 storyboard and both full-speed and slow
GIFs: the windup keeps both mittens behind the back with only short partial
claws, the slash projects both distinct mittens forward with the full claw
fans, the character's head/mitten/limb proportions and costume match the
approved art, the grounded landing sits on the floor with its shadow, and the
full silhouette stays inside the 1600×900 frame at the upper and horizontal
extremes in both facings. Idle and crouch render the unchanged approved
drawings alongside the new poses. No independent visual review was required
by #886.

## Verification

- `node --test tests/animator-claw-pounce.test.ts` — source/checksum/runtime
  certification, decoded digest presence, alpha bounds, four-pose registration
  and geometry, windup/no-strike and slash/two-claw contact checks, foot-line
  anchor placement at airborne and grounded roots, mirroring in both facings
  through the real resolver, and no runtime action/input/CPU registration.
- `PREVIEW_PORT=4397 DEV_PORT=4398 npx playwright test tests/animator-claw-pounce.spec.ts --project=desktop`
  — Chromium decode of the four runtime images (width, height, transparent
  pixels, alpha bounds, alpha and opaque pixel digests, exact reuse of approved
  idle/crouch), plus the scoped Shopfront captures above with anchor/scale/
  facing assertions.
- `npm run check` — typecheck, lint, all 2081 unit tests and the production
  build.

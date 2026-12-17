# Issue #890 — Animator brick toss art and registration evidence

The owner-approved brick toss package is pinned at
[`handoff/animator/brick-pocket-v3`](../../../handoff/animator/brick-pocket-v3/README.md)
(revision `dbe55290b595601684ec2c3ba0a83602f4c0a80f`). The five left-facing
RGBA throw cels and the chipped masonry brick prop are verified against the
package `SHA256SUMS` and the handoff registration; the reproducible exporter
`assets/prototypes/gameplay/animator-brick-pocket-v3/export_runtime.py` writes
pixel-exact lossless WebP frames, and its `runtime-assets.json` ledger records
source/runtime SHA-256, the pinned registration, the measured alpha envelopes,
the planted-boot sole spans and the release glove that anchors the launch
origin. The reused idle copies the approved `animator-0.webp` runtime cel from
`handoff/animator/feral-base-v1` (revision `1800ec00e14931162d522e40727aedf7098ddf55`).

This is the art/registration slice only: grants, input, the runtime launcher
and the named CPU use ship with the companion release task #891. The
Animator's grants, commands, touch inputs and named CPU policy are untouched,
no combo recipe names the move, and the recorded-move encoding stays
explicitly empty for it.

## Runtime registration

| Cel | Source | Size | Anchor | Scale | Clip role / duration |
| --- | --- | --- | --- | --- | --- |
| 0 | feral-base `idle-0.png` | 1024×1536 | (504.5, 1516) | 0.414 | Windup 120 ms — the covered-pocket hold |
| 1 | `search.png` | 768×512 | (403.5, 494) | 1.22 | Windup 140 ms — the covered pocket, empty mittens |
| 2 | `reveal.png` | 768×512 | (367.5, 494) | 1.22 | Windup 130 ms — the one brick in the right hand |
| 3 | `windup.png` | 1145×1374 | (539, 1283) | 0.48 | Windup 160 ms — the overhead windup, brick held high |
| 4 | `release.png` | 768×512 | (387.5, 493) | 1.22 | Active 170 ms — the empty release, `animatorBrick` launches here (#891) |
| 5 | `follow.png` | 609×646 | (331, 621) | 0.91 | Recovery 260 ms with the settle — the bent follow-through back to stance |

The clip stages idle → search → reveal → windup → release → settle → idle,
then the ordinary stance takes over. The moving beats keep the pinned preview
dwell times (140/130/160/170/200 ms per `registration.json`); the opening
covered-pocket hold is shortened from the preview's 330 ms loop dwell to a
120 ms beat because the move starts on input. Every cel keeps its pinned
support-line anchor — the pinned anchors already sit on the lowest visible
pixel (`sole_above_anchor = 0`, the shared root convention) — and its pinned
scale, so no anchor conversion was needed, only certification. Both planted
boots carry the sole line through every adjacent frame: the exporter measures
two sole-band groups per cel (front boot ahead of the root, rear boot behind
it) and the node test re-asserts them.

The `animatorBrick` prop registers separately: 432×360, anchor (216, 180) —
the pinned drawing centre, the projectile spin center — scale 0.173, apparent
world size 71.3×59.0. It is not a fighter pose and carries no geometry table.

## Launch origin (the data #891 consumes)

The release cel's empty right mitten is measured in the pinned window
[148, 138, 238, 210]: alpha extent [154, 147, 238, 210], centroid (197.6,
183.7), leading edge ahead 284.9 world px, grip band heights 347.7..422.1.
The registered launch origin is the pinned preview release point (982.63,
408.86) converted to the shared root convention at the preview's `rabbitX`
1298 / ground 820: **ahead 315.4, height 411.1**, written to the catalog
section `brickToss.launch`. The exporter certifies it against the glove: the
origin sits 30.5 world px beyond the glove's leading edge — within a brick
half-length (35.64) of it, where the brick's centre leaves the grip — and
inside the grip's upper band. The pinned preview flight starts exactly at
that point, and its final flight sample touches only the visible head of the
standing target (`sampledContactPixels` all == head); the runtime keeps normal
guard and hurt zones and owns the real flight (#891).

## One brick through the transition

`search.png` and `release.png` show empty mittens (the ledger records the
search pocket window and the release glove window); `reveal.png` and
`windup.png` show the same drawn brick in the right hand (the ledger records
the pinned brick windows [268, 228, 352, 312] and [340, 90, 580, 265]); the
release replaces the held drawing with the single independent `animatorBrick`
prop. The prop's apparent world size (71.3 world px long) matches the drawn
brick's held apparent size in both cels within perspective, and the drawing is
the same chipped masonry brick as the owner-approved Shopfront cutscene.

## Automated witnesses

From `scene-lab/`:

- `node --test tests/animator-brick-pocket.test.ts` — source and runtime
  checksum certification (including the feral-base idle), pinned registration
  and support-line anchors, measured hurt bands, both planted boots per
  adjacent frame, the release-glove launch origin cross-check, the pinned
  preview flight/contact proof, the preview timing schedule, the brick prop
  registration, clip/registration bindings, both facings through the shared
  resolver, and the art-slice boundary (no grant, no command route, no
  recipe, empty recorded-move encoding).
- `npx playwright test tests/animator-brick-pocket.spec.ts` — the scoped
  staging fixture below: the real manifest, the real lossless WebP assets,
  the shared pose registration resolver and the real Shopfront
  `FightRenderer` at normal scale in both facings, with the prop staged at
  the registered launch origin.

## Browser captures (this directory)

All captures are the fixture's 1600×900 canvas at normal scale (raster 1,
reduced motion so stills carry no strike-arc cue), Shopfront, from the tested
PR head SHA. The staging positions are the pinned preview's: the thrower root
at x 1298, the Boxer target at 405, ground 820, preview-faithful facing `-1`.

| File | Witness |
| --- | --- |
| `brick-pocket-canvas-strip.png` | The required short strip: the covered left hand (search), the right-hand windup and the single released prop at the glove, at game scale. |
| `brick-pocket-storyboard-comparison.png` | The six pinned storyboard panels beside the runtime captures. |
| `brick-pocket-search-facing-left.png` | The covered pocket: the empty right mitten searches underneath the covering left arm. |
| `brick-pocket-reveal-facing-left.png` | The one brick drawn in the right hand. |
| `brick-pocket-windup-facing-left.png` | The overhead windup, brick held high in the right hand. |
| `brick-pocket-release-facing-left.png` | The empty release art: the extended arm carries no prop. |
| `brick-pocket-releaseBrick-facing-left.png` | The released brick staged at the registered launch origin just past the glove. |
| `brick-pocket-releaseBrick-facing-right.png` | The mirrored facing through the same resolver: identical source, anchor and scale, mirrored grip. |
| `brick-pocket-settle-facing-left.png` | The bent follow-through settle. |
| `brick-pocket-settleBrick-facing-left.png` | The independent brick on the pinned preview arc away from the thrower. |
| `brick-pocket-idle-facing-left.png` / `brick-pocket-idle-scale-reference.png` / `brick-pocket-idle-scale-reference-mirrored.png` | The reused approved idle at the floor for the scale comparison, both facings. |

## Visual review

The captures were reviewed against the pinned storyboard and GIF: the covered
pocket, the one-brick reveal, the overhead windup, the empty release and the
bent settle read in order; the drawn brick is visible only in the reveal and
windup cels and the released prop is a single independent brick at the glove;
the rabbit's mask, costume and limb scale stay consistent with the rendered
idle at both facings; the boots stay planted through every staged cel and the
left/right arm ownership is continuous — the left mitten keeps covering the
hip while the right arm draws, winds up and releases. The storyboard's
recoiling Boxer and the shallow-arc contact illustrate the outcome; the
fixture keeps the target standing because reactions are production behavior
(#891). No approved drawing was regenerated or repainted — the WebP encodings
are pixel-exact lossless copies of the pinned sources, verified byte-for-byte
against the decoded source RGBA in the exporter and re-certified by hash in
the node test.

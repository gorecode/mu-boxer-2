# Angelika standing heavy · shoulder bump v1 (preview clip)

Preview clip for #1095 («Мы закрыты!» — a curt sideways ushering bump). Three new
drawings — load, contact, exit — are edited directly from the pinned Angelika
base kit (`handoff/fighters/angelika/base-v1` at `b5316424`): the lead forearm
piece is folded across the chest as one rigid piece about the elbow pivot, and
the contact/exit cels shear the whole upper body forward above the belt seam
(row-continuous, so no seam at the belt). Face, hair, robe palette, leggings,
slippers and both soles keep the master pixels; the idle opening is the exact
approved master cel.

[Overview](attacks-board.jpg) · [Registration, contact point and schedule](registration.json) · [Sprite preflight](preflight.txt)

| Move | Normal and slow GIF | Every pose, both facings |
| --- | --- | --- |
| Standing heavy · shoulder bump | [1×](gifs/shoulder-bump.gif) · [4×](gifs/shoulder-bump-slow.gif) | [Sheet](audit/shoulder-bump.jpg) |

## Read of the move

- **Load (tell, 300 ms)** — hand drawn in to the chest, weight settled: the long
  heavy tell the brief asks for.
- **Contact (130 ms)** — upper body driven forward over planted feet; the leading
  silhouette edge at shoulder/mid height is measured in `registration.json`
  (`contactPoints`, 70.7 world px forward, 208.5 world px high) for the future
  hit zone. One mid contact.
- **Exit (240 ms)** — the body eases back halfway and stays forward-leaning:
  the punishable recovery before the idle.

The schedule is the art-side proposal; combat timing, hit/hurt boxes and legal
motion are decided at integration, not by this preview.

## Checks run

- Project frame preflight (`check_frames.py`) passes for every cel: face, hair
  and slipper measurements land inside the pinned design-master tolerance bands
  (see `preflight.txt`; contact face = 21.31 world px vs master 22.12 — the
  forward shear shortens the diagonal projection slightly, expected).
- Material medians (skin / robe / leggings / slipper) recorded per cel in
  `registration.json`; pixels are inherited from the master, so no palette
  jump is possible by construction.
- Audit sheet shows every pose in both facings at the game camera (0.72) on a
  shared floor line, with measured segment ticks and the contact crosshair.
- Decoded both GIFs and inspected every frame: soles sit on the floor line,
  anchor math verified in the GIF renderer.

## Rejected methods

- Five zai/GLM-Image edit attempts (grey and white background, single and dual
  references, terse and detailed prompts) all broke the character identity
  (palette jump to cream leopard, face turned to viewer, added hair styles,
  shadows). Rejected per frame-preflight rules; no generated pixels are used.
- Rectangle-crop rotations of the forearm tore the sleeve outline; superseded
  by the alpha-hull piece cut that follows the drawn skin contour into the cuff
  band.

## Known divergences (for review)

- The folded forearm's cut edge over the chest is a clean skin contour with a
  stroked edge; the cuff ring below stays empty (reads as the withdrawn
  sleeve). Inspect at zoom on the audit sheet.
- The forward lean is a vertical shear, so vertical robe folds tilt slightly
  more than a perspective lean would; hatch direction inside the shear zone is
  inherited unchanged.
- The rear hand stays on the hip in every cel; only the lead arm tucks.

## Gate

Per the task: the approved clip must be recorded before any live grant wiring.
Registry wiring, DEV input recordings and combat checks follow after the clip
is approved and #1092 lands the shared `angelika` registry and base sprites.

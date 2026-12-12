# Officer light punches and JJ

| Move | Source cels | Preview |
| --- | --- | --- |
| Left light | `left-step`, `left-contact`, `left-recover` | [Left](preview/left.mp4) |
| Right light | `right-travel`, `right-contact` | [Right](preview/right.mp4) |
| JJ | Left into the same right light from the advanced stance | [JJ](preview/double.mp4) |

The five source PNGs face left and share the preview canvas `552 × 590`,
anchor `(326, 570)` and the existing Officer scale `1.07`. Each uses the existing
stance as its start or finish. The left has a short forward step. The lead foot
plants on contact and stays planted as the rear foot catches up.

The left PNGs show one continuous advance. The end stance is 34 source pixels
forward, about 36 arena pixels. Account for that advance once over the approved
footprints when registering cels against the moving fighter. The `reference/`
images show the unchanged stance and right punch already shifted to the final
position for the preview. Use the unshifted right source PNGs on the new stance
position in the real fight. The right punch has no authored forward step.

Use the [registration](registration.json) and the [footprint comparison](preview/footprints.jpg)
to check placement. Preview timings describe the art. Use the existing light
attack and combo rules for gameplay.

# Officer base combat poses

| State | File | Owner's selection |
| --- | --- | --- |
| Crouch | `frames/crouch.png` | A, unchanged from the first preview |
| Standing guard | `frames/block-high.png` | B, with the corrected palette |
| Crouching guard | `frames/block-low.png` | A, with a deeper knee and hip bend and the corrected palette |
| Normal hit reaction | `frames/hurt.png` | B, with the corrected palette |
| Falling | `frames/falling.png` | A, with the corrected palette |
| Grounded and KO | `frames/down.png` | A, with the corrected palette |

All six sprites face left and share anchor `(226, 570)` and the existing Officer
scale `1.07`. The falling and grounded canvases have extra width on the right
to show the body going down and back around the same anchor. `registration.json`
records dimensions, bounds and SHA-256 for each file.

The [game-scale preview](preview/approved.gif) begins with the existing Officer
stance. Its timings demonstrate the art. Use the existing combat windows for
the corresponding states. The [eye-line comparison](preview/eye-line.jpg) shows
the corrected low block beside the Boxer's shipped low block at their existing
scales. The Officer's feet stay at their registered contact points.

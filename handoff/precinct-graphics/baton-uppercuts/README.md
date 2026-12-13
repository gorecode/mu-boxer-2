# Officer baton uppercuts

The owner approved both revised arcs. Use the exact registered PNGs in `frames/` and the matching normal- and quarter-speed GIFs in `preview/`. The standing and crouching launcher each use their own four action drawings.

Every source cel faces left and shares a 692 × 590 canvas, ground anchor (466, 570), and game scale 1.07. Use the same registration when mirroring. Each move keeps its own two starting footholds fixed. The upright cel associated with the crouching version shares its planted crouch feet. Use it at the visible end of that preview sequence and transition into the existing standing control path per the game rules.

| Phase | Standing launcher | Crouching launcher | Visual duration |
| --- | --- | --- | ---: |
| Draw or rise | `draw` | `rise` | 90 ms |
| Ascending swing | `stand-sweep` | `rise-sweep` | 70 ms |
| Follow-through | `stand-finish` | `rise-finish` | 70 ms |
| Stow | `stow` | `rise-stow` | 60 ms |

Only the ascending swing is a candidate for contact. The 290 ms total covers the displayed action drawings. The 540 ms lead-in and 790 ms tail in the comparison GIFs are viewing holds. They are separate from move startup and combat recovery. Derive zones from the registered cels and apply the existing launch, guard, whiff, hitstop and pause contracts. Preserve the art, including the follow-through and grip, at runtime.

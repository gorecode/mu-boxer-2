# Officer baton heavy and two-hit chain

The owner approved the short baton art, the high first hit, and the cross-body turn into a return swing. The timing revision adds 20 ms to each preparation, contact, and stow drawing except the existing 60 ms reveal. `preview/single.mp4` and `preview/double.mp4` show the revised timing with a staged Boxer. `preview/sprite-check.jpg` shows every approved drawing. `registration.json` and `SHA256SUMS` record exact source files and playback.

All art faces left and shares a 692 × 590 canvas, ground anchor (466, 570), and game scale 1.07. `idle.png` is the canonical Officer idle widened 240 px on its left side for alignment, so the regular Officer idle can keep its own manifest. Keep both feet fixed and draw the mirrored facing from the same registration. The two visible contact tips are at (132, 121) and (129, 122), respectively. Use the actual stubby baton rather than a provisional animation or old long prop. Preserve the same hand throughout.

| Cel | Purpose | Duration |
| --- | --- | --- |
| `hidden-draw` | Reach behind the far hip | 120 ms |
| `reveal` | Reveal the baton on the far side | 60 ms |
| `first` | First high contact | 120 ms |
| `turn` | Carry the same baton across the torso for the return swing | 120 ms |
| `second` | Second high contact | 120 ms |
| `stow` | Return the baton behind the far hip | 120 ms |

The single plays hidden draw, reveal, first, and stow for 420 ms. The double plays hidden draw, reveal, first, turn, second, and stow for 660 ms when linked on time. Idle holds at the beginning and end of the MP4s are for preview only. The drive between the hits uses `turn`, with no idle, holster, or second draw. Contact drawing duration describes the visual hold. Each swing deals damage at most once under the game's combat rules.

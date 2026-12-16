# Animator · Approved first combat poses

The owner approved the feral Animator mockup and the final idle color correction. This is the first work-in-progress fight-stand milestone. It includes a two-cel idle, a deep crouch on four points, the airborne loss of footing, and the grounded side pose. The empty mittens keep the pose readable in the approved drawings. Costume identity comes from the [Animator title frame](https://gorecode.github.io/mu-boxer-2/scenes.html#scene=animator&t=39.8) and the [next scene's aftermath](https://gorecode.github.io/mu-boxer-2/scenes.html#scene=slider&t=3.0).

| State | PNG source | Preview |
| --- | --- | --- |
| Idle | [Cel 0, color master](frames/idle-0.png), [cel 1, final palette](frames/idle-1.png) | [Game-scale idle](idle.gif), [4× slow](idle-slow.gif), [still](idle-still.jpg) |
| Crouch | [Four-point crouch](frames/crouch.png) | [In-game scale comparison](pose-comparison.jpg) |
| Falling and down | [Airborne fall](frames/fall.png), [grounded pose](frames/down.png) | [Preview sequence](fall.gif), [4× slow](fall-slow.gif) |

`registration.json` uses logical 1600 × 900 coordinates with ground y820. The source cels are left-facing in the P2 mockup. Use current shared transforms for the other facing. The frame data identifies the two boot contacts and the alpha boundary. The airborne cel was previewed with its lowest boot 31 logical pixels above the floor. In the actual fall, check the selected cel against real simulation height and settle the grounded pose on the floor.

Idle music-free preview timing is a repeating 430 ms then 330 ms and uses the corrected cel 1. The fall GIF illustrates the two approved drawings. Its rests are preview durations. See `timing.json` and `color-check.json`.

The 1600 × 900 comparisons captured the shipped Chromium combat canvas at revision `d63b20bb7e53ddf19abe9febea8e0460a03be249` with local idle asset substitution and the shipped Shopfront arena. The runtime sees the Story dummy identity in that fixture. The chapter integration and the other base poses belong to later milestones. SHA-256 checksums identify the exact approved files.

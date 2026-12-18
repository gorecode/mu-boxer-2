# Slider base kit v2

The Slider (Неформал, registry ID `slider`) is the Underpass opponent after Animator. This package hands off stance A and the two revised guards with rock horns on both hands.

| State | PNGs |
| --- | --- |
| Idle | `poses/idle-a.png` |
| Walk | `poses/walk-1.png` through `poses/walk-4.png`, in that order |
| Crouch | `poses/crouch.png` |
| Guard | `poses/guard-standing.png` and `poses/guard-low.png` |
| Hurt | `poses/hurt.png` |
| Knockdown / KO | `poses/falling.png`, then `poses/grounded.png` |

Read [the registration](registration.json) for each PNG's anchor in source pixels and its scale in world units per source pixel. Maintain the walk cycle's near/far leg ordering and use the registered reverse playback for retreat. Reuse the grounded pose for KO. Any crop or runtime format conversion must preserve the world-space attachments and alpha silhouette. View the [full pose sheet](base-kit.jpg), [guard detail](guards.jpg), and [walk timing preview](walk.gif) with [4× slowdown](walk-slow.gif). The GIF timing and travel are concept evidence.

[Frame preflight](preflight.txt) checks the source PNGs against stance A. [SHA-256 inventory](checksums.sha256). [Story identity reference](https://github.com/gorecode/mu-boxer-2/blob/8fb2bedcda00506d975f3b3709977c28bd21640c/SLIDER_STORYBOARD.md). [Promotion #943](https://github.com/gorecode/mu-boxer-2/issues/943).

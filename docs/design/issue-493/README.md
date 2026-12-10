# Issue 493 — pause tap released just outside the chip

Against CPU, touch-owned P1. The finger presses **2 CSS px inside** the HUD
Pause chip's left edge, slides **5 px** (under the 10 px tap slop) so the point
is outside the chip, and lifts. Implicit pointer capture still delivers the lift
to the chip, so the base revision read the short travel as a tap and paused the
round. The fix also requires the lift's hit target to be the chip.

| Shot | Base revision `f147482` (bug) | Fix `9f30b04` |
| --- | --- | --- |
| `a1-*-outside-lift.png` | The round pauses from a lift outside the chip | The round keeps fighting; nothing is activated |

Viewports: `844x390` and `360x800`, RU, `hasTouch`, full viewport, state after
the gesture settles. Script: `scene-lab/tests/capture-issue-493.mjs`, which also
prints the hit test: the press hits the chip and the lift does not.

The same route is pinned with real Chrome touch in
`scene-lab/tests/versus-touch.spec.ts` (`#493`), together with the inside tap,
a longer drag, a cancelled gesture and the second-finger release gate.

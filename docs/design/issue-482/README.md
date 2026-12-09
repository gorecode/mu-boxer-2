# Issue 482 — second-finger tap on the Pause chip while a combat finger holds

Against CPU, touch-owned P1. One finger holds **БЛОК**; a second finger taps
the HUD Pause chip and lifts. Installed Chrome delivers the chip a trusted
`pointerdown` and `pointerup` and **no click** — the suppressed multi-touch
click — and the click-only chip ignored the tap, leaving the round fighting.

The captures reproduce the observed delivery as that pointer pair (real Chrome
touch for the held Block finger, the second finger's pointerdown/pointerup with
no click event). Same routes on the base revision `c5713e5` (`before/`) and on
the fix `d88818c` (`after/`), full viewports, RU, `hasTouch`.

| Shot | Base revision (bug) | Fix |
| --- | --- | --- |
| `a1-*-second-tap.png` | Round keeps fighting; the block finger holds, the chip never acts | Round pauses once: the card opens with the «Отпустите кнопки» release notice while Block is still down |
| `a2-*-after-lift.png` | Still fighting (nothing to consume) | The gate opens, the card keeps its menu panel, the round stays paused |
| `a3-*-fresh-resume.png` | — | A fresh Resume tap returns to fighting without replaying Block |

Viewports: `844x390` and `360x800`. Script: `scene-lab/tests/capture-issue-482.mjs`.
The acceptance route with the real two-finger Chrome touch pipeline is pinned in
`scene-lab/tests/versus-touch.spec.ts` (`#482`), which fails on `c5713e5` and
passes on the fix.

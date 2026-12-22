# Standalone move guide over the open DEV Training editor (#1044)

Full-viewport captures of the standalone fight page (`fight.html`) in Russian,
with the fight paused, Training enabled and its editor open, and the Pause →
Moves guide open. Before is `fe854c7c` (the base `origin/main`); after is
`dc0ddf67`.

| File | Viewport | State |
| --- | --- | --- |
| `before-training-guide-1366x768-ru.png` | 1366×768 | before: the sticky `.dev-options` row overlays the guide footer and intercepts 6/9 Back hit probes |
| `after-training-guide-1366x768-ru.png` | 1366×768 | after: the full guide and Back to Pause are above the hidden DEV row; 9/9 probes reach Back |
| `before-training-guide-1024x600-ru.png` | 1024×600 | before: the sticky `.dev-options` row covers the guide rows and Back; 0/9 probes reach Back |
| `after-training-guide-1024x600-ru.png` | 1024×600 | after: the full guide and Back to Pause are above the hidden DEV row; 9/9 probes reach Back |

In the before build, the guide is trapped inside the isolated arena while the
trailing `.fight-extras` sticky row has `z-index: 3`, so the row paints and
hit-tests above the spread. The after CSS hides `.fight-extras` while the guide
is open and lifts the isolated arena above the trailing document; closing the
guide restores the DEV row, its sticky behavior and the open Training editor.
The regression in `scene-lab/tests/fight-guide.spec.ts` drives both viewports
with the real Training toggle, grid hit-tests on `#guide-back`, a real pointer
Back click, Escape return and a working `#hitboxes` toggle after close.

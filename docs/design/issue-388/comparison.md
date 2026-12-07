# Issue #388: free practice at the 900px boundary — before/after

Fix revision: this branch (work on top of claim `84ae199`, main `514cbd8`).
Both stages captured by `scene-lab/tests/capture-issue-388.mjs` against the live
Vite build: Chrome touch context (`hasTouch`), reduced motion, RU locale,
`practice.html` → pause picker → «СВОБОДНАЯ ПРАКТИКА», real route without a fake
clock. `facts.json` in each folder holds the measured geometry and hit-tests.

## Before (claim revision, no fix)

- `free-top-900x650-ru.png` — 900×650: the full-width 16:9 canvas spans
  y=5..500 and paints over the panel rows; the direction row sits at y=427
  under the canvas (`facts.json`: `directionRowHit: "canvas"`). The screenshot
  shows the attack row peeking out from under the canvas while the direction
  row is fully covered.
- `free-top-900x661-ru.png` — 900×661: the arena keeps its natural height, the
  card collapses to a sliver and the touch window is 18px tall
  (`touchHeight: 18`), showing clipped button tops only; the direction row
  hit-tests to the page (`directionRowHit: "main"`).
- Neighbours (`free-top-901x650`, `free-top-1024x768`, `free-top-390x844`) are
  healthy before and after; they are recorded as the regression guard.

## After (the fix)

- `free-top-900x650-ru.png` — the arena keeps 16:9 inside its 1.5fr band
  (y=5..281, width 490.7), the card band shows the picker, the hint and the
  free-setup actions, the touch window (120px) shows the full direction row
  (y=475..523) plus the attack row; `directionRowHit: "button"`. The toolbar
  with the pause stays last.
- `free-walk-900x650-ru.png` / `free-walk-900x661-ru.png` — a held direction
  press walked the fighter ~107px with the panel rows intact.
- `free-bottom-backfist-900x650-ru.png` / `free-bottom-backfist-900x661-ru.png`
  — after scrolling the arsenal window to the bottom, «БЭКФИСТ» acts on the
  fully visible arena; the fighter's pose and the hit contact are on the frame.
- `free-pause-*-ru.png` — the pause layer with resume and both exits reachable
  at every captured size.
- `free-top-900x661-ru.png` — the same contract as 900×650 plus the masthead:
  full row window (`touchHeight: 120`), `directionRowHit: "button"`.

## Layout change in one paragraph

`@media (max-width: 900px)` free practice now gives the arena a flexible
1.5fr row and caps the shell width against the shared height budget
(`(100dvh - 190px) * 16 / 9 * 0.6` in the short branch, 250px budget with the
masthead in the tall branch), the same pattern the landscape and #374 tablet
layouts already use. The card keeps a 1fr band and scrolls as a whole, the
arsenal keeps a 120px window with a full direction row and scrolls the rest,
so every panel row stays clear of the canvas at any height in the range.

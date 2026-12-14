# Issue 726 — shared combat guide rows and touch groups

The before/after pairs below are full-viewport captures of the states the
acceptance names. Both runs used the same capture script
(`scene-lab/tests/capture-issue-726.mjs`), the same Chrome, `renderScale=0.25`,
and touch-capable contexts.

- `before/` — `main@b21e305448b8707e982d5243b5f7d44067263244`
- `after/` — this branch at the commit that carries this file

File names encode `<label>-<shell>-<state>-<size>-<locale>.png`:
`free` is the Free Practice page with the Officer driven in the free session,
`versus` is the CPU versus with the touch seat driving the Officer, `guide`
states show the pause card's guide list, `rotated` is the same open game after
`setViewportSize` swapped the axes, and `zoom` is the 200% UI fallback
(half-width viewport: 160×284 for practice, 195×422 for versus, where the game
page keeps its pre-existing `body { min-width: 320px }` floor from
`src/style.css`).

Observed differences: the versus guide rows adopt the shared wrap contract, so
a narrow card drops the command below the name instead of squeezing both spans
side by side; the practice 200% zoom fallback keeps the pause exit and the
picker inside the card. The touch panel composition, the sweep-group
co-visibility and the separators are unchanged.

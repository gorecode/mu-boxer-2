# Issue #464 — resume with a held touch pointer

Evidence for the versus release gate: in a 360×800 touch-owned CPU match, a
finger held on the right movement button must keep the pause card's resume
gated until the pointer lifts. Route: hold «→», press Escape, click Resume
with the mouse, then lift the finger and resume again.

- `before/` — revision `01d91be` (the claim commit, pre-fix). The pause path
  cleared the adapter's touch records, so Resume was enabled: `03` shows the
  round back in fighting with «→» still lit from the held finger, and `02`
  shows the pause card without the release notice.
- `after/` — revision `5c6bcee` (fix). The gate holds: `03` keeps the pause
  card open with «Отпустите кнопки, затем подтвердите продолжение» after the
  mouse click, and `04` shows the fresh resume after the finger lifted, with
  no held highlight stuck and no replayed input.

Every shot: full viewport 360×800, locale RU, real Chrome touch through CDP
`Input.dispatchTouchEvent` plus a real mouse click, desktop Chrome on Linux,
device scale 1. Produced by `scene-lab/tests/capture-issue-464.mjs` against
the revision's own source served by the Vite dev server.

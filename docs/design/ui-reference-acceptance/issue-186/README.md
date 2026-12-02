# Issue #186 — select the current move from a reference card

Evidence for «Анимации: выбирать текущий приём нажатием на карточку справочника».

- Before: `cc79905` (`origin/main`). After: `9e81192` (`feature/agent-issue-186`).
- Host: built `dist` (`npm run build`) served through `vite preview`, viewport
  1366×768 and 390×844, device scale factor 1, application locale ru (the DEV animations
  page has no EN locale). Chromium at `/usr/bin/google-chrome`.
- State: `animations.html?char=boxer&id=jab&out=block&side=-1&speed=0.5&zoom=2&t=0.3`
  — paused, block outcome, left view, 2× zoom, 0.5× speed.
- `catalog` stills: «СПРАВОЧНИК ПРИЁМОВ» expanded, first card scrolled into the viewport.
  Before has no card action or marker; after shows the «В ПРОСМОТРЕ» badge on «Джеб»
  and a 44 px «Показать в просмотре» action on every card, including the worker threats.
- `result` stills: the same attempt to select the fourth boxer card («Тяжёлый боковой»,
  right hand) on desktop and the second worker threat «Подсечка» on mobile. Before the
  arena stays on `Джеб`; after it shows `boxer:heavy-right:block` / `worker:sweep:block`
  at `t 0.000`, keeping the paused state, block outcome, left view, 2× zoom and 0.5×
  speed. The after activation scrolled the arena back into view by itself; in the before
  stills the arena was scrolled manually to show the unchanged main view. The DOM state
  and URL are asserted in `scene-lab/tests/animation-viewer-reference.spec.ts`.
- Keyboard `Enter`/`Space`, no double Space pause, stale card ids, reduced motion and
  mobile tap route are covered by the same spec; card id/hand/character mapping and
  stale ids by `scene-lab/tests/animation-viewer-reference.test.ts`.

## 200% zoom and 200% text

Checked with the built `dist` of the fix commit, real Chromium pointer clicks on the
`heavy-right` card action, same paused block/left/2×/0.5× state. Both runs keep
`boxer:heavy-right:block` at `t 0.000`, keep the page and the inner catalog free of
horizontal overflow (`scrollWidth == clientWidth`), keep the 44 px action and the
«В ПРОСМОТРЕ» marker inside the card, and do not overlap the marker with the title.

- Browser zoom 200%: 1366×768 window → 683×384 CSS viewport at DPR 2.
  `zoom200-1366x768-catalog.jpg` (cards before the click), `zoom200-1366x768-card.jpg`
  (selected card after the click), `zoom200-1366x768-result.jpg` (arena after the click).
- Text scaling 200%: every used font size doubled on a 1366×768 viewport.
  `text200-1366x768-card.jpg` (long «Тяжёлый боковой» title wraps, the marker moves to its
  own line inside the card instead of overflowing it), `text200-1366x768-result.jpg`
  (arena after the real click). This case caught and fixed a 42 px marker overflow before
  the 200% regression check was added to `animation-viewer-reference.spec.ts`.

# Practice lifecycle acceptance frames

Explicit briefing, readiness, result and quick retry on the practice page (issue #150).

- `before/`: `origin/main` at `c1454d3` (the branch base). Start ran the attempt immediately; after success or failure the arena stayed in `phase=fighting`, the toolbar said «ТРЕНИРОВКА», and retry/next shared the small card.
- `after/`: code commit `8130b64` (merge of `origin/main` `9914dd3`). The briefing waits for an explicit start, `ready` is the one-second readiness countdown, and `failure`/`success` are result stages with one focused primary action.
- Sizes: 1366×768, 390×844 and 844×390. Locale: RU. Reduced motion. Combo exercise.
- The frames are full-viewport captures from the built Playwright preview. `tests/practice.spec.ts` asserts the same stages, the result focus, the pad route, the disconnect pause and the clean retry input.

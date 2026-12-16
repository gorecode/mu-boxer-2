# Issue #822 — Unified fighter and arena selection acceptance

Before/after evidence for the unified Versus selection view. The view mounts
both selector groups once a mode is chosen and lets P1 preview and choose an
arena while the fighter picks are still in progress. Captures are full-viewport
Chrome screenshots through Playwright at device scale factor 1.

- **before** — `01c1d3ec6c81bcc9af9350912b9ced592562a809` (`main` before #822):
  after P1 confirmed, the screen showed only the fighter roster; arena choices
  did not exist until both fighters were ready. The old `arena step` capture
  shows the separate post-lineup screen with the default courtyard.
- **after** — `bb44dce5a11b49f159db3303bad6d0f6bab3955b` (implementation
  commit): the production `game.html` route with the shipped catalog. P1 has
  confirmed and selected the Shopfront arena while P2 is still choosing; both
  the fighter dock/roster and the arena preview/list/Start row stay mounted.
  The `arena step` capture shows both fighters ready with the default courtyard
  for direct comparison with the baseline; the CPU capture shows the open
  device-free opponent pick with the same unified view.

## Captured pairs

| Viewport | Locale | State | Before | After |
| --- | --- | --- | --- | --- |
| 1366×768 | ru | two humans, P1 ready, P2 choosing, Shopfront previewed | `before/p1-ready-1366x768-ru.png` | `after/p1-ready-1366x768-ru.png` |
| 390×844 | en | two humans, P1 ready, P2 choosing, Outside the Shop previewed | `before/p1-ready-390x844-en.png` | `after/p1-ready-390x844-en.png` |
| 844×390 | ru | short landscape, P1 ready, P2 choosing, Shopfront previewed | `before/p1-ready-844x390-ru.png` | `after/p1-ready-844x390-ru.png` |
| 320×568 | ru | narrow portrait, P1 ready, P2 choosing, Shopfront previewed | `before/p1-ready-320x568-ru.png` | `after/p1-ready-320x568-ru.png` |
| 768×1024 | ru | tablet portrait, P1 ready, P2 choosing, Shopfront previewed | `before/p1-ready-768x1024-ru.png` | `after/p1-ready-768x1024-ru.png` |
| 1920×1080 | ru | full desktop, P1 ready, P2 choosing, Shopfront previewed | `before/p1-ready-1920x1080-ru.png` | `after/p1-ready-1920x1080-ru.png` |
| 1366×768 | ru | two humans, both ready, default courtyard | `before/arena-step-1366x768-ru.png` | `after/arena-step-1366x768-ru.png` |

Additional after state:

- `after/cpu-pick-1366x768-ru.png` — production Against CPU visit with the own
  fighter confirmed, the device-free CPU opponent pick open (Worker), and the
  arena preview/list mounted beside the fighter selector.

## Scope

- This change owns the unified selection state, input ownership, Start gating,
  Random resolution, reopen/recovery behavior and the plain responsive
  composition. The stacked comic layout B and its visual-review pass remain the
  following layout task (#823).
- At the narrow 320×568 and 195×422 zoom viewports the large decorative
  fighter stage collapses to keep the fighter dock, arena preview/list, Back
  and Start reachable without page scroll; the lineup names, selectable
  fighter cards and seats remain mounted and usable.
- Artwork and names are the shipped production catalog assets; no new assets
  or LFS pointers were added.

## Verified by

- `npm run check` from `scene-lab/`: typecheck, lint, 1950 unit tests and the
  production build passed.
- Unit tests in `scene-lab/tests/versus-select.test.ts` and
  `scene-lab/tests/versus-arena-select.test.ts`: catalog build on mode,
  courtyard/first default, pre-ready P1 pointer selection without readying a
  fighter, two-human mirror/independent cursors, lock/unlock keeping the other
  pick and highlighted arena, P1 browsing during live P2 picks, CPU device-free
  picks and direction-before-arena order, stale/wrong token rejection, cancel
  and confirm priority, #803 reconnect recovery, single/zero eligible, one-shot
  controlled Random sequence, and preview/launch agreement through retry,
  rounds and rematch.
- Browser tests in `scene-lab/tests/versus-arena-select.spec.ts`: fixture and
  production-selector flows across the acceptance viewport matrix, long-list
  scrolling, rotation, 200% zoom, failed thumbnail fallback, zero-eligible
  unavailable/exit, Random retry, rematch/reselect, unified two-human and CPU
  selection, touch pre-ready arena choice and Back keeping the highlight.
- `versus-pads.spec.ts`: production-entry real keyboard plus API-emulated
  Standard gamepad two-human route, one explicit Start with the previewed
  arena and real plate request, and production CPU pad loss/reconnect recovery
  (#803). `versus-back-levels.spec.ts` covers shared confirm+cancel pulses at
  the ready arena and a confirm batch finishing the last fighter; both never
  start. `versus-touch.spec.ts` covers the production touch CPU route with
  pre-ready arena choice and previewed-arena launch.
- Regression browser runs: `versus-select`, `versus-comic`, `laptop-layout`,
  `versus-roster`, `versus-roster-reveal`, `versus-loading-exit`,
  `versus-menu`, `versus-escape`, `versus-cpu-pick-arrows`,
  `versus-controller-attribute`, `versus-seat-markers`, `seat-markers-capture`,
  `game-menu-pads`, `game-settings-gamepad`, `versus-hud-aria`,
  `fight-versus-acceptance`, `versus-cpu-match`, the production Versus arena
  step tests for all shipped arenas, and the full `versus-touch` spec passed.

# Issue #774 — Versus loading exit acceptance

Before/after evidence for the Versus loading card with `art/fight/manifest.json`
held back on the reported route (Settings → EN → Play Together → Against CPU →
P1 → Ready → Worker → Ready). Captures are full viewport screenshots from
production preview builds with the active locale and size in each filename.

- **before** — `28145e0` (fresh `main`): `#load-quit` stays `hidden`, the loading
  card shows only the disabled start button and preparation note, and Escape
  leaves the card in place. In English the hidden exit still carries the Russian
  initial text.
- **after** — `4adb022`: the localized `MENU` / `В МЕНЮ` exit is visible above the
  note, reachable at 44×44 CSS px, and activates with mouse, keyboard and touch.
  Leaving routes through the match quit transition, aborts the pending load and
  returns focus to `#versus` in the main menu; releasing the old manifest cannot
  start the abandoned match or request images. A fresh Versus launch reaches the
  live countdown.

## Captured pairs

| Viewport | Locale | State | Before | After |
| --- | --- | --- | --- | --- |
| 1366×768 | en | manifest held, Versus loading | `before/versus-loading-en-1366x768.png` | `after/versus-loading-en-1366x768.png` |
| 390×844 | ru | manifest held, Versus loading (touch) | `before/versus-loading-ru-390x844.png` | `after/versus-loading-ru-390x844.png` |

The recovery screen is unchanged and keeps its retry and menu actions:
`after/versus-load-error-ru-1280x800.png`.

## Additional checks

The after build was also captured and inspected at 320×568, 844×390 (including
rotation from the open 390×844 card), 768×1024, 1920×1080, desktop 200% zoom
(683×384) and touch 200% zoom (195×422). At every checked size the exit stays
visible, inside the arena and hit-testable, and the preparation note remains
inside the arena. At 320×568, 844×390, 768×1024, 1366×768 and 1920×1080 there
is no horizontal overflow; at the 195×422 200% touch viewport the page keeps its
pre-existing 320px minimum width, while a compact narrow-width rule keeps the
button, exit and note all visible within the arena.

Automated coverage lives in `scene-lab/tests/versus-loading-exit.spec.ts` and
the `#456` loading assertion in `scene-lab/tests/versus-cpu-match.spec.ts`.

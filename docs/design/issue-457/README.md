# Story fight: live combo callout placement (#457)

December 8, 2026. Before/after acceptance captures for the live combo
feedback in the story fight. Before is the claim commit `cbc1cf8` on fresh
main `7bdaf2e` (pre-fix code); after is `3c6dec9` (`feature/agent-issue-457`).
Captured with the installed Chrome through Playwright during real gameplay:
real clock, real keyboard, no fake time. Both locales and both viewports from
the issue; states are named in the file names. All shots were opened and
reviewed by the executor; this is browser emulation, not a physical-device
check. Reproduce with `scene-lab/tests/capture-issue-457.mjs` against
`npm run preview` or the dev server.

## States

- `countdown` — the versus names announcement during the pre-fight countdown;
  unchanged by the fix, kept for comparison.
- `combo` — a real two-hit exchange (walk up, then J and K); this is the
  state the issue is about.
- `ko` — the K.O. stage of a real finished round; unchanged by the fix,
  kept for comparison.
- `game-story-*` (after only) — the same fix verified inside the game.html
  story fight host.

## Before / after of the fixed state

| Viewport | EN | RU |
| --- | --- | --- |
| 1440×800 | [before](before/fight-1440x800-en-combo@cbc1cf8.png) · [after](after/fight-1440x800-en-combo@3c6dec9.png) | [before](before/fight-1440x800-ru-combo@cbc1cf8.png) · [after](after/fight-1440x800-ru-combo@3c6dec9.png) |
| 360×800 | [before](before/fight-360x800-en-combo@cbc1cf8.png) · [after](after/fight-360x800-en-combo@3c6dec9.png) | [before](before/fight-360x800-ru-combo@cbc1cf8.png) · [after](after/fight-360x800-ru-combo@3c6dec9.png) |

Before: the combo line reuses the big announce callout — at 1440×800 it spans
almost the whole arena and wraps into a second line over both fighters; at
360×800 it covers the fighters' heads and the guard readouts. After: the live
combo renders as a compact single-line chip on the arena floor edge; the
fighters, the exchange and the guard HUD stay visible. Countdown and K.O.
shots confirm the announce treatment is preserved (compare the matching
`countdown`/`ko` files in both folders).

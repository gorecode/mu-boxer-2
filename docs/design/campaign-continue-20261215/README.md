# Main menu: Continue from the saved chapter (#795)

December 15, 2026. Full-viewport before/after screenshots for the visual
acceptance of the campaign Continue menu. «Before» — fresh main
`c6c8e36945307a5af7f2c7eb2b477bb18baabb87` (the claim base); «after» — this
branch at the exact head SHA of the PR. Captured by a temporary Playwright
script against the built preview through the real menu flow (real clicks and
the Settings language switch; the fake clock only pins page timers). A seeded
`mu-boxer.campaign` checkpoint stands in for a won chapter — the checkpoint
format is the one the game itself writes. Every capture is a full viewport,
not a crop, and all of them were opened and reviewed by the implementer; this
is browser emulation, not a physical-phone or gamepad check.

## The gap (before, main)

A player with a saved chapter sees the same clean menu: no Continue anywhere,
and New Game silently replaces the save.

- [before/saved-ru-1366x768.png](before/saved-ru-1366x768.png) — a precinct
  checkpoint is in the storage, the menu offers nothing but «Начать игру».
- [before/saved-en-1366x768.png](before/saved-en-1366x768.png) — the same in
  English.
- [before/clean-ru-1366x768.png](before/clean-ru-1366x768.png) — the clean
  baseline for comparison.

## The change (after, this branch)

Continue sits first in the list and takes the initial selection whenever a
valid checkpoint resolves; New Game moves below it and asks once before it
replaces the save. With no valid checkpoint the menu is unchanged. The RU/EN
pairs share one layout; the compact-height block was tightened by 8 px so all
seven rows still fit at short landscape and 200 % zoom heights.

| State | Viewport | Capture |
| --- | --- | --- |
| Clean profile: no Continue, menu unchanged | 1366×768 | [after/clean-ru-1366x768.png](after/clean-ru-1366x768.png) · [after/clean-en-1366x768.png](after/clean-en-1366x768.png) |
| Saved chapter: «Продолжить» first and selected | 1366×768 | [after/saved-ru-1366x768.png](after/saved-ru-1366x768.png) · [after/saved-en-1366x768.png](after/saved-en-1366x768.png) |
| New Game confirmation over the saved chapter | 1366×768 | [after/confirm-ru-1366x768.png](after/confirm-ru-1366x768.png) · [after/confirm-en-1366x768.png](after/confirm-en-1366x768.png) |
| Saved menu, small portrait phone | 320×568 | [after/saved-ru-320x568.png](after/saved-ru-320x568.png) · [after/saved-en-320x568.png](after/saved-en-320x568.png) |
| Confirmation, small portrait phone | 320×568 | [after/confirm-en-320x568.png](after/confirm-en-320x568.png) · [after/confirm-ru-320x568.png](after/confirm-ru-320x568.png) |
| Saved menu, short landscape | 844×390 | [after/saved-ru-844x390.png](after/saved-ru-844x390.png) · [after/saved-en-844x390.png](after/saved-en-844x390.png) |
| Confirmation, short landscape | 844×390 | [after/confirm-ru-844x390.png](after/confirm-ru-844x390.png) · [after/confirm-en-844x390.png](after/confirm-en-844x390.png) |
| Saved menu at 200 % zoom equivalent | 683×384 | [after/saved-ru-683x384.png](after/saved-ru-683x384.png) |
| Confirmation at 200 % zoom equivalent | 683×384 | [after/confirm-ru-683x384.png](after/confirm-ru-683x384.png) |
| Clean profile again (200 % zoom) | 683×384 | [after/clean-ru-683x384.png](after/clean-ru-683x384.png) |

The menu after a completed run (Continue cleared, New Game first and focused)
is pixel-identical to the clean captures above; the acceptance spec
`game-campaign-continue.spec.ts` asserts it on the story route.

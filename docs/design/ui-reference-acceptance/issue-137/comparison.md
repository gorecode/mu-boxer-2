# Issue #137 — HUD/pause before and after the shared arena shell

The refactor moves the common arena, HUD and pause markup out of `fight.html`
and `practice.html` into `scene-lab/src/fight/shell.ts`. The three hosts
(fight page, practice page, embedded game fight) now render that module; the
standalone page sections and the DEV editor stay host-specific.

## Conditions

- Base (before): `1518fe72edb46fa1fd3fb121143c163a2a69c726` (fresh `main`).
- After: head of the issue branch (see the PR).
- Chromium via Playwright 1.65, viewport 1280 × 900, `deviceScaleFactor: 1`,
  `prefers-reduced-motion: reduce`.
- Fixed clock: installed at `2026-11-20T09:00:00Z`, paused at `10:00:00Z`.
- Fight and practice: wait for the loaded start button, start, run 1800 ms
  (practice 300 ms), capture the HUD, press Escape, capture the pause card.
- Game: skip the intro, start a new run, play the prologue and Worker scenes,
  start the real fight, run 1800 ms, capture the HUD, press Escape, capture
  the pause card.
- Each image is the `.arena-shell` element only.

The PNGs in this directory are the after captures. Their bytes are identical
to the before captures: the same `sha256` was measured on both sides.

| Frame | `sha256` (before = after) |
| --- | --- |
| `fight-hud.png` | `91463cd88026c3544db31c142a0faa5ca80a924b8cb6fcb13b9aede9bd55bb19` |
| `fight-pause.png` | `a20f4aac1a8de1696e48365fd85a9d05c493d298b4e0299407ed3ccbc9d1cfa0` |
| `practice-hud.png` | `5028659f06a0768df41b2a65db5a3781a767a1c5de206d32a3b262091895cfe3` |
| `practice-pause.png` | `8a52f8af71af7b3d2768ccfbcdb03dc38bcac64057c6a1769aa99d364e13b753` |
| `game-hud.png` | `74462c9d4703bdc188afb8fc34ffcbd821252ce24a77ef2342144c69074ff39c` |
| `game-pause.png` | `aee0f33b88d2a0a01041689bf63ab20788cfb9af9965dbb5c042923deb11c938` |

## DOM comparison at the same states

Serialized `.fight-page` markup was captured at menu, HUD and pause on both
sides:

- fight and practice: byte-identical except `<main class="fight-page">` gaining
  the `id="fight-page"` mount point (no layout effect).
- game: identical except the hidden `#training-panel` is no longer rendered
  (the game host passes no editor section) and the surrounding whitespace.

The guide card, result card, pause actions, touch controls, toolbar and HUD
keep their original order and attributes; `tests/fight-shell.test.ts` and
`tests/fight-shell.spec.ts` pin the shared skeleton and the host-specific
sections.

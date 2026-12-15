# Story fight: the live combo chip inside a narrow arena (#776)

December 15, 2026. Full-viewport before/after screenshots for the visual
acceptance of the live combo chip fix. «Before» — fresh main
`0a5b69635ea11e05ad73287536aa735dbe7571fc`; «after» — this branch (the exact
head SHA of the PR). Captured by the Chrome story regression
`scene-lab/tests/story-combo-chip.spec.ts` through the real game flow
(New Game → prologue → Worker fight), two connected strikes landed with the
game's J → K controls against the live CPU, the frozen fake clock of that spec
keeps the chip live during each read. English and Russian states are named in
the file names; every capture is a full viewport, not a crop. The screenshots
were opened and reviewed by the implementer; this is browser emulation, not a
physical-phone or gamepad check.

## The defect (before, 360×540)

At 360×540 the story fight keeps its short side-by-side grid, so the arena is
about 112 CSS px wide. The chip's `white-space: nowrap` line spills past the
arena's right clip edge and the damage figure disappears entirely — the chip
reads "2 HITS IN A RO…". Geometry from the same spec run: the text line's right
edge at 220.1 px against the arena clip at 118.5 px.

- [before/combo-360x540-en.png](before/combo-360x540-en.png) — the bug.

## The fix (after)

The chip hugs its text (`width: max-content`) and wraps at the separator
(`white-space: normal`, the damage figure glued to the dot with a no-break
space); a container query on the new callout layer tightens padding and
letter-spacing when the arena is narrower than 260 px.

| State | Viewport | Capture |
| --- | --- | --- |
| Combo chip, English (wrapped fallback, whole message visible) | 360×540 | [after/combo-360x540-en.png](after/combo-360x540-en.png) |
| Combo chip, Russian (wrapped fallback) | 360×540 | [after/combo-360x540-ru.png](after/combo-360x540-ru.png) |
| Live chip resized into the narrow stacked story layout | 220×600 | [after/combo-220x600-en.png](after/combo-220x600-en.png) |
| Single line where the arena fits it | 360×800 | [after/combo-360x800-en.png](after/combo-360x800-en.png) |
| Single line on the wide arena | 1440×800 | [after/combo-1440x800-en.png](after/combo-1440x800-en.png) |
| K.O. placement preserved | 360×540 | [after/ko-360x540-en.png](after/ko-360x540-en.png) |

The matching before captures for the unchanged states:
[before/combo-360x800-en.png](before/combo-360x800-en.png),
[before/combo-1440x800-en.png](before/combo-1440x800-en.png),
[before/ko-360x540-en.png](before/ko-360x540-en.png) — single-line chips and
the centered K.O. stamp look the same before and after; only the narrow-arena
fallback changes.

## What changed visually

- Only the narrow-arena presentation of the live combo chip: where the one-line
  message no longer fits, it wraps into centered lines inside the same chip
  skin (background, border, type) instead of spilling past the clip. Wide
  arenas keep the exact single-line chip.
- Countdown and K.O. callouts are untouched: the announce treatment keeps its
  full arena width and the K.O. stamp stays centered (asserted by the spec).

## Known deviations

- At 360×540 the wrapped chip covers a large share of the 112×63 arena for the
  ~1 s the combo window is live. That arena width comes from the story
  short-height grid, which #775 scoped to Versus; the chip must stay readable
  inside whatever width the arena provides, so the fallback wraps instead of
  restructuring the host layout.
- At a 220×600 viewport the shared page style keeps `body { min-width: 320px }`,
  so the document scrolls horizontally and the arena is 308 px wide. The chip
  stays inside the visible arena there; the page-level min-width is outside
  this task.

# Officer crouch-kick controls on a portrait phone (#689)

In free practice at 390×844 with touch, the arsenal window showed only the
direction and attack rows. The leg row began at y=108 inside a 120 px window,
so `FRONT LEG · N` was clipped to its top 12 px. Scrolling it into view moved
the direction row out of the window; the intermediate offset exposed at most
30 px of each required target instead of the 44 px minimum. At 320×568 the
same 12 px sliver appeared.

## What changed

The arsenal window now shows the three core rows at once, so Down, both
relative directions and Front Leg stay exposed together and no chord needs a
scroll. The remaining techniques still scroll in the same window.

- `scene-lab/src/fight/style.css`: the free-practice touch window grows from
  120 px to 162 px in both portrait mobile blocks (≤660 px and ≥661 px high),
  which is the direction row, the attack row and the leg row at 48 px each
  plus the 6 px gaps. The arena width budget moves from 190/250 px to 232/292 px
  so the 16:9 canvas stays inside its `1.5fr` band instead of painting over the
  card. At the two accepted sizes the arena itself does not change: 300×168.8
  at 320×568 and 370×208.1 at 390×844.
- Rotated narrow phones (≤600 px wide, ≤560 px high, landscape) switch the
  panel to the existing side-by-side group arrangement, two buttons wide, with
  a 104 px window and a 174 px arena budget. The 844×390 two-column landscape
  keeps its previous 190 px budget, so that layout is unchanged.
- The shorter running card at 320×568 keeps reset, swap and the menu action on
  one row (three cells, labels may wrap) instead of cutting the second action
  row; the card content then fits exactly (132/132 px) and no action is hidden.
- A `max-width: 260px` fallback wraps the direction and attack rows to two
  columns at 200% zoom (~195 CSS px), so the right column is no longer clipped;
  the arsenal keeps its vertical scroll there.
- No text size, touch-target size (48 px rows, ≥44 px targets), fighter panel
  list or localization changed.

## Evidence

Full-viewport Chrome screenshots (`shots/`) at the initial scroll position, at
390×844 and 320×568 in RU and EN, after the side swap and after rotating the
viewport on the same open session. The two `evidence-*.json` ledgers hold the
panel, arena, card and every control box plus the chord and scroll facts.

| State | Panel | Front Leg | Down / left / right | Chord | Scroll |
| --- | --- | --- | --- | --- | --- |
| before 320×568, 390×844 | 120 px | 48 px tall, 12 px visible, `insidePanel=false` | 48 px, visible | works only after a scroll | 144 px |
| after 320×568 | 162 px | 147×48, fully inside | 70.5×48, fully inside | Down + Front Leg and Down + Back + Front Leg | 0 |
| after 390×844 | 162 px | 182×48, fully inside | 88×48, fully inside | same, both release orders | 0 |
| after 568×320 (rotated) | 104 px | 86.3×48, fully inside | 86.3×48, fully inside | same | 0 |
| after 844×390 (rotated) | 104 px | 132.3×44, fully inside | 63.2×44, fully inside | same | 0 |

The chords run through Chrome's own `Input.dispatchTouchEvent` pipeline with
several real fingers; `elementFromPoint` on every control centre returns that
control, so no other element owns the target. Swapping sides moves Back from
left to right and the same three-finger chord still selects the sweep. Rotating
and rotating back keeps the same session and the same geometry.

## Checks

- `cd scene-lab && npm run check` — typecheck, lint, 1761 unit tests and build.
- `npx playwright test tests/practice-crouch-kick-controls.spec.ts --project=desktop`
  — new scenarios at 320×568 and 390×844 in EN and RU: initial exposure of the
  four required controls, both crouch chords without scrolling, side swap,
  rotation and rotation back.
- `npx playwright test tests/practice-free-touch-gesture.spec.ts
  tests/practice-free-guide-layout.spec.ts tests/fight-touch-keyhints.spec.ts
  tests/free-guide-touch-labels.spec.ts tests/free-roster.spec.ts
  --project=desktop` — existing gesture, guide and roster routes.
- `npx playwright test tests/practice.spec.ts --project=desktop` and the four
  mobile touch routes (`#356`, `#374`, `#388`, `#303`) — the bounded window,
  low landscape, tablet and 900 px boundary contracts.
- The swipe test in `practice-free-touch-gesture.spec.ts` now resets the
  arsenal to the top before each leg swipe: both leg rows are visible on open,
  so a panel already at its bottom has no room left to scroll. The contract it
  proves (a swipe on a technique scrolls and starts nothing) is unchanged.
- Reproduce the ledger with
  `node tests/capture-issue-689.mjs <practiceUrl> ../docs/design/issue-689/shots after`
  against a server of the branch; the `before` mode produced the comparison
  shots against `origin/main`.

## Assumptions

- Chrome touch emulation at the named viewport sizes; no physical phone or
  other browser was available.
- At 320×568 the one-line hint scrolls inside its own reserved `practice-brief`
  area; the card's reset/swap/menu actions stay visible. The alternative — a
  taller card — would take another row from the arena without adding a required
  control.
- At 200% zoom the arsenal is deliberately scrollable (the four controls do not
  fit in two rows of a 195 px layout); the fallback only removes the horizontal
  clipping.

# Issue #162 — sound-lab transport while the matrix scrolls

Before: `origin/main` at `9914dd3` (the claim base).
After: `feature/agent-issue-162` at `2f6d479` (the capture point; the later
status-copy and documentation commits do not change these frames).

Every frame is a full-viewport capture of the production build (`vite build` +
`vite preview`) in real Chrome `154.0.8037.97`, DPR 1, RU copy, real clock. The
state is the same in each column: the page is scrolled to the bottom, the last
scenario «Боевой фрагмент (реальная запись)» was started by a real pointer click,
and its schedule is visible. The page copy is Russian-only by design, so there is
no EN column.

- `playing-<size>.jpg` — before left, after right, viewport size in the header.
- `idle-390x844.jpg` — initial state; the controls moved from below the event
  list to the compact panel above it.
- Full-resolution frames are in `before/` and `after/`; after-only states include
  `after/844x390-rotated-playing-last.jpg` and
  `after/683x384-playing-last-200pct.jpg`.

## Measured geometry (CSS px, `getBoundingClientRect()`)

| viewport | scroll height | transport (sticky) | stop button | last schedule row | intro / note / status |
| --- | --- | --- | --- | --- | --- |
| 320×568 | 3253 | 0..209.4 | 152.4..196.4 (44) | 423.6..447.6 | 16 / 16 / 16 |
| 390×844 | 2656 | 0..193.6 | 136.6..180.6 (44) | 700.4..724.4 | 16 / 16 / 16 |
| 768×1024 | 1902 | 0..122.8 | 65.8..109.8 (44) | 905.3..927.7 | 16 / 16 / 15 |
| 1366×768 | 1713 | 0..85.6 | 19.8..63.8 (44) | 649.1..671.5 | 16 / 16 / 15 |
| 1920×1080 | 1713 | 0..85.6 | 19.8..63.8 (44) | 961.1..983.5 | 16 / 16 / 15 |
| 844×390 | 1843 | 0..102.4 | 28.2..72.2 (44) | 271.9..294.3 | 16 / 16 / 15 |

The sticky panel occupies 37% of the height at 320×568, 23% at 390×844 and 26%
at 844×390. It never covers the last schedule row, the page has no horizontal
overflow (`scrollWidth` equals the viewport width), and the transport is not
clipped by an ancestor.

## Other states

- Rotation: the 390×844 page was playing the last scenario, then the viewport was
  changed to 844×390 without a reload
  (`after/844x390-rotated-playing-last.jpg`). The state stayed `running`, the
  transport stayed pinned and hit-testable.
- 200% page zoom is approximated by the 683×384 CSS viewport (`1366×768 / 2`);
  the panel is 122.8 px high and all controls stay reachable. Phone pinch zoom is
  not a reflow state and was not presented as one.
- The audio was not audibly assessed: the headless browser has no physical output.
  The checks cover the visible state, the shared engine state/voices, gain and
  mute agreement, failure/retry and cleanup, not a listening test on a device.

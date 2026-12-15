# Issue #781 — Versus arena selection acceptance

Before/after evidence for the P1-operated arena step between the confirmed
Versus lineup and the shared launch path. Captures are full-viewport screenshots
from Chrome through Playwright at device scale factor 1, with the locale and
state named in each file.

- **before** — `e0b6f4be8c1ce410e6a9d31e02e757641ac02302` (base `main`): after both
  fighters confirmed there was no arena step; the visit immediately launched
  the default courtyard through the shared launch path. The unchanged final
  fighter-selection state is captured from that revision's standalone select
  fixture (`game.html?versusSelect=1`).
- **after** — `8375df154eecff3e98e0c92f108c84970561ef62`: the two-entry fixture
  host (`tests/fixtures/proof-versus-select.html?catalog=two`) mounts the real
  `GameApp` and shared launch path with an injected catalog, random source and
  fixture names (`Фикстурный двор / Fixture Yard`, `Фикстурный переулок /
  Fixture Alley`). The flat fixture bitmaps are test-only stand-ins for approved
  arena art; production resolves approved catalog assets through the same
  `arenaThumbnailUrl`/`arenaName` adapters. The arena step selects the second
  entry (blue fixture) to match the mockup's highlighted-second-row state.

## Captured pairs

| Viewport | Locale | State | Before | After |
| --- | --- | --- | --- | --- |
| 1366×768 | ru | two humans, both ready → arena step with second entry highlighted | `before/both-ready-1366x768-ru.png` | `after/arena-select-1366x768-ru.png` |
| 390×844 | en | two humans, both ready → arena step with second entry highlighted | `before/both-ready-390x844-en.png` | `after/arena-select-390x844-en.png` |
| 844×390 | ru | short landscape, list beside preview | `before/both-ready-844x390-ru.png` | `after/arena-select-844x390-ru.png` |
| 320×568 | ru | narrow portrait, stacked preview/list/actions | `before/both-ready-320x568-ru.png` | `after/arena-select-320x568-ru.png` |
| 768×1024 | ru | tablet portrait, stacked layout | `before/both-ready-768x1024-ru.png` | `after/arena-select-768x1024-ru.png` |
| 1920×1080 | ru | full desktop, preview left and list right | `before/both-ready-1920x1080-ru.png` | `after/arena-select-1920x1080-ru.png` |

Additional after states:

- `after/arena-select-long-list-390x844-en.png` — eight-entry catalog plus
  Random; only the list scrolls and the selected row stays revealed inside it.
- `after/arena-select-random-1366x768-ru.png` — final Random row with static
  two-image sample art and localized name; no random roll happens on preview,
  highlight or focus.
- `after/arena-select-failed-thumbnail-1366x768-ru.png` — failed thumbnail
  falls back to the hatched preview while the location caption, selection and
  Back/Start controls remain usable.
- `after/arena-select-unavailable-390x844-en.png` — zero eligible arenas shows
  the localized unavailable state with accessible Back and Menu exits and no
  Start action.

## Mockup comparison

- Desktop (`1366×768`, `1920×1080`): one large 16:9 preview at left, compact
  list at right, locked fighter names in the header (`БОКСЁР · УЧАСТКОВЫЙ`),
  Back bottom-left and the sole dominant action Start fight bottom-right. The
  existing Versus comic frame, paper/ink/rust palette, clipped title plate and
  italic display face are kept instead of the reference's neutral dark page.
- Portrait (`320×568`, `390×844`, `768×1024`): preview, compact list and action
  row stack; only the list scrolls. At 320×568 the title fits one line, touch
  targets stay at least 44×44 CSS px and main text stays at least 16 CSS px.
  The `195×422` equivalent of `390×844` at 200% zoom has a compact narrow rule
  that keeps exit, preview, a list row, Back and Start inside the viewport.
- Short landscape (`844×390`, also checked at the `683×384` equivalent of
  `1366×768` at 200% zoom): the list sits beside the preview, the preview width
  is clamped to the available height, and Back/Start stay reachable without
  scrolling the page.
- RU/EN: title, locked fighter names, catalog names, Random, Back, Start and the
  unavailable copy are localized; both languages keep the controls inside their
  viewports and readable (checked in `versus-arena-select.spec.ts`).
- Rotation of an already-open step (`390×844` → `844×390` → `390×844`) keeps
  the selected row focused and all actions reachable.

## Verified by

- `npm run check` in `scene-lab/`: typecheck, lint, 1903 unit tests and the
  production build passed.
- New unit tests in `scene-lab/tests/versus-arena-select.test.ts`: catalog
  order/initial courtyard or first entry, controller eligibility, one/zero
  choices, no automatic double confirm, P1-only pointer/confirm, stale tokens,
  disconnect seat recovery, Back/CPU-pick reopening, one-shot controlled Random
  sequence, flow retry and match/rematch retention.
- New browser tests in `scene-lab/tests/versus-arena-select.spec.ts` (desktop
  and mobile projects): real keyboard, pointer, touch (`tap`) and API-emulated
  Standard pads in both modes, P2/pad takeover refusal, Back preserving picks
  and focus, failed thumbnail/load-error retry and exit, Random once-only
  resolution, rematch art retention and reselect changing the arena, long-list
  scrolling, rotation, 200% zoom and the viewport matrix above.
- Regression browser runs: `versus-select`, `versus-back-levels`,
  `versus-roster-reveal`, `versus-loading-exit`, `versus-menu`,
  `versus-escape`, and `arena-catalog` specs passed on the affected routes.

## Assumptions

- With exactly one eligible arena the existing character confirmations launch
  it immediately through the shared path (production's shipped catalog currently
  has only the courtyard); the chooser appears when at least two entries are
  eligible, and zero entries show the unavailable state. This keeps the fixture
  as the pre-content proof and existing production tests intact.
- The final Random row resolves at Start from the eligible catalog entries in
  catalog order through the injected random source; preview/focus/retry/rematch
  never consume a new value. Back from the arena step reopens the last confirmed
  human fighter (or the CPU opponent pick in Against CPU) with devices and picks
  preserved.

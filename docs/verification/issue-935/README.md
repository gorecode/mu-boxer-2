# Local match modes from the main menu — acceptance material (#935)

Before/after screenshots of the production shell (`game.html`): the main menu
entry and the mode decision it opens. Every frame is a full viewport of the real
page, reached with a real pointer answer on `#versus` (click on desktop sizes, a
tap on the touch sizes).

- **before** — base `main` at `7069c9cfc8b187897afa929dfac1f96f74cd6bf3`
- **after** — this branch (head SHA in the PR description)

| Viewport | Locale | Menu | Mode decision |
| --- | --- | --- | --- |
| 1366×768 | ru | `before-menu-1366x768-ru.jpg` / `after-menu-1366x768-ru.jpg` | `before-mode-1366x768-ru.jpg` / `after-mode-1366x768-ru.jpg` |
| 1366×768 | en | `before-menu-1366x768-en.jpg` / `after-menu-1366x768-en.jpg` | `before-mode-1366x768-en.jpg` / `after-mode-1366x768-en.jpg` |
| 1920×1080 | ru | `before-menu-1920x1080-ru.jpg` / `after-menu-1920x1080-ru.jpg` | `before-mode-1920x1080-ru.jpg` / `after-mode-1920x1080-ru.jpg` |
| 768×1024 | ru | `before-menu-768x1024-ru.jpg` / `after-menu-768x1024-ru.jpg` | `before-mode-768x1024-ru.jpg` / `after-mode-768x1024-ru.jpg` |
| 390×844 | ru | `before-menu-390x844-ru.jpg` / `after-menu-390x844-ru.jpg` | `before-mode-390x844-ru.jpg` / `after-mode-390x844-ru.jpg` |
| 390×844 | en | `before-menu-390x844-en.jpg` / `after-menu-390x844-en.jpg` | `before-mode-390x844-en.jpg` / `after-mode-390x844-en.jpg` |
| 320×568 | ru | `before-menu-320x568-ru.jpg` / `after-menu-320x568-ru.jpg` | `before-mode-320x568-ru.jpg` / `after-mode-320x568-ru.jpg` |
| 844×390 | en | `before-menu-844x390-en.jpg` / `after-menu-844x390-en.jpg` | `before-mode-844x390-en.jpg` / `after-mode-844x390-en.jpg` |

State in every `menu-*` frame: a fresh main menu, nothing answered yet.
State in every `mode-*` frame: the same menu after the entry answer, mode still
unset, no seat joined.

What changes between the pairs:

- the shared menu entry reads «Быстрый бой» / “Quick Match” instead of
  «Играть вдвоём» / “Versus”;
- the unanswered screen is titled «ВЫБОР РЕЖИМА» / “CHOOSE A MODE” and its two
  primary controls read «Вдвоём» / “Two Players” and «Против компьютера» /
  “Against Computer”;
- the seat chips no longer show a «Подключиться» / “Press to join” cue that
  cannot be answered while the mode is unset.

The two-choice screen, its art and every other menu item stay as they were.
The mode decision was also probed at 195×422 (the 390×844 page at 200% zoom)
and with the root font size doubled at 390×844: both mode controls stay at
least 44×44, inside the viewport and hit-tested at their centre, with no page
overflow.

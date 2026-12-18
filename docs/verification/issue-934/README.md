# Versus Start grouping — acceptance material (#934)

Production Versus selector (`game.html`) on this checkout. Shopfront is the
selected arena. Choosing means P1 is ready and P2 is still picking, so Start
is disabled. Ready means both human picks are locked and Start is enabled.
The stacked-B reference is `1a1fa8bf49f6e0b3a1922023d44ebc44d5bff17c`
`handoff/versus/stacked-b-v1` (not on current `main`).

| File | Viewport | Locale | State |
| --- | --- | --- | --- |
| `before-choosing-ru-1366x768.jpg` | 1366×768 | ru | before: heading stays fighter setup, footer Back, reason «Ждём P2», no venue by Start |
| `before-ready-ru-1366x768.jpg` | 1366×768 | ru | before: heading switches to «ВЫБОР АРЕНЫ», footer Back, «Бойцы готовы» |
| `before-choosing-en-1366x768.jpg` | 1366×768 | en | before, same states in English |
| `before-ready-en-1366x768.jpg` | 1366×768 | en | before, same states in English |
| `after-choosing-ru-1366x768.jpg` | 1366×768 | ru | heading stays «ВЫБОР БОЙЦОВ», «Ждём P2», «Арена У магазина» beside disabled Start, no footer Back |
| `after-ready-ru-1366x768.jpg` | 1366×768 | ru | same heading and Start position, venue remains, wait reason clears, Start enabled |
| `after-choosing-en-1366x768.jpg` | 1366×768 | en | «Waiting for P2» and «Arena Outside the Shop» beside disabled Start |
| `after-ready-en-1366x768.jpg` | 1366×768 | en | wait reason clears, Start enabled, venue stays |
| `after-choosing-ru-844x390.jpg` | 844×390 | ru | short landscape: reason, venue and Start share the arena footer |
| `after-ready-ru-390x844.jpg` | 390×844 | ru | portrait: venue and Start stay on one footer row |
| `after-ready-ru-320x568.jpg` | 320×568 | ru | narrow portrait: venue wraps beside Start without page overflow |

At 1366×768 the Start box is the same point while choosing and after both picks
are ready (about x=1162, y=704 in Russian). The venue name sits about 11 CSS px
to the left of Start. Menu and per-seat Change stay. Escape and East/B still
reopen the last fighter.

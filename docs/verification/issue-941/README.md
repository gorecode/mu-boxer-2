# Story checkpoint persistence — acceptance material (#941)

Screenshots of the production Story route (`game.html`) with the checkpoint
notice of #941. The shell is the real one: the write failure is injected into
`Storage.prototype.setItem` for the save key only, and the outdated case runs
two pages of one browser context.

| File | Viewport | Locale | State |
| --- | --- | --- | --- |
| `save-failed-ru-1366x768.jpg` | 1366×768 | ru | Prologue → Worker boundary, write refused; the notice says the Prologue survives a reload |
| `save-failed-en-1366x768.jpg` | 1366×768 | en | the same state in English |
| `stale-tab-ru-1366x768.jpg` | 1366×768 | ru | outdated tab after a confirmed New Game; the newer Worker checkpoint survives |
| `menu-ru-320x568.jpg` | 320×568 | ru | main menu with the notice; every item stays reachable |
| `fight-ru-844x390.jpg` | 844×390 | ru | short-landscape fight with the notice; arena, HUD and touch rows stay visible |

The strip is new, so these screens have no before state: on `main` they carry
no notice at all. The notice reserves its own row under the screen, and the
picture or arena shrinks into the space that is left.

The same states were also checked at 390×844, 768×1024 and 1920×1080, and the
cutscene and fight screens at 320×568 and 844×390.

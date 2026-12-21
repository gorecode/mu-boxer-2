# Grandma base states on the DEV fight stand (#1021)

Game-camera captures from the local preview of this staging branch. Viewport
1366×768, locale RU. The pinned state sheet is
`handoff/fighters/grandma/base-v1/states-board.jpg`.

| File | Seat | State |
| --- | --- | --- |
| `grandma-idle-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Idle, right-facing kit unmirrored |
| `grandma-idle-p2-1366x768-ru.png` | P1 Boxer vs Grandma | Idle, mirrored to face left |
| `grandma-walk-cel1-p1-1366x768-ru.png` … `grandma-walk-cel4-p1-1366x768-ru.png` | P1 | Ordered walk cycle |
| `grandma-crouch-p1-1366x768-ru.png` | P1 | Crouch |
| `grandma-guard-high-p1-1366x768-ru.png` | P1 | Standing guard |
| `grandma-guard-low-p1-1366x768-ru.png` | P1 | Low guard |
| `grandma-hurt-p2-1366x768-ru.png` | P2 | Dedicated hurt cel after a Boxer jab |
| `grandma-down-p2-1366x768-ru.png` | P2 | Grounded hold after a Boxer sweep |
| `grandma-fall-airborne-1366x768-ru.png` | P2 | KO airborne fall cel |
| `grandma-ko-grounded-1366x768-ru.png` | P2 | KO grounded hold |
| `grandma-viewer-idle-1366x768-ru.png` | Viewer | Direct `animations.html?char=grandma&id=idle` |
| `grandma-story-queue-placeholder-1366x768-ru.png` | Story queue | Public placeholder remains `story-dummy` / МАНЕКЕН |

Compared with the pinned sheet: the low square silhouette, round spectacles,
beret and patched coat stay intact; feet sit on the arena floor in grounded
states; Grandma remains shorter than Boxer; idle continuity holds across both
facings. Public Versus and Free Practice pickers stay closed until #1020.

On the published Pages build `be8739424065f187a235878b0941675384b55df0`, the
Grandma Animation Viewer entry rendered `grandma-0`. The Versus roster and
Free Practice picker offered the five released fighters. Continuing the
Story queue checkpoint launched the temporary `story-dummy` fight. The
[promotion record #1020](https://github.com/gorecode/mu-boxer-2/issues/1020)
still lists approved attacks and a named production CPU policy as prerequisites.

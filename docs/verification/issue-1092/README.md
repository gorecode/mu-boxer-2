# Angelika base states on the DEV fight stand (#1092)

Game-camera captures from the local preview of this staging branch. Viewport
1366×768, locale RU, street difficulty. The pinned source sheet is
`handoff/fighters/angelika/base-v1/states-board.jpg`; the registered anchors
and scales come from `handoff/fighters/angelika/base-v1/registration.json` and
the lossless runtime ledger is
`assets/prototypes/gameplay/angelika-base-v1/runtime-assets.json`.

| File | Seat | State |
| --- | --- | --- |
| `angelika-idle-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Idle, right-facing kit unmirrored |
| `angelika-idle-cel2-p1-1366x768-ru.png` | P1 | Second breathing idle cel; soles stay on the same floor line |
| `angelika-idle-p2-1366x768-ru.png` | P1 Boxer vs Angelika | Idle, mirrored to face left; neutral CPU held the spawn |
| `angelika-walk-cel1-p1-1366x768-ru.png` … `angelika-walk-cel4-p1-1366x768-ru.png` | P1 | Ordered four-cel walking cycle on sustained advance |
| `angelika-retreat-p1-1366x768-ru.png` | P1 | Rewound walking cycle while retreating, facing still held |
| `angelika-crouch-p1-1366x768-ru.png` | P1 | Crouch |
| `angelika-guard-high-p1-1366x768-ru.png` | P1 | Standing guard (`data-player-block=high`) |
| `angelika-guard-low-p1-1366x768-ru.png` | P1 | Low guard under held down (`data-player-block=low`) |
| `angelika-hurt-p2-1366x768-ru.png` | P2 | Dedicated hurt cel after a Boxer low strike |
| `angelika-down-p2-1366x768-ru.png` | P2 | Grounded hold after a Boxer sweep |
| `angelika-getup-idle-p2-1366x768-ru.png` | P2 | Natural get-up returns to the idle stance |
| `angelika-fall-airborne-1366x768-ru.png` | P2 | KO airborne fall cel |
| `angelika-ko-grounded-1366x768-ru.png` | P2 | KO grounded hold on the wide `down` drawing |
| `angelika-retry-p2-1366x768-ru.png` | P2 | Restarted bout keeps the staged lineup and restores 90 HP |
| `angelika-viewer-idle-1366x768-ru.png` | Viewer | Direct `animations.html?char=angelika&id=idle` beside the Boxer at game scale |
| `angelika-viewer-guard-1366x768-ru.png` | Viewer | Direct `animations.html?char=angelika&id=guard` |
| `angelika-lighting-lab-walk-1366x768-ru.png` | Lighting lab | Registry lineup walks under the ordinary stage lighting |
| `angelika-getup-lab-1366x768-ru.png` | Get-up lab | Wake scenario stages the registered identity |
| `angelika-story-service-dressing-room-placeholder-1366x768-ru.png` | Story service | Dressing-room arena #786 with its ordinary stage lighting; public placeholder remains `story-dummy` / МАНЕКЕН until #1090 |
| `comparison-against-pinned-references.png` | Comparison | The twelve runtime cels at their registered world scale on two shared floor rows, above the matching game-camera captures and the dressing-room capture |

## Review notes

- The tall faded curly hairstyle, closed leopard-print robe, dark leggings and
  quilted slippers read in the idle, walk, crouch, guard, hurt, fall and
  grounded drawings; both combat hands stay empty. The cutscene key and props
  stay out of the combat kit.
- The supplied per-frame anchors and scales are unchanged. The two idle
  drawings keep the same sole placement (sub-pixel world difference), so the
  480/360 ms breathing loop keeps the feet planted without a sole slide; the
  ordered walking cycle plays forward on advance and rewinds on retreat while
  facing stays on the opponent.
- The registered world-scale sheet places every cel with its feet on one floor
  line: the upright cels keep their full ~314 world-px standing height, the
  crouch and low guard stay clearly low, the airborne fall reads distinct from
  the grounded/KO hold, and the wide grounded drawing spans its drawn width
  inside its registered visible bounds.
- The dressing-room arena #786 is the identity's story arena. The public
  `service` encounter keeps the `story-dummy` placeholder until promotion
  #1090, so the dressing-room capture documents the real arena, floor line and
  ordinary stage lighting, and the registered world-scale rows above place the
  runtime sprite at game scale against that stage. The public versus select
  and free-practice pickers stay closed for the identity until #1090.

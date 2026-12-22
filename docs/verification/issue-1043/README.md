# Bandit base states on the DEV fight stand (#1043)

Game-camera captures from the local preview of this staging branch. Viewport
1366×768, locale RU, street difficulty. The pinned source sheet is
`handoff/fighters/bandit/base-v1/states-board.jpg`; the registered anchors and
scales come from `handoff/fighters/bandit/base-v1/registration.json` and the
lossless runtime ledger is
`assets/prototypes/gameplay/bandit-base-v1/runtime-assets.json`.

| File | Seat | State |
| --- | --- | --- |
| `bandit-idle-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Idle, right-facing kit unmirrored |
| `bandit-idle-cel2-p1-1366x768-ru.png` | P1 | Second breathing idle cel; sole stays on the same floor line |
| `bandit-idle-p2-1366x768-ru.png` | P1 Boxer vs Bandit | Idle, mirrored to face left; generic CPU held the spawn |
| `bandit-walk-cel1-p1-1366x768-ru.png` … `bandit-walk-cel4-p1-1366x768-ru.png` | P1 | Ordered four-cel walking cycle on sustained advance |
| `bandit-retreat-p1-1366x768-ru.png` | P1 | Rewound walking cycle while retreating, facing still held |
| `bandit-crouch-p1-1366x768-ru.png` | P1 | Crouch |
| `bandit-guard-high-p1-1366x768-ru.png` | P1 | Standing guard (`data-player-block=high`) |
| `bandit-guard-low-p1-1366x768-ru.png` | P1 | Low guard under held down (`data-player-block=low`) |
| `bandit-hurt-p2-1366x768-ru.png` | P2 | Dedicated hurt cel after a Boxer low strike |
| `bandit-down-p2-1366x768-ru.png` | P2 | Grounded hold after a Boxer sweep |
| `bandit-getup-idle-p2-1366x768-ru.png` | P2 | Natural get-up returns to the idle stance |
| `bandit-fall-airborne-1366x768-ru.png` | P2 | KO airborne fall cel |
| `bandit-ko-grounded-1366x768-ru.png` | P2 | KO grounded hold |
| `bandit-retry-p2-1366x768-ru.png` | P2 | Restarted bout keeps the staged lineup and restores 90 HP |
| `bandit-viewer-idle-1366x768-ru.png` | Viewer | Direct `animations.html?char=bandit&id=idle` |
| `bandit-viewer-guard-1366x768-ru.png` | Viewer | Direct `animations.html?char=bandit&id=guard` |
| `bandit-story-queue-placeholder-1366x768-ru.png` | Story queue | Public placeholder remains `story-dummy` / МАНЕКЕН |
| `comparison-against-pinned-references.png` | Comparison | Pinned cels at their registered world scale on one shared floor (top) beside the matching runtime captures (bottom): idle-a, idle-b, walk-2, crouch, guard-high, guard-low, hurt, fall, down |

## Review notes

- The heavy silhouette, bald head, open jacket and shirt, short chain and
  signet read in the idle, walk, crouch, guard, hurt, fall and grounded
  drawings. The rights to the manager's office visual source stay in the pinned
  handoff; the runtime WebP frames decode pixel-exact from those PNGs.
- The supplied per-frame anchors and scale are unchanged. Both idle drawings
  share the same sole offset (`sole_above_anchor -6.0`), so the breathing loop
  keeps the feet planted without a sole slide; the ordered walking cycle plays
  forward on advance and rewinds on retreat while facing stays on the opponent.
- The staged scale keeps the silhouette at its approved ~371 world-px standing
  height, so the Boxer's head-height punches pass over it; the Boxer's held-down
  body strike and low sweep reach the staged fighter, which the hurt, knockdown
  and KO routes use. The pinned grounding stays on the floor line in idle,
  crouch, both guards, hurt, grounded and KO captures.
- The crouch, both guards, hurt, airborne fall, grounded/KO and natural get-up
  all resolve through the shared state and reaction paths. No attack grant is
  declared, the generic CPU is passive, and jump/dodge stay unavailable.
- Public routing stays staged ahead of #1042: the Versus roster and Free
  Practice picker keep their five released fighters, the Story `queue` chapter
  still enters its temporary `story-dummy` placeholder, while the stand lineup,
  Animation Viewer, Camera, Lighting and Get-up labs discover the identity
  through the shared registry.
- Targeted coverage: `scene-lab/tests/bandit-fighter.test.ts` (registry,
  pose registration, manifest/ledger hashes, measured envelopes, live base
  controls, guard transitions, knockdown/get-up/KO, refused offense and jump,
  passive CPU, mirrored facings, training-moment and replay round trips) and
  `scene-lab/tests/bandit-fighter.spec.ts` (real keyboard stand route, captured
  states, decoded runtime bounds, viewer direct links, labs, public pickers and
  Story placeholder).

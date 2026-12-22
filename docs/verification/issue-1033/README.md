# Grandma's crouching heavy palm «Кто последний?» (#1033)

Game-camera captures from the local preview of this branch. Viewport
1366×768, locale RU (touch shot 360×800 on the mobile project). The pinned
both-facings frame sheet is `handoff/fighters/grandma/attacks-v1/audit/low-rise.jpg`;
the approved playback is `gifs/low-rise.gif`. Every runtime drawing is the
pinned attack package pose at bc6fa9c exported lossless (VP8L) with the
handoff anchor and scale verbatim at the kit's crouch registration; the
ledger is `assets/prototypes/gameplay/grandma-low-rise-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `low-rise-windup-p1-1366x768-ru.png` | P1 Grandma vs Boxer | The low-open preparation at the gameplay camera |
| `low-rise-contact-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Contact cel at the raised palm range: one heavy contact, −14 |
| `low-rise-recovery-p1-1366x768-ru.png` | P1 Grandma vs Boxer | The recoil on the contact drawing |
| `low-rise-aftermath-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Down released during the recovery: the move finished and the stance rises back to idle |
| `low-rise-guard-p1-1366x768-ru.png` | P1 Grandma vs guarding Boxer | The standing guard holds the mid rise: no health damage |
| `low-rise-whiff-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Contact cel from beyond the short reach |
| `low-rise-whiff-aftermath-p1-1366x768-ru.png` | P1 Grandma vs Boxer | The whiff completes its ordinary recovery with no contact |
| `low-rise-viewer-contact-1366x768-ru.png` | Animation Viewer `?char=grandma&id=grandmaLowRise` | The registered scene plays through the real model |
| `low-rise-viewer-side-m1-1366x768-ru.png` | Viewer with `side=-1` | The same scene mirrored to the left facing |
| `low-rise-touch-p1-360x800-ru.png` | Practice touch, 360×800 | The held Down + tapped Heavy panel buttons start the same rise |

Compared with the pinned sheet at the gameplay camera: the crouched entry,
the low-open preparation, the raised palm contact at the pinned action point,
the recoil on the same drawing and the return replay the six keys in order
(pose clock `windup@0 → active@1 → settle@1 → recovery@0`); the upward visual
contact region rides the measured raised-palm zone (83.9..92.9 forward, band
205.4..210.7) and the whole clip stays below the standing silhouette in both
facings; the beret, glasses, coat colors and canonical fit carry over
unchanged. The fixed-step suite (`tests/grandma-low-rise.test.ts`) proves the
active window, the clean hit/block/whiff aftermath with either guard holding
the mid, the standing-vs-crouch Heavy precedence, the planted root with no
hand-alternation spend and no launch, the Down release and held-Heavy
boundaries, and the Retry boundary without stale actions or duplicate
damage. The DEV stand, Animation Viewer and guide list the same
registration; the public pickers stay closed until #1020. The named CPU
proof stays with #1026.

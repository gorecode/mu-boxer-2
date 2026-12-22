# Grandma's crouching light palm «Подвиньтесь» (#1032)

Game-camera captures from the local preview of this branch. Viewport
1366×768, locale RU (touch shot 360×800 on the mobile project). The pinned
both-facings frame sheet is `handoff/fighters/grandma/attacks-v1/audit/low-palm.jpg`;
the approved playback is `gifs/low-palm.gif`. Every runtime drawing is the
pinned attack package pose at bc6fa9c exported lossless (VP8L) with the
handoff anchor and scale verbatim at the kit's crouch registration; the
ledger is `assets/prototypes/gameplay/grandma-low-palm-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `low-palm-windup-p1-1366x768-ru.png` | P1 Grandma vs Boxer | The low-open preparation at the gameplay camera |
| `low-palm-contact-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Contact cel at palm range: one light contact, −9 |
| `low-palm-recovery-p1-1366x768-ru.png` | P1 Grandma vs Boxer | The recoil on the contact drawing |
| `low-palm-aftermath-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Down released during the recovery: the move finished and the stance rises back to idle |
| `low-palm-guard-p1-1366x768-ru.png` | P1 Grandma vs guarding Boxer | The standing guard holds the mid palm: no health damage |
| `low-palm-whiff-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Contact cel from beyond the short reach |
| `low-palm-whiff-aftermath-p1-1366x768-ru.png` | P1 Grandma vs Boxer | The whiff completes its ordinary recovery with no contact |
| `low-palm-viewer-contact-1366x768-ru.png` | Animation Viewer `?char=grandma&id=grandmaLowPalm` | The registered scene plays through the real model |
| `low-palm-viewer-side-m1-1366x768-ru.png` | Viewer with `side=-1` | The same scene mirrored to the left facing |
| `low-palm-touch-p1-360x800-ru.png` | Practice touch, 360×800 | The held Down + tapped Light panel buttons start the same palm |

Compared with the pinned sheet at the gameplay camera: the crouched entry,
the low-open preparation, the palm contact at the pinned action point, the
recoil on the same drawing and the return replay the six keys in order
(pose clock `windup@0 → active@1 → settle@1 → recovery@0`); the whole clip
stays below the standing silhouette in both facings; the beret, glasses,
coat colors and canonical fit carry over unchanged. The fixed-step suite
(`tests/grandma-low-palm.test.ts`) proves the active window, the clean
hit/block/whiff aftermath with either guard holding the mid, the planted
root with no hand-alternation spend, the Down release and held-Light
boundaries, and the Retry boundary without stale actions or duplicate
damage. The DEV stand, Animation Viewer and guide list the same
registration; the public pickers stay closed until #1020. The named CPU
proof stays with #1026.

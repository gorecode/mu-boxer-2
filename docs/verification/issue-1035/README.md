# Grandma's crouching sweep «В хвост» (#1035)

Game-camera captures from the local preview of this branch. Viewport
1366×768, locale RU (touch shot 360×800 on the mobile project). The pinned
both-facings frame sheet is `handoff/fighters/grandma/attacks-v1/audit/low-sweep.jpg`;
the approved playback is `gifs/low-sweep.gif`. Every runtime drawing is the
pinned attack package pose at bc6fa9c exported lossless (VP8L) with the
handoff anchor and scale verbatim at the kit's crouch registration; the
ledger is `assets/prototypes/gameplay/grandma-low-sweep-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `low-sweep-windup-p1-1366x768-ru.png` | P1 Grandma vs Boxer | The low-kick-open preparation at the gameplay camera |
| `low-sweep-contact-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Contact cel at the sweep range: one low contact, −18, the ordinary knockdown |
| `low-sweep-recovery-p1-1366x768-ru.png` | P1 Grandma vs Boxer | The recoil on the contact drawing |
| `low-sweep-aftermath-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Down released during the recovery: the move finished and the stance rises back to idle |
| `low-sweep-guard-p1-1366x768-ru.png` | P1 Grandma vs guarding Boxer | The low guard holds the sweep: no health damage, no knockdown |
| `low-sweep-whiff-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Contact cel from beyond the short reach |
| `low-sweep-whiff-aftermath-p1-1366x768-ru.png` | P1 Grandma vs Boxer | The whiff completes its ordinary recovery with no contact |
| `low-sweep-viewer-contact-1366x768-ru.png` | Animation Viewer `?char=grandma&id=grandmaLowSweep` | The registered scene plays through the real model |
| `low-sweep-viewer-side-m1-1366x768-ru.png` | Viewer with `side=-1` | The same scene mirrored to the left facing |
| `low-sweep-touch-p1-360x800-ru.png` | Practice touch, 360×800 | The held Down + tapped Rear Kick panel buttons start the same sweep |

Compared with the pinned sheet at the gameplay camera: the crouched entry,
the low-kick-open preparation, the sweep contact at the pinned action point,
the recoil on the same drawing and the return replay the six keys in order
(pose clock `windup@0 → active@1 → settle@1 → recovery@0`); the declared
whole-body advance carries the root 24 px forward inside the arena walls;
the low zone rides the measured sweep band (83.8..91.6, 19.0..29.5) and the
whole clip stays below the standing silhouette in both facings; the beret,
glasses, coat colors and canonical fit carry over unchanged. The fixed-step
suite (`tests/grandma-low-sweep.test.ts`) proves the active window, the
clean hit with the ordinary knockdown, the crouching guard holding the low
without damage or knockdown, the standing guard taking the clean hit, the
whiff and blocked-contact position preservation, the advance inside both
arena walls, the Down release and held-Rear-Kick boundaries, and the Retry
boundary without stale actions or duplicate damage. The DEV stand,
Animation Viewer and guide list the same registration; the public pickers
stay closed until #1020. The named CPU proof stays with #1026.

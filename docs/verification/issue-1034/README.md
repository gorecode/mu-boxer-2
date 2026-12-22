# Grandma's crouching Lead Kick «Ногу уберите» (#1034)

Game-camera captures from the local preview of this branch. Viewport
1366×768 (mobile shot 360×800), locale RU. The pinned both-facings frame
sheet is `handoff/fighters/grandma/attacks-v1/audit/low-nudge.jpg`; the
approved playback is `gifs/low-nudge.gif`. Every runtime drawing is the
pinned attack package pose at bc6fa9c exported lossless (VP8L) with the
handoff anchor and scale verbatim; the ledger is
`assets/prototypes/gameplay/grandma-low-nudge-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `nudge-contact-p1-1366x768-ru.png` | P1 Grandma vs Boxer, real keyboard `S`+`N` | Contact cel at nudge range: one low contact, −9 |
| `nudge-aftermath-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Aftermath: the return plants the boot back into the crouch, −9 applied once |
| `nudge-low-guard-p1-1366x768-ru.png` | P1 Grandma vs guarding Boxer | The crouched low guard holds the low band: «БЛОК», 200/200 |
| `nudge-pose-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Clean contact cel beyond the reach: the raised shoe, planted support |
| `nudge-whiff-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Whiff aftermath: one miss, ordinary separation, 200/200 |
| `nudge-mirrored-viewer-1366x768-ru.png` | Animation Viewer `?char=grandma&id=grandmaLowNudge` | The mirrored contact cel scrubbed inside the active window |
| `nudge-touch-p1-360x800-ru.png` | P1 Grandma vs Boxer, mobile touch | The touch panel's held Down + Lead Kick starts the same nudge, −9 |

Compared with the pinned sheet at the gameplay camera: the crouch entry, the
low-kick-open preparation, the raised-shoe contact under the coat hem with
the planted supporting boot, the recoil on the same drawing, the return
through the preparation and the crouch settle replay the six keys in order
(pose clock `windup@0 → active@1 → settle@1 → recovery@0`); the beret,
glasses, coat colors and canonical fit carry over unchanged, and the kicked
shoe extends the drawing while the root and the supporting boot stay the
planted floor support. The contact band (31.2–48.8 above the sole line) sits
under the crouch low band edge 133.6 — the same low band the #1030 scuff
uses — and reaches 133.3 forward of the root.

The fixed-step suite (`tests/grandma-low-nudge.test.ts`) proves the active
window, the one-contact kick (one hit, one block resolution), the blockable
low band (the crouching guard holds it; the standing guard cannot, unlike
the mid palm), the clean hit/block/whiff aftermath, the crouching and
standing Lead Kick route separation on the same button, the Retry boundary
without stale actions or duplicate damage, and the root planted in both
seats and facings; the kick never moves the Light hand alternation. The DEV
stand answers only the held Down + Lead Kick (`S`+`N`, pad d-pad down +
button 1, the touch panel's held Down + Lead Kick, remappable); the shared
registration is live in the DEV Animation Viewer and the seat guide, and the
public pickers stay closed until #1020. The named CPU proof stays with
#1026.

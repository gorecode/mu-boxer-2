# Grandma's standing heavy double-palm «Я занимала» (#1029)

Game-camera captures from the local preview of this branch. Viewport
1366×768, locale RU. The pinned both-facings frame sheet is
`handoff/fighters/grandma/attacks-v1/audit/double-palm.jpg`; the approved
playback is `gifs/double-palm.gif`. Every runtime drawing is the pinned attack
package pose at bc6fa9c exported lossless (VP8L) with the handoff anchor and
scale verbatim; the ledger is
`assets/prototypes/gameplay/grandma-double-palm-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `grandma-double-palm-whiff-contact-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Contact cel at beyond-palm range: 200/200, clean whiff |
| `grandma-double-palm-hit-contact-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Contact cel at palm-pair range: one heavy contact, −14 |
| `grandma-double-palm-idle-p2-mirrored-1366x768-ru.png` | P1 Boxer vs Grandma | The right-facing kit mirrored to face left on the second seat |
| `grandma-double-palm-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=grandma&id=grandmaDoublePalm&out=hit` | The registered scene plays through the real model to the −14 contact |
| `grandma-double-palm-viewer-hit-side-m1-1366x768-ru.png` | Viewer with `side=-1` | The same scene mirrored |

Compared with the pinned sheet at the gameplay camera: the shared open
preparation, the together-opening palm-pair contact with the visible tilt and
the small committed body shift, the recoil on the same drawing, the return and
the idle settle replay the six keys in order (pose clock
`windup@1 → active@2 → settle@2 → recovery@1 → recovery@0`); the beret,
glasses, coat colors and canonical fit carry over unchanged in both facings.
The fixed-step suite (`tests/grandma-double-palm.test.ts`) proves the active
window, the one-contact palm pair (one zone covers both measured palm
regions, one hit, one block), the committed heavy windows over the light's,
the 6 px advance with its wall clamp, the clean hit/block/whiff aftermath and
the Retry boundary without stale actions or duplicate damage; the Heavy never
moves the Light hand alternation. The DEV stand answers only the plain
standing Heavy; the shared registration is live in the DEV Animation Viewer
and the seat guide, and the public pickers stay closed until #1020. The named
CPU proof stays with #1026.

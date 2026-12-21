# Grandma's standing near-hand light palm «Тише» (#1027)

Game-camera captures from the local preview of this branch. Viewport
1366×768, locale RU. The pinned both-facings frame sheet is
`handoff/fighters/grandma/attacks-v1/audit/near-palm.jpg`; the approved
playback is `gifs/near-palm.gif`. Every runtime drawing is the pinned attack
package pose at bc6fa9c exported lossless (VP8L) with the handoff anchor and
scale verbatim; the ledger is
`assets/prototypes/gameplay/grandma-near-palm-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `grandma-near-palm-whiff-contact-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Contact cel at beyond-palm range: 200/200, clean whiff |
| `grandma-near-palm-hit-contact-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Contact cel at palm range: one light contact, −9 |
| `grandma-near-palm-idle-p2-mirrored-1366x768-ru.png` | P1 Boxer vs Grandma | The right-facing kit mirrored to face left on the second seat |
| `grandma-near-palm-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=grandma&id=grandmaNearPalm&out=hit` | The registered scene plays through the real model |
| `grandma-near-palm-viewer-hit-side-m1-1366x768-ru.png` | Viewer with `side=-1` | The same scene mirrored |

Compared with the pinned sheet at the gameplay camera: the open preparation,
the crossed near-sleeve contact, the recoil on the same drawing, the return
and the idle settle replay the six keys in order (pose clock
`windup@1 → active@2 → settle@2 → recovery@1 → recovery@0`); the far hand
stays low and the root stays planted; the beret, glasses, coat colors and
canonical fit carry over unchanged in both facings. The fixed-step suite
(`tests/grandma-near-palm.test.ts`) proves the active window, the clean
hit/block/whiff aftermath, the repeating installed side with refusals that
never advance the alternation, and the Retry boundary without stale actions
or duplicate damage. The DEV stand answers only the plain standing Light;
the shared registration is live in the DEV Animation Viewer, and the public
pickers stay closed until #1020. The named CPU proof stays with #1026.

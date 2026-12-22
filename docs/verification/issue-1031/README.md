# Grandma's standing rear-kick boot «Освободите проход» (#1031)

Game-camera captures from the local preview of this branch. Viewport
1366×768 (mobile shot 360×800), locale RU. The pinned both-facings frame
sheet is `handoff/fighters/grandma/attacks-v1/audit/boot.jpg`; the approved
playback is `gifs/boot.gif`. Every runtime drawing is the pinned attack
package pose at bc6fa9c exported lossless (VP8L) with the handoff anchor and
scale verbatim; the ledger is
`assets/prototypes/gameplay/grandma-boot-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `boot-contact-p1-1366x768-ru.png` | P1 Grandma vs Boxer, real keyboard `M` | Contact cel at boot range: one mid contact, −12 |
| `boot-aftermath-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Aftermath: boot completes into the idle, −12 applied once |
| `boot-guard-p1-1366x768-ru.png` | P1 Grandma vs guarding Boxer | The standing guard holds the mid band: «БЛОК», 200/200 |
| `boot-pose-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Clean contact cel beyond the reach: the raised shoe, planted support |
| `boot-whiff-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Whiff aftermath: one miss, ordinary separation, 200/200 |
| `boot-mirrored-viewer-1366x768-ru.png` | Animation Viewer `?char=grandma&id=grandmaBoot` | The mirrored contact cel scrubbed inside the active window |
| `boot-touch-p1-360x800-ru.png` | P1 Grandma vs Boxer, mobile touch | The touch panel's Rear Kick button starts the same boot, −12 |

Compared with the pinned sheet at the gameplay camera: the idle-a entry, the
kick-open preparation, the raised-shoe contact with the small body
follow-through behind it, the recoil on the same drawing, the return through
the preparation and the idle settle replay the six keys in order (pose clock
`windup@0 → active@1 → settle@1 → recovery@0`); the beret, glasses, coat
colors and canonical fit carry over unchanged, and the kicked shoe extends
the drawing while the root and the supporting boot stay the planted floor
support. The contact sits visibly higher than the #1030 scuff (band
91.7–110.7 above the sole line versus the scuff's 17.6–38.6) and reaches
further forward (113.2 versus 95.0), with the longer recovery the slower
preview timeline stages (0.23 s tail versus 0.18 s).

The fixed-step suite (`tests/grandma-boot.test.ts`) proves the active window,
the one-contact boot (one hit, one block resolution), the blockable mid band
(a standing guard holds it, unlike the low scuff), the clean hit/block/whiff
aftermath, the wall case, the Retry boundary without stale actions or
duplicate damage, and the root planted in both seats and facings; the kick
never moves the Light hand alternation. The DEV stand answers only the plain
standing Rear Kick (`M`, pad button 3, the touch panel's Rear Kick button,
remappable); the shared registration is live in the DEV Animation Viewer and
the seat guide, and the public pickers stay closed until #1020. The named
CPU proof stays with #1026.

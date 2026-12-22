# Grandma's Ticket No. 111 special (#1036)

Game-camera captures from the local preview of this branch. Viewport
1366×768 (mobile shot 360×800), locale RU. The pinned both-facings frame
sheet is `handoff/fighters/grandma/attacks-v1/audit/ticket.jpg`; the approved
playback is `gifs/ticket.gif`. Every runtime drawing is the pinned attack
package pose at bc6fa9c exported lossless (VP8L) with the handoff anchor and
scale verbatim; the casting ledger is
`assets/prototypes/gameplay/grandma-ticket-v1/runtime-assets.json`. The
flying ticket sprite derives from the committed approved story card
(`assets/prototypes/queue-ticket-v1.png`, the same ticket design the queue
scene already shows); its provenance ledger is
`assets/prototypes/gameplay/grandma-ticket-v1/sprite-ledger.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `ticket-cast-p1-1366x768-ru.png` | P1 Grandma vs Boxer, real keyboard `A → D + J` | The call preparation at the cast's start; the ticket leaves at the point boundary |
| `ticket-aftermath-p1-1366x768-ru.png` | P1 Grandma vs Boxer | Aftermath: the ticket resolved on the dummy, −6 applied once, ordinary light reaction |
| `ticket-guard-p1-1366x768-ru.png` | P1 Grandma vs guarding Boxer | The held guard consumes the ticket: no health damage |
| `ticket-viewer-1366x768-ru.png` | Animation Viewer `?char=grandma&id=grandmaTicket` | The cast clip plays in the viewer scene |
| `ticket-touch-p1-360x800-ru.png` | P1 Grandma vs Boxer, mobile touch | The touch chord (back → forward taps + Light) casts the same ticket, −6 |

Compared with the pinned sheet at the gameplay camera: the idle entry, the
call preparation, the point gesture with the ticket appearing at the pointing
height, the straight nearly horizontal flight, the single contact and the
return replay the pinned keys in order (pose clock
`windup@0 → active@1 → settle@0 → recovery@1`); the beret, glasses, coat
colors and canonical fit carry over unchanged. The casting gesture owns no
strike zone anywhere in the clip — the one blockable mid contact belongs to
the flying ticket (damage 6, hitstun 0.3 s, push 18, hitstop
[0.04, 0.065] s), which flies straight at its released height and facing at
620 px/s, never re-aims after a side change, keeps one flight per owner and
expires at the arena edge or by its own 1.5 s lifetime through the shared
projectile cleanup. The numeric flight evidence is pinned by
`tests/grandma-ticket.test.ts` (the flight covers the dummy's range and
farther before the contact) and by the spec's own coverage poll.

The DEV stand answers only the relative Back → Forward + Light chord
(`A → D + J`, pad d-pad back → forward + button 0, the touch panel's
direction taps + Light, remappable); the plain Light press keeps the palm
alternation, the held-Down Light keeps the crouching palm, the guard and the
air refuse the chord before the buffer, and an interrupted cast spawns
nothing while a released flight ignores its caster. The shared registration
is live in the DEV Animation Viewer and the seat guide, and the public
pickers stay closed until #1020. The named CPU proof stays with #1026.

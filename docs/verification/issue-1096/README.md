# Angelika slipper toe nudge on the DEV fight stand (#1096)

Game-camera captures from the local preview of this integration branch.
Viewport 1366×768 (touch: 360×800), locale RU, street difficulty, the stand's
training dummy. The pinned references are
`handoff/fighters/angelika/normals-v1/gifs/toe-nudge.gif` and
`toe-nudge-slow.gif` at revision 296c881d, the phase overlay
`audit/toe-nudge-overlay.jpg`, and the registration is
`handoff/fighters/angelika/normals-v1/registration.json`; the lossless runtime
ledger is `assets/prototypes/gameplay/angelika-toe-nudge-v1/runtime-assets.json`.

| File | Seat | State |
| --- | --- | --- |
| `angelika-toe-nudge-windup-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Toe-load preparation, inactive, rear slipper takes the weight |
| `angelika-toe-nudge-contact-p1-1366x768-ru.png` | P1 | Active contact: the leading slipper meets the shin, one −9 light hit, fixed root |
| `angelika-toe-nudge-recovery-p1-1366x768-ru.png` | P1 | Return replays toe-load while the dummy hurt settles |
| `angelika-toe-nudge-aftermath-p1-1366x768-ru.png` | P1 | Idle regained after the clip ends |
| `angelika-toe-nudge-guard-p1-1366x768-ru.png` | P1 | The training guard dummy reads the low line, crouches and holds the contact |
| `angelika-toe-nudge-whiff-p1-1366x768-ru.png` | P1 | Far whiff: the spent window resolves with the ordinary recovery |
| `angelika-toe-nudge-whiff-arena-p1-1366x768-ru.png` | P1 | Whiff aftermath before walking back in |
| `angelika-toe-nudge-idle-p2-mirrored-1366x768-ru.png` | P2 | Angelika mirrored to face left, neutral CPU seat |
| `angelika-toe-nudge-touch-p1-360x800-ru.png` | P1 touch | Mobile DEV panel: the reachable Lead Kick tap starts the clip |
| `angelika-toe-nudge-viewer-hit-1366x768-ru.png` | Viewer | `animations.html?char=angelika&id=angelikaToeNudge&out=hit` scrubbed to the contact cel |
| `angelika-toe-nudge-viewer-whiff-1366x768-ru.png` | Viewer | The whiff scenario at the contact cel |
| `angelika-toe-nudge-viewer-hit-side-m1-1366x768-ru.png` | Viewer | Mirrored facing (`side=-1`), hit scenario |
| `angelika-toe-nudge-viewer-whiff-side-m1-1366x768-ru.png` | Viewer | Mirrored facing, whiff scenario |

## Review notes

- The runtime contact capture matches the pinned composition: the leading
  slipper rises from the chamber and meets the target at shin height while the
  rear slipper keeps the weight, the upper body recoils subtly, and both
  slippers stay attached at the kit's physical scale.
- Both facings draw the same registered cels: the first seat keeps the
  right-facing art unmirrored, the second seat mirrors it, and the viewer's
  `side=-1` scrub shows the isolated contact drawing without the opponent
  covering the limb.
- Phase-matched boxes: the calibrated low zone (`111.9..126.8`, band
  `35.9..53.6`) covers the pinned contact point mapped from
  `registration.json` (`[652, 683]` at anchor `[346.258, 788]`, scale 0.403),
  and the fixed root never moves through preparation, contact or recovery.
- Guard heights resolve by the low strike rule: only a crouching guard holds
  the contact (the training guard dummy demonstrates it; the unit suite
  covers the standing-guard refusal, hit, block and whiff outcomes).

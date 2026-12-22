# Bandit's standing Lead Kick «Короткий удар ногой» (#1054)

Game-camera captures from the local preview of this branch. Viewport
1366×768 (mobile touch capture 360×800), locale RU, street difficulty,
training dummy in the stand's own training mode. The pinned source sheet is
`handoff/fighters/bandit/normals-v1/audit/shoe-nudge.jpg`; the approved
playback is `gifs/shoe-nudge.gif`. The handoff package is pinned verbatim at
`69755112d93e1d72bb2740d94f828925953de324`, and its registrations give the
three cels: reused idle-a (`0.245`, anchor `420, 1518`), kick-load (`0.52`,
anchor `234.365, 683`) and shoe-nudge (`0.52`, anchor `187.832, 688`). The
lossless runtime ledger is
`assets/prototypes/gameplay/bandit-shoe-nudge-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `bandit-shoe-nudge-windup-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Preparation cel (`kick-load`): the raised knee loads while the supporting sole stays planted |
| `bandit-shoe-nudge-contact-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel (`shoe-nudge`): the short raised shoe lands one low-body mid for −9 |
| `bandit-shoe-nudge-recovery-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Recovery cel: the kick-load return draws while the hit reaction plays |
| `bandit-shoe-nudge-aftermath-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Usable recovery and the ordinary light hit reaction back on the idle stance |
| `bandit-shoe-nudge-guard-p1-1366x768-ru.png` | P1 Bandit vs Boxer | The training dummy's standing guard holds the single mid contact without health damage |
| `bandit-shoe-nudge-whiff-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel fired beyond the short reach: the raised shoe and planted support read cleanly |
| `bandit-shoe-nudge-whiff-arena-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Whiff aftermath: no health change and the seat returns to idle |
| `bandit-shoe-nudge-crouch-refused-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Held crouch: Down + Lead Kick starts no standing kick and buffers nothing before #1058 |
| `bandit-shoe-nudge-idle-p2-mirrored-1366x768-ru.png` | P2 Bandit vs Boxer | Second seat mirrors the right-facing kit to face left |
| `bandit-shoe-nudge-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=bandit&id=banditShoeNudge&out=hit` | The registered scene scrubbed to its contact cel (`data-sprite=banditShoeNudge-2`) |
| `bandit-shoe-nudge-viewer-whiff-1366x768-ru.png` | Viewer `out=whiff` | The same contact drawing with the target clear of the short shoe |
| `bandit-shoe-nudge-viewer-hit-side-m1-1366x768-ru.png` | Viewer `&side=-1` | The same contact scene mirrored to the opposite facing |
| `bandit-shoe-nudge-viewer-whiff-side-m1-1366x768-ru.png` | Viewer `out=whiff&side=-1` | Mirrored isolated contact drawing: raised shoe and supporting sole |
| `bandit-shoe-nudge-touch-p1-360x800-ru.png` | P1 Bandit vs Boxer, touch viewport | Real touch taps on the remappable Lead Kick panel control start the short kick and land its single contact |

## Review notes

- The chosen cels replay `idle-a → kick-load → shoe-nudge → kick-load →
  idle-a` through the pinned preview rhythm, with combat clip durations
  `windup 0.08 s → active 0.08 s → settle 0.09 s → recovery 0.09 s →
  recovery 0.10 s`; the windup and recovery stay inactive. The committed
  startup (`0.08 s`), post-contact tail (`0.28 s`) and total (`0.44 s`) keep
  a short normal between the fastest straights and the committed downward
  heavy (`0.14 s` startup, `0.33 s` tail, `0.47 s` total).
- The approved `kick-load` and `shoe-nudge` drawings keep the kit scale
  (`0.52`) and the head scale bounds certified by the pinned preflight, with
  the supporting sole on the shared ground line (`sole_above_anchor 0.52` and
  `1.04`; the pinned `kick-load` sole audit stays within ±1.3 px). The raised
  shoe extends the silhouette while the root stays fixed, and the dressed
  frames are the pinned normal-package PNGs hash-for-hash, so the suit, skin,
  shirt and ring materials carry over unchanged.
- The active mid zone (`[108.2, 36.9, 127.5, 57.7]`) is the measured shoe at
  the pinned contact window: it covers the drawn contact point (`122.8, 52.0`
  scene px) at visible low-body height below the kit low-band edge. The
  catalog reach is `192.5` px. The root never advances and the supporting sole
  stays planted; the standing guard holds the single mid, a crouch or guard
  press is refused before the buffer, and one execution resolves one hit,
  block or whiff with the shared light tuning (`damage 9, level mid, push 18,
  hitstun 0.32 s, hitstop 0.04–0.065 s, reaction light, lift 0`).
- The declared Lead Kick button answers the plain neutral grounded standing
  press through the shared standing melee route on the remappable keyboard,
  API-emulated pad (`leadKick` button 1) and DEV touch panel, while a seat
  without the grant still refuses it and Down + Lead Kick waits for the
  crouching Lead Kick (#1058). The ordinary short-kick contact resolves exactly
  once (one hit event, one −9 health change, one block or one miss) and never
  changes the standing Light side selector or the generic heavy hand. The
  fixed-step suite (`tests/bandit-shoe-nudge.test.ts`) pins the clip
  registration, pinned checksums and lossless ledger, head scale and planted
  grounding, active-window boundaries, state and command refusals, single
  contact, guard/whiff recovery, Light selector invariance and fresh-round
  reset; the browser spec (`tests/bandit-shoe-nudge.spec.ts`) pins the real
  DEV inputs and captures.
- `RULES_IDENTITY_VERSION` is 130; the public pickers and Story queue keep
  their staged placeholders until #1042, and the named CPU policy stays #1050.

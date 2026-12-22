# Bandit's standing Rear Kick «Тяжёлый удар ногой» (#1055)

Game-camera captures from the local preview of this branch. Viewport
1366×768 (mobile touch capture 360×800), locale RU, street difficulty,
training dummy in the stand's own training mode. The pinned source sheet is
`handoff/fighters/bandit/normals-v1/audit/shoe-press.jpg`; the approved
playback is `gifs/shoe-press.gif`. The handoff package is pinned verbatim at
`69755112d93e1d72bb2740d94f828925953de324`, and its registrations give the
three cels: reused idle-a (`0.245`, anchor `420, 1518`), kick-load (`0.52`,
anchor `234.365, 683`) and shoe-press (`0.52`, anchor `292.332, 700`). The
lossless runtime ledger is
`assets/prototypes/gameplay/bandit-shoe-press-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `bandit-shoe-press-windup-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Preparation cel (`kick-load`): the raised knee loads while the supporting sole stays planted |
| `bandit-shoe-press-contact-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel (`shoe-press`): the committed high-silhouette shoe lands one mid for −12 |
| `bandit-shoe-press-recovery-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Recovery cel: the kick-load return draws while the hit reaction plays |
| `bandit-shoe-press-aftermath-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Usable recovery and the ordinary heavy hit reaction back on the idle stance |
| `bandit-shoe-press-boundary-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Close contact at normal 140 px body separation resolves one strike |
| `bandit-shoe-press-guard-p1-1366x768-ru.png` | P1 Bandit vs Boxer | The training dummy's standing guard holds the single mid contact without health damage |
| `bandit-shoe-press-whiff-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel fired beyond the reach: the raised leg, engaging torso and planted support read cleanly |
| `bandit-shoe-press-whiff-arena-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Whiff aftermath: no health change and the seat returns to idle |
| `bandit-shoe-press-crouch-refused-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Held crouch: Down + Rear Kick starts no standing kick and buffers nothing before #1059 |
| `bandit-shoe-press-idle-p2-mirrored-1366x768-ru.png` | P2 Bandit vs Boxer | Second seat mirrors the right-facing kit to face left |
| `bandit-shoe-press-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=bandit&id=banditShoePress&out=hit` | The registered scene scrubbed to its contact cel (`data-sprite=banditShoePress-2`) |
| `bandit-shoe-press-viewer-whiff-1366x768-ru.png` | Viewer `out=whiff` | The same contact drawing with the target clear of the raised shoe |
| `bandit-shoe-press-viewer-hit-side-m1-1366x768-ru.png` | Viewer `&side=-1` | The same contact scene mirrored to the opposite facing |
| `bandit-shoe-press-viewer-whiff-side-m1-1366x768-ru.png` | Viewer `out=whiff&side=-1` | Mirrored isolated contact drawing: raised leg, engaging torso and planted support |
| `bandit-shoe-nudge-viewer-contact-1366x768-ru.png` | Viewer `?char=bandit&id=banditShoeNudge&out=hit` | The short Lead Kick contact frame for the direct standing-kick height comparison |
| `bandit-shoe-press-touch-p1-360x800-ru.png` | P1 Bandit vs Boxer, touch viewport | Real touch taps on the remappable Rear Kick panel control start the heavy kick and land its single contact |

## Review notes

- The chosen cels replay `idle-a → kick-load → shoe-press → kick-load →
  idle-a` through the pinned preview rhythm, with combat clip durations
  `windup 0.13 s → active 0.09 s → settle 0.10 s → recovery 0.13 s →
  recovery 0.10 s`; the windup and recovery stay inactive. The committed
  startup (`0.13 s`), post-contact tail (`0.33 s`) and total (`0.55 s`)
  distinguish the heavy rear kick from the short Lead Kick (`0.08 s`
  startup, `0.28 s` tail, `0.44 s` total) and keep a committed normal behind
  the downward heavy's `0.14 s` startup.
- The approved `kick-load` and `shoe-press` drawings keep the kit scale
  (`0.52`) and the head scale bounds certified by the pinned preflight, with
  the supporting sole on the shared ground line (`sole_above_anchor 0.52`;
  the pinned `kick-load` sole audit stays within ±1.3 px). The raised leg and
  engaging torso widen the silhouette while the support stays grounded, and
  the dressed frames are the pinned normal-package PNGs hash-for-hash, so the
  suit, skin, shirt and ring materials carry over unchanged.
- The active mid zone (`[119.9, 158.1, 142.3, 180.4]`) is the measured shoe
  at the pinned contact window: it covers the drawn contact point (`134.5,
  173.2` scene px) at raised mid-band height. It sits visibly higher and
  reaches further forward than the Lead Kick's low zone (`[108.2, 36.9, 127.5,
  57.7]`), giving a catalog reach of `207.3` px versus `192.5` px. The staged
  5 px preview follow-through rides the shared advance accounting and is
  capped by normal body separation and the arena wall; a standing guard holds
  the single mid, a crouch or guard press is refused before the buffer, and
  one execution resolves one hit, block or whiff with the shared kick tuning
  (`damage 12, level mid, push 40, hitstun 0.4 s, hitstop 0.05–0.075 s,
  reaction heavy, lift 0`).
- The declared Rear Kick button answers the plain neutral grounded standing
  press through the shared standing melee route on the remappable keyboard,
  API-emulated pad (`rearKick` button 3) and DEV touch panel, while a seat
  without the grant still refuses it and Down + Rear Kick waits for the
  crouching Rear Kick sweep (#1059). The ordinary heavy-kick contact resolves
  exactly once (one hit event, one −12 health change, one block or one miss)
  and never changes the standing Light side selector or the generic heavy
  hand. The fixed-step suite (`tests/bandit-shoe-press.test.ts`) pins the clip
  registration, pinned checksums and lossless ledger, head scale and planted
  grounding, active-window boundaries, state and command refusals, single
  contact, guard/whiff recovery, Light selector invariance, body-separation
  and wall bounds and fresh-round reset; the browser spec
  (`tests/bandit-shoe-press.spec.ts`) pins the real DEV inputs and captures.
- `RULES_IDENTITY_VERSION` is 131; the public pickers and Story queue keep
  their staged placeholders until #1042, and the named CPU policy stays #1050.

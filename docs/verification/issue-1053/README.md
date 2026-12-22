# Bandit's standing downward heavy punch «Сверху вниз» (#1053)

Game-camera captures from the local preview of this branch. Viewport
1366×768 (mobile touch capture 360×800), locale RU, street difficulty,
training dummy in the stand's own training mode. The pinned source sheet is
`handoff/fighters/bandit/normals-v1/audit/heavy-drop.jpg`; the approved
playback is `gifs/heavy-drop.gif`. The handoff package is pinned verbatim at
`69755112d93e1d72bb2740d94f828925953de324`, and its registrations give the
three cels: reused idle-a (`0.245`, anchor `420, 1518`), hand-load (`0.522`,
anchor `202.779, 711`) and heavy-drop (`0.522`, anchor `219.029, 684`). The
lossless runtime ledger is
`assets/prototypes/gameplay/bandit-heavy-drop-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `bandit-heavy-drop-windup-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Preparation cel (`hand-load`): the stance opens while the root stays planted |
| `bandit-heavy-drop-contact-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel (`heavy-drop`): the authored shoulder tilt lowers the working arm into one mid contact for −14 |
| `bandit-heavy-drop-recovery-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Recovery cel: the hand-load return draws while the hit reaction plays |
| `bandit-heavy-drop-aftermath-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Usable recovery and the heavy hit aftermath back on the idle stance |
| `bandit-heavy-drop-guard-p1-1366x768-ru.png` | P1 Bandit vs Boxer | The training dummy's standing guard holds the single mid contact without health damage |
| `bandit-heavy-drop-whiff-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel fired from beyond the heavy reach: clean whiff |
| `bandit-heavy-drop-whiff-arena-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Whiff aftermath: no health change and the seat returns to idle |
| `bandit-heavy-drop-idle-p2-mirrored-1366x768-ru.png` | P2 Bandit vs Boxer | Second seat mirrors the right-facing kit to face left |
| `bandit-heavy-drop-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=bandit&id=banditHeavyDrop&out=hit` | The registered scene scrubbed to its contact cel (`data-sprite=banditHeavyDrop-2`) |
| `bandit-heavy-drop-viewer-whiff-1366x768-ru.png` | Viewer `out=whiff` | The same contact drawing with the target clear of the downward arm |
| `bandit-heavy-drop-viewer-hit-side-m1-1366x768-ru.png` | Viewer `&side=-1` | The same contact scene mirrored to the opposite facing |
| `bandit-heavy-drop-touch-p1-360x800-ru.png` | P1 Bandit vs Boxer, touch viewport | Real touch taps on the remappable Heavy panel control start the downward heavy and land its single contact |

## Review notes

- The chosen cels replay `idle-a → hand-load → heavy-drop → hand-load →
  idle-a` through the pinned preview rhythm, with combat clip durations
  `windup 0.14 s → active 0.10 s → settle 0.10 s → recovery 0.13 s →
  recovery 0.10 s`; the windup and recovery stay inactive. The committed
  startup (`0.14 s`), post-contact tail (`0.33 s`) and total (`0.47 s`) are
  longer than either light straight (`0.06–0.07 s` startup, `0.26 s`
  post-contact tail, `0.39–0.40 s` total).
- The approved `heavy-drop` drawing keeps the kit scale (`0.522`) and the head
  scale bounds certified by the pinned preflight, with the authored shoulder
  tilt lowering the crown to `355.5` world px from the idle `370.9`. Both
  boots stay on the same ground line (`sole_above_anchor 0.522`), and the
  pinned `plantedSoleAudit` preview sole delta stays within ±5.34 px; the
  ledger records the measured envelopes on the kit's band edges
  (`0..91.6..184.7..277.8..355.5`). The dressed frames are the pinned
  normal-package PNGs hash-for-hash, so the suit, skin, shirt and ring
  materials carry over unchanged.
- The active downward mid zone (`[60, 130, 164, 205]`) covers the drawn
  lowered working arm (`hand_box 127.4..150.3 × 146.7..176.4`) and the pinned
  contact point (`142.0, 161.8` scene px), carries a forward reach margin and
  stays in the standing downward mid band. The catalog reach is 229 px. The
  authored 5 px preview follow-through (`advance [5, 5, 5, 5, 5]`) rides the
  shared cumulative advance accounting, clamped to the shared 140 px body
  separation and the arena wall. The standing guard blocks the single mid, a
  crouch or guard press is refused before the buffer, and one execution
  resolves one hit, block or whiff with the shared heavy tuning (`damage 14,
  level mid, push 36, hitstun 0.42 s, hitstop 0.055–0.085 s, reaction heavy,
  lift 0`).
- The declared Heavy button answers the plain neutral standing press through
  the shared standing melee route on the remappable keyboard, API-emulated
  pad (`heavy` button 2) and DEV touch panel, while a seat without the grant
  still refuses it. The ordinary downward heavy contact resolves exactly once
  (one hit event, one −14 health change, one block or one miss) and never
  changes the standing Light side selector or the generic heavy hand. The
  fixed-step suite (`tests/bandit-heavy-drop.test.ts`) pins the clip
  registration, pinned checksums and lossless ledger, head scale and planted
  grounding, active-window boundaries, follow-through separation/wall bounds,
  state and command refusals, single contact, guard/whiff recovery, Light
  selector invariance and fresh-round reset; the browser spec
  (`tests/bandit-heavy-drop.spec.ts`) pins the real DEV inputs and captures.
- `RULES_IDENTITY_VERSION` is 129; the public pickers and Story queue keep
  their staged placeholders until #1042, and the named CPU policy stays #1050.

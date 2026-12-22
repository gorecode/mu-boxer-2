# Bandit's standing near-hand light straight «Короткий прямой» (#1051)

Game-camera captures from the local preview of this branch. Viewport
1366×768, locale RU, street difficulty, training dummy in the stand's own
training mode. The pinned source sheet is
`handoff/fighters/bandit/normals-v1/audit/near-straight.jpg`; the approved
playback is `gifs/near-straight.gif`. The handoff package is pinned verbatim
at `69755112d93e1d72bb2740d94f828925953de324`, and its registrations give the
three cels: reused idle-a (`0.245`), hand-load (`0.522`) and near-straight
(`0.522`). The lossless runtime ledger is
`assets/prototypes/gameplay/bandit-near-straight-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `near-straight-windup-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Preparation cel (`hand-load`): the small stance opening stays live while the root is planted |
| `near-straight-contact-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel (`near-straight`): the near sleeve crosses the jacket and the one mid straight lands for −9 |
| `near-straight-recovery-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Recovery cel: the hand-load return draws while the hit reaction plays |
| `near-straight-aftermath-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Usable recovery and the ordinary light hit reaction |
| `near-straight-guard-p1-1366x768-ru.png` | P1 Bandit vs Boxer | The training dummy's standing guard holds the mid straight without health damage |
| `near-straight-whiff-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel fired from beyond the short reach: clean whiff |
| `near-straight-whiff-arena-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Whiff aftermath: no health change and the seat returns to idle |
| `near-straight-idle-p2-mirrored-1366x768-ru.png` | P2 Bandit vs Boxer | Second seat mirrors the right-facing kit to face left |
| `near-straight-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=bandit&id=banditNearStraight&out=hit` | The registered scene scrubbed to its contact cel (`data-sprite=banditNearStraight-2`) |
| `near-straight-viewer-hit-side-m1-1366x768-ru.png` | Viewer `&side=-1` | The same scene mirrored to the opposite facing |
| `near-straight-touch-p1-360x800-ru.png` | P1 Bandit vs Boxer, touch viewport | A real touch on the remappable Light panel control starts the straight and lands the single contact |

## Review notes

- The chosen cels replay `idle-a → hand-load → near-straight → hand-load →
  idle-a` through the pinned six-key preview rhythm, with the combat clip
  durations `windup 0.06 s → active 0.07 s → settle 0.08 s → recovery 0.08 s →
  recovery 0.10 s`; the windup and recovery stay inactive. The last idle
  recovery settles the same registered idle-a open that the stand's idle
  uses.
- `hand-load` opens the stance about ten world pixels wider than the idle
  silhouette and the near-straight contact keeps the back extent open while
  the visible near sleeve and fist extend forward; the far hand stays low,
  with the measured envelopes recorded on the kit's band edges
  (`0..91.6..184.7..277.8..crown`). The root and boots stay on the same
  ground line in every cel, and the cel is drawn at the approved handoff
  anchor and scale in both facings.
- The active mid zone (`[30, 245, 108, 295]`) covers the drawn near-sleeve
  contact point (`89.5, 272.5` scene px from the pinned registration) and
  carries the same short forward margin as the approved near palm; the
  standing guard holds it, a crouch or guard press is refused before the
  buffer, and one execution resolves one hit, block or whiff with the shared
  light tuning (`damage 9, level mid, push 18, hitstun 0.32 s, hitstop
  0.04–0.065 s, reaction light, lift 0`).
- The declared Light button resolves through the shared hand alternation and
  standing melee route on the remappable keyboard, API-emulated pad and DEV
  touch panel. Until the far-hand straight (#1052) exists, both slots draw the
  eligible installed near straight and it repeats; a refused press never
  advances the hand selector. The fixed-step suite
  (`tests/bandit-near-straight.test.ts`) pins the active-window boundaries,
  state and command refusals, the alternation selector, planted root, hit,
  block, whiff and fresh-round reset; the browser spec
  (`tests/bandit-near-straight.spec.ts`) pins the real DEV inputs and captures.
- `RULES_IDENTITY_VERSION` is 125; the public pickers and Story queue keep
  their staged placeholders until #1042, and the named CPU policy stays #1050.

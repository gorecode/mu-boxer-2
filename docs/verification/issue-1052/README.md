# Bandit's standing far-hand light straight «Ответный прямой» (#1052)

Game-camera captures from the local preview of this branch. Viewport
1366×768 (mobile touch capture 360×800), locale RU, street difficulty,
training dummy in the stand's own training mode. The pinned source sheet is
`handoff/fighters/bandit/normals-v1/audit/far-straight.jpg`; the approved
playback is `gifs/far-straight.gif`. The handoff package is pinned verbatim
at `69755112d93e1d72bb2740d94f828925953de324`, and its registrations give the
three cels: reused idle-a (`0.245`, anchor `420, 1518`), hand-load (`0.522`,
anchor `202.779, 711`) and far-straight (`0.522`, anchor `206.279, 711`). The
lossless runtime ledger is
`assets/prototypes/gameplay/bandit-far-straight-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `round-near-contact-p1-1366x768-ru.png` | P1 Bandit vs Boxer | First fresh Light press: the shared selector starts on the near slot and draws the registered `banditNearStraight` contact |
| `far-straight-windup-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Second fresh Light press windup: the `banditFarStraight` clip draws the hand-load preparation |
| `far-straight-contact-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Second fresh Light press at a 210 px far-only gap: the far sleeve extends from the turned far shoulder, the ring hand stays by the coat, and one mid contact lands for −9 |
| `far-straight-recovery-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Recovery cel: the hand-load return draws while the hit reaction plays |
| `far-straight-aftermath-p1-1366x768-ru.png` | P1 Bandit vs Boxer | The planted root recovers into an idle cel while the target rides the light push |
| `far-straight-guard-p1-1366x768-ru.png` | P1 Bandit vs Boxer | The training dummy's standing guard holds the far straight without health damage |
| `far-straight-whiff-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel fired beyond the far reach: clean whiff |
| `far-straight-whiff-arena-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Whiff aftermath: no health change and the usable recovery returns to idle |
| `far-straight-idle-p2-mirrored-1366x768-ru.png` | P2 Bandit vs Boxer | Second seat mirrors the right-facing kit to face left |
| `far-straight-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=bandit&id=banditFarStraight&out=hit` | The registered scene scrubbed to its contact cel (`data-sprite=banditFarStraight-2`) |
| `far-straight-viewer-whiff-1366x768-ru.png` | Viewer `out=whiff` | The same contact drawing with the target clear of the extended far sleeve |
| `far-straight-viewer-hit-side-m1-1366x768-ru.png` | Viewer `&side=-1` | The same scene mirrored to the opposite facing |
| `far-straight-touch-p1-360x800-ru.png` | P1 Bandit vs Boxer, touch viewport | Real touch taps on the remappable Light panel control play the pair and land the far straight at the far-only gap |

## Review notes

- The chosen cels replay `idle-a → hand-load → far-straight → hand-load →
  idle-a` through the pinned preview rhythm, with combat clip durations
  `windup 0.07 s → active 0.07 s → settle 0.07 s → recovery 0.09 s →
  recovery 0.10 s`; the windup and recovery stay inactive. The last idle
  recovery settles back into the registered idle-a stance.
- `hand-load` opens the stance about ten world pixels wider than the idle
  silhouette and the far-straight contact extends the far sleeve well past
  it while the back extent stays open; the ring hand stays close to the coat
  and the boots stay on the same ground line in every cel. The measured
  envelopes follow the kit's band edges (`0..91.6..184.7..277.8..crown`) and
  the cel is drawn at the approved handoff anchors and scale in both facings.
- The active mid zone (`[60, 262, 169, 312]`) covers the drawn far-sleeve and
  fist contact point (`148.1, 289.2` scene px from the pinned registration)
  with the shared forward reach margin. The catalog reach is 234 px versus
  the near straight's 173 px: at a 210 px gap the near straight whiffs while
  the far straight lands its single contact. The standing guard holds it, a
  crouch or guard press is refused before the buffer, and one execution
  resolves one hit, block or whiff with the shared light tuning (`damage 9,
  level mid, push 18, hitstun 0.32 s, hitstop 0.04–0.065 s, reaction light,
  lift 0`).
- The declared Light button resolves through the shared hand alternation and
  standing melee route on the remappable keyboard, API-emulated pad and DEV
  touch panel. With both grants present two fresh presses alternate the near
  and far straights and match the recorded side to its registered clip and
  visible pose; a partial installation repeats its installed side, and a
  refused press never advances the selector. The fixed-step suite
  (`tests/bandit-far-straight.test.ts`) pins the far clip registration,
  ledger hashes, active-window boundaries, far-only reach, state and command
  refusals, alternation/partial-side selection, planted root, hit, block,
  whiff and fresh-round reset; the browser spec
  (`tests/bandit-far-straight.spec.ts`) pins the real DEV inputs and captures.
- `RULES_IDENTITY_VERSION` is 126; the public pickers and Story queue keep
  their staged placeholders until #1042, and the named CPU policy stays #1050.

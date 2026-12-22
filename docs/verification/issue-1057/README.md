# Bandit's crouching rising heavy «Снизу вверх» (#1057)

Game-camera captures from the local preview of this branch. Viewport
1366×768 (mobile touch capture 360×800), locale RU, street difficulty,
training dummy in the stand's own training mode. The pinned source sheet is
`handoff/fighters/bandit/normals-v1/audit/low-rising.jpg`; the approved
playback is `gifs/low-rising.gif`. The handoff package is pinned verbatim at
`69755112d93e1d72bb2740d94f828925953de324`, and its registrations give the
three cels: reused crouch (`0.451`, anchor `256, 572`), low-hand-load (`0.37`,
anchor `297.207, 673`) and low-rising (`0.371`, anchor `322.636, 697`). The
lossless runtime ledger is
`assets/prototypes/gameplay/bandit-low-rising-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `bandit-low-rising-crouch-entry-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Held Down enters the registered crouch (`player-pose=6`) before the press |
| `bandit-low-rising-windup-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Preparation cel (`low-hand-load`): the crouched Bandit loads the rising answer while both soles stay planted |
| `bandit-low-rising-contact-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel (`low-rising`): the raised fist lands one blockable mid for −14 |
| `bandit-low-rising-recovery-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Recovery cel: the low-hand-load return draws while the hit reaction plays |
| `bandit-low-rising-aftermath-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Down released during recovery: the clip finishes and the stance rises into an idle cel |
| `bandit-low-rising-held-crouch-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Held Down and held Heavy through the clip: one contact, no repeat, back in the crouch pose |
| `bandit-low-rising-guard-p1-1366x768-ru.png` | P1 Bandit vs Boxer | The training dummy's standing guard holds the single mid heavy without health damage |
| `bandit-low-rising-whiff-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel fired beyond the 195 px reach: clean whiff |
| `bandit-low-rising-whiff-arena-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Whiff aftermath: no health change and a usable recovery |
| `bandit-low-rising-idle-p2-mirrored-1366x768-ru.png` | P2 Bandit vs Boxer | Second seat mirrors the right-facing kit to face left |
| `bandit-low-rising-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=bandit&id=banditLowRising&out=hit` | The registered scene scrubbed to its contact cel (`data-sprite=banditLowRising-2`) |
| `bandit-low-rising-viewer-whiff-1366x768-ru.png` | Viewer `out=whiff` | The same raised-fist drawing with the target clear of the measured zone |
| `bandit-low-rising-viewer-hit-side-m1-1366x768-ru.png` | Viewer `&side=-1` | The registered contact scene mirrored to the opposite facing |
| `bandit-low-rising-viewer-whiff-side-m1-1366x768-ru.png` | Viewer `out=whiff&side=-1` | The mirrored isolated contact drawing: bent knees, raised fist, both soles on the floor |
| `bandit-low-rising-touch-p1-360x800-ru.png` | P1 Bandit vs Boxer, touch viewport | A real held Down and Heavy touch starts the rising heavy and lands its single contact |

## Review notes

- The chosen cels replay `crouch → low-hand-load → low-rising →
  low-hand-load → crouch` through the pinned preview rhythm, with the combat
  clip durations `windup 0.12 s → active 0.09 s → settle 0.09 s → recovery
  0.12 s → recovery 0.10 s`; the windup, recoil and return stay inactive. The
  last recovery redraws the reused crouch cel exactly as the base kit
  registers it, and the held-crouch route keeps the crouch silhouette through
  the whole action (`crown` 258.0 / 248.6 / 257.1 world px, far below the
  standing 370.9). Both soles stay on the kit ground line
  (`sole_above_anchor` 0.451 / 0.37 / 0.371); the pinned preview sole audit
  stays within ±3.4 px for the rising cel and ±3.1 px for the preparation.
- The three runtime drawings are the pinned normals-package PNGs hash for
  hash, saved as lossless WebP at the pinned handoff anchors and scales, so
  the suit, skin, shirt, chain, ring and shoulder silhouettes carry over
  unchanged. The measured crouch envelopes bind on the kit crouch band edge
  (`0..127.9..crown`) and the reused crouch cel keeps the base crouch envelope
  verbatim.
- The active mid zone (`[60, 190, 130, 250]`) covers the visible raised fist
  and upper forearm (`hand_box 95.5..110.3 × 219.6..240.8`) and the pinned
  contact point (`105.9, 230.4` scene px) with the shared forward reach
  margin; the catalog reach is 195 px. A standing guard and a crouching guard
  both hold the single blockable mid, a crouch or guard press is refused
  before the buffer, and one execution resolves one hit, block or whiff with
  the shared heavy tuning (`damage 14, level mid, push 36, hitstun 0.42 s,
  hitstop 0.055–0.085 s, reaction heavy, lift 0`) and a fixed root without a
  step.
- The held Down + Heavy command answers through the declared crouched melee
  route on the remappable keyboard, API-emulated pad (D-pad Down + Heavy) and
  DEV touch panel. Holding Down through the clip returns to the crouch pose;
  releasing Down during the recovery finishes the committed clip and lets the
  stance follow the live input after it; holding Heavy across the recovery
  never starts a second rising heavy. A neutral grounded Heavy without Down
  keeps its own `banditHeavyDrop` route; the rising heavy takes no standing
  Light slot, so the near/far standing Light selection is preserved; a
  partial installation without the rising grant refuses Down + Heavy before
  the buffer, and a lone rising grant still answers its own press.
- The DEV stand move list names the rising heavy with its Down + Heavy
  command, the Animation Viewer lists the scene, holds the crouch through its
  clip and mirrors both faces, and the dummy recorder encodes the held-Down
  Heavy route. `RULES_IDENTITY_VERSION` is 133; the public pickers and Story
  queue keep their staged placeholders until #1042, and the named CPU policy
  stays #1050. The fixed-step suite (`tests/bandit-low-rising.test.ts`) pins
  the clip registration, pinned checksums and lossless ledger, crouch
  grounding and silhouette, active-window boundaries, neutral Heavy
  precedence, state and command refusals, guards, whiff recovery, selector
  invariance, partial installations and fresh-round reset; the browser spec
  (`tests/bandit-low-rising.spec.ts`) pins the real DEV inputs and captures.

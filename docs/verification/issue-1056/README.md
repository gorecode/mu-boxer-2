# Bandit's crouching light straight «Прямой из приседа» (#1056)

Game-camera captures from the local preview of this branch. Viewport
1366×768 (mobile touch capture 360×800), locale RU, street difficulty,
training dummy in the stand's own training mode. The pinned source sheet is
`handoff/fighters/bandit/normals-v1/audit/low-straight.jpg`; the approved
playback is `gifs/low-straight.gif`. The handoff package is pinned verbatim
at `69755112d93e1d72bb2740d94f828925953de324`, and its registrations give the
three cels: reused crouch (`0.451`, anchor `256, 572`), low-hand-load (`0.37`,
anchor `297.207, 673`) and low-straight (`0.322`, anchor `364.613, 823`). The
lossless runtime ledger is
`assets/prototypes/gameplay/bandit-low-straight-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `bandit-low-straight-crouch-entry-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Held Down enters the registered crouch (`player-pose=6`) before the press |
| `bandit-low-straight-windup-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Preparation cel (`low-hand-load`): the crouched Bandit loads the answer while both soles stay planted |
| `bandit-low-straight-contact-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel (`low-straight`): the extended far sleeve and fist land one blockable mid for −9 |
| `bandit-low-straight-recovery-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Recovery cel: the low-hand-load return draws while the hit reaction plays |
| `bandit-low-straight-aftermath-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Down released during recovery: the clip finishes and the stance rises into an idle cel |
| `bandit-low-straight-held-crouch-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Held Down and held Light through the clip: one contact, no repeat, back in the crouch pose |
| `bandit-low-straight-guard-p1-1366x768-ru.png` | P1 Bandit vs Boxer | The training dummy's standing guard holds the single mid straight without health damage |
| `bandit-low-straight-whiff-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel fired beyond the 250 px reach: clean whiff |
| `bandit-low-straight-whiff-arena-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Whiff aftermath: no health change and a usable recovery |
| `bandit-low-straight-idle-p2-mirrored-1366x768-ru.png` | P2 Bandit vs Boxer | Second seat mirrors the right-facing kit to face left |
| `bandit-low-straight-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=bandit&id=banditLowStraight&out=hit` | The registered scene scrubbed to its contact cel (`data-sprite=banditLowStraight-2`) |
| `bandit-low-straight-viewer-whiff-1366x768-ru.png` | Viewer `out=whiff` | The same contact drawing with the target clear of the extended far sleeve |
| `bandit-low-straight-viewer-hit-side-m1-1366x768-ru.png` | Viewer `&side=-1` | The registered contact scene mirrored to the opposite facing |
| `bandit-low-straight-viewer-whiff-side-m1-1366x768-ru.png` | Viewer `out=whiff&side=-1` | The mirrored isolated contact drawing: crouched body, extended far sleeve, both soles on the floor |
| `bandit-low-straight-touch-p1-360x800-ru.png` | P1 Bandit vs Boxer, touch viewport | A real held Down and Light touch starts the crouching straight and lands its single contact |

## Review notes

- The chosen cels replay `crouch → low-hand-load → low-straight →
  low-hand-load → crouch` through the pinned preview rhythm, with the combat
  clip durations `windup 0.07 s → active 0.07 s → settle 0.08 s → recovery
  0.09 s → recovery 0.10 s`; the windup, recoil and return stay inactive. The
  last recovery redraws the reused crouch cel exactly as the base kit
  registers it, and the held-crouch route keeps the crouch silhouette through
  the whole action (`crown` 258.0 / 248.6 / 264.4 world px, far below the
  standing 370.9). Both soles stay on the kit ground line
  (`sole_above_anchor` 0.451 / 0.37 / 0.322); the pinned preview sole audit
  stays within ±3.1 px for the preparation and ±1.05 px for the contact.
- The three runtime drawings are the pinned normals-package PNGs hash for
  hash, saved as lossless WebP at the pinned handoff anchors and scales, so
  the suit, skin, shirt, chain, ring and shoulder silhouettes carry over
  unchanged. The measured crouch envelopes bind on the kit crouch band edge
  (`0..127.9..crown`) and the reused crouch cel keeps the base crouch envelope
  verbatim.
- The active mid zone (`[60, 158, 185, 210]`) covers the visible extended far
  sleeve and fist (`hand_box 158.9..169.8 × 179.4..197.7`) and the pinned
  contact point (`167.9, 188.7` scene px) with the shared forward reach
  margin; the catalog reach is 250 px. A standing guard and a crouching guard
  both hold the single blockable mid, a crouch or guard press is refused
  before the buffer, and one execution resolves one hit, block or whiff with
  the shared light tuning (`damage 9, level mid, push 18, hitstun 0.32 s,
  hitstop 0.04–0.065 s, reaction light, lift 0`).
- The held Down + Light command answers through the declared crouched melee
  route on the remappable keyboard, API-emulated pad (D-pad Down + Light) and
  DEV touch panel. Holding Down through the clip returns to the crouch pose;
  releasing Down during the recovery finishes the committed clip and lets the
  stance follow the live input after it; holding Light across the recovery
  never starts a second straight. The crouching straight takes no standing
  Light hand slot, so the near/far standing Light selection is preserved; a
  partial installation without the grant refuses Down + Light before the
  buffer, and a lone crouching grant still answers its own press.
- The DEV stand move list names the crouching straight with its Down + Light
  command, the Animation Viewer lists the scene, holds the crouch through its
  clip and mirrors both faces, and the dummy recorder encodes the held-Down
  Light route. `RULES_IDENTITY_VERSION` is 132; the public pickers and Story
  queue keep their staged placeholders until #1042, and the named CPU policy
  stays #1050. The fixed-step suite (`tests/bandit-low-straight.test.ts`)
  pins the clip registration, pinned checksums and lossless ledger, crouch
  grounding and silhouette, active-window boundaries, state and command
  refusals, guards, whiff recovery, selector invariance, partial installations
  and fresh-round reset; the browser spec (`tests/bandit-low-straight.spec.ts`)
  pins the real DEV inputs and captures.

# Bandit's crouching Rear Kick sweep «Подсечка» (#1059)

Game-camera captures from the local preview of this branch. Viewport
1366×768 (mobile touch capture 360×800), locale RU, street difficulty,
training dummy in the stand's own training mode. The pinned source sheet is
`handoff/fighters/bandit/normals-v1/audit/low-sweep.jpg`; the approved playback
is `gifs/low-sweep.gif`. The handoff package is pinned verbatim at
`69755112d93e1d72bb2740d94f828925953de324`, and its registrations give the
three cels: reused crouch (`0.451`, anchor `256, 572`), low-kick-load (`0.372`,
anchor `286.566, 696`) and low-sweep (`0.324`, anchor `384.296, 764`). The
lossless runtime ledger is
`assets/prototypes/gameplay/bandit-low-sweep-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `bandit-low-sweep-crouch-entry-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Held Down enters the registered crouch (`player-pose=6`) before the press |
| `bandit-low-sweep-windup-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Preparation cel (`low-kick-load`): the crouched Bandit loads the low sweep while the support stays planted |
| `bandit-low-sweep-contact-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel (`low-sweep`): the working leg sweeps near the floor, the whole body advances and lands one blockable low for −18 |
| `bandit-low-sweep-knockdown-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Separate ordinary knockdown pose on the defender after the single contact |
| `bandit-low-sweep-wakeup-p1-1366x768-ru.png` | P1 Bandit vs Boxer | The defender reaches the ordinary get-up after the knockdown stun clears |
| `bandit-low-sweep-recovery-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Recovery cel: the low-kick-load return draws while the hit reaction plays |
| `bandit-low-sweep-aftermath-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Down released during recovery: the clip finishes, the stance rises into an idle cel and the sweep holds its short advance |
| `bandit-low-sweep-held-crouch-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Held Down and held Rear Kick through the clip: one contact, no repeat, back in the crouch pose |
| `bandit-low-sweep-standing-kick-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Neutral standing Rear Kick still answers with the standing heavy kick (`banditShoePress`) |
| `bandit-low-sweep-guard-p1-1366x768-ru.png` | P1 Bandit vs Boxer | The training dummy's crouching guard holds the single low contact with «БЛОК» and no health damage |
| `bandit-low-sweep-whiff-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel fired beyond the 225 px reach: clean whiff |
| `bandit-low-sweep-whiff-arena-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Whiff aftermath: no health change and a usable recovery |
| `bandit-low-sweep-idle-p2-mirrored-1366x768-ru.png` | P2 Bandit vs Boxer | Second seat mirrors the right-facing kit to face left |
| `bandit-low-sweep-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=bandit&id=banditLowSweep&out=hit` | The registered scene scrubbed to its contact cel (`data-sprite=banditLowSweep-2`) |
| `bandit-low-sweep-viewer-whiff-1366x768-ru.png` | Viewer `out=whiff` | The same working-leg drawing with the target clear of the measured zone |
| `bandit-low-sweep-viewer-hit-side-m1-1366x768-ru.png` | Viewer `&side=-1` | The registered contact scene mirrored to the opposite facing |
| `bandit-low-sweep-viewer-whiff-side-m1-1366x768-ru.png` | Viewer `out=whiff&side=-1` | The mirrored isolated contact drawing: crouched balance, extended working leg near the floor, both soles grounded |
| `bandit-low-sweep-touch-p1-360x800-ru.png` | P1 Bandit vs Boxer, touch viewport | A real held Down and Rear Kick touch starts the crouching sweep and lands its single contact |

## Review notes

- The chosen cels replay `crouch → low-kick-load → low-sweep → low-sweep →
  low-kick-load → crouch` through the pinned preview rhythm, with the combat
  clip durations `windup 0.14 s → active 0.09 s → settle 0.10 s → recovery
  0.14 s → recovery 0.10 s`; the windup, recoil and return stay inactive. The
  last recovery redraws the reused crouch cel exactly as the base kit
  registers it, and the held-crouch route keeps the crouch silhouette through
  the whole action (`crown` 258.0 / 258.9 / 247.5 world px, far below the
  standing 370.9). Both soles stay on the kit ground line
  (`sole_above_anchor` 0.451 / 0.372 / 0.648); the pinned preview sole audit
  stays within ±2.4 px for the preparation.
- The three runtime drawings are the pinned normals-package PNGs hash for
  hash, saved as lossless WebP at the pinned handoff anchors and scales, so
  the suit, skin, shirt, chain, ring and shoulder silhouettes carry over
  unchanged. The measured crouch envelopes bind on the kit crouch band edge
  (`0..127.9..crown`) and the reused crouch cel keeps the base crouch envelope
  verbatim.
- The selected final working shoe dimensions are `133.7..145.7 × 26.6..44.1`
  scene px around the pinned contact point (`142.8, 36.0` scene px). The active
  low zone (`[60, 8, 160, 58]`) covers the visible working leg and shoe with
  the shared forward reach margin; the catalog reach is 225 px. The preview's
  whole-body advance of 4 px on the preparation cel and 16 px on the contact
  cel maps to the cumulative `advance [4, 16, 16, 16, 16]`, clamped by the
  shared 140 px body separation and the arena wall.
- Only a crouching guard holds the single blockable low; a standing guard still
  takes the hit and falls. One execution resolves one hit, block or whiff with
  the shared sweep tuning (`damage 18, level low, push 65, hitstun 0.65 s,
  hitstop 0.055–0.085 s, reaction down, lift 0`): a clean grounded hit gets the
  ordinary knockdown and wake-up, a guard or whiff leaves the ordinary
  response interval, and a pre-contact hit cancels the sweep before its active
  window.
- The held Down + Rear Kick command answers through the declared crouched
  melee route on the remappable keyboard, API-emulated pad (D-pad Down +
  Rear Kick) and DEV touch panel. Holding Down through the clip returns to the
  crouch pose; releasing Down during the recovery finishes the committed clip
  and lets the stance follow the live input after it; holding Rear Kick across
  the recovery never starts a second sweep. The neutral grounded Rear Kick
  without Down keeps its own `banditShoePress` route; a partial installation
  without the sweep grant refuses Down + Rear Kick before the buffer, and a
  lone sweep grant still answers its own press.
- The DEV stand move list names the sweep «Подсечка» with its Down + Rear Kick
  command, the Animation Viewer lists the scene, holds the crouch through its
  clip and mirrors both faces, and the dummy recorder encodes the held-Down
  Rear Kick route. `RULES_IDENTITY_VERSION` is 135; the public pickers and
  Story queue keep their staged placeholders until #1042, and the named CPU
  policy stays #1050. The fixed-step suite (`tests/bandit-low-sweep.test.ts`)
  pins the clip registration, pinned checksums and lossless ledger, crouch
  grounding and silhouette, active-window boundaries, whole-body advance with
  body-separation and wall bounds, low vs standing guard behavior, whiff
  recovery, pre-contact interruption, single knockdown and wake-up, selector
  invariance, partial installations and fresh-round reset; the browser spec
  (`tests/bandit-low-sweep.spec.ts`) pins the real DEV inputs and captures.
  `npm run check` and the Playwright spec passed locally on this branch.

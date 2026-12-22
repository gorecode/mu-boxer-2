# Bandit's crouching Lead Kick «Низкий удар ногой» (#1058)

Game-camera captures from the local preview of this branch. Viewport
1366×768 (mobile touch capture 360×800), locale RU, street difficulty,
training dummy in the stand's own training mode. The pinned source sheet is
`handoff/fighters/bandit/normals-v1/audit/low-shoe.jpg`; the approved playback
is `gifs/low-shoe.gif`. The handoff package is pinned verbatim at
`69755112d93e1d72bb2740d94f828925953de324`, and its registrations give the
three cels: reused crouch (`0.451`, anchor `256, 572`), low-kick-load (`0.372`,
anchor `286.566, 696`) and low-shoe (`0.373`, anchor `290.867, 690`). The
lossless runtime ledger is
`assets/prototypes/gameplay/bandit-low-shoe-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `bandit-low-shoe-crouch-entry-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Held Down enters the registered crouch (`player-pose=6`) before the press |
| `bandit-low-shoe-windup-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Preparation cel (`low-kick-load`): the crouched Bandit loads the low kick while the support stays planted |
| `bandit-low-shoe-contact-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel (`low-shoe`): the working shoe extends near the floor and lands one blockable low for −9 |
| `bandit-low-shoe-recovery-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Recovery cel: the low-kick-load return draws while the hit reaction plays |
| `bandit-low-shoe-aftermath-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Down released during recovery: the clip finishes and the stance rises into an idle cel |
| `bandit-low-shoe-held-crouch-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Held Down and held Lead Kick through the clip: one contact, no repeat, back in the crouch pose |
| `bandit-low-shoe-standing-kick-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Neutral standing Lead Kick still answers with the standing short kick (`banditShoeNudge`) |
| `bandit-low-shoe-guard-p1-1366x768-ru.png` | P1 Bandit vs Boxer | The training dummy's crouching guard holds the single low contact with «БЛОК» and no health damage |
| `bandit-low-shoe-whiff-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Contact cel fired beyond the 205 px reach: clean whiff |
| `bandit-low-shoe-whiff-arena-p1-1366x768-ru.png` | P1 Bandit vs Boxer | Whiff aftermath: no health change and a usable recovery |
| `bandit-low-shoe-idle-p2-mirrored-1366x768-ru.png` | P2 Bandit vs Boxer | Second seat mirrors the right-facing kit to face left |
| `bandit-low-shoe-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=bandit&id=banditLowShoe&out=hit` | The registered scene scrubbed to its contact cel (`data-sprite=banditLowShoe-2`) |
| `bandit-low-shoe-viewer-whiff-1366x768-ru.png` | Viewer `out=whiff` | The same working-shoe drawing with the target clear of the measured zone |
| `bandit-low-shoe-viewer-hit-side-m1-1366x768-ru.png` | Viewer `&side=-1` | The registered contact scene mirrored to the opposite facing |
| `bandit-low-shoe-viewer-whiff-side-m1-1366x768-ru.png` | Viewer `out=whiff&side=-1` | The mirrored isolated contact drawing: crouched balance, extended working shoe near the floor, both soles grounded |
| `bandit-low-shoe-touch-p1-360x800-ru.png` | P1 Bandit vs Boxer, touch viewport | A real held Down and Lead Kick touch starts the crouching low kick and lands its single contact |

## Review notes

- The chosen cels replay `crouch → low-kick-load → low-shoe → low-shoe →
  low-kick-load → crouch` through the pinned preview rhythm, with the combat
  clip durations `windup 0.07 s → active 0.07 s → settle 0.09 s → recovery
  0.10 s → recovery 0.10 s`; the windup, recoil and return stay inactive. The
  last recovery redraws the reused crouch cel exactly as the base kit
  registers it, and the held-crouch route keeps the crouch silhouette through
  the whole action (`crown` 258.0 / 258.9 / 257.4 world px, far below the
  standing 370.9). Both soles stay on the kit ground line
  (`sole_above_anchor` 0.451 / 0.372 / 0.373); the pinned preview sole audit
  stays within ±2.4 px for the preparation.
- The three runtime drawings are the pinned normals-package PNGs hash for
  hash, saved as lossless WebP at the pinned handoff anchors and scales, so
  the suit, skin, shirt, chain, ring and shoulder silhouettes carry over
  unchanged. The measured crouch envelopes bind on the kit crouch band edge
  (`0..127.9..crown`) and the reused crouch cel keeps the base crouch envelope
  verbatim.
- The active low zone (`[60, 8, 140, 52]`) covers the visible working shoe
  (`foot_box 110.1..125.4 × 17.5..34.7`) and the pinned contact point (`120.5,
  28.3` scene px) with the shared forward reach margin; the catalog reach is
  205 px. Only a crouching guard holds the single blockable low, a standing
  guard still takes the hit, and one execution resolves one hit, block or
  whiff with the shared light kick tuning (`damage 9, level low, push 18,
  hitstun 0.32 s, hitstop 0.04–0.065 s, reaction light, lift 0`) and a fixed
  root without a step or sweep knockdown.
- The held Down + Lead Kick command answers through the declared crouched
  melee route on the remappable keyboard, API-emulated pad (D-pad Down +
  Lead Kick) and DEV touch panel. Holding Down through the clip returns to
  the crouch pose; releasing Down during the recovery finishes the committed
  clip and lets the stance follow the live input after it; holding Lead Kick
  across the recovery never starts a second low kick. The neutral grounded
  Lead Kick without Down keeps its own `banditShoeNudge` route; a partial
  installation without the low-kick grant refuses Down + Lead Kick before the
  buffer, and a lone low-kick grant still answers its own press.
- The DEV stand move list names the low kick with its Down + Lead Kick
  command, the Animation Viewer lists the scene, holds the crouch through its
  clip and mirrors both faces, and the dummy recorder encodes the held-Down
  Lead Kick route. `RULES_IDENTITY_VERSION` is 134; the public pickers and
  Story queue keep their staged placeholders until #1042, and the named CPU
  policy stays #1050. The fixed-step suite (`tests/bandit-low-shoe.test.ts`)
  pins the clip registration, pinned checksums and lossless ledger, crouch
  grounding and silhouette, active-window boundaries, low vs standing guard
  behavior, whiff recovery, standing/crouched route separation, selector
  invariance, partial installations and fresh-round reset; the browser spec
  (`tests/bandit-low-shoe.spec.ts`) pins the real DEV inputs and captures.

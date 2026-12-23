# Angelika's near-hand shooing slap «Кыш!» (#1093)

Game-camera captures from the local preview of this branch. Viewport
1366×768, locale RU, street difficulty, training dummy in the stand's own
training mode; the touch capture is 360×800. The pinned source sheet is
`handoff/fighters/angelika/normals-v1/audit/near-palm.jpg`; the approved
playback is `gifs/near-palm.gif`. The handoff package is pinned verbatim at
`296c881d02e91ff0226b3594fd10f9af1b8e09d4`, and its registrations give the
three cels: reused idle-a (`0.206`), light-load (`0.312`) and near-palm
(`0.386`). The lossless runtime ledger is
`assets/prototypes/gameplay/angelika-near-palm-v1/runtime-assets.json`.

| File | Seat / surface | State |
| --- | --- | --- |
| `near-palm-windup-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Preparation cel (`light-load`): the gathered shoulder turn stays inside the standing silhouette while the root is planted |
| `near-palm-contact-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Contact cel (`near-palm`): the palm from the near sleeve crosses the chest and the one close mid slap lands for −9 |
| `near-palm-recovery-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Recovery cel: the light-load return draws while the hit reaction plays |
| `near-palm-aftermath-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Usable recovery and the ordinary light hit reaction |
| `near-palm-guard-p1-1366x768-ru.png` | P1 Angelika vs Boxer | The training dummy's standing guard holds the mid slap without health damage |
| `near-palm-whiff-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Contact cel fired from beyond the close reach: clean whiff |
| `near-palm-whiff-arena-p1-1366x768-ru.png` | P1 Angelika vs Boxer | Whiff aftermath: no health change and the seat returns to idle |
| `near-palm-idle-p2-mirrored-1366x768-ru.png` | P2 Angelika vs Boxer | Second seat mirrors the right-facing kit to face left |
| `near-palm-viewer-hit-1366x768-ru.png` | Animation Viewer `?char=angelika&id=angelikaNearPalm&out=hit` | The registered scene scrubbed to its contact cel (`data-sprite=angelikaNearPalm-2`) |
| `near-palm-viewer-hit-side-m1-1366x768-ru.png` | Viewer `&side=-1` | The same scene mirrored to the opposite facing |
| `near-palm-touch-p1-360x800-ru.png` | P1 Angelika vs Boxer, touch viewport | A real touch on the remappable Light panel control starts the slap and lands the single contact |

## Review notes

- The chosen cels replay `idle-a → light-load → near-palm → light-load →
  idle-a` through the pinned preview rhythm, with the combat clip durations
  `windup 0.06 s → active 0.07 s → settle 0.08 s → recovery 0.08 s →
  recovery 0.10 s`; the windup and recovery stay inactive. The last idle
  recovery settles the same registered idle-a open that the stand's idle
  uses.
- The `light-load` preparation gathers inside the standing silhouette while
  the visible shoulder turns forward, and the `near-palm` contact extends the
  forward reach past the idle front edge while the far hand stays tucked and
  both slippers stay grounded, with the measured envelopes recorded on the
  kit's band edges (`0..78.6..157.0..235.4..crown`). The shoulder turn never
  rises above the standing crown, and every cel is drawn at its approved
  handoff anchor and scale in both facings.
- The active mid zone (`[50, 181, 128, 231]`) covers the drawn palm contact
  point (`109.6, 208.4` scene px from the pinned registration) with the same
  forward margin tuning as the approved sibling lights; the standing guard
  holds it, a crouch or guard press is refused before the buffer, and one
  execution resolves one hit, block or whiff with the shared light tuning
  (`damage 9, level mid, push 18, hitstun 0.32 s, hitstop 0.04–0.065 s,
  reaction light, lift 0`).
- The declared Light button resolves through the shared hand alternation and
  standing melee route on the remappable keyboard, API-emulated pad and DEV
  touch panel. Until the far-hand backhand (#1094) exists, both slots draw the
  eligible installed near slap and it repeats; a refused press never advances
  the hand selector. The fixed-step suite
  (`tests/angelika-near-palm.test.ts`) pins the active-window boundaries,
  state and command refusals, the selector bookkeeping, planted root, hit,
  block, whiff and fresh-round reset; the browser spec
  (`tests/angelika-near-palm.spec.ts`) pins the real DEV inputs and captures.
- `RULES_IDENTITY_VERSION` is 143; the public pickers and the Story service
  placeholder keep their staged choices until #1090, and the named CPU
  witness stays #1091.

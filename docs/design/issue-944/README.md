# Issue #944 — Slider base kit staging evidence

All captures are the real Chromium fight canvas at 1366×768, RU locale, on the
stand (`fight.html`) or the named DEV page unless noted. The tested revision is
the PR head SHA.

## Registry witnesses (paths)

- Unit (fixed-step, `scene-lab` `node --test`): `scene-lab/tests/slider-fighter.test.ts`
  — the staged registration fields (publication `{ state: 'staged', issue: 943 }`,
  the dummy vitals, the base-only grants, the declared walk clip and state
  poses), the pose registration bindings of every approved drawing, the
  manifest/ledger certification (SHA-256 of the pinned handoff sources against
  `checksums.sha256` and the handoff registration, the lossless VP8L runtime
  WebP, `rgba_matches_source`), the measured banded envelopes of the idle,
  walk, guard, hurt, fall and grounded drawings, all six base states through
  real `FightSession` states (idle, the four ordered walk cels forward and the
  rewinding retreat, the crouch, both guards, the dedicated hurt, the grounded
  knockdown with the natural rise, the KO fall and grounded ending), refused
  buttons, the neutral CPU starting nothing on both difficulties, the mirrored
  facings with the measured width preserved, and the training-moment round
  trip.
- Manifest validity: `scene-lab/tests/sprite-sets.test.ts` (the `slider` set and
  its eleven pinned frames), ledger
  `assets/prototypes/gameplay/slider-base-kit-v2/runtime-assets.json`.
- Browser (Playwright, `scene-lab/tests/slider-fighter.spec.ts`, desktop
  project): the stand lineup staging in either seat, the real-input walk
  keyframes, crouch and both guards, the reaching strike and hurt pose, the KO
  fall/grounded wall-side route, the decoded runtime images vs the pinned
  sources, the Animation Viewer selector and direct link, the Camera, Lighting
  and Get-up lab lineups, the public picker exclusions, and the Story
  Underpass placeholder host (`tests/fixtures/slider-underpass.html`).

## Screenshots (this directory)

| File | Witness |
| --- | --- |
| `slider-idle-p2-1366x768-ru.png` | The stance-A idle on the staged CPU seat, feet on the ground line; the neutral CPU held this still. |
| `slider-walk-cel1..4-p1-1366x768-ru.png` | The sustained advance through all four ordered walking cels by real held input on the first seat — the short real walk capture as a keyframe series (the stand runs under the test clock, so a video would be a still sequence). |
| `slider-crouch-p1-1366x768-ru.png` | The four-point crouch under held down on the mirrored first seat. |
| `slider-guard-high-p1-1366x768-ru.png` | The standing rock-horns guard under held block (`data-player-block=high`). |
| `slider-guard-low-p1-1366x768-ru.png` | The low rock-horns guard under held block + down (`data-player-block=low`). |
| `slider-guards-shared-floor-1366x768-ru.png` | The paired guard frames composed side by side at one scale — both captures share the stand camera, so the floor line is continuous across the composite. |
| `slider-hurt-p2-1366x768-ru.png` | The dedicated hurt pose answering the Boxer's held-down body strike on the staged CPU (the pinned scale keeps the head-height punches over the silhouette). |
| `slider-fall-airborne-1366x768-ru.png` | The dedicated falling cel at the KO launch apex, riding the model elevation. |
| `slider-grounded-near-wall-1366x768-ru.png` | The grounded KO pose settled on the floor near the right boundary after the Boxer's body pressure carried it there — the wall-side case. |
| `slider-viewer-idle-1366x768-ru.png` | The Animation Viewer staging the identity through the direct link (`?char=slider&id=idle`): the staged pair draws on the viewer canvas. |
| `slider-underpass-placeholder-1366x768-ru.png` | The Story Underpass entering with its expected passive МАНЕКЕН stand-in, not the staged identity. |
| `comparison-against-pinned-references.png` | The pinned handoff cels drawn at their registered world scale on one shared floor (top row) beside the matching runtime stand captures (bottom row): the rocker gesture, the pose colors and the apparent scale carry through. |

## Review notes

- The pinned handoff anchors keep the feet on the ground line in every state;
  the approved floor alignment holds in idle, walk, crouch, both guards, hurt,
  fall and grounded captures.
- The supplied per-frame scales stay untouched: the runtime WebP decodes to
  the pinned sources pixel-exact, the manifest carries the registered anchors
  and scales, and the apparent scale of every capture matches the pinned pose
  sheet at the stand's live camera projection.
- The standing and crouched guards keep the approved rock-horns gesture on
  both hands; the paired guard frames are shown on the shared floor line in
  the composite capture.
- The pinned handoff scale keeps the staged silhouette at its approved ~330 px
  standing height, so the Boxer's head-height punches pass over it; the
  Boxer's held-down body strike, the launcher band and the low kicks reach the
  staged fighter, which the hit and KO routes use.
- The staged identity stays out of the public versus and free-practice
  pickers, the campaign rosters and the Story Underpass (the chapter keeps its
  temporary story-dummy stand-in), while the stand lineup selector, the
  Animation Viewer and the Camera, Lighting and Get-up labs discover it
  through the shared registry.

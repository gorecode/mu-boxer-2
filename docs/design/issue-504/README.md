# Issue #504 — Officer walk C and the reversed retreat

The District Officer of the story encounter now walks with the approved variant C and
plays the same drawings backwards when he backs off. Nothing was redrawn: the runtime
cels are lossless copies of the owner-approved PNGs.

## Approved art

Source revision: `974172cd3dff66ab3fe3641b53ff11aa542e711a`,
`handoff/precinct-graphics/walk-c/`. The directory is committed with its `SHA256SUMS`,
`registration.json`, preview and contact sheets; `sha256sum -c SHA256SUMS` passes for
every listed file.

| Cel | File | SHA-256 |
| --- | --- | --- |
| c-1 | `frames/c-1.png` | `04533d61a6af666c50468eb2b9455d7729f51a3fe2ea125d83846383357efd83` |
| c-2 | `frames/c-2.png` | `4fef9985068b1ba146d67877ba2207d80487e50f4c479ac9090b4d3766ca449a` |
| c-3 | `frames/c-3.png` | `3aea4c9ec1e5fddb6508434f735a71161e76920d35c848749ad0b9cb1c3b6b22` |
| c-4 | `frames/c-4.png` | `cb2d10ede73babc3dbe806d8a031e54f460fae954d492c66ecc2c4c106cf03a0` |
| c-5 | `frames/c-5.png` | `5ec84da8e13f6885d19ecb6bc6a3502e443c487659c2753b99db4797df61ed9f` |
| c-6 | `frames/c-6.png` | `a073534d2b827aba05350429a1610c51e149aa20e6eb2f083853860d9b5d858c` |

Runtime cels are lossless WebP copies with identical RGBA pixels:

| Pose | File | Canvas / anchor / scale | Phase band (world px) |
| --- | --- | --- | --- |
| 2 | `scene-lab/public/art/fight/officer-2.webp` | 620 × 648, (310, 608), 1.07 | 0 – 60.5 |
| 3 | `scene-lab/public/art/fight/officer-3.webp` | 620 × 648, (310, 608), 1.07 | 60.5 – 134 |
| 4 | `scene-lab/public/art/fight/officer-4.webp` | 620 × 648, (310, 608), 1.07 | 134 – 186 |
| 5 | `scene-lab/public/art/fight/officer-5.webp` | 620 × 648, (310, 608), 1.07 | 186 – 253.5 |
| 6 | `scene-lab/public/art/fight/officer-6.webp` | 620 × 648, (310, 608), 1.07 | 253.5 – 335.5 |
| 7 | `scene-lab/public/art/fight/officer-7.webp` | 620 × 648, (310, 608), 1.07 | 335.5 – 389 |

The approved preview scale 1.07 is applied once and to both strips: the two idle cels
(`officer-0/1.webp`, 452 × 590, anchor (226, 570)) now carry 1.07 as well, so the
walk/idle transition keeps the drawn size. `assets/prototypes/gameplay/walk-c-integration/export_runtime.py`
re-runs the whole export idempotently; it asserts the certified source hashes, the
pixel-exact WebP round trip, the registered sole support (each sole within 7 px of the
shared anchor) and the approved holster patch in every cel.

## Walk model

- Directioned phase: `officerWalkStride = 389`, boundaries
  `[0, 60.5, 134, 186, 253.5, 335.5, 389]`. The phase accumulates
  `resolved ground displacement × facing`; walking forward advances 1→6 and a retreat
  rewinds 6→1 with the same asymmetric exposure lengths.
- The phase comes only from the combat step's resolved voluntary displacement after
  wall and body resolution. A stop, a wall, a pressed body, hit pushback, passive
  separation, pause, hitstop or a lost walk eligibility leave the idle cel; a stop
  clears the phase, so the next hold starts at the first cel.
- Mid-cycle reversals continue from the current phase; the drawing mirrors only when
  the fighter's facing changes (the source faces left, so `facing = -1` draws it
  unmirrored).
- Walk hurt boxes are measured per cel from the alpha silhouette at the same anchor
  and scale (`geometry.officerWalk`) and mirror with facing; the idle envelope in
  `geometry.officer` is the same measurement rescaled to 1.07.
- `RULES_IDENTITY_VERSION` is 22 for the walking grant, the campaign policy and the
  own walk envelopes.

## Ability contract and policy

`CHARACTER_VOLUNTARY_GRANTS.officer` is `['walk']`; the shared gate (`AbilityGate`)
answers nothing else and revalidates the live state at every execution. The campaign
policy is a minimal distance-band walk: approach above 520 arena px, retreat below
300, hold in the 220 px middle band. The band width is the hysteresis that keeps the
two directions from alternating on its edges, and both directions are reachable in
play (backing off opens the distance, pressing in closes it).

## Evidence

The browser scenario (`scene-lab/tests/officer-encounter.spec.ts`) plays the normal
story route, drives the fight only with keyboard input, and captures the Canvas at
`renderScale=1` with the identity camera, so one Canvas pixel is one arena pixel:

- `officer-walk-approach.png` — the forward cycle closing the distance;
- `officer-walk-idle.png` — the hold band on the approved idle cel;
- `officer-walk-retreat.png` — the same cels rewinding while the guard and head stay
  on the Boxer;
- `officer-walk-reversal-idle.png`, `officer-walk-reversal-forward.png` — one reversal:
  the stop to idle, then forward again after the Boxer steps back;
- `officer-walk-mirror.png` — the Boxer's side-change dash crosses him; the Officer
  turns, keeps facing him and backs off with the mirrored cels;
- `officer-walk-hit.png` — a landed jab replaces the walk with the idle cel;
- `walk-c-canvas-comparison.jpg` — the same-scale Canvas crops next to the matching
  approved cel at 1.07, both anchored on one ground line;
- `officer-result-full.png`, `animator-chapter-full.png` — the standard victory result
  and the next chapter.

Each capture has a JSON sidecar with the live positions, facing, drawn cel, idle cel,
camera scale and time. The comparison is generated by
`assets/prototypes/gameplay/walk-c-integration/compare_canvas.py` from those files.

## Checks

From `scene-lab/`:

- `npm run check` — typecheck, lint, unit tests and production build;
- `npx playwright test tests/officer-encounter.spec.ts --project=desktop` (desktop and
  the art-recovery/retry path);
- the existing Worker walk and fight regressions (`officer-walk.test.ts`,
  `worker-walk.test.ts`, `officer-encounter.test.ts`, `abilities.test.ts`,
  `sprite-sets.test.ts`, components baseline and the route specs).

## Assumptions

The Owner approved the retreat playback and the 1.07 preview scale, so the idle art
moves to the same scale and its measured envelope is rescaled with it; this keeps the
hurt shape on the drawing rather than changing the fight balance. The distance band is
provisional and lives as two named constants in `officer-brain.ts`; the holstered
pistol stays a visible prop. The walking Officer's speed is the catalog ground speed
(320 px/s, the Worker's provisional value from #497), independent of the animation
distance; the preview's 276 px/s only set the comparison playback.

# Issue 784 — shopfront arena evidence

Bind `shopfront` («У магазина» / “Outside the Shop”) to the authored `animator`
story encounter through the shared arena catalog from #780, following the #782
(#802) binding pattern. The approved art is the pinned handoff
`handoff/combat-arenas/story-v1/animator` variant A: the 1600 × 900 plate copied
verbatim to `scene-lab/public/art/fight/shopfront.webp` and the 640 × 360
thumbnail to `shopfront-thumb.webp`.

## Witnesses and the path that provided each

| Witness | Path |
| --- | --- |
| Catalog registration, RU/EN names, story+versus availability | `scene-lab/tests/arenas.test.ts` (unit, node) |
| Stub mapping on the authored `animator` encounter | `scene-lab/tests/arenas.test.ts`, `scene-lab/tests/officer-encounter.test.ts`, `scene-lab/tests/game-flow.test.ts` (unit, node) |
| Versus matchup independent of lineup and controller | `scene-lab/tests/arenas.test.ts`, `scene-lab/tests/versus-select.test.ts`, `scene-lab/tests/fighter-proof.test.ts` (unit, node) |
| Production stub screen and continuation to `slider` preserved | `scene-lab/tests/shopfront-arena.spec.ts` test 1 (browser, production route) |
| Real fight host on the stage upgraded in a fixture to a registered fighter, same binding and loader | `scene-lab/tests/fixtures/shopfront-story.tsx` + `scene-lab/tests/shopfront-arena.spec.ts` tests 2–3 (browser) |
| Real catalog asset in a browser canvas, independent of selector UI | `scene-lab/tests/shopfront-arena.spec.ts` tests 2–4 (browser canvas pixel compare against the plate) |
| Match runnable with the selected arena independent of the fighters in its seats | `scene-lab/tests/shopfront-arena.spec.ts` test 4 (worker/officer two-human and officer/boxer CPU lineups) |

## Screenshots (1366 × 768 unless noted, RU)

- `animator-lead-in-1366x768-ru-full.png` — the production cutscene lead-in to
  the Animator chapter.
- `animator-stub-1366x768-ru-full.png` — the stub screen with the approved
  message; the chapter still continues to `slider`.
- `lead-in-1366x768-ru-canvas.png` — the first displayed image of the
  successful lead-in on the fixture host: the loaded plate before the clock
  advances.
- `spawn-1366x768-ru-canvas.png` (+ `-full.png`) — both fighters at spawn on
  the shopfront; floor, sidewalk, display and door all read.
- `edge-right-1366x768-ru-canvas.png` (+ `-full.png`) — a gameplay camera
  position mid-engagement near the right edge; the camera panned/zoomed while
  the fight stayed on the shopfront plate.
- `short-landscape-844x390-ru-canvas.png` (+ `-full.png`) — the 844 × 390
  landscape viewport of the live fight.
- `retry-lead-in-1366x768-ru-canvas.png` (+ `-full.png`) — the first displayed
  image after a plate load failure retry.
- `versus-shopfront-1366x768-ru-full.png` — the production Versus match
  (worker vs officer) launched on the shopfront through the arena step.

The named scenery in `spawn`, `edge-right` and `short-landscape` is asserted
automatically: window top with the hanging lamp, glazed display shelves and the
drainpipe are sampled through the live camera and must match the approved plate
while beating the courtyard fallback.

# Issue 786 — dressing-room arena evidence

Bind `dressing-room` («Гримёрная Анжелики» / “Angelika's Dressing Room”) to the
authored `service` story encounter through the shared arena catalog from #780,
following the #782 (#802) and #784 (#811) binding pattern. The approved art is
the pinned handoff `handoff/combat-arenas/story-v1/service` variant A: the
1600 × 900 plate copied verbatim to
`scene-lab/public/art/fight/dressing-room.webp` and the 640 × 360 thumbnail to
`dressing-room-thumb.webp`.

The `service` encounter stays a stub on production: the story screen keeps the
approved message and the continuation to `queue`, while the stage entry already
carries the authored `dressing-room` id for the future real-fight host.

## Witnesses and the path that provided each

| Witness | Path |
| --- | --- |
| Catalog registration, RU/EN names, story+versus availability for both controllers | `scene-lab/tests/arenas.test.ts` (unit, node) |
| Stub mapping on the authored `service` encounter, continuation to `queue` preserved | `scene-lab/tests/arenas.test.ts`, `scene-lab/tests/officer-encounter.test.ts`, `scene-lab/tests/game-flow.test.ts` (unit, node) |
| Versus matchup independent of lineup and controller | `scene-lab/tests/arenas.test.ts`, `scene-lab/tests/versus-select.test.ts`, `scene-lab/tests/fighter-proof.test.ts` (unit, node) |
| Production stub screen and continuation to `queue` preserved (no fight host, no arena plate loaded) | `scene-lab/tests/dressing-room-arena.spec.ts` test 1 (browser, production route) |
| Real fight host on the stage upgraded in a fixture to a registered fighter, same binding and loader | `scene-lab/tests/fixtures/dressing-room-story.tsx` + `scene-lab/tests/dressing-room-arena.spec.ts` tests 2–3 (browser) |
| Real catalog asset in a browser canvas, independent of selector UI #781 | `scene-lab/tests/dressing-room-arena.spec.ts` tests 2–4 (browser canvas pixel compare against the plate) |
| Match runnable with the selected arena independent of the fighters in its seats | `scene-lab/tests/dressing-room-arena.spec.ts` test 4 (worker/officer two-human and officer/boxer CPU lineups), `scene-lab/tests/arenas.test.ts` versus matchup block (unit, node) |

## Screenshots (1366 × 768 unless noted, RU)

- `service-lead-in-1366x768-ru-full.png` — the production cutscene lead-in to
  the Angelika chapter at the issue's film anchor (~t=13, «Мальчик, мы закрыты»).
- `service-stub-1366x768-ru-full.png` — the stub screen with the approved
  message; the chapter still continues to `queue`.
- `lead-in-1366x768-ru-canvas.png` — the first displayed image of the
  successful lead-in on the fixture host: the loaded plate before the clock
  advances.
- `spawn-1366x768-ru-full.png` (+ `-canvas.png`) — both fighters at spawn on
  the dressing room; the service door with the alley view, the garment rail
  with the sparkly jackets and the feather boa, and the right vanity with the
  bulb-lit mirror all read; the floor and foreground stay clear.
- `edge-right-1366x768-ru-full.png` (+ `-canvas.png`) — a gameplay camera
  position mid-engagement near the right edge; the camera panned/zoomed while
  the fight stayed on the dressing-room plate.
- `short-landscape-844x390-ru-canvas.png` (+ `-full.png`) — the 844 × 390
  landscape viewport of the live fight.
- `retry-lead-in-1366x768-ru-canvas.png` (+ `-full.png`) — the first displayed
  image after a plate load failure retry.
- `versus-dressing-room-1366x768-ru-full.png` — the production Versus match
  (worker vs officer) launched on the dressing room through the arena step.

The named scenery in `spawn`, `edge-right`, `short-landscape` and the Versus
run is asserted automatically: the bulb-lit mirror glass on the right vanity,
the feather boa on the garment rail, the service door alley with the dumpster
and the vanity tabletop are sampled through the live camera and must match the
approved plate while beating the courtyard fallback. The keys stay
character-owned props (the film shows Angelika's key ring; the arena plate
carries none), and the wall mirror is part of the static illustration.

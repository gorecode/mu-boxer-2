# Issue #832 — Animator upright walk evidence

The seven approved cels come from the pinned
[`movement-defense-v1`](../../../handoff/animator/movement-defense-v1/README.md)
handoff at `48b5c2502bd0b4f1deb0cfe54413aa48febd302b`. The export ledger is
[`animator-walk-v1/runtime-assets.json`](../../../assets/prototypes/gameplay/animator-walk-v1/runtime-assets.json);
`export_runtime.py` verifies the pinned hashes, writes pixel-exact lossless WebP,
and measures each cel's contact envelope at its own anchor and scale.

## Runtime registration

- Runtime order: `strut-0` → `strut-1` → `strut-pass-a` → `strut-2` →
  `strut-load` → `strut-3` → `strut-pass-b`, at Animator poses 5–11.
- The pinned mockup's walk-anchor distances give the 570 px stride and the
  asymmetric band edges `[0, 77, 195, 280, 357, 437, 539, 570]`. In particular,
  the added `strut-load` cel owns 357–437 px rather than being dropped or folded
  into an even division.
- The mockup's display holds and travel speed are illustrative only. Live play
  keeps the catalog's 320 px/s ground movement and advances or rewinds the clip
  by resolved voluntary displacement. Stops, walls, body blocking, passive
  separation, pushback, crouch, actions and reactions keep their shared rules.
- The identity remains limited to the existing WIP stand. There are no attacks,
  crouch-walk, jumps, active CPU behavior or public roster changes.

## Automated witnesses

From `scene-lab/`:

- `node --test tests/animator-walk.test.ts tests/animator-fighter.test.ts tests/sprite-sets.test.ts`
  covers source/runtime certification, all seven phase bindings, wrap, reverse,
  mid-cycle reversal, both seats/facings, stop, wall and body blocking, passive
  displacement, a real interrupting hit, crouch, pause, hitstop and per-cel
  contact geometry. The full `npm run check` also covers the shared registry,
  movement, snapshot and rules-identity regressions.
- `npx playwright test tests/animator-walk.spec.ts` drives the real Chromium
  Canvas on Shopfront with keyboard input and the existing stand with real
  Chromium touch events. It demonstrates approach, release, retreat while still
  facing the Boxer, a crouch interruption, a blocked wall step and touch stop.

The captures are generated from the PR head. The PR records its exact SHA and
check results.

## Captures

All desktop captures use a 1366 × 768 CSS viewport, RU locale and Shopfront.
The Playwright run also writes the seven native 1600 × 900 Canvas cels to its
`ordered-cels` test output, without the DOM HUD; the comparison below preserves
that ordered evidence in the PR. The touch capture uses the mobile project's
360 × 800 CSS viewport on the existing `fight.html` stand.

| File | State |
| --- | --- |
| `animator-walk-idle-1366x768-ru.png` | Full viewport before movement input: the #830 idle and the initial Shopfront composition. |
| Playwright `ordered-cels/strut-5-…` … `strut-11-…` output | Ordered live cels of one approach, including the planted supports and final `strut-load` weight transfer; preserved in the comparison below. |
| `animator-strut-load-1366x768-ru.png` | Full viewport at the added weight-transfer cel. |
| `animator-walk-release-1366x768-ru.png` | Release returns to the registered idle without further travel. |
| `animator-walk-retreat-1366x768-ru.png` | Retreat starts on `strut-pass-b` while the Animator still faces the Boxer. |
| `animator-walk-wall-1366x768-ru.png` | Held retreat at the left wall returns to idle rather than playing a step in place. |
| `animator-walk-touch-360x800-ru.png` | The existing touch direction drives the same live walk on the stand. |
| `comparison-against-pinned-strut.jpg` | Every pinned GIF cel beside its live Canvas counterpart. The live side is unmirrored only for this comparison; the actual P1 captures face right. |

## Visual review notes

The decoded reference and all seven live captures were inspected together. The
cel order and silhouettes match, including `strut-load`; each anchor puts the
intended support on the floor, the character's scale stays consistent through
walk → idle, and the facing flip mirrors both art and contact geometry. The
approach remains readable as the camera follows, the retreat does not turn the
character away, and the wall capture keeps the complete figure unobstructed.
No approved drawing was regenerated or repainted.

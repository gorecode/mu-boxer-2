# Officer bullet and tracer readability (#828)

The shared fight renderer now draws a compact white/yellow bullet core with a
thin warm halo and a dark contrast rim. A short tapered trail follows the fixed
straight or descending launch line. Its length is bounded by the projectile's
actual travelled path (52 screen-space pixels maximum), so a new release starts
at the muzzle without a tail. Reduced motion keeps the crisp head and omits the
trail.

Only presentation changed. Shot speed, release timing, range, contact, guard,
HP, pause, hitstop and round cleanup use the existing model state. The before
and after straight flight both resolve in 56 fixed ticks; the descending flight
both resolve in 40 ticks. See `shots/flight-metadata.json`. After #827 landed,
the same tracer scenarios were rerun successfully at 1,650 units/s; their tail
geometry remains distance-based and speed-independent.

## Canvas evidence

Captures use installed Chromium, real keyboard input, audio off and the normal
120 Hz fight simulation. The deterministic browser clock advances in 16 ms
slices; this is normal game speed, not a slow-motion preview. Standalone arena
captures are the exact 1600 × 900 Canvas raster. The baseline is `01c1d3e`.

- [Straight release → flight → contact, before/after](shots/straight-before-after.jpg)
- [Descending release → flight → contact, before/after](shots/down-before-after.jpg)
- [Zoomed straight and descending detail](shots/tracer-detail-before-after.jpg)

The real Versus entry covers both human seats, both aims and both facings:

| Aim | P1, facing right | P2, facing left |
| --- | --- | --- |
| Straight | [Canvas](shots/versus-straight-right.jpg) | [Canvas](shots/versus-straight-left.jpg) |
| Descending | [Canvas](shots/versus-down-right.jpg) | [Canvas](shots/versus-down-left.jpg) |

Additional outcomes and lifecycle checks:

- [Production Officer CPU shot in the Story office](shots/story-straight-left.jpg)
- [Reduced motion: head only](shots/reduced-motion.jpg)
- [Paused flight and clean round reset](shots/pause-and-reset.jpg)
- [Straight shot evaded by a post-flash duck](shots/straight-miss-after-duck.jpg)
- [Straight shot breaking the matching guard](shots/straight-guard-break.jpg)

The flight and Versus captures record their release/capture times, aim, seat and
ammo in `shots/flight-metadata.json`. Pause keeps the exact Canvas pixels and
shot coordinates; reset leaves no active shot or tracer.

## Verification

From `scene-lab/`:

- `npm run check` — typecheck, lint, all 1,980 unit tests and production build on the head merged with current `main`.
- `npx playwright test tests/officer-shot-flight.spec.ts tests/versus-officer-ammo.spec.ts --project=desktop` — 13 passed.
- `npx playwright test tests/officer-encounter.spec.ts --project=desktop -g "the campaign Officer walks in"` — 1 passed, including the production Story CPU flight capture.
- `npx playwright test tests/officer-shot.spec.ts tests/officer-shot-down.spec.ts tests/officer-shot-dummy.spec.ts tests/officer-muzzle-flash.spec.ts tests/fight-replay.spec.ts --project=desktop` — 31 passed.
- `npx playwright test tests/gamepad-route.spec.ts --project=desktop` — 1 passed on the final combined head, using current main's longer route budget and live-shot guard.

The focused unit tests pin zero trail length at the muzzle, diagonal path
length, the shared cap and reduced motion. Existing flight tests cover contact,
guard, miss, pause, hitstop, range/floor/arena expiry, snapshots and Replay.

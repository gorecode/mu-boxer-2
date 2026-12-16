# Issue #860 — Story mannequin dedicated fall and grounded poses

The passive `story-dummy` now draws the owner-approved `falling.png` and
`grounded.png` from `handoff/story-dummy/fall-v1` at pinned revision
`42fc2203fe50a5779253a532e13c0b3cf16f2f51`. The existing rest and taking-hit
drawings still answer spawn and ordinary hits. The authored falling cel rides
the airborne or tipping knockdown window and the grounded cel holds from
landing through the KO and the round ending; a nonlethal knockdown recovers to
the rest pose on the normal natural-rise window. Runtime timing comes from the
shared simulation, not the handoff GIF schedule.

## Asset and placement contract

- `manifest.storyDummy[0..1]` keep the existing rest and taking-hit
  registrations; entries `[2..3]` register the pinned handoff frames:
  `1536×696` at anchor `(746, 640)` with visible bounds
  `[195, 44, 1352, 640]`, and `1536×328` at anchor `(768, 304)` with visible
  bounds `[140, 58, 1386, 304]`, both at the shared
  `0.4024556616643929` scale and left-facing convention.
- The source PNGs, checksums, preview GIFs and measurements from the pinned
  handoff are checked in under `handoff/story-dummy/fall-v1/`. The export script
  `assets/prototypes/gameplay/story-dummy-fall-v1/export_runtime.py` certifies
  the sources and writes pixel-exact lossless WebP runtime cels
  `scene-lab/public/art/fight/story-dummy-2.webp` and `story-dummy-3.webp`, with
  their certified SHA-256 ledger in `runtime-assets.json`.
- Both cels go through the same descriptor, pose registration and reaction path
  as the rest/hit art: `story-dummy` declares
  `states: { hurt: 1, falling: 2, down: 3 }`, and the two new poses explicitly
  reuse the existing taking-hit collision envelope so health, collision data,
  outcomes, no-contact timeout, Story progression and picker rules stay
  unchanged.
- Both drawings resolve through the shared idle-fallback and #846
  `fitVisibleX` placement: the real worker-family transform mirrors them, the
  silhouette is clamped inside the 1600-wide arena with the renderer's 10 px
  shake margin, floor contact stays vertical, and the old fallback rotation /
  squash is not applied to either dedicated cel. No render-only offsets or
  combat-physics changes were added.
- `RULES_IDENTITY_VERSION` bumps to 77 because the rule-bearing pose
  registration and reaction state map gain the two authored poses while keeping
  the same taking-hit collision envelope.

## Captures

Real Chromium at a 1366×768 viewport, RU locale, sound off and the combat camera
off; Story captures use the production host (`game.html`) with normal keyboard
controls on the Shopfront `animator` chapter, and the stand captures use
`fight.html`. The `.arena-shell` element renders 868×489 at this viewport. The
tested revision is the PR head SHA.

| File | Witness |
| --- | --- |
| `dummy-hit-story-1366x768-ru.png` | Ordinary Boxer jab on the Story mannequin: the existing taking-hit cel `1` still answers the hit (`81 / 90` HP). |
| `dummy-fall-story-1366x768-ru.png` | Real Story KO near the right wall: the authored slack-limbed falling cel `2` is airborne before the result. |
| `dummy-grounded-story-1366x768-ru.png` | The same Story KO settles the back-down grounded cel `3` on the floor while the ending is still running, before the result. |
| `dummy-fall-mirrored-left-wall-1366x768-ru.png` | Mirrored Story fight near the left wall (model facing right): the same falling cel is mirrored through the real transform and fully inside the canvas. |
| `dummy-grounded-mirrored-left-wall-1366x768-ru.png` | Mirrored grounded finish near the left wall, resting on the floor line before the result. |
| `dummy-idle-p2-1366x768-ru.png`, `dummy-hurt-p2-1366x768-ru.png`, `dummy-recovery-p2-1366x768-ru.png` | Stand staging keeps the rest, taking-hit and recovery cels unchanged. |
| `dummy-hurt-mirrored-1366x768-ru.png`, `dummy-fall-mirrored-stand-1366x768-ru.png`, `dummy-grounded-ko-mirrored-1366x768-ru.png` | Stand dash-crossing route on the opposite facing through the shared renderer. |
| `before-ko.gif` | Pre-change behavior from base `19216d7e`: the old fallback reuses pose 1 and tips / squashes it. |
| `after-ko.gif` | Same Story flow with the authored falling and grounded cels, hit → fall → grounded before the result. |

The pinned `handoff/story-dummy/fall-v1/comparison.jpg` and `mirrored.jpg` were
compared by eye with the after captures: the falling cel reads as the same
backward collapse with slack limbs, the grounded cel rests back-down with boots
to the left for the left-facing source and mirrors at the opposite facing, and
both stay at the approved scale without hovering.

## Automated witnesses

- `scene-lab/tests/story-dummy.test.ts` certifies the pinned handoff sources,
  SHA-256 sums and lossless WebP ledger, checks the unchanged collision
  envelope, projects both cels through `spriteMatrix` in both facings at both
  arena walls, and drives fixed-step ordinary hits, a nonlethal sweep knockdown
  with recovery, lethal KO through hitstop / airborne / grounded finish, pause
  at both reaction stages, retry determinism and zero voluntary commands.
- `scene-lab/tests/story-dummy.spec.ts` updates the old pose-1 fall assertion
  to require the authored cels on the stand, covers the mirrored dash crossing
  and verifies the named load failure + retry route for the rest and both new
  cel files.
- `scene-lab/tests/story-dummy-fall.spec.ts` drives the real production Story
  host with normal keyboard controls, captures hit → falling → grounded before
  the result, verifies both walls/facings through the live Canvas 2D transform
  (full silhouette inside `[0, 1600]`, no rotation/shear/squash, one registered
  scale, grounded bottom on the floor), checks Story Continue to the next
  chapter, and compares decoded runtime pixels with the pinned source PNGs.
- `scene-lab/tests/story-temporary-fights.spec.ts` keeps the temporary Story
  identity, no-contact timeout draw and normal Story Retry (`#restart` returns
  to the same mannequin at pose 0) green.

Checks run: `scene-lab` `npm run check` (typecheck, lint, 2051 unit tests,
build) and the desktop Playwright specs `story-dummy.spec.ts`,
`story-dummy-fall.spec.ts` and `story-temporary-fights.spec.ts` (plus
`animation-viewer.spec.ts` and `shopfront-arena.spec.ts`).

## Assumptions

- The two authored reaction poses reuse the prior taking-hit collision envelope
  explicitly (like the Officer's presentation-only reaction poses) because a
  downed/lethal mannequin is not hittable; this preserves collision data and
  outcomes while the displayed drawings remain the approved handoff cels.
- The old `docs/design/issue-791/` captures remain as the pre-fix baseline; new
  stand and Story captures live in this directory.

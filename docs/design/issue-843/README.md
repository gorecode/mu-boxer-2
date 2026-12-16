# Animator standing claw swipes (#843)

## Approved source and runtime registration

The source of truth is `handoff/animator/claw-swipes-a-v5` at
`aa9c7916c922b1e982af2b4c76bcc20087772ede`. `SHA256SUMS` passes for the whole
handoff. The exact four left-facing RGBA cels are exported without redrawing as
lossless `animator-15..18.webp`; the decoded runtime pixels match the sources.
The reproducible exporter is
`assets/prototypes/gameplay/animator-claw-swipes-v5/export_runtime.py`, and its
`runtime-assets.json` records the source/runtime hashes, origins, scales and
measured hurt envelopes.

| Pose | Cel | Size | Origin | Scale |
| --- | --- | --- | --- | --- |
| 15 | `claw-a-windup` | 633×701 | (366, 701) | 0.87 |
| 16 | `claw-a-left` | 741×701 | (390, 701) | 0.87 |
| 17 | `claw-a-turn` | 864×887 | (480, 877) | 0.689 |
| 18 | `claw-a-right` | 910×887 | (466, 876) | 0.689 |

The left action plays 15 → 16 and recovers through the registered strut-load
(pose 9) and idle (pose 0). The right plays 17 → 18 → 17 and recovers through
the same strut and idle. Neither action moves the root. The preview's travel
and holds are not combat timing.

## Combat tuning

Both swipes use the existing Light command (`J`, standard pad South and the
shared touch Light button), with left first on a fresh round and the other hand
on the next legal isolated press. Crouched, airborne, guarded and otherwise
ineligible starts do not consume that hand. There is no combo recipe and the
neutral CPU is unchanged.

| Action | Windup | Active | Recovery | Damage | Level / reaction | Push | Active box, local arena px |
| --- | ---: | ---: | ---: | ---: | --- | ---: | --- |
| Left | 80 ms | 100 ms | 160 ms | 9 | mid / light | 18 | left 120, right 312, bottom 400, top 480 |
| Right | 100 ms | 120 ms | 220 ms | 10 | mid / light | 22 | left 170, right 289, bottom 390, top 456 |

Hitstun is 0.32 s and hitstop is 0.04/0.065 s. Only the authored contact cel
has a strike. The left visible claw reaches 304.5 px and the right 281.112 px;
the active boxes extend 7–9 px beyond those tips. Each of the four new cels has
four measured hurt bands, and the reused strut/idle poses keep their existing
registered envelopes.

## Real-browser evidence

`tests/animator-claws.spec.ts` drives the real fight app and Canvas on
Shopfront in Chromium. Desktop evidence uses normal keyboard input at
1366×768, RU: left hit, real `R` restart and left-first reset, left hit again,
then the right windup/contact and second hit. Mobile evidence uses a real CDP
touch tap at 360×800, RU. The tested revision is the PR head recorded in the
pull request.

- [Left hit, full viewport](animator-claw-left-hit-1366x768-ru.png)
- [Right hit, full viewport](animator-claw-right-hit-1366x768-ru.png)
- [Right turning windup, native Canvas](animator-claw-right-turn-canvas.png)
- [Left contact, native Canvas](animator-claw-left-contact-canvas.png)
- [Right contact, native Canvas](animator-claw-right-contact-canvas.png)
- [Touch left contact, full viewport](animator-claw-left-touch-360x800-ru.png)
- [Pinned contact comparison](../../handoff/animator/claw-swipes-a-v5/contact-comparison.jpg)

Visual review of the actual captures: the left shows the pale belly and the
right shows the stitched back and released rear heel; the short claws appear
only on the striking mitten, the costume palette and scale match the approved
comparison, both feet/supports remain readable, and the full silhouettes stay
inside the Shopfront frame. No independent visual review is required by #843.

## Verification

- `npm run check` — typecheck, lint, all 2019 unit tests and production build.
- `PREVIEW_PORT=4397 DEV_PORT=4398 npx playwright test tests/animator-claws.spec.ts tests/animator-fighter.spec.ts tests/animator-walk.spec.ts tests/officer-lights.spec.ts` — 16 passed and 16 intentionally skipped on the other project, covering the new desktop/mobile captures and the existing Animator and Officer Light regressions.
- `tests/animator-claws.test.ts` — certified sources/runtime assets, left/right
  alternation and reset in both seats/facings, rejected starts, ordinary hit,
  guard, whiff, hitstop, recovery and no strike outside the contact cel.

# Issue #908 — Animator standing and crouching Light bites

Release of the approved #907 bite clips as Light attacks for human Animator
players and for the named `animator` CPU policy. The registered drawings, their
per-source scale and floor anchor and their measured jaw boxes are unchanged;
the catalog moves, grants, input routes, strike zones and policy routes are new.

## Contract

- **Input:** a plain neutral grounded standing Light press (`J` for P1 by
  default, the semantic pad Light and the shared touch Light button) starts
  `animatorStandingBite`; held Down + Light starts `animatorCrouchingBite`.
  Both go through `PlayerCommandSource.commandFor` and their registered
  `meleeRoute` stance (`standing` / `crouched`, `standalone`, `hold`). Held Up +
  Light keeps the claw pounce, Down stays more specific than Up, and a Light
  press under a held side direction answers nothing. A refused press never
  falls back to a claw or to another fighter's attack, never enters the buffer
  and never starts in the air.
- **Stance:** the crouching bite holds the crouch through its snap and
  recovery, even when Down is released after the start.
- **Clip:** open jaw (preparation) → snapped jaw (the single contact) → open
  jaw → idle or crouch drawing. The strike zones are the measured jaws of the
  snapped cels: standing `{left 158.4, bottom 345.6, right 224.0, top 376.3}`,
  crouching `{left 193.8, bottom 86.7, right 265.6, top 115.2}`. No step, slide,
  pounce, hop, multi-strike or combo recipe.
- **Contact:** the standing bite reaches the upper body band and passes over a
  crouching target; the crouching bite is `low`, reaches standing and crouching
  targets and is stopped only by a crouching guard. Hit, guard, whiff and an
  interruption before the snap behave as on any single-strike move.
- **Guide:** both commands are listed in the shared move guide and the Free
  Practice controls guide, in Russian and English.
- **Named CPU:** the `animator` policy gains `crouchingBite` (priority 10) and
  `standingBite` (priority 12) in `ANIMATOR_ROUTES`; `crouchKick`, `swipes`,
  `highKick` and `airWheel` shift to 11, 13, 14 and 15. The policy memory
  records the kind of the last started bite and the setup it started under, so
  an identical bite is skipped under an unchanged setup and another legal
  action is chosen; any other start clears it.
- **State:** `RULES_IDENTITY_VERSION` is 90 (89 registers the edge-return art slice). A moment saved inside a bite
  round-trips and lands once; a file without the bite memory loads without the
  guard.

## Light-class tuning

Chosen against the existing close-range attacks: the standing bite carries the
Boxer jab's numbers, the crouching bite sits between the cross and the low
straight.

| Move | Windup | Active | Recovery | Damage | Level | Hitstun | Push | Hitstop | Reaction |
| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- | --- |
| Animator standing bite | 100 ms | 75 ms | 175 ms | 9 | mid | 0.32 s | 18 | 0.04 / 0.065 | light |
| Animator crouching bite | 117 ms | 75 ms | 183 ms | 10 | low | 0.34 s | 22 | 0.04 / 0.065 | light |
| Boxer jab | 80 ms | 80 ms | 100 ms | 9 | mid | 0.32 s | 18 | 0.04 / 0.065 | light |
| Boxer cross | 110 ms | 120 ms | 120 ms | 10 | mid | 0.32 s | 22 | 0.04 / 0.065 | light |
| Boxer low straight | 170 ms | 100 ms | 150 ms | 11 | low | 0.38 s | 25 | 0.04 / 0.065 | light |

## Evidence

- Model: `scene-lab/tests/animator-ground-bites-release.test.ts` (catalog,
  both seats and facings, clean and denied starts, every contact outcome,
  interruption, recovery, pause, hitstop, restart, saved moment, Heavy
  alternation, specials and kicks, pad mapping, guide and touch entries) and
  `scene-lab/tests/animator-policy.test.ts` (fixed-step CPU witnesses, Story
  P2, Versus CPU seat, Practice CPU, bounded repeated use).
- Browser: `scene-lab/tests/animator-ground-bites-release.spec.ts` (public
  Practice keyboard, real touch, pad, guide rows and the fangs read back from
  the real fight Canvas inside the shipped contact zone).
- Screenshots in this directory: `practice-keyboard-standing-prep-*`,
  `practice-keyboard-standing-contact-*`,
  `practice-keyboard-crouching-prep-*`,
  `practice-keyboard-crouching-contact-*`, `practice-standing-bite-art-*`,
  `practice-crouching-bite-art-*` (1366×768, RU) and
  `practice-touch-crouching-snap-360x800-ru.png`. The `*-canvas.png` files are
  the raw fight Canvas of the same frame.

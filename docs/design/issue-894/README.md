# Issue #894 — Animator standing claw swipes as Heavy hand attacks

The two approved standing claw swipes move from the Light route to the Heavy
hand-attack slot of the released Animator. The four approved cels, their
side-specific windups, the claw-authored contact zones, both facings, the
single-contact tuning and the ordinary hit, guard and whiff resolution are
unchanged; the command route, the hit category and the public move guide change.

## Contract

- **Input and guide:** a plain neutral standing Heavy press (`K` by default for
  P1, the semantic pad Heavy `X/□` and the shared touch Heavy button) starts one
  swipe through the shared hand alternation — `animatorLightLeft` first on a
  fresh round, `animatorLightRight` on the next legally started press, wrapping
  back to left. The public pause guide and the Free Practice controls guide list
  both swipes with the Heavy command. The action ids stay as registered, so
  authored and persisted Practice/DEV references keep resolving.
- **Refusals:** crouched, airborne, guarded, direction-held and otherwise
  ineligible presses answer nothing before the buffer and never rotate the hand.
  Held Back + Heavy (the brick of #891) and held Forward + Heavy (the
  edge-return jump of #896) stay free; the code comment in
  `player-controller.ts` names that reservation.
- **Light:** the standing and crouching Light presses start no claw. The Light
  button keeps only the held-Up claw pounce of #887, and an ungranted press
  resolves to a Worker kind the shared gate refuses, so it inherits no other
  fighter's attack. Both declared kick routes (standing Rear Kick, crouching
  Lead Kick) and the shared fighter dispatch are untouched.
- **Category:** both swipes answer with the heavy hit reaction
  (`reaction: heavy`) and keep their authored single-contact tuning: damage
  9/10, push 18/22, hitstun 0.32 s, hitstop `[0.04, 0.065]`. No combo recipe,
  cancel or Light-specific classification names them.
- **Named CPU:** the installed `swipes` route keeps both hands reachable for the
  production `animator` policy in either seat and facing, paced by the existing
  difficulty profiles; the fixed-step witness covers every scoring grant.
- **State:** `RULES_IDENTITY_VERSION` is 84. A moment saved on this build
  round-trips with a live swipe action and resolves the same single contact.

## Tuning against the existing heavy normals

The approved cels fix startup and recovery, so the comparison is read against
the heavy normals' own numbers. The chosen values keep the swipe's own
single-contact tuning and move only the hit category to heavy: the preserved
startup is two to four times faster than every existing heavy normal, and
raising the damage into the heavy band makes the released CPU Animator win the
shipped pad-only main route (`tests/gamepad-route.spec.ts`). A damage retune is
a separate balance decision and is not part of this route change.

| Move | Windup | Active | Recovery | Damage | Hitstun | Push | Hitstop | Reaction |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| Animator left swipe | 80 ms | 100 ms | 160 ms | 9 | 0.32 s | 18 | 0.04 / 0.065 | heavy |
| Animator right swipe | 100 ms | 120 ms | 220 ms | 10 | 0.32 s | 22 | 0.04 / 0.065 | heavy |
| Boxer heavy hook | 250 ms | 120 ms | 280 ms | 20 | 0.42 s | 60 | 0.065 / 0.09 | heavy |
| Boxer backfist | 200 ms | 100 ms | 420 ms | 19 | 0.40 s | 85 | 0.065 / 0.09 | heavy |
| Boxer long straight | 230 ms | 90 ms | 370 ms | 15 | 0.36 s | 45 | 0.05 / 0.075 | heavy |
| Officer baton | 180 ms | 120 ms | 120 ms | 20 | 0.42 s | 60 | 0.065 / 0.09 | heavy |
| Animator high kick | 340 ms | 120 ms | 300 ms | 18 | 0.42 s | 75 | 0.06 / 0.085 | heavy |

Response window after a landed contact (hitstun minus the attacker's remaining
active and recovery): left `+0.06 s`, right `-0.02 s`, against `+0.02 s` for the
Boxer heavy hook and `+0.18 s` for the Officer baton.

## Chromium Canvas evidence

Captured from the tested head with
`PREVIEW_PORT=4397 DEV_PORT=4398 npx playwright test tests/animator-claws.spec.ts tests/animator-claws-heavy-release.spec.ts`.

| File | Viewport / project | Locale | State |
| --- | --- | --- | --- |
| `practice-keyboard-left-hit-1366x768-ru.png` (+ `-canvas.png`) | 1366×768 desktop | ru | Public Practice, Animator trainee vs idle Boxer; real `K` starts the left swipe; `pose 16` contact; dummy loses exactly 9 HP. |
| `practice-keyboard-right-hit-1366x768-ru.png` (+ `-canvas.png`) | 1366×768 desktop | ru | Same run: the next legal `K` starts the right swipe; `pose 18` contact; dummy loses exactly 10 HP; root stays planted. |
| `practice-touch-left-contact-360x800-ru.png` | 360×800 mobile | ru | Public Practice; real CDP touch on the semantic Heavy button (≥44×44, hit-tested); left swipe contact. |
| `practice-pad-left-contact-1366x768-ru.png` | 1366×768 desktop | ru | Public Practice; Standard pad button 2 (semantic Heavy) starts the left swipe. |
| `story-cpu-swipe-contact-1366x768-ru.png` (+ `-canvas.png`) | 1366×768 desktop | ru | Public Story chapter `animator` on Shopfront; the named CPU starts a swipe and reaches its contact cel; the Boxer loses HP. |
| `animator-claw-left-hit-1366x768-ru.png`, `animator-claw-right-hit-1366x768-ru.png` (+ `-canvas.png` contact and turn captures) | 1366×768 desktop | ru | Real fight app on the Shopfront stand: keyboard `K` pair, real `R` restart and left-first reset. |
| `animator-claw-left-touch-360x800-ru.png` | 360×800 mobile | ru | Same stand through the real touch panel Heavy button. |

Visual review of the actual captures: the left contact shows the pale belly and
the right contact the stitched back with the released rear heel, the short
claws appear only on the striking mitten, both silhouettes stay inside the
frame, and the Practice damage numbers read 9 on the left swipe.

## Verification

- `npm run check` — typecheck, lint, 2103 unit tests and production build.
- `PREVIEW_PORT=4397 DEV_PORT=4398 npx playwright test tests/animator-claws.spec.ts tests/animator-claws-heavy-release.spec.ts tests/gamepad-route.spec.ts`
  — keyboard, touch, pad and Story CPU evidence, plus the pad-only main route
  that fights the real Animator.
- `tests/animator-claws.test.ts` — catalog and heavy reaction, alternation and
  reset in both seats and facings, refused starts (crouch, air, guard, held
  direction), the empty Light slots, both kick routes, hit/guard/whiff, hitstop
  and a saved Practice moment.
- `tests/animator-policy.test.ts` — the production-policy witness of every
  scoring grant in both seats and facings.

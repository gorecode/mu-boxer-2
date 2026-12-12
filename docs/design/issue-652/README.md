# Officer chained light double (#652)

A second plain Light press (`J` on the default single-player keyboard, the pad
Light button, the touch «УДАР») inside the ordinary hit-confirm corridor now
continues a landed Officer left light with the approved right from the advanced
stance — the `JJ` double of `handoff/precinct-graphics/jabs` revision
`64df565887ce59c86eae218ea23c2d8934cffb4f` (the approved
[`preview/double.mp4`](https://github.com/gorecode/mu-boxer-2/blob/64df565887ce59c86eae218ea23c2d8934cffb4f/handoff/precinct-graphics/jabs/preview/double.mp4)).

## Rules

- The chain is the finite `light-double` recipe in `combat-data.json`
  (`commands.combo.recipes`: `lightLeft → lightRight`), exactly like the baton
  pair (#655). No third link exists, and no link damage or startup overrides
  were added: both links are the two standalone singles of #651 with their own
  damage (9 + 10), cels and windows.
- The first Light press starts the hand the shared alternation gives (`rt.lightHand`,
  a fresh round on the left). The second press while that left is live resolves
  to the opposite hand through the same alternation, and the ordinary combo
  machinery queues it: a continuation joins only while the live action is
  inside the cancel corridor (`windup + active + cancelWindow`) and has not
  been blocked; the queued link starts on the confirmed hit after the shared
  `combo.delay`, so a block, a whiff or a press after recovery never chains —
  the buffered press then plays a fresh standalone single (chain 0).
- The right starts as the left recovers, from the position the left step
  reached: the worker motion path applies no lunge and the right declares no
  advance, so the body neither resets to the entry footprint nor shoves
  forward. The connection has no idle cel between the contact phases; the
  left's own recovery cel is consumed by the link like every chain in the game
  (the handoff: "Preview timings describe the art. Use the existing light
  attack and combo rules for gameplay", "The right punch has no authored
  forward step").
- Both shot chords, up + Heavy (the dog call), plain Heavy (the baton pair) and
  the other fighters' chains keep their precedence; the Officer CPU policy
  still does not start the lights. `RULES_IDENTITY_VERSION` moves to 43.

## Control reference and DEV preview

- The versus pause guide and the free-practice guide catalogue the double on
  the right light's row with the two-tap command (`J → J`, mirrored seats
  print their own key), the same way the Boxer's second light is catalogued
  with its lead jab.
- The DEV animation viewer's right-light card explains the chain: an isolated
  press alternates the hands, the second press after a landed left continues
  with the planted right from the reached stance.

## Evidence

All captures are real keyboard/device input on this checkout's own preview
server, fake clock frozen, RU locale, 1366×768, full raster
(`tests/capture-issue-652.mjs`, ledger in [`shots/evidence.json`](shots/evidence.json)):

- [`shots/p1-double.mp4`](shots/p1-double.mp4) and
  [`shots/p2-double.mp4`](shots/p2-double.mp4) — the uninterrupted JJ from both
  facings on the real Canvas; the right lands from the forward stance with the
  feet planted.
- [`shots/double-p1-left-contact.png`](shots/double-p1-left-contact.png) and
  [`shots/double-p1-right-contact.png`](shots/double-p1-right-contact.png) —
  one contact per hand on the standing target (`-9`, then `-10`).
- [`shots/double-p2-right-contact.png`](shots/double-p2-right-contact.png) —
  the left-facing mirror (`240 → 221`).
- [`shots/double-p1-third-press.png`](shots/double-p1-third-press.png) — the
  pair caps at two contacts (`183 → 164`); a buffered extra press can only
  open a fresh standalone single.
- [`shots/double-p1-guarded.png`](shots/double-p1-guarded.png) — a real held
  guard keeps full health through both taps (`145 → 145`).
- [`shots/versus-p1-left-contact.png`](shots/versus-p1-left-contact.png) — the
  standalone single for comparison (`240 → 231`).
- [`shots/p1-after.png`](shots/p1-after.png),
  [`shots/p2-after.png`](shots/p2-after.png) — the settled stance after each
  clip.

## Verification

- `cd scene-lab && npm run check` — typecheck, lint, the unit suite and build.
- `tests/officer-lights-double.test.ts` — the finite recipe, the chained
  pair's one contact per hand on both seats, the planted right, the early
  buffered double tap, a paused press inside the corridor, the late standalone
  press, block/whiff fallbacks, the guarded link through the trusted
  injection, the third press and the saved moment inside the chained right.
- `npx playwright test tests/officer-lights-double.spec.ts --project=desktop`
  — the keyboard JJ from a left-ready stance in both facings, one contact per
  hand, the planted right, the held guard, the touch two taps and the standard
  pad two taps.
- Related suites re-run: `officer-lights`, `officer-baton`,
  `officer-baton-chain`, `versus-guide-officer`, `animation-viewer`.

## Assumptions

- The approved preview's cel holds are the art's timing; the gameplay beat
  comes from the existing combo rules (the handoff's own instruction), so the
  chained right starts at the ordinary cancel beat of the landed left.
- The left's recovery cel is consumed by the link — the connection plays
  contact → travel → contact with no idle cel, as the approved double shows;
  the full recovery still plays when the left finishes standalone.

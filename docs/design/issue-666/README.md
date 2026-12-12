# Officer light double in the DEV animation viewer (#666)

The DEV animation viewer now offers the Officer's left → right double as its own
selectable scene and reference card. It is the finite `light-double` recipe of
#652 (`lightLeft → lightRight`), staged by the existing scenario builder and
played by the real `stepFight`/dummy-playback path with two plain Light presses:
no parallel preview system, no new art, and both standalone light scenes remain
unchanged.

## Before

- The Officer scene picker offered only the standalone `lightLeft`/`lightRight`
  scenes; the right-light card explained `JJ` but its timeline played a single
  right contact for 10 HP.
- The Officer reference had 6 cards.
- Captures on `origin/main` `e5a167ada0fbe0cabeef0bdc5bbbc8af4d275fdd`:
  [`shots/viewer-before-standalone-right-1366x768.jpg`](shots/viewer-before-standalone-right-1366x768.jpg),
  [`shots/viewer-before-officer-reference-1366x768.jpg`](shots/viewer-before-officer-reference-1366x768.jpg).

## After

- `animations.html?char=officer&id=light-double&out=hit` selects the serial
  scene; the picker label is «Двойка лёгких (JJ)». The reference gains one
  threat card with the same copy, next to the two standalone lights.
- The staged session stands at the shortest link reach (`272 px`) and the input
  function presses Light at step 0 and at the opening link's contact beat
  (`windup + active`, step 15). The model's own hit-confirm corridor queues
  the right after the landed left, so the second contact never starts from an
  idle stance.
- Measured in the scene's 115-step timeline: left contact at step 9 for 9 HP,
  right contact at step 28 for 10 HP; the target goes 200 → 191 → 181 HP. The
  body advances 21.935 px to the reached stance and both contacts share that
  position. The drawing set stays `officerLight-*` between the contacts — the
  left recovery cel is followed by the right travel cel, no idle cel.
- The timeline draws two separate strike windows (`#viewer-marks .mark-strike`
  count 2); a restart rebuilds the same contact steps and HP.
- The standalone scenes still show one contact each: left 9 HP, right 10 HP.
- Captures of this branch (RU, real Canvas, paused at the noted step):
  [`shots/viewer-double-1366x768.jpg`](shots/viewer-double-1366x768.jpg)
  (officer/light-double/hit, step 40, 1366×768),
  [`shots/viewer-double-390x844.jpg`](shots/viewer-double-390x844.jpg)
  (same state, 390×844),
  [`shots/viewer-officer-reference-1366x768.jpg`](shots/viewer-officer-reference-1366x768.jpg)
  (7 cards, double selected), and the key frames
  [`shots/viewer-double-left-contact.jpg`](shots/viewer-double-left-contact.jpg)
  (step 9),
  [`shots/viewer-double-link.jpg`](shots/viewer-double-link.jpg) (step 20,
  right travel from the reached stance) and
  [`shots/viewer-double-right-contact.jpg`](shots/viewer-double-right-contact.jpg)
  (step 28).

## Verification

- `cd scene-lab && npm run check` — typecheck, lint, 1656 unit tests and build.
- `PREVIEW_PORT=4517 DEV_PORT=4518 npx playwright test tests/animation-viewer.spec.ts tests/animation-viewer-reference.spec.ts`
  — 68 passed on desktop and mobile projects, including the new double test:
  picker selection, two strike windows, 200 → 191 → 181 HP scrubbing, restart,
  and the single 9/10 HP contacts of both standalone scenes.
- `tests/animation-viewer.test.ts` — the new regression asserts the recipe,
  one contact per hand with 9 + 10 HP, the `officerLight-*` run without an idle
  cel, the shared reached position, two strike marks, a deterministic rebuild
  and the unchanged standalone scenes.
- Layout captures at 320×568, 390×844, 844×390, 768×1024, 1366×768 and
  1920×1080 all report `scrollWidth - clientWidth = 0`; 200% text on a 683×384
  viewport also reports no horizontal overflow.

## Assumptions

- The viewer demonstrates the approved `light-double` catalog recipe; the two
  Light presses ride the ordinary device/command path, so the link timing,
  block/whiff fallbacks and the reached stance are combat behavior, not viewer
  tuning.
- The series scene is staged at the shortest link reach (the right's own contact
  distance) so both contacts land in the hit preview; this is presentation
  placement, not a balance change.
- The double card reuses the #652 transition wording; the scene label is new
  viewer copy. No mechanics, catalog damage, `RULES_IDENTITY_VERSION` or art
  changed.

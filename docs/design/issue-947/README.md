# Issue #947 — Slider rock-horns jab registration evidence

All captures are the real Chromium Canvas through the scoped DEV staging host
(`tests/fixtures/slider-jabs-stage.html`, 1600×900 logical canvas) on the
Underpass arena — the same floor the approved concept uses — unless noted.
The tested revision is the PR head SHA. The staged draws resolve through the
shipped manifest, the shared pose registration and the real `FightRenderer`;
the production grants, input and CPU selection stay with #948/#949.

## Registration decisions

- **One-time world-scale calibration (×2).** The concept drew the Boxer at a
  curated 0.68 comparison scale; the real registered Boxer draws at 1.19
  (281×493, anchor 164,495). At the provisional 0.36 the supplied fingertip
  contacts sat at 270.7 world units above the anchor — the issue's "roughly
  271" — while the real Boxer's registered face zone is 500..555
  (`geometry.face.standing`). One common factor of **2.0** applies to the
  whole staged kit: the base kit's manifest scales, the base-kit ledger
  registrations and the measured envelopes all double (idle 323.3 → 646.6
  world), and the jab cels measure at 0.72 effective. The calibrated fingertip
  bands (left 509.8..541.4, right 505.4..541.4) land fully inside the Boxer's
  registered face box; a 0.9 reduction fails the containment (the recorded
  negative control). The Boxer's own scale and every other fighter stay
  untouched. The runtime WebP bytes do not change — only the world scale.
- **Right-facing art declaration.** The Slider kit draws right-facing — the
  opposite of the worker family's left-facing source convention — so the
  descriptor declares `art.facesLeft: false` and the mirror follows the art's
  own facing: the drawn silhouette faces the model's direction on both seats
  and the measured front stays on the contact side. The worker, officer,
  story-dummy and animator kits keep their existing behavior exactly; their
  draws resolve through the same helper with the family default.
- **Clip identities.** The two jabs register as `sliderJabLeft` (far
  anatomical left arm: prep cel 0, contact cel 1) and `sliderJabRight` (near
  anatomical right arm: prep cel 2, contact cel 3) of the shared five-cel
  `sliderJabs` set, with `sliderJabCoda` (cel 4) and both approved two-hit
  recompositions (`sliderJabPairLR`, `sliderJabPairRL`) as media clips of the
  same registration. The comic Boxer recoil joins as the independent
  `sliderJabReact` sprite registered on the real Boxer's own frame (anchor
  164,495 at 1.19 — the real target scale), recorded left-facing so the
  runtime consumer mirrors it like the Boxer kit and the lean falls away from
  the attacker. The audio cues copy byte-exact into the shared audio path as
  `audio/fight/slider-jab-tap.wav` and `audio/fight/slider-jab-coda.wav`.
- **Supports and pose ratios.** The export verifies both planted supports
  pixel-identical below source row 525 across every approved cel against the
  kit's own idle-a, the anchors keep the drawn feet on the support line
  (`sole_above_anchor` 0), and the calibrated clip crowns ride the doubled kit
  height (within 12 world units of 646.6), so the approved pose-to-pose ratios
  compose unchanged.

## Witnesses (paths)

- Unit (fixed-step, `scene-lab` `node --test`): `scene-lab/tests/slider-jabs.test.ts`
  — the manifest frames at the calibrated kit registration, the ledger
  certification (pinned source SHA-256 against `checksums.sha256`, lossless
  VP8L runtime WebP, decoded RGBA/alpha/opaque hashes, byte-exact WAV copies),
  the pose registration of each clip (exact clip-local poses, frames and
  measured envelopes equal to the catalog table), the calibrated fingertip
  zones inside the registered Boxer face with the 0.9 negative control, the
  measured bands inside their own drawings, the distinct preps and contacts,
  the doubled base-kit tables and manifest scales against the base-kit ledger,
  and the art slice granting nothing.
- Regression: `scene-lab/tests/slider-fighter.test.ts` updated for the
  calibrated scale (the doubled envelope tops and widths, the manifest scale
  against the handoff registration times the recorded factor, the mirrored
  facings of the right-facing kit) and
  `scene-lab/tests/sprite-sets.test.ts` for the two new categories.
- Browser (Playwright, `scene-lab/tests/slider-jabs.spec.ts`, desktop
  project): the embedded direct-link schedule proven equal to the export
  ledger beat for beat, both contacts landing on the registered face box in
  both facings with the real standing Boxer drawing at his mark, the drawn
  fingertip bands read back from real Canvas pixels against the registered
  zones, the distinct preps, the comic recoil replacing the standing defender
  at the mark in both facings (content digest), both pair orders playing the
  pinned two-hit choreography and finishing with the coda, direct links
  (`?clip=left|right|coda`, `?pair=left-right|right-left`) cycling the
  registered cels through the real renderer, the served media hashing to the
  ledger, both cues decoding as mono one-shots, and a wrong preview file
  refused by asset validation instead of drawn.
- Typecheck, lint, unit and build: `scene-lab` `npm run check` green at the
  PR head, including the fighter-handoffs CI check.
- DEV surfaces: the stage lineup, Animation Viewer, Camera/Lighting/Get-up
  labs and pickers keep working unchanged (the existing #944 suite covers
  them; the jabs join only the shared registration and the sprite manifest,
  so every surface that stages the registry discovers the media with no
  renderer branch).

## Screenshots (this directory)

| File | Witness |
| --- | --- |
| `slider-jabs-contact-sheet-3200x1800.png` | The composed same-camera contact sheet: both approved contacts against the real registered standing Boxer on the Underpass floor, each in both facings (top row: the Slider on the right facing left; bottom row: mirrored to face right). Both touches land at the Boxer's registered face height with clean alpha and distinguishable shoulder turns. |
| `slider-jabs-left-prep-mirrored-1600x900.png` | The far-arm left preparation: the compact preparation and torso turn, distinct from the right preparation. |
| `slider-jabs-right-prep-mirrored-1600x900.png` | The near-arm right preparation: the sleeve crossing ahead of the chest. |
| `slider-jabs-left-contact-mirrored-1600x900.png` | The left contact at the Boxer's face height (mirrored facing). |
| `slider-jabs-right-contact-mirrored-1600x900.png` | The right contact at the Boxer's face height (mirrored facing). |
| `slider-jabs-pair-left-right-contact1/2-coda-1600x900.png` | The left → right pair: first contact, second contact and the deadpan double-horns coda on the pinned schedule. |
| `slider-jabs-pair-right-left-contact1/2-coda-1600x900.png` | The right → left pair: the same choreography in the reverse order. |
| `slider-jabs-recoil-mirrored-1600x900.png` | The Boxer-only comic recoil drawing at the defender mark at the left contact (mirrored facing). |
| `slider-jabs-recoil-1600x900.png` | The comic recoil at the left contact (unmirrored facing). |

The captures were reviewed by eye: the touch reads at the Boxer's eyeline on
the same floor, the two preps and both shoulder turns stay distinguishable,
the supports stay planted on the shared ground line, and the recoil and coda
play as presentation only.

## Limits

- The jab media stays ungranted: no catalog move, command route, combo recipe
  or CPU selection names a clip. The human move contract is #948; the named
  CPU policy is #949. The staged publication (issue #943) keeps the identity
  out of the public pickers exactly as #944 shipped it.
- The pair clips are media registrations for the approved recomposition
  preview; the runtime chain state, confirm window and finish eligibility are
  #948's contract, which consumes the calibrated fingertip zones from the
  ledger.

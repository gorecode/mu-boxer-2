# Officer standing lead kick (#678)

The plain standing press of the declared Lead Kick button (`N` on the default
solo keyboard, the pad's Lead Kick face button, the shared panel kick button)
now starts the Officer's approved standing front-leg kick, taken from
`handoff/precinct-graphics/grounded-normals` revision
`795199eb7bc21d71647e1e83cc6110f95dcfbafb`.

## Art and registration

- The two exact approved PNGs — `lead-kick-prepare` and `lead-kick-contact` —
  certified by the handoff `SHA256SUMS`, become lossless
  `officer-lead-kick-0..1.webp` on the shared left-facing origin (466, 570),
  the registered 760×590 canvas at the Officer 1.07 art scale. The set is
  registered as its own `officerLeadKick` sprite category, like the
  `officerCrouchKick` and `officerSweep` clips.
- Both cels keep the registered stationary rear support of the stance (sole
  3..8 px above the shared floor anchor), so the move declares no advance: the
  root stays planted in both facings and the move ends with no side swap.
- `assets/prototypes/gameplay/officer-lead-kick-integration/export_runtime.py`
  verifies the checksums, exports the exact pixels, registers the two manifest
  entries, measures the per-cel standing envelopes (legs, torso, head band to
  the measured crown) and asserts the contact boot tip and its height band.
  `runtime-assets.json` records every source and runtime hash. Re-running is
  idempotent.

## Timing and rules

| Cel | Phase | Duration | Pose |
| --- | --- | --- | --- |
| `lead-kick-prepare` | windup | 80 ms | `officer-lead-kick-0` |
| `lead-kick-contact` | active | 90 ms | `officer-lead-kick-1` |
| `lead-kick-prepare` | recovery | 60 ms | `officer-lead-kick-0` |

The GIF lead-in and tail are viewing holds and are not staged; the prepare and
retract drawings are inactive, the active drawing holds through hitstop, and
the ordinary combat recovery convention is preserved.

The move is one catalog entry `officerLeadKick` with exactly one active cel and
one contact. The outcome numbers copy the existing standing lead kick this
route shares: 15 damage, `mid` level, 45 push, 0.34 hitstun,
`stop [0.045, 0.07]`, the `heavy` reaction, no lift. The active zone follows
the drawn extended boot: the measured tip is 214.0 arena pixels forward over
the 260.0..360.6 px height, covered by the zone band 260..361 with the shared
melee body edge at 55. A clean hit plays the ordinary heavy reaction and never
knocks down; a standing guard is the mid block and holds it out, the low guard
holds the same line; a whiff resolves the ordinary miss.

## Input routing

The Officer's descriptor declares the semantic Lead Kick button (`commands:
['light', 'heavy', 'leadKick']`) and grants `officerLeadKick`. The route table
now resolves all three Lead Kick routes, most specific first: Down + relative
Back keeps the sweep (#681), plain Down keeps the crouch kick (#680), and the
plain standing press starts this kick. The shared gate refuses a start out of
a held crouch — the crouch press always resolves to its own crouching route.
The undeclared rear kick stays refused and off the panel.

The firearm chords, the dog chord, plain Heavy (baton) and plain Light (hand
alternation) keep their precedence. The touch panel keeps the shared Lead Kick
button; the pause guide gains the «Прямой передней ногой» row (plain button on
every device), the DEV viewer gains the eleventh Officer card, and the CPU
policy stays untouched (no campaign AI behavior in this issue).
`RULES_IDENTITY_VERSION` moves to 47.

## Automated coverage

- `tests/officer-lead-kick.test.ts` — the clip schedule and outcomes, the
  measured zone, the certified runtime ledger, routing in both seats/facings,
  the contact boundary just inside 279 px and just outside 280 px against the
  Boxer target, the clean hit, the mid and low guard blocks, the whiff, the
  crouching-command and wrong-button refusals, the held-crouch gate refusal,
  hitstop holding the contact drawing, the saved-moment restore, the chord and
  dog/baton/lights precedence and the rules identity bump.
- `tests/officer-lead-kick.spec.ts` — the real hosts: the versus mirror plays
  the plain keyboard button on both facings with the clean hit, the mid block,
  the whiff and the distinct Down route; the practice host answers the touch
  panel button and the standard pad; the DEV viewer exposes the approved scene.

## Evidence

- [`shots/lead-kick-p1.mp4`](shots/lead-kick-p1.mp4) and
  [`shots/lead-kick-p2.mp4`](shots/lead-kick-p2.mp4) — short Canvas recordings
  of the real button on the versus mirror, both facings: the uninterrupted
  kick, its −15 contact and the returned stance.
- [`shots/lead-kick-p1-slow.gif`](shots/lead-kick-p1-slow.gif) — the same P1
  action at half speed.
- [`shots/versus-p1-prepare.png`](shots/versus-p1-prepare.png) — the chambered
  prepare cel with the planted rear boot.
- [`shots/versus-p1-contact.png`](shots/versus-p1-contact.png) — the P1 contact
  frame with the extended boot and the −15 damage.
- [`shots/versus-p2-contact.png`](shots/versus-p2-contact.png) — the mirrored
  left-facing P2 contact.
- [`shots/versus-p1-mid-guard.png`](shots/versus-p1-mid-guard.png) — the held
  standing guard keeps the kick out without damage.
- [`shots/versus-p1-tip-whiff.png`](shots/versus-p1-tip-whiff.png) — the boot
  stops short at gap 390.7, no damage.
- [`shots/versus-p1-whiff.png`](shots/versus-p1-whiff.png) — the opening-distance
  whiff keeps the target untouched.
- [`shots/versus-p1-down-route.png`](shots/versus-p1-down-route.png) — held Down
  turns the same press into the crouch kick, never the standing kick;
  [`shots/versus-p1-rear-route.png`](shots/versus-p1-rear-route.png) — the Rear
  Kick button keeps starting its own rear kick (#679), never the front kick.
- [`shots/practice-guide.png`](shots/practice-guide.png) — the practice guide
  row with the plain button; [`shots/practice-officer-contact.png`](shots/practice-officer-contact.png)
  — the practice seat's contact frame.
- [`shots/evidence.json`](shots/evidence.json) — the observed ledger: gaps,
  health before/after, reactions, planted roots and pose ladders.

## Merge note

The standing rear kick (#679) landed on `main` in parallel and is merged into
this branch: both leg buttons are declared (`light`, `heavy`, `leadKick`,
`rearKick`), both standing kicks are granted, and each plain press resolves
its own kick. The merged rules identity moves to 48; the coverage counts
(viewer cards 12, guide rows, grant lists) and the routing tests include both
moves.

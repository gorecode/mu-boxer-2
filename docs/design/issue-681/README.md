# Officer grounded crouching sweep (#681)

Down + relative Back + the declared Lead Kick button (`N` on the default solo
keyboard, the pad's Lead Kick face button, the shared panel kick button) now
starts the Officer's approved grounded sweep from the crouching route, taken
from `handoff/precinct-graphics/grounded-normals` revision
`795199eb7bc21d71647e1e83cc6110f95dcfbafb`.

## Art and registration

- The two exact approved PNGs — `sweep-prepare` and `sweep-contact` — certified
  by the handoff `SHA256SUMS`, become lossless `officer-sweep-0..1.webp` on the
  shared left-facing origin (466, 570), the registered 760×590 canvas at the
  Officer 1.07 art scale. The set is registered as its own `officerSweep`
  sprite category, like the `officerLight` clips.
- Both cels keep the registered stationary rear support of the crouch, so the
  move declares no advance: the root stays planted in both facings and the
  move ends with no side swap.
- `assets/prototypes/gameplay/officer-sweep-integration/export_runtime.py`
  verifies the checksums, exports the exact pixels, registers the two manifest
  entries, measures the per-cel crouched envelopes and asserts the contact tip
  and its floor band. `runtime-assets.json` records every source and runtime
  hash. Re-running is idempotent.

## Timing and rules

| Cel | Phase | Duration | Pose |
| --- | --- | --- | --- |
| `sweep-prepare` | windup | 110 ms | `officer-sweep-0` |
| `sweep-contact` | active | 100 ms | `officer-sweep-1` |
| `sweep-prepare` | recovery | 90 ms | `officer-sweep-0` |

The GIF lead-in and tail are viewing holds and are not staged; the prepare and
retract drawings are inactive, the active drawing holds through hitstop, and
the ordinary combat recovery convention is preserved.

The move is one catalog entry `officerSweep` with exactly one active cel and
one contact. The outcome numbers copy the existing ground sweep this route
shares: 18 damage, `low` level, 65 push, 0.65 hitstun, `stop [0.055, 0.085]`,
the `down` knockdown, no lift. The active zone follows the drawn extended foot:
the measured tip is 286.8 arena pixels forward over the 40.7..89.9 px height,
covered by the floor band 5..95 of the existing sweep. A grounded unguarded hit
knocks the opponent down once; a low guard blocks it, a standing guard does
not (the shared low rule); a whiff resolves the ordinary miss.

## Input routing

The Officer's descriptor declares the semantic Lead Kick button (`commands:
['light', 'heavy', 'leadKick']`) and grants `officerSweep`. The route reads
Back from the facing at the press in either orientation and sits before the
ordinary Down + Lead Kick mapping, exactly like the Boxer's own crouch kick
grammar: plain Down + Lead Kick keeps resolving to `crouchKick`, which the
shared gate refuses for this officer, so the sibling route stays harmless
during the staged rollout. The undeclared rear kick stays refused.

Held Down clears the chord direction stamps, so the sweep never fights the
firearm chords: back → forward + Light and the mirrored forward → back keep
their aims, up + Heavy keeps the dog call, plain Heavy keeps the baton and
plain Light keeps the hand alternation. The touch panel gains the shared
Lead Kick button on the Officer's roster row; the ungranted rear kick stays
off it. Releasing Down mid-sweep does not cancel the running move; it returns
the Officer to the standing stance afterwards, held Down keeps the crouch.
`RULES_IDENTITY_VERSION` moves to 44.

## Automated coverage

- `tests/officer-sweep.test.ts` — the clip schedule and outcomes, the measured
  zone, the certified runtime ledger, routing in both seats/facings, the
  contact boundary just inside 348 px and just outside 356 px, hit, low-guard
  block, standing guard passage, whiff, the harmless sibling routes, chord and
  dog/baton/lights precedence, released versus held Down, the saved-moment
  restore and the rules identity bump.
- `tests/officer-sweep.spec.ts` — the real hosts: the versus mirror plays the
  keyboard chord on both facings with the knockdown, low guard, whiff and the
  distinct Down + Lead Kick; the practice host answers the touch panel chord
  and the standard pad; the DEV viewer exposes the approved scene.

## Evidence

- [`shots/officer-sweep-chord.mp4`](shots/officer-sweep-chord.mp4) — a short
  Canvas recording of the real chords on the versus mirror: the P1 sweep and
  its −18 knockdown, then the mirrored P2 sweep with Back on the right arrow
  (40 fps source, both facings).
- [`shots/versus-p1-contact-canvas.png`](shots/versus-p1-contact-canvas.png) —
  the P1 contact frame with the extended foot.
- [`shots/versus-p2-contact-canvas.png`](shots/versus-p2-contact-canvas.png) —
  the mirrored P2 contact frame.
- [`shots/versus-p1-low-guard-canvas.png`](shots/versus-p1-low-guard-canvas.png) —
  the held low guard keeps the sweep out.
- [`shots/versus-p1-whiff-canvas.png`](shots/versus-p1-whiff-canvas.png) — the
  out-of-reach whiff keeps the target untouched.

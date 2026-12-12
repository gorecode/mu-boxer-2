# Officer standalone light punches (#651)

The existing Light button (`J` on the default single-player keyboard) now starts
the Officer's approved standalone left and right, taken from
`handoff/precinct-graphics/jabs` revision
`64df565887ce59c86eae218ea23c2d8934cffb4f`.

## Art and registration

- The five exact approved PNGs — `left-step`, `left-contact`, `left-recover`,
  `right-travel`, `right-contact` — certified by the handoff `SHA256SUMS`,
  become lossless `officer-light-0..4.webp` on the registered 552×590 canvas at
  the shared Officer 1.07 scale. The set is registered as its own
  `officerLight` sprite category, like the Boxer's hybrid `jab`/`cross` clips.
- Each cel carries its own registered anchor: the left step `309.5`, contact
  `305.5`, recover `292` and the planted right cels `326` (the shared preview
  anchor). The step and contact anchors follow the approved footprint midpoints;
  the recover uses the registered 34 source-pixel settlement. This accounts for
  the authored advance once: the drawings keep their approved positions and the
  fighter advances by the same 36.38 arena pixels in the model.
- `assets/prototypes/gameplay/jabs-integration/export_runtime.py` verifies the
  checksums, exports the exact pixels, registers the five manifest entries,
  measures the per-cel envelopes and asserts both contact tips and the active
  zones. `runtime-assets.json` records every source and runtime hash.

## Timing and rules

| Move | Cel | Phase | Duration |
| --- | --- | --- | --- |
| left | `left-step` | windup | 60 ms |
| left | `left-contact` | active | 60 ms |
| left | `left-recover` | recovery | 60 ms |
| right | `right-travel` | windup | 60 ms |
| right | `right-contact` | active | 60 ms |
| right | `right-travel` | recovery | 60 ms |

Both moves are ordinary standing melee lights: one active cel, one contact,
normal hit/block/whiff/recovery. They copy the Boxer's light rules (left 9
damage and 18 push, right 10 damage and 22 push, `mid` level, `light`
reaction).
The left declares `advance: [17.655, 21.935, 36.38]` — the cumulative body
offset per cel that makes the lead foot plant on contact and the rear catch up.
The right declares no advance and starts on the reached stance. The shared
`advanceWorkerTravel` reads the field only for a live action, so both humans and
scripted/dummy actions travel; arena walls and the ordinary 140 px body gap
limit the step. A crouching or airborne status refuses the standing clips
through the shared `AbilityGate`.

The Light button resolves through the existing hand alternation
(`lightHand: 'jab' | 'cross'`): a fresh round starts on the left, the next
isolated press takes the right, and the saved-moment field stays compatible.
Both shot chords (back → forward + Light, forward → back + Light), up + Heavy
(the dog call) and plain Heavy (baton) keep precedence and their own grants.

## Evidence

- [`shots/officer-lights.mp4`](shots/officer-lights.mp4) — a short clip of the
  two isolated presses on the real Canvas (Keyboard `J` twice, 40 fps source).
- [`shots/officer-lights-slow.gif`](shots/officer-lights-slow.gif) — the same
  clip at half speed.
- [`shots/versus-p1-left-contact.png`](shots/versus-p1-left-contact.png) — the
  left landing with its forward footprint; the right-facing P1.
- [`shots/versus-p1-right-contact.png`](shots/versus-p1-right-contact.png) —
  the planted right from the reached stance, the same P1 position.
- [`shots/versus-p2-left-contact.png`](shots/versus-p2-left-contact.png) — the
  left-facing P2 mirror.
- [`shots/versus-p1-left-guarded.png`](shots/versus-p1-left-guarded.png) — a
  real held guard stops the left without health damage; the step still plays.
- [`shots/versus-p1-left-contact-canvas.png`](shots/versus-p1-left-contact-canvas.png)
  and [`shots/versus-p1-right-contact-canvas.png`](shots/versus-p1-right-contact-canvas.png)
  — the Canvas-only contact frames.
- [`shots/fight-touch-left.png`](shots/fight-touch-left.png) and
  [`shots/fight-pad-left.png`](shots/fight-pad-left.png) — the standalone fight
  host answering the touch Light button and the standard pad `A/×`.

## Verification

- `cd scene-lab && npm run check` — typecheck, lint, 1642 unit tests and build.
- `npx playwright test tests/officer-lights.spec.ts --project=desktop` — both
  keyboard facings, the left advance and right plant, a held guard, the touch
  Light button, the standard pad and both DEV viewer scenes.
- `tests/officer-lights.test.ts` — clip registration and pixel hashes, one
  contact per punch, left/right alternation on both seats, hit/guard/whiff,
  body and wall limits, the shot/dog chords, other fighters' Light behaviour
  and a saved moment inside the left.
- Related hosts re-run: `officer-baton`, `versus-guide-officer`,
  `animation-viewer`, `versus-touch`, `versus-roster`, `fighter-proof`,
  `officer-shot`, `officer-shot-down` and `officer-muzzle-flash`.

## Assumptions

- The approved timing is the 60 ms cel cadence from the registration; the art
  preview's idle holds are stance, not action frames.
- Damage and reactions copy the existing Boxer light rules; the issue asks for
  ordinary melee lights, not a balance change.
- The campaign CPU policy keeps its current ability list: the lights are a
  human Light-button action and the shared gate still refuses them from the
  Officer's policy, while a scripted or restored action travels normally.
- The per-cel anchors and the advance schedule are a registration decision from
  the approved footprints: step/contact follow the feet midpoints, the recover
  settles at the registered 34 source pixels.

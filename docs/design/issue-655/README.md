# Officer baton pair (#655)

The second plain Heavy during the landed baton single continues through the
approved cross-body turn into the return contact and the closing stow, from
the same pinned handoff revision `21e00f3f318dd5100d2625da0b64bd3e1aef1961`
(`handoff/precinct-graphics/baton`).

## Art and registration

- The exact approved `turn`, `second` and `stow` PNGs, certified by the handoff
  `SHA256SUMS`. They become lossless `officer-24..26.webp` at the registered
  692×590 canvas, anchor (466, 570), source facing left and the shared Officer
  scale 1.07. `officer-26.webp` is the same approved stow drawing as
  `officer-23.webp` at the return clip's own index, so the carried baton never
  re-draws between the hits.
- `assets/prototypes/gameplay/baton-integration/export_runtime.py` verifies the
  seven checksums, keeps the PNG pixels exact, registers the manifest entries,
  measures the per-key envelopes and asserts that each active hit zone follows
  its approved contact tip: first (132, 121) and second (129, 122).
  `runtime-assets.json` records every source and runtime hash.

## Timing and rules

| Link | Cel | Phase | Duration |
| --- | --- | --- | --- |
| single | hidden-draw | windup | 120 ms |
| single | reveal | windup | 60 ms |
| single | first | active | 120 ms |
| single | stow | recovery | 120 ms |
| return | turn | windup | 120 ms |
| return | second | active | 120 ms |
| return | stow | recovery | 120 ms |

The linked pair replays the approved double: the cross-body turn leads directly
to the return contact, then the same closing stow. The recipe is the finite
`baton-return` pair `[baton, batonReturn]` in the ordinary chain data, and the
return is a granted `batonReturn` action with its own measured envelopes,
one active contact and the ordinary high/heavy melee rules. No parallel chain
system was added: the second press is the existing Heavy button on keyboard,
gamepad and touch, queued through the ordinary hit-confirm corridor and gate.

The return starts only while a live first `baton` is inside the normal cancel
window and after a landed contact. A block, a whiff, or a press after recovery
falls back to the standalone single. After the single completes, the same Heavy
press starts the full single again with its hidden draw. The pair cannot grow a
third link, so a third press starts a fresh standalone action instead.

Because a clean first hit leaves the target in heavy hitstun, a held guard can
only meet the return through the same contact rules in a staged state; the
combat test uses the trusted diagnostic injection for that outcome. The natural
reachable whiff of the return happens at the far band edge, where the first
hit's ordinary push carries the standing target out of the short-baton reach.

## In-game evidence

[`shots/baton-pair-p1.mp4`](shots/baton-pair-p1.mp4) and
[`shots/baton-pair-p2.mp4`](shots/baton-pair-p2.mp4) record the uninterrupted
pair from both facings through real `K` / `Numpad9` presses on the fake clock;
[`shots/baton-pair-p1-slow.gif`](shots/baton-pair-p1-slow.gif) is the 2× slow
GIF. Phase frames:

- `shots/versus-p1-turn.png` — the same far hand carrying the baton across the
  torso after the first contact.
- `shots/versus-p1-return-contact.png` — the return contact on the standing
  target, second `-20`.
- `shots/versus-p1-stow.png` — the stance after the closing stow.
- `shots/versus-p1-single-contact.png` — one Heavy press, one contact.
- `shots/versus-p1-third-press.png` — the pair after a third press, no third
  link.
- `shots/versus-p2-return-contact.png` — the mirrored left-facing return.

`shots/evidence.json` keeps the observed action sequence and health for the
single, the pair, the third press, the late press and the mirror. The single
(`240 → 220`) and the pair (`-40`) show one contact per swing; the third press
stays at `-40` with only `baton` and `batonReturn` actions, and the late press
is a fresh single (`-20`).

## Verification

- `cd scene-lab && npm run check` — typecheck, lint, 1635 unit tests and build.
- `npx playwright test tests/officer-baton-chain.spec.ts --project=desktop` —
  both keyboard facings, the single, the pair, the third press, the late press
  and the DEV viewer's hit/block/whiff outcomes.
- `tests/officer-baton-chain.test.ts` — the catalog/registration contract, a
  valid buffered link, the 240 ms beat between contacts, late input, block and
  miss on the first swing, a guarded and a whiffed return, the third press and
  a saved moment inside the linked turn.
- Related Officer hosts re-run green: `officer-baton`, `officer-shot`,
  `officer-shot-down`, `versus-guide-officer`, `versus-touch`,
  `animation-viewer`, `animation-viewer-reference` and `free-roster`.

## Assumptions

- The issue fixes the approved art and the 120/120/120 return timing; damage 20,
  `level: high`, push 60 and the heavy reaction continue the #654 strike
  contract, so the pair takes the ordinary heavy damage twice.
- The pair keeps the #654 short-baton reach. A first contact at the far edge of
  that reach pushes the standing target out of the return's reach; this is the
  natural return whiff and does not extend the art or the hit zone.
- The CPU Officer policy does not select either baton link on its own; the
  chain remains human input through the shared gate, like the #654 single.

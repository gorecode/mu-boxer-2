# Officer baton single (#654)

Plain Heavy starts one standing baton strike from the approved
`handoff/precinct-graphics/baton` revision
`21e00f3f318dd5100d2625da0b64bd3e1aef1961`.

## Art and registration

- Four exact approved PNGs, certified by the handoff `SHA256SUMS`:
  `hidden-draw`, `reveal`, `first`, `stow`. They become lossless
  `officer-20..23.webp` at the registered 692×590 canvas, anchor (466, 570),
  source facing left and the shared Officer scale 1.07.
- `assets/prototypes/gameplay/baton-integration/export_runtime.py` verifies the
  checksums, keeps the PNG pixels exact, registers the four manifest entries,
  measures the per-key envelopes and asserts that the active hit zone follows
  the approved first-contact tip. `runtime-assets.json` records every source and
  runtime hash.
- The canonical widened `idle.png` from the handoff is not added: the regular
  Officer idle keeps its own manifest entry.

## Timing and rules

| Cel | Phase | Duration |
| --- | --- | --- |
| hidden-draw | windup | 120 ms |
| reveal | windup | 60 ms |
| first | active | 120 ms |
| stow | recovery | 120 ms |

The four cels form one `baton` move: one active contact, ordinary melee
hit/block/whiff resolution, 20 damage, high level and the heavy reaction. The
draw and stow cels carry no hit zone. Plain Heavy (`K`, pad heavy, touch
«СИЛЬНЫЙ») resolves to the baton; up + heavy stays the dog call and both shot
chords are untouched. The other fighters keep their own Heavy.

## Before / after

`shots/before-plain-heavy.png` is captured from `origin/main` at the PR base
`f72681c` with the Officer at the same distance: plain Heavy starts nothing and
the target keeps 240 HP. `shots/versus-p1-draw.png`,
`shots/versus-p1-contact.png` and `shots/versus-p1-stow.png` show the same
right-facing press on this branch: hidden draw, the high baton contact on the
standing opponent and the return. `shots/versus-p1-guard-contact.png` shows a
real held guard stopping the strike with no HP damage, and
`shots/versus-p2-contact.png` shows the mirrored left-facing strike.

The short clip [`shots/baton-strike.mp4`](shots/baton-strike.mp4) (and a 2× slow
GIF [`shots/baton-strike-slow.gif`](shots/baton-strike-slow.gif)) is recorded
from the real Canvas through actual `K` presses on the fake clock.

## Verification

- `cd scene-lab && npm run check` — typecheck, lint, 1624 unit tests and build.
- `npx playwright test tests/officer-baton.spec.ts --project=desktop` — whiff,
  hit, held guard on both facings, touch tap, standard pad button and the DEV
  viewer scene.
- `tests/officer-baton.test.ts` — one contact, matching guard, whiff, unchanged
  dog/firearm chords, other fighters' Heavy, anchored-hit timing and the saved
  moment inside the windup.
- The full verification of the touched browser hosts: `officer-shot`,
  `officer-shot-down`, `versus-guide-officer`, `versus-roster`, `versus-touch`,
  `free-roster` and `animation-viewer` specs.

## Assumptions

- The issue fixes only the timing, the one-contact resolution and the visuals.
  Damage 20, level `high`, 60 push and the heavy reaction copy the ordinary
  melee heavy rules; no balance change beyond the new attack was requested.
- The CPU policy list is unchanged: the strike is available to a human seat and
  through the shared gate, but the campaign Officer does not select it on his
  own.
- Per the existing Officer alpha contract, the measured hurt envelope follows
  the whole drawn silhouette of each approved cel, including the extended baton.
  The active hit zone follows the approved tip independently.

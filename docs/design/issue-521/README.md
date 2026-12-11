# precinct-shot-b: integration (#521)

The approved Officer shot B at handoff revision `16852329841dc6678703e5389121596c14c197ad`
(`handoff/precinct-graphics/shot-b`, `SHA256SUMS`-certified) plays in real fights: the
production Officer descriptor grants the shot, both seats may fire it, the campaign CPU
uses it behind its paced policy, and the fight HUD keeps the authoritative magazine.

## Assets

- `assets/prototypes/gameplay/shot-b-integration/export_runtime.py` exports the three
  exact PNGs (draw, b-ready, b-shot; 590 × 590, anchor (364, 570), left-facing, the
  Officer's shared 1.07 scale from #504) as lossless `officer-8..10.webp`, pixel-exact
  against the sources. Re-running is idempotent; every assertion must hold again.
- The measured per-key hurt envelopes land in `combat-data.json`
  `geometry.officerShot` (legs / torso / head bands, the same split as the idle and
  walk envelopes), and the shipped six-phase clip (draw 50 ms, raise 40 ms, aim 100 ms,
  release 50 ms, lower 40 ms, holster 50 ms — release boundary at 190 ms, holster at
  330 ms) references the three keys with that geometry. The profile codec derives the
  shot's pose hurt from the same envelopes, so edits and snapshot restores keep them.
- The generated body PNGs carry no rendered effect; the muzzle flash is a restrained
  runtime burst at the registered muzzle (anchor − muzzle = (188.32, 461.17)), mirrored
  with the shooter's facing together with the art and the hitscan. No blood.

## Model and input

- The descriptor grant is `['walk', 'shot']`; the shared gate stays the one activation
  path (refuses crouch, air, empty magazine, other actions). Rules identity bumped to 25.
- Human seats: back → forward + any-attack-button chord on the Officer's own
  recognizer (`officerCommand`), reached identically by keyboard presses and pad
  buttons; the touch panel owns the dedicated `ВЫСТРЕЛ` button (`data-input="shot"`,
  direct macro). The Boxer and Worker chords are unchanged; the Officer's plain
  buttons stay refused by the gate.
- The Officer CPU (`OfficerBrain`) asks for the shot only while the magazine holds,
  the standing opponent stands inside his forward band and the catalog cadence
  (`shot.cpuCooldown`, 1.1 s) allows another attempt; a crouched target never draws
  fire, a depleted CPU stops trying, and an ungranted seat can never invent the attack.
  Story and other CPU contexts share the same policy class.

## HUD and guide

- Both HUD seats render an authoritative `ПАТРОНЫ` counter for a shot-owning seat
  (`#player-ammo` / `#worker-ammo`), including the zero state (`empty-ammo` highlight)
  and the round/practice reset refill; seats without the grant show no row.
- The pause move guide gains the «Выстрел» group with the Officer shot entry, the
  chord printed per device, and a live preview scene that stages the granted Officer
  through the session's own request boundary (sighting, muzzle flash, resolved contact).
- The compact sheet's group bar became a one-line horizontally scrollable row so five
  groups keep the preview whole at 320 px.

## Verification

`npm run check` (types, lint, 1449 unit tests, build) and the browser suites:
`officer-encounter.spec.ts` (story route: the CPU magazine drains into a held guard,
sighting + release capture `story/officer-shot-story-release*`, fast holster, then the
walk choreography on a depleted CPU), `officer-shot.spec.ts` (stand: keyboard/pad/touch
routing, HUD decrement → empty → refused seventh, reset refill, guide scoping, matched
left/right Canvas pair `standalone/officer-shot-{left,right}-release-canvas.png`),
`guide-preview.spec.ts`, `game-page.spec.ts` (the full story run wins the precinct
fight against the armed CPU), `fight-guide`, `fight-hud-dom`, `fight-lineup`,
`versus-hud-aria`, `walk-animation`, `moves-guide-capture`, `game-guide`,
`versus-guide-touch`, `player`.

## Notes

- The preview GIF's Boxer hit cel was illustration only: the game resolves the contact
  through the shared vitality — clean hit 25 % of the defender's max health, a held
  facing guard 12.5 %, a crouch or out-of-band miss nothing.
- The diagonal move stays separate owner review work, per the issue.
- Story encounters now open inside the Officer's band; the Boxer's counterplay is the
  held guard (chip), the crouch (no fire), closing inside 188 px (out of the band) and
  the six-cartridge limit itself.

# Angelika Back to Your Mark («На своё место») verification (#1178)

Issue: [gorecode/mu-boxer-2#1178](https://github.com/gorecode/mu-boxer-2/issues/1178)
Parent design: [#1118](https://github.com/gorecode/mu-boxer-2/issues/1118)
`RULES_IDENTITY_VERSION` is `170` (bumped from `169` for the new standing Angelika special, its chord, its catch contact and the named policy branch).

## Pinned art and runtime asset ledger

Source package: `handoff/fighters/angelika/specials-v1` pinned at `3eb6ed9ee2bf415e0cae77b00ccbef463edee91f` (approved `specials-v1` `put-in-place` preview timeline, `registration.json`, `SHA256SUMS`, `mechanics.json`).

Export script and ledger: `assets/prototypes/gameplay/angelika-back-to-mark-v1/export_runtime.py` and `runtime-assets.json`. `CALIBRATION = 1.0`; the runtime applies the #1171 segment calibration once — `ANGELIKA_X_SCALE` horizontally and the standing segment curve vertically — to the pose art and to the matching hurt/hit/support geometry.

| Slot | Pose | Runtime WebP | Registration | Facing note |
| --- | --- | --- | --- | --- |
| 0 | `mark-invite` | `scene-lab/public/art/fight/angelika-back-to-mark-0.webp` | handoff anchor `(202,745)`, scale `0.424` | right-facing source |
| 1 | `mark-hold` | `scene-lab/public/art/fight/angelika-back-to-mark-1.webp` | anchor `(191,744)`, scale `0.416` | right-facing source; catch contact at the registered hand sockets |
| 2 | `mark-turn-front` | `scene-lab/public/art/fight/angelika-back-to-mark-2.webp` | anchor `(159,742)`, scale `0.424` | right-facing source |
| 3 | `mark-turn-back` | `scene-lab/public/art/fight/angelika-back-to-mark-3.webp` | anchor `(288,706)`, scale `0.454` | left-facing source; mirrors with the entity facing |
| 4 | `mark-release` | `scene-lab/public/art/fight/angelika-back-to-mark-4.webp` | anchor `(291,708)`, scale `0.433` | left-facing source; mirrors with the entity facing |
| 5 | `mark-point` | `scene-lab/public/art/fight/angelika-back-to-mark-5.webp` | anchor `(267,708)`, scale `0.442` | left-facing source; mirrors with the entity facing |
| 6 | `idle-a` | reused base `scene-lab/public/art/fight/angelika-0.webp` | base `angelika[0]` | exact `reusedFrames` entry `['angelikaBackToMark', 6, 'angelika', 0]` |

All six approved source PNGs are exported losslessly; `runtime-assets.json` pins source and runtime hashes. The model test re-hashes every source file against `SHA256SUMS`, compares the manifest against the registered composition and checks the reused stance slot.

Measured catch zone on the active `mark-hold` cel: handoff `{ left: 30, bottom: 0, right: 132, top: 318 }`; calibrated `{ left: 51.38, bottom: 0, right: 226.07, top: 574.58 }`. Only that cel has a hit zone; all other cels have `hit: []`. The contact landmark (midpoint of the registered `nearHand`/`farHand` sockets of `mark-hold`) maps inside that zone.

## Fixed-step move and combat contract

`angelikaBackToMark` is a standing grounded command catch on relative **Forward → Forward + Light** through the shared directional-history grammar (`angelikaBackToMarkChord` reads `forwardDouble`, consumed with all five stamps on a legal start). Held Back, Down, Up, guard, left+right, airborne/crouching and stale windows refuse. `meleeRoute('angelikaBackToMark')` is `{ stance: 'standing', entry: 'standalone', transition: 'hold' }`; `lightHandOf` returns `null`, no combo recipe links it, and the plain neutral Light keeps the standing near/far alternation while held Down keeps the crouching palm shove.

| Cel | Phase | Pose | Duration (s) | Boundary (s) | Hit zone |
| --- | --- | --- | --- | --- | --- |
| 0 | `windup` | `mark-invite` (0) | 0.18 | `0.00 → 0.18` inactive open-hands invitation | none |
| 1 | `active` | `mark-hold` (1) | 0.13 | `0.18 → 0.31` one short front catch window | `{51.38, 0, 226.07, 574.58}` |
| 2 | `settle` | `mark-invite` (0) | 0.22 | `0.31 → 0.53` hands-extended whiff tail | none |
| 3 | `settle` | `mark-turn-front` (2) | 0.09 | `0.53 → 0.62` linked pivot | none |
| 4 | `settle` | `mark-turn-back` (3) | 0.12 | `0.62 → 0.74` completed turn | none |
| 5 | `settle` | `mark-release` (4) | 0.10 | `0.74 → 0.84` release boundary | none |
| 6 | `settle` | `mark-point` (5) | 0.20 | `0.84 → 1.04` pointing | none |
| 7 | `recovery` | `idle-a` (6) | 0.40 | `1.04 → 1.44` stance recovery | none |

Move stats: `damage: 12`, `level: 'mid'`, `push: 0`, `hitstun: 0.38`, `stop: [0.03, 0.05]`, `reaction: 'heavy'`, `lift: 0` — no launcher and no knockdown. `backToMarkBoundaries()` returns `catchStart 0.18`, `catchEnd 0.31`, `whiffEnd/pivot 0.53`, `turn 0.62`, `release 0.74`, `point 0.84`, `recoveryStart 1.04`, `total 1.44`.

- **Catch** (`backToMarkContact` / `startBackToMarkCatch` / `canBackToMarkCatch`): one short front-only overlap test during `[0.18, 0.31)`. The eligible rival must be alive, grounded, not stunned, downed, invulnerable, dodging, rising or in a transfer or another link, in front, and not actively walking away. Held standing and crouching guard are both caught and beaten; a back step, dodge, airborne, down/getup/stunned and protected rivals are refused. No damage is applied at catch; the action becomes connected with result `hit` and jumps onto the pivot.
- **Linked pivot** (`alignLink`): both figures stay grounded. The rival root rides the committed path from its catch position to the release slot, its control stays cleared and its own upright response keeps facing the attacker. The attacker's committed turn drawing starts at `0.62` for a legal swap; the final orientation of both fighters resolves at release.
- **Release** (`releaseBackToMark`): damage applies once through the shared vitality component, the defender-side sequence reuses `planContact`/`acceptContact`, and the rival takes a brief grounded standing stumble (`reaction: 'heavy'`, `stun = hitstun`, protected for exactly that interval). Facings resolve from the post-release positions, `BACK_TO_MARK_CLEARANCE = 230` separates a legal swap and the shared body gap `140` bounds the same-side release. The attacker keeps the ordinary combo bookkeeping and `linkDelay`, so the post-release interval stays usable.
- **Whiff**: an unconnected action plays the hands-extended whiff tail from `0.31` to `0.53` and then jumps to the stance recovery, so a missed invitation never reaches the pivot, the release or the pointing and deals nothing.
- **Wall fallback** (`backToMarkReleasePlan`): the opposite-side slot is used when it fits inside the arena walls; otherwise the release stays on the same side in the open space the rival already stands in, with readable facing and the same hand-back.

## Controller routes

Human in DEV, both Versus seats and Free Practice through `angelikaBackToMarkChord`; the named `angelika` CPU policy in either Versus seat, active Free Practice and the actual Story chapter `service` at `dressing-room`. The existing route and all nine normal attacks stay available: the chord is asked before the ordinary Light routes and the policy returns to ordinary movement, guard and normals whenever a legal catch condition is absent.

## Named CPU policy

`AngelikaBrain.considerMark` reads only public cues: a visible held guard at catchable distance (`angelikaMarkCatchGap` measures the real catch zone against the opponent's defensive envelope). While the read is building she holds position instead of poking the guard away; she offers the invitation once the read matures and her own reuse interval allows it, never during opponent protection and never from raw input. Warmup needs a longer observed guard (`1.2 s`, `+0.6 s` per completed attempt) and leaves more time between opportunities (`6 s`); Street needs `0.8 s` (`+0.5 s`) and `3.5 s`. A refused opportunity returns to ordinary behavior.

## Evidence

- `scene-lab/tests/angelika-back-to-mark.test.ts`: art certification and registration, phase/geometry contract, the chord and its refusals, both facings through both held guards, the neutral miss, withdrawal/airborne/down/protected/interception refusals, one damage event with post-release orientation and separation, control on the first permitted frame, KO during control, both walls, differently shaped rivals and the Free Practice moment round trip through a pending link and a committed release.
- `scene-lab/tests/angelika-policy.test.ts`: the named-policy fixed-step witness starts the special from a legal guard read on both seats and both facings, and the guarded, launcher-pressure and Story scenarios keep their pacing guarantees.
- `scene-lab/tests/angelika-cutscene-proportions.test.ts`: the mapped contact landmark of the catch cel lies inside the calibrated catch zone.
- `scene-lab/tests/angelika-policy.spec.ts`: the production Story `service`/`dressing-room` route observes the legal CPU catch start from a sustained held guard at close reach. The #1170 guard window reads the link and its release from the arena datasets instead of a fixed health floor: the guard still stops every ordinary strike, one window forces at most one catch, and the only damage through the guard is that release at the move's own damage.

## Not covered here

The independent visual review of the in-game camera comparison beside Boxer is organised separately; this change ships the runtime art, geometry and mechanics.

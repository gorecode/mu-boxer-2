# Bandit's cutscene proportions in fights (#1172) — paired reference, calibration findings and first-preview update

## Runtime integration

The owner assigned the release after reviewing the first-preview recommendations. The revised stance adds volume to the jacket at the shoulder and brings the far elbow slightly outward. Crouch and low guard retain the measured space beneath Boxer's standing jab. The near-straight contact now uses the extended ring hand, inside the original mid box. The revised rear-kick contact was lowered to meet the existing shoe box.

The same proportions carry through two idle drawings, four walking keys, the defensive and reaction keys and the full set of attacks, including the bespoke left-facing Red 9 can. The runtime keeps `BANDIT_SCALE = 1.32` and uses versioned, individually registered art. Move timing, movement and hit definitions follow the existing combat data. The [runtime package and ledger](../../../handoff/fighters/bandit/proportions-v2/README.md) record the exact crop, sampling, registration and hashes.

The public Versus tests cover both facing directions, the standing jab hit and crouch miss, and the close near straight with the new images loaded. The manager's office test enters the actual Story match and sees the named Bandit policy run with the new graphics. The Bandit finale tests cover the existing special-move routes. Sample frames from the public game camera are available for [standing](release-versus-standing.jpg), [the near straight](release-versus-near-straight.jpg) and [the Story office](release-story-office.jpg).

> **Stage update (2026-12-26, `kimi-flash` adoption):** the author answered the decision below by updating the
> issue #1172 body with `Implementation decision` and removing `blocked` at `2026-12-26T01:00:39Z`: produce **new
> Bandit fight drawings** with the office face-off proportions, keeping `BANDIT_SCALE = 1.32` as the gameplay
> calibration baseline and reviewing the **first key preview** before expanding the frame set or propagating into runtime.
>
> That first key preview is delivered in
> [`assets/prototypes/gameplay/bandit-proportions-preview/`](../../../assets/prototypes/gameplay/bandit-proportions-preview/README.md)
> (lineup boards, segment landmarks, both-facings contact sheet, 1×/×4 GIFs and decoded sheets, `check_frames.py` preflight,
> and live-module combat-contract checks). No runtime or handoff files are modified in this preview stage.
> The author/independent review stage is pending on this head (`visual_required`), and two preview items are called out
> for decision there: the `near-straight` near-hand identity / hit-box reach choice (N1 vs N2) and shoulder/elbow flare
> breadth vs the cutscene.
>
> Everything below is the **preserved predecessor calibration evidence** from `minimax-m4` (commits `75e02d23` and
> `a1fb4f96`), kept intact for reference. Its `BANDIT_SCALE 1.66` and `1.59` uniform-scale options were reference
> experiments only; the author's updated decision selected new drawings instead, and `bandit-cutscene-proportions.test.ts`
> below was written for the `1.66` experiment (do not move it unchanged into `scene-lab/tests/`).

Status of original calibration investigation: **uniform-scale options measured and superseded by author's new-drawings decision.**
The measurements, the paired lineup and the in-game captures below are preserved reference evidence; at that stage no
runtime change shipped, because one uniform multiplier around the registered floor anchor could not restore the office
face-off proportions without breaking approved ducking and behaviour rules.

## Revisions and sources

- Branch base: `origin/main` `e623a35b896b119d397ab8327268680971aa6c65` (2026-12-25).
- Visual authority: `scene-lab/public/art/bandit-final-v1.webp` (standing office face-off),
  `scene-lab/public/art/bandit-office-v2.webp` (office establishing frame) and
  `BANDIT_STORYBOARD.md`.
- Fight art: `handoff/fighters/bandit/{base-v1,normals-v1,specials-v1}` with their pinned
  registrations; runtime frames from `scene-lab/public/art/fight/manifest.json`.
- Before captures of the published build: factory host
  `ops/audit/independent/proportions-80c74c1d/`.
- No drawing, registration, anchor or handoff file was modified.

## Paired grounded reference

### Cutscene face-off (`bandit-final-v1.webp`, 1448×1086, image px)

| Landmark | Boxer | Bandit |
| --- | --- | --- |
| Crown (hair tips / bald crown) | 234 | 208 |
| Skull top under the hair | ≈252 | 208 |
| Chin | 355 | 339 |
| Belt | 540 | 542 |
| Sole | 945 | occluded by the desk |

Bandit against Boxer in the same frame:

- crown **26 px above** Boxer's hair tips (3.7% of Boxer's 712 px standing height);
- belts **level** (542 vs 540);
- head height (crown→chin) 131 vs 121 px (1.08; 1.27 against Boxer's skull-to-chin 103 px);
- chin→belt 203 vs 185 px (1.10);
- Bandit's standing height cannot be read from the frame — the desk and the staging hide his
  legs, exactly as the issue notes.

### Fight art (source rows; world height = `(anchorY − row) × scale`)

| Landmark | Bandit `idle-a.png` (810×1525, anchor y 1518, scale 0.245) | Boxer `boxer-0.webp` (281×493, anchor y 495, scale 1.19) |
| --- | --- | --- |
| Crown | row 8 → 370.0 | row 0 → 589.0 (skull top ≈ row 25 → 559.3) |
| Chin | row 236 → 314.1 | row 102 → 467.9 |
| Belt / waistband | row 700 → 200.4 | row 215 → 333.2 |
| Sole | row 1518 → 0 | row 492 → 3.6 |

### Multiplier that reproduces the cutscene relationship

| Relationship from the face-off | Required `BANDIT_SCALE` |
| --- | --- |
| Belt level with Boxer's belt | 333.2 / 200.4 = **1.663** |
| Crown 3.7% above Boxer's hair tips | 589 × 1.037 / 370.0 = **1.651** |
| Crown level with Boxer's skull top (570) | 570 / 370.0 = **1.541** |

The shipped calibration is `1.32` (#1160), which stands Bandit at 84–86% of Boxer.

### Lineup

- `lineup-bandit-scale-1.32-before.png` — the shipped pair.
- `lineup-bandit-scale-1.66-after.png` — the cutscene-derived pair (1 px = 1 world px, both
  drawings on one floor line, crown and belt guides drawn from the table above).

### What the multiplier restores and what it cannot

At `1.66`, measured on the same approved drawings:

| Measure | Bandit vs Boxer in the fight at 1.66 | Cutscene face-off |
| --- | --- | --- |
| Crown | 614.1 vs 589.0 (1.043) | 1.031 above the hair tips |
| Belt | 332.7 vs 333.2 (level) | level |
| Head height (crown→chin) | 92.7 vs 91.6 (1.01) | 1.08–1.27 |
| Chin→belt | 188.7 vs 140.6 (1.34) | 1.10 |

The level relationships are restored; the **head, neck and torso proportions are not**. The
fight drawing stands about 7.6 heads tall, while the cutscene Bandit is drawn stockier
(bigger head, shorter torso). Only new approved drawings can close that difference; a uniform
multiplier cannot, and stretching the approved drawings is not allowed.

## Frame preflight (repository `character-sprite-animation`)

`python3 .claude/skills/character-sprite-animation/scripts/check_frames.py` passes for all
three Bandit packages (`base-v1`, `normals-v1`, `specials-v1`): the approved PNG bytes, their
registrations and the `eye-to-chin` / `face-width` ranges are unchanged.

## In-game captures (experimental `1.66` build, 1366×768, RU, normal camera and HUD)

`before-*` are the branch base (`1.32`), `after-*` the experimental `1.66` build, captured
through the public Versus route (both facings) and the real Story manager's office fight.

- `versus-boxer-vs-bandit-standing`, `versus-bandit-vs-boxer-standing` — both facings.
- `versus-boxer-jab-contact`, `versus-bandit-near-straight` — one ordinary contact each.
- `story-office-standing`, `story-office-walk`, `story-office-guard`, `story-office-crouch`.

The grounded head stays below the HUD band in both routes (Versus: head top ≈160 px under the
HUD band that ends ≈125 px; Story office: below its own HUD inside the letterboxed canvas).

## Why no calibration ships on this branch

At the cutscene-derived multiplier the approved behaviour breaks. Measured on this checkout
(`npm test`, same suite, same revision):

- **Vertical duck rule.** Bandit's crouch envelope top is 258 source px and his low guard
  263.2; Boxer's standing jab band is 420..493 world px. They duck only while
  `258 × S < 420` (`S < 1.628`) and `263.2 × S < 420` (`S < 1.596`). At `1.66` the crouch top
  is 428.3 and the low guard 436.9 — both cross into the jab band, so crouching no longer
  ducks Boxer's standing jab (`crouching short targets still duck the high standing jab,
  keeping the vertical rule intact` fails).
- **30 further approved tests fail at `1.66`** (34 failing against 4 on the base revision;
  the 4 base failures are asset-hydration checks of this lightweight checkout, not code).
  They include the #1131 finale family witnesses for Running Headbutt and Sky Belly, the
  headlong run bounds, the near/far straight separation, the tumble and side-throw outcome
  contracts, the animation-viewer staging of Bandit's specials and the named CPU policy
  routes.
- A smaller multiplier keeps the duck rule (`S < 1.596`) but then leaves Bandit's belt about
  4% above Boxer's and his crown only level with Boxer's hair tips — the cutscene
  relationship is not reached and the upper-body mass stays below the approved face-off.

### Conservative option that keeps the vertical duck rule (`BANDIT_SCALE 1.59`)

`lineup-bandit-scale-1.59-duck-safe.png` shows a duck-safe pair just under the ceiling (the
low-guard ceiling is `420 / 263.2 = 1.5957`; the held crouch alone would allow
`420 / 258 = 1.628`).

| Measure at 1.59 | Bandit vs Boxer | Cutscene face-off |
| --- | --- | --- |
| Crown | 588.2 vs 589.0 (level, 0.999) | 1.031 above the hair tips |
| Belt | 318.7 vs 333.2 (4.4% above) | level |
| Held-crouch top | 410.2 (band starts at 420, 9.8 px headroom) | — |
| Low-guard top | 418.5 (band starts at 420, 1.5 px headroom) | — |
| Head height (crown→chin) | 88.8 vs 91.6 (0.97) | 1.08–1.27 |
| Chin→belt | 180.8 vs 140.6 (1.29) | 1.10 |

This option reaches "head level" but not "slightly above", leaves the belt above Boxer's and
keeps only 1.5 world px of low-guard headroom under the standing-jab band, so any later scale
increase or envelope re-measurement would drop the duck again. The failing-test set was
measured at `1.66` only; at this multiplier the same family of approved behaviour tests
(headlong bounds, animation-viewer staging, #1131 finale witnesses, CPU routes) still needs
re-derivation, but the exact count was not run.

## Preserved work

- `experimental-bandit-scale-1.66.patch` — the complete experimental change (`BANDIT_SCALE`,
  the camera lineup reserve that now reads the calibrated draw scale, the rules-identity bump
  and the pinned test versions). Apply with `git apply` from the repository root.
- `bandit-cutscene-proportions.test.ts` — the contract a future approved calibration must
  satisfy (crown at or slightly above Boxer, belts level, grounded head below the HUD band in
  both facings). It lives here as evidence; move it into `scene-lab/tests/` to run it.
- The capture spec used for the frames above stays untracked in the task worktree
  (`scene-lab/tests/zz-issue-1172-capture.spec.ts`).

## Decision needed from the author

1. **New approved Bandit fight drawings** that carry the cutscene proportions (same bald head,
   thick neck, jacket and posture, same attack and prop identities), re-registered and
   re-measured, so the fight can reproduce the face-off without touching approved rules; or
2. **An approved uniform multiplier with its consequences**: `≤ 1.59` keeps the vertical duck
   rule but does not reach the face-off relationship; `1.65–1.66` restores the level
   relationships and needs re-derived headlong/tumble/throw bounds, animation-viewer staging,
   CPU spacing and #1131 finale coverage, and drops the crouch duck.

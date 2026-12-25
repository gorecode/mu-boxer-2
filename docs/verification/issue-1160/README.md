# Angelika and Bandit runtime scale calibration (#1160)

Public 1366×768 RU game-camera captures and contact records for the
calibrated runtime scale of Angelika and Bandit beside Boxer. The approved
handoff art files, anchors and manifest registrations are unchanged; the
shared public fight path applies a uniform runtime multiplier around each
registered floor anchor and scales every measured hurt envelope, attack zone,
root advance, slide distance and walk stride by the same multiplier.

## Calibration and ratios

- `ANGELIKA_SCALE = 1.56` — approved standing hurt top `313.7` becomes
  `489.372` world px.
- `BANDIT_SCALE = 1.32` — approved standing hurt top `370.9` becomes
  `489.588` world px.
- `GRANDMA_SCALE = 1.35` is unchanged (`339.2 → 457.92`).
- Boxer's standing hurt top is `570`. After calibration Angelika is
  `489.37 / 570 = 85.9%` and Bandit is `489.59 / 570 = 85.9%` of Boxer's
  standing height, matching the approved shorter-adult relationship with both
  silhouettes' width and planted feet preserved. The audited before frames
  read approximately `305 / 575 = 53%` (Angelika) and `365 / 575 = 63%`
  (Bandit) in Versus, and `175 / 335 = 52%` / `212 / 335 = 63%` in Free
  Practice.
- The multiplier is declared once in `scene-lab/src/fight/fighter-scale.ts`.
  `calibrateFighterFrame` scales every live draw frame around its existing
  registered anchor; `calibrateFighterData` scales all geometry tables and
  attack `hit`/`hurt` zones, `advance` arrays and `slide.distance`;
  `fighters.ts` scales the walk strides (`Angelika 112 → 174.72`,
  `Bandit 144 → 190.08`); `bandit-tumble.ts` scales its anchor offsets and
  travel table; `sky-belly.ts` scales its floor marker radius. Standalone
  Boxer, Worker, Officer, Animator and Slider keep scale `1`.
- All three released short fighters now stand above Boxer's `420` high-jab
  floor, so close standing `J` uses Boxer's ordinary high-jab drawing/zone
  instead of the #1134 body-jab fallback.

## Before and after paired gameplay frames

Same stage (Courtyard), normal camera/HUD, 1366×768 viewport, RU locale,
`renderScale=1`, standing idle state and initial marks. `before/` was captured
on the base runtime; `after/` is captured from the implementation build with
identical interaction flow.

| Pair / view | Before | After | Positions / state |
| --- | --- | --- | --- |
| Boxer vs Angelika, Two Players | `before/two-players-angelika-stance-1366x768-ru.png` | `after/two-players-angelika-stance-1366x768-ru.png` | gap `740.0`, timer `88`, HP `200/90`, facing `1/-1` |
| Boxer vs Bandit, Two Players | `before/two-players-bandit-stance-1366x768-ru.png` | `after/two-players-bandit-stance-1366x768-ru.png` | gap `740.0`, timer `88`, HP `200/90`, facing `1/-1` |
| Boxer vs Angelika, Free Practice | `before/free-practice-angelika-stance-1366x768-ru.png` | `after/free-practice-angelika-stance-1366x768-ru.png` | marks gap `230.0`, HP `200/90` |
| Boxer vs Bandit, Free Practice | `before/free-practice-bandit-stance-1366x768-ru.png` | `after/free-practice-bandit-stance-1366x768-ru.png` | marks gap `230.0`, HP `200/90` |
| Angelika swapped (Boxer facing left) | `before/free-practice-angelika-swapped-stance-1366x768-ru.png` | `after/free-practice-angelika-swapped-stance-1366x768-ru.png` | gap `230.0`, Boxer facing `-1` |
| Bandit swapped (Boxer facing left) | `before/free-practice-bandit-swapped-stance-1366x768-ru.png` | `after/free-practice-bandit-swapped-stance-1366x768-ru.png` | gap `230.0`, Boxer facing `-1` |

In every after frame both fighters stand on the shared floor line; the
calibrated frames retain their handoff anchors while their heads now sit just
below Boxer's shoulder/neck line, and the full coat/shoulder silhouettes remain
intact.

## Public contact, miss and guard records

All rows are from real keyboard input in the built public pages; the browser
spec asserts the values and writes the full-viewport frames.
`free-practice-<opponent>-*` captures are at the close `176.7–177.7` gap or
beyond the far reach; `two-players-*` captures use normal game camera.

### Boxer against calibrated Angelika and Bandit (Free Practice)

| Opponent | Input / facing | Gap | HP | Reaction | Frame |
| --- | --- | --- | --- | --- | --- |
| Angelika | close `J`, facing right | `176.7` | `90 → 81` (−9) | `light` | `free-practice-angelika-standing-jab-contact-1366x768-ru.png` |
| Angelika | close `S+N` (lower strike) | `177.7` | `90 → 77` (−13) | `light` | `free-practice-angelika-crouch-kick-contact-1366x768-ru.png` |
| Angelika | far `J`, then far `S+N` | `>430` | `90` unchanged | none | `free-practice-angelika-far-miss-1366x768-ru.png` |
| Angelika | close `J`, swapped facing left | `173.8` | `90 → 81` (−9) | `light` | `free-practice-angelika-swapped-standing-jab-contact-1366x768-ru.png` |
| Angelika | close `S+N`, swapped facing left | close | `90 → 77` (−13) | `light` | `free-practice-angelika-swapped-crouch-kick-contact-1366x768-ru.png` |
| Bandit | close `J`, facing right | `176.7` | `90 → 81` (−9) | `light` | `free-practice-bandit-standing-jab-contact-1366x768-ru.png` |
| Bandit | close `S+N` (lower strike) | `177.7` | `90 → 77` (−13) | `light` | `free-practice-bandit-crouch-kick-contact-1366x768-ru.png` |
| Bandit | far `J`, then far `S+N` | `>430` | `90` unchanged | none | `free-practice-bandit-far-miss-1366x768-ru.png` |
| Bandit | close `J`, swapped facing left | `173.8` | `90 → 81` (−9) | `light` | `free-practice-bandit-swapped-standing-jab-contact-1366x768-ru.png` |
| Bandit | close `S+N`, swapped facing left | close | `90 → 77` (−13) | `light` | `free-practice-bandit-swapped-crouch-kick-contact-1366x768-ru.png` |

### Resized fighters' representative attacks (Two Players, human controls)

Each gap is deliberately beyond the old uncalibrated contact reach but inside
the calibrated active sprite reach, so the hit demonstrates that the resized
drawing, scaled hit zone and target hurt envelope stay aligned. Real keyboard
inputs drive both seats; the guard column holds P2 `Digit5` and confirms zero
HP damage.

| Attacker | Facing | Gap | Action / HP | Reaction | Guarded | Frames |
| --- | --- | --- | --- | --- | --- | --- |
| Angelika | right (P1) | `316.0` | `angelikaRehearsalKick`, Boxer `200 → 188` (−12) | `heavy` | `200`, 0 HP (gap `318.7`) | `two-players-angelika-rehearsal-kick-contact-1366x768-ru.png`, `two-players-angelika-attack-guarded-1366x768-ru.png` |
| Angelika | left (P2) | `316.0` | `angelikaRehearsalKick`, Boxer `200 → 188` (−12) | `heavy` | — | `two-players-angelika-rehearsal-kick-facing-left-contact-1366x768-ru.png` |
| Bandit | right (P1) | `188.0` | `banditNearStraight`, Boxer `200 → 191` (−9) | `light` | `200`, 0 HP (gap `185.3`) | `two-players-bandit-near-straight-contact-1366x768-ru.png`, `two-players-bandit-attack-guarded-1366x768-ru.png` |
| Bandit | left (P2) | `185.3` | `banditNearStraight`, Boxer `200 → 191` (−9) | `light` | — | `two-players-bandit-near-straight-facing-left-contact-1366x768-ru.png` |

## Tests and checks run

- `cd scene-lab && npm run check` — typecheck (including fighter handoffs),
  ESLint, model tests (`3210` pass, `0` fail) and production build pass.
- New focused model coverage:
  `scene-lab/tests/fighter-scale-calibration.test.ts` (`5` tests) checks the
  scale constants and approved standing ratios, every Angelika/Bandit
  geometry table (including `banditFloorTile`), attack cel `hit`/`hurt`,
  `advance`, `slide`, stride, Tumble travel/anchor offsets and Sky Belly marker; live draws keep calibrated frame
  scale around the registered floor anchor in idle, crouch, high/low guard,
  hurt and active strike poses with matching world hurt/hit boxes in both
  facings; Boxer close high `J` and `S+N` hits, guards and far misses in both
  seats; and each resized fighter's representative attack hits at scaled
  reach, misses beyond it, reacts and is held by standing guard in both
  facings.
- Updated model suites for the new calibrated geometry and policy reads
  (`angelika-*`, `bandit-*`, `grandma-*`, `boxer-standing-jab-calibration`,
  and dependent fighter/attack suites, plus the merged Floor slab suite) are
  all green in the `3210` model run. `RULES_IDENTITY_VERSION` is `166` for the
  combined Floor slab + scale calibration catalog.
- Targeted public desktop browser batch (15 specs: Angelika crouch-sweep,
  far-backhand, near-palm, policy, rehearsal-kick and shoulder-bump; Bandit
  belly-shove, floor-tile, headlong, heavy-drop, low-sweep, shoe-press and
  tumble; `boxer-standing-jab-calibration.spec.ts`; and
  `fighter-scale-calibration.spec.ts`): `125` passed and `12` skipped
  desktop-only touch guards, with one initial asset-load timeout in
  `angelika-near-palm.spec.ts` that passed on immediate rerun (`7` passed,
  `1` skipped). New `fighter-scale-calibration.spec.ts` (`6` tests) passed
  all stance, contact, miss, guard and facing checks above; the merged Floor
  slab suite also passed with its startup interruption using the low
  crouch-kick answer after the calibrated Bandit tile-bend silhouette
  correctly ducks Boxer's high jab. Existing viewport checks in the
  Angelika/Bandit attack specs cover `320×568`, `390×844`, `844×390`,
  `768×1024`, `1366×768`, `1920×1080`, RU/EN and orientation changes with the
  calibrated sprites and all passed in the same run.

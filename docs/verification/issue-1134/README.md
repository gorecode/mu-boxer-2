# Grandma scale calibration and standing contact verification (#1134)

Game-camera captures, public Two Players and Free Practice contact records,
and model coverage for #1134. Viewport 1366×768, locale RU, street
difficulty, normal camera and HUD. The released Grandma art files, anchors
and handoff registrations stay unchanged; the runtime applies the new
calibration recorded below.

## Revisions and chosen calibration

- Before: branch base `92c1b4ab` (the same released Grandma base/attack art
  and world scale as the audited `2f582cc8`; Grandma's standing hurt top
  `339.2` beside Boxer's `570`, and Boxer's standing high `jab` passed over
  Angelika, Grandma and Bandit at close range).
- After: local preview built from implementation commit `373137fa` on merged
  `main` `176be84a` (the branch's screenshots and README are committed on top
  of that implementation commit; runtime code is identical).
- Chosen calibration: `GRANDMA_SCALE = 1.35` in
  `scene-lab/src/fight/grandma-scale.ts`. Every Grandma frame draws at
  `source scale × 1.35` around its existing registered floor anchor; the
  same multiplier scales all her measured hurt envelopes,
  `combatData.geometry` tables, attack `hit`/`hurt` zones, cumulative
  `advance` arrays (`6 → 8.1`, `24 → 32.4`) and walk stride (`160 → 216`).
  The calibrated raised-palm `grandmaLowRise` active band extends its lower
  edge to `crouchTop − 5 = 260` world px inside the drawn hand so the move
  still meets the shared crouching Boxer silhouette (`265`).
- Standing contact: Grandma's calibrated hurt top is `457.92` (`80.3%` of
  Boxer's `570`, inside Boxer's `420..493` standing high-jab band), so close
  standing `J` uses the ordinary high-jab drawing and connects. The untouched
  sub-band opponents Angelika (`313.7`) and Bandit (`370.9`) use the #1134
  approved `boxer-8` body-jab drawing/zone when Boxer's standing `jab` is
  active against their upright grounded silhouettes; Worker (`570`) keeps the
  ordinary high jab. Crouching, airborne, downed and waking targets keep
  their existing rules.

## Queue fight (MFC Queue, Story `queue` chapter)

Before and after captures use the real `game.html` Story Queue fight
(seeded checkpoint `queue`), camera on, normal HUD, identical 1366×768
viewport and the same authored separation for the stance pair.

| File | State | Measurements / observation |
| --- | --- | --- |
| `before/queue-stance-1366x768-ru.png` | Before, first fighting frame | Boxer x=430, Grandma x=1170 (gap `740`), HP `200/200` and `90/90`; Grandma is roughly waist-high (`339.2` standing hurt top). |
| `queue-stance-1366x768-ru.png` | After, first fighting frame | Same positions and HP; Grandma's calibrated standing silhouette is `457.92` tall (`80.3%` of Boxer), feet on the same floor line; visibly a short adult. |
| `before/queue-attack-1366x768-ru.png` | Before, close exchange | Grandma's active `grandmaNearPalm` cel, gap `140`, Boxer `191/200`. |
| `queue-attack-1366x768-ru.png` | After, close exchange | Grandma's active `grandmaScuff` cel, gap `141`, Boxer `191/200`; the scaled attack frame keeps its boots planted and contact readable beside Boxer. |
| `before/queue-hurt-1366x768-ru.png` | Before, Boxer `leadKick` contact | Grandma draws hurt pose `9` with `heavy` reaction, gap `249.5`, Boxer `169/200`. |
| `queue-hurt-1366x768-ru.png` | After, Boxer `leadKick` contact | Grandma draws the same hurt pose `9` with `heavy` reaction at the calibrated scale, gap `220.2`, Boxer `173/200`. |

## Public contact records

All rows are from real keyboard input in the built public pages; the browser
spec asserts the values below and saves the full-viewport screenshots.

### Two Players (`game.html`, Boxer P1 vs chosen P2)

Far spawn gap `740.0` (beyond reach): standing `S+N` and standing `J` both
miss without HP or reaction change. Walking to close gap `177.9`:

| Opponent | Close `J` input | HP | Reaction | Written frames |
| --- | --- | --- | --- | --- |
| Angelika | `KeyJ` | `90 → 81` (−9) | `light` | `before/two-players-angelika-standing-jab-whiff-1366x768-ru.png` → `two-players-angelika-stance/contact-1366x768-ru.png` |
| Grandma | `KeyJ` | `90 → 81` (−9) | `light` | `before/two-players-grandma-standing-jab-whiff-1366x768-ru.png` → `two-players-grandma-stance/contact-1366x768-ru.png` |
| Bandit | `KeyJ` | `90 → 81` (−9) | `light` | `before/two-players-bandit-standing-jab-whiff-1366x768-ru.png` → `two-players-bandit-stance/contact-1366x768-ru.png` |
| Worker (positive control) | `KeyJ` | `240 → 231` (−9) | `light` | `two-players-worker-stance/contact-1366x768-ru.png` |

### Free Practice (`practice.html`, Boxer vs idle dummy)

Close gap `176.7–177.7` (real walk); far misses retested after walking out to
`gap > 420`:

| Opponent | Close `J` | Close `S+N` | Far misses | Screenshots |
| --- | --- | --- | --- | --- |
| Angelika | `90 → 81` (−9), `light` | `90 → 77` (−13), `light` | `J` and `S+N` leave 90, no reaction | `free-practice-angelika-*` (plus `free-practice-angelika-swapped-*` facing −1, gap `173.8`, `J` `90 → 81`, `light`) |
| Grandma | `90 → 81` (−9), `light` | `90 → 77` (−13), `light` | `J` and `S+N` leave 90, no reaction | `free-practice-grandma-*` (stance, standing-jab contact, crouch-kick contact) |
| Bandit | `90 → 81` (−9), `light` | `90 → 77` (−13), `light` | `J` and `S+N` leave 90, no reaction | `free-practice-bandit-*` |

Before captures in `before/` show the reproduced whiff at close gap: the
same stance pairs and standing `J` active frames pass above the short
opponents with HP unchanged (`90`), while close `S+N` already lands.

## Tests and checks run

- `cd scene-lab && npm run check` — typecheck (`tsc --noEmit` +
  `fighter-handoffs`), lint, model tests (`2981` pass, `0` fail) and
  production build pass. Model coverage includes
  `tests/grandma-scale-calibration.test.ts` (calibrated frames/floor anchor,
  every Grandma geometry/attack table, low-rise bands, standard close high
  jab on Grandma, body-jab floor on Angelika/Bandit),
  `tests/boxer-standing-jab-calibration.test.ts` and the existing Grandma
  attack/policy/release suites updated to the calibrated values.
- `PREVIEW_PORT=4317 DEV_PORT=4318 npx playwright test
  tests/boxer-standing-jab-calibration.spec.ts --project=desktop` — 11
  passed (all contact/range/HP/reaction rows above and the swap facing).
- Desktop browser suites: `tests/grandma-*.spec.ts` (all files, plus
  `queue-arena.spec.ts`) passed after updating the near-palm far-only stride
  (`tests/grandma-far-palm.spec.ts`); `tests/grandma-double-palm.spec.ts`
  passed; broad contact suites (`angelika-fighter`, `bandit-fighter`,
  `angelika-release`, `bandit-release`, `grandma-release`,
  `bandit-belly-shove`, `boxer-animation`, `boxer-arsenal`,
  `boxer-specials`) — 62 passed, 1 skipped. The #1123 Bandit silhouette
  check was updated because a close standing `J` now connects through the
  #1134 body-jab calibration.
- Mobile project: `tests/practice.spec.ts`,
  `tests/practice-free-guide-layout.spec.ts`,
  `tests/practice-free-touch-gesture.spec.ts`,
  `tests/grandma-fighter.spec.ts`, `tests/boxer-animation.spec.ts`,
  `tests/boxer-arsenal.spec.ts`, `tests/boxer-specials.spec.ts` — 15 passed,
  42 skipped by the existing project/route guards.

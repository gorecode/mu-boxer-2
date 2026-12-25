# Angelika cutscene proportions in fights (#1171)

## Summary

Restores Angelika's dressing-room face-off proportions in fights beside Boxer while keeping her approved face, coiffure, robe, slippers, baseline stance, moves, pinned handoff files, runtime WebP art files and `manifest.json` registrations untouched.

- **Before** (`origin/main` `fa4934ac950d1a14e617ecbd91a0dbad8452c97e`, captured at the empty claim commit `3567e77f9e58d699bed842cb4c3cf769b3e63058` which has the identical tree, before any source edit): with #1160's uniform `ANGELIKA_SCALE = 1.56`, Angelika stood at **~83.3%** of Boxer's visible crown-to-floor pixel height on our public Two Players frame (`487` vs `~584` canvas px above floor; issue observed ~84%). Her head/coiffure read about a quarter of the silhouette down to the neck/collar block and the body below it read compressed.
- **After** (this branch): on the live `#arena` canvas measured by Skia background subtraction, Angelika stands at **96.47%** (Boxer P1 / Angelika P2), **96.62%** (Angelika P1 / Boxer P2) and **96.47%** (facing-left pair) of Boxer's crown-to-floor pixel height — inside the cutscene's **96–97%** relationship. Head/coiffure crown-to-chin share is **20.03%** (cutscene **20.03%**), waist-to-floor leg share is **59.82%** (cutscene **59.82%**).

## Cutscene paired standing reference (acceptance step 1)

Reference art: `scene-lab/public/art/service-final-v1.webp` (1448×1086, cited at `80c74c1d88bbfa88686a228a37f6eaea3a8b7fae`), cross-checked against `service-wide-v1.webp` and `SERVICE_ENTRANCE_STORYBOARD.md` ("крупная женщина примерно 65 лет… высокая выцветшая причёска, закрытый леопардовый халат с поясом, легинсы и тапочки").

- Both figures are placed on **one floor line** (`Y_floor = 974` in the cutscene image): Boxer's mean boot sole (`974`) and Angelika's mean slipper sole (`968`, shifted +6 px onto the common line). Sole height above common floor is `0` for both.
- Marked landmarks (raw pixel rows; exact `(x, y)` points, SHA-256s and full registrations in [`landmarks.json`](landmarks.json) and annotated in [`paired-standing-reference.png`](paired-standing-reference.png)):
  - Boxer: crown `y=173` (`h=801`), chin `y=315` (`h=659`), shoulders `y=307` (`h=667`), waist `y=560` (`h=414`), knees `y=722` (`h=252`), sole `y=974` (`h=0`).
  - Angelika: hair crown `y=194` (`h=774`), chin `y=349` (`h=619`), shoulders `y=340` (`h=628`), waist/belt `y=505` (`h=463`), knees `y=765` (`h=203`, anatomical estimate under the long robe), robe hem `y=788` (`h=180`), sole `y=968` (`h=0`).
  - Total cutscene height ratio `774 / 801 = 0.9663` (**96.63%**); cutscene head+coiffure crown-to-chin share `155 / 774 = 20.03%` (**~1/5**).

### Segment comparison (cutscene vs before vs after)

World heights above the floor anchor (`H(0) = 0`) and shares of crown height above floor for source `idle-a` landmarks (`anchorY=1535`, `scale=0.206`):

| Segment | Cutscene share | Before (`1.56` uniform) | After (segment curve) | After world height / length |
| --- | --- | --- | --- | --- |
| Head/coiffure `crown → chin` | `20.03%` | `21.14%` (`103.48` wu) | `20.03%` | `113.60` wu |
| Torso `shoulder → waist` | `21.32%` | `22.32%` (`109.26` wu) | `21.65%` | `122.80` wu (before `109.26` wu) |
| Legs `waist → floor` | `59.82%` | `58.11%` (`285.1` wu above anchor) | `59.82%` | `339.35` wu (before `285.1` wu) |
| Visible legs `hem → floor` | `23.26%` | `24.29%` | `23.26%` | `131.93` wu above floor (before `~127` wu above anchor) |
| Crown height above floor | `100%` | `489.43` wu above anchor (`83.3%` of Boxer) | `100%` | `567.285` wu above anchor (**`96.5%`** of Boxer's `587.86` wu crown above floor) |

Knees lie under the long robe in both drawings; `kneeY` is recorded as the anatomical hip-to-ankle midpoint estimate (`1097` on `idle-a`, `765` in cutscene) and cross-checked against the directly measured `waist`, `hem` and `sole` rows. The body below the head grows by **~1.18×** while head/coiffure grows by **~1.10×**, so a single uniform scale cannot reproduce the reference.

## Runtime calibration design

Implemented in `scene-lab/src/fight/fighter-scale.ts` (`core`, pure math) and applied identically to drawing and geometry:

- `ANGELIKA_X_SCALE = 1.7126509866…` is the shared horizontal multiplier **and** the vertical scale of Angelika's uniform head/neck/shoulder block (`u > 212` uncalibrated world px above `anchorY`, below every standing chin). Above `u=212` the transform is a pure similarity (`scaleX = scaleY` in world units), so **her face and coiffure are never stretched or squashed**.
- Below `u=212`, a strictly increasing piecewise-linear curve maps uncalibrated height `u` above `anchorY` to world height `H(u)` with distinct slopes for legs (`1.731`), skirt/waist-to-hem (`1.955`) and torso (`1.809`). Crouching drawings (`base` poses 6 and 8 plus the four crouch clip sets) use a crouch curve with its own positive slopes and the same uniform `sX` head slope above `u=118`; grounded KO (`down`, pose 11) scales uniformly by `sX`. `u=0` always maps to `0` so the floor anchor never moves.
- `calibrateFighterFrame('angelika', frame, category, index)` returns the **warped bitmap registration** (`width` and `anchorX` unchanged — 1:1 horizontal pixels — `height` and `anchorY` from the curve, `scale = rawScale × sX`, mapped `visibleBounds` where present). `drawSpriteDraw` (`presentation.ts`) draws that pre-warped bitmap with the existing affine transform, so `spriteMatrix`, `spriteDrawBounds`, camera framing and guide previews stay exact affine operations on the drawn bitmap.
- `warmSpriteSegmentWarp` builds each warped bitmap once per source image using **`angelikaWarpSlices` contiguous segment-aligned integer slices** (≤5 `drawImage` calls per bitmap sharing exact integer source and destination boundaries, so no gaps, overlaps or horizontal stretch seams — and no per-row `drawImage` storms through instrumented canvas `drawImage` wrappers). Slices are cached in a `WeakMap` keyed by source image; reused attack openings share the base `HTMLImageElement` and hit the same cached bitmap automatically. Warps are pre-warmed during `loadCategoryImages` asset loading (also reused by `loadSpriteImages`) in ~43 ms total so live fight frames and initial load gates stay fast.
- `combat-data.ts` maps every Angelika hurt envelope (`angelika`, `angelikaStates` per pose, `angelikaWalk`, all 9 attack tables) and every Angelika move `hit`/`hurt` cel box through the **exact same coordinate map** (`left/right × sX`, `bottom/top = H_family(…)`), with `angelikaSpriteFamily` and `angelikaGeometryFamily` verified equal for every `PoseBinding` in model tests. Root `advance` arrays and `walk.stride` scale by `ANGELIKA_X_SCALE` (`112 → 191.8169…` wu). `moves.range` (computed from scaled `hit.right`) and `angelikaReach`/`angelikaMinReach`/`probeReaches` therefore track the drawn strike zones automatically; `angelika-brain.ts` policy logic is unchanged.
- `RULES_IDENTITY_VERSION` bumped `168 → 169` (`rules-identity.ts` documents version 169; old saved moments stay rejected).

## Character-sprite-animation frame preflight

Run on **real browser-exported warped PNGs** produced by the game's own `calibrateFighterFrame` and `warmSpriteSegmentWarp` in Chromium (not a Python re-implementation), plus `reuse` entries for reused poses:

```sh
node docs/verification/issue-1171/preflight/regenerate.mjs
```

This regenerates `preflight/*.png`, `preflight/preflight.json` and `preflight/preflight.txt` by invoking `.claude/skills/character-sprite-animation/scripts/check_frames.py` and exits `0`.

- `approved` holds the cutscene standing reference PNG (`cutscene-standing.png`, scale `csScale` world units per cutscene px) and the corrected warped base masters (`corrected-idle-a.png`, `corrected-crouch.png`).
- `frames` holds 5 corrected non-reuse standing drawings (`idle-a`, `idle-b`, `guard-high`, `hurt`, `near-palm` contact) checked on 6 segments (`face`, `hair`, `slipper` with canonical handoff `normals-v1` references `[idle-a, crouch]` and tolerances `0.19` / `0.18` / `0.17`; plus cutscene-referenced `head-block` `0.08`, `torso` `0.10`, `legs` `0.06`), and 6 `reuse` entries (4 standing openings reusing `corrected-idle-a`, 2 crouch openings reusing `corrected-crouch`) byte- and registration-checked.
- **One `SHORTENED` projection** is reported and inspected (`SHORTENED near-palm: legs = 291.57 world px, expected 318.98..359.71`): on the `near-palm` contact drawing the forward palm-strike lunge drops the marked belt/waist row (source `y=372`) below upright stance. Inspected visually on [`preflight-contact-sheet.png`](preflight-contact-sheet.png) (yellow `torso` endpoint on the belt knot, green `legs` span to floor anchor) and against the source ruler crop; the mapped `contact_scene` landmark lies inside the calibrated active `hit` box (asserted in model tests for all 9 attacks). Upright standing frames (`idle-a`, `idle-b`, `guard-high`, `hurt`) all pass the tight `0.06` leg tolerance.
- Contact sheet of all 6 non-reuse warped frames on one floor line with every preflight segment endpoint marked: [`preflight-contact-sheet.png`](preflight-contact-sheet.png).

## Same-camera, same-distance before/after (full viewport 1366×768, RU, normal HUD)

`before/` was captured on baseline main (`fa4934ac950d1a14e617ecbd91a0dbad8452c97e` tree) before any code edits; `after/` was captured with the same spec flow and real keyboard/pointer inputs in the built public pages. Exact per-frame states and camera values are recorded in `before/measurements-*.json` and `after/measurements-*.json`. The exact after head SHA is reported in the PR body and review summary.

| State (1366×768, RU, normal HUD) | Before | After | Positions / state |
| --- | --- | --- | --- |
| Two Players standing (Boxer P1 / Angelika P2, gap 740, timer 88) | [`before/two-players-angelika-stance-1366x768-ru.png`](before/two-players-angelika-stance-1366x768-ru.png) | [`after/two-players-angelika-stance-1366x768-ru.png`](after/two-players-angelika-stance-1366x768-ru.png) | `playerX=430.0`, `workerX=1170.0`, facing `1/-1`, camera scale `1.16` (both), HP `200/90` |
| Story dressing-room opening step (matched flow) | [`before/story-service-angelika-stance-1366x768-ru.png`](before/story-service-angelika-stance-1366x768-ru.png) | [`after/story-service-angelika-stance-1366x768-ru.png`](after/story-service-angelika-stance-1366x768-ru.png) | `workerX=1159.3` (both), `workerPose=2` (both), Story HUD |
| Story dressing-room live engagement (matched time) | [`before/story-service-angelika-live-1366x768-ru.png`](before/story-service-angelika-live-1366x768-ru.png) | [`after/story-service-angelika-live-1366x768-ru.png`](after/story-service-angelika-live-1366x768-ru.png) | `workerX=714.0` (both), live walk cels |
| Angelika P1 facing right standing | [`before/two-players-angelika-stance-facing-right-1366x768-ru.png`](before/two-players-angelika-stance-facing-right-1366x768-ru.png) | [`after/two-players-angelika-stance-facing-right-1366x768-ru.png`](after/two-players-angelika-stance-facing-right-1366x768-ru.png) | Facing `1`, idle pose `0` |
| Angelika P2 facing left standing | [`before/two-players-angelika-stance-facing-left-1366x768-ru.png`](before/two-players-angelika-stance-facing-left-1366x768-ru.png) | [`after/two-players-angelika-stance-facing-left-1366x768-ru.png`](after/two-players-angelika-stance-facing-left-1366x768-ru.png) | Facing `-1`, idle pose `0` |
| Walk facing right / left | [`before … right`](before/two-players-angelika-walk-facing-right-1366x768-ru.png) / [`left`](before/two-players-angelika-walk-facing-left-1366x768-ru.png) | [`after … right`](after/two-players-angelika-walk-facing-right-1366x768-ru.png) / [`left`](after/two-players-angelika-walk-facing-left-1366x768-ru.png) | Walk pose `3` (`walk-cel` `1` in both), floor anchor `draw.y = ground` |
| High guard facing right / left | [`before … right`](before/two-players-angelika-guard-facing-right-1366x768-ru.png) / [`left`](before/two-players-angelika-guard-facing-left-1366x768-ru.png) | [`after … right`](after/two-players-angelika-guard-facing-right-1366x768-ru.png) / [`left`](after/two-players-angelika-guard-facing-left-1366x768-ru.png) | Pose `7`, `blocking=true` |
| Crouch facing right / left | [`before … right`](before/two-players-angelika-crouch-facing-right-1366x768-ru.png) / [`left`](before/two-players-angelika-crouch-facing-left-1366x768-ru.png) | [`after … right`](after/two-players-angelika-crouch-facing-right-1366x768-ru.png) / [`left`](after/two-players-angelika-crouch-facing-left-1366x768-ru.png) | Crouch pose `6`, slippers planted on floor |
| Rehearsal Kick contact facing right / left | [`before … right`](before/two-players-angelika-attack-facing-right-1366x768-ru.png) / [`left`](before/two-players-angelika-attack-facing-left-1366x768-ru.png) | [`after … right`](after/two-players-angelika-attack-facing-right-1366x768-ru.png) / [`left`](after/two-players-angelika-attack-facing-left-1366x768-ru.png) | `angelikaRehearsalKick` active/settle, Boxer `-12` HP `heavy` reaction — slipper on target |
| Hurt from Boxer standing Light facing right / left | [`before … right`](before/two-players-angelika-hurt-facing-right-1366x768-ru.png) / [`left`](before/two-players-angelika-hurt-facing-left-1366x768-ru.png) | [`after … right`](after/two-players-angelika-hurt-facing-right-1366x768-ru.png) / [`left`](after/two-players-angelika-hurt-facing-left-1366x768-ru.png) | `light` reaction, Angelika `90 → 81` HP — Boxer fist on chin/jaw |

Additional Story and contact captures (after, real input):

- Story standing idle: [`after/story-service-angelika-standing-idle-1366x768-ru.png`](after/story-service-angelika-standing-idle-1366x768-ru.png) (`workerPose=0`, on floor).
- Story walk: [`after/story-service-angelika-walk-live-1366x768-ru.png`](after/story-service-angelika-walk-live-1366x768-ru.png) (`workerPose=2`, `walk-cel` live).
- Story named CPU attack landing: [`after/story-service-angelika-cpu-contact-1366x768-ru.png`](after/story-service-angelika-cpu-contact-1366x768-ru.png) — `angelikaShoulderBump` at gap `~211.9` world px, Boxer HP `-14`.
- Story hurt from real Boxer standing Light: [`after/story-service-angelika-hurt-1366x768-ru.png`](after/story-service-angelika-hurt-1366x768-ru.png) (`pose=9`, `light` reaction, HP drops).
- Story guard under real Boxer jabs: [`after/story-service-angelika-guard-1366x768-ru.png`](after/story-service-angelika-guard-1366x768-ru.png) (`pose=7`, high guard).
- Far standing Light miss beyond range (`gap > 420`): [`after/two-players-angelika-far-miss-facing-right-1366x768-ru.png`](after/two-players-angelika-far-miss-facing-right-1366x768-ru.png) and [`after/two-players-angelika-far-miss-facing-left-1366x768-ru.png`](after/two-players-angelika-far-miss-facing-left-1366x768-ru.png) (HP unchanged, no reaction).

All before and after frames above were inspected visually. Faces, hair, robe print and slippers remain crisp with no horizontal distortion, no slice seams, no clipped crowns or soles, and floor anchors on the arena floor line through transitions.

## Policy coordination, kit scope and tests

- **#1170 coordination**: #1170 (Angelika CPU counterplay against repeated crouching uppercuts, PR #1174) merged before this branch started (`origin/main` includes `8bbe847a`). No shared policy source files are modified (`angelika-brain.ts` untouched); policy reaches derive from calibrated `move.range` and `fighterGeometry`. Test adjustments only:
  - `angelika-policy.test.ts` Rehearsal Kick legal-setup witness gap moved `280 → 330` so it sits in the kick-only band above the wider short standing hands' reach (`nearPalm` policy reach is now ~`282.2` under `sX`), and the carried-state hit-count windows use the suite's existing `keepAlive` helper so a crouching opener on an already low-HP Boxer cannot end the round after one hit before the 8 s window completes. All #1170 defense/counterplay assertions in that test pass unchanged.
  - `angelika-policy.spec.ts` Story CPU walk-in bound now measures `gap` at action start (before contact pushback) against `standingMeasure` derived from `angelikaReaches` (`+ 12` step margin).
  - `angelika-shoulder-bump.spec.ts` lunge bound derives from `moves.angelikaShoulderBump.advance` (`~19.03` wu) and additionally asserts the target is never walked through.
- **#1118 kit design**: separate; no kit, command or move timing changes. Attack damage, level, windup/active/recovery durations, push/hitstun and grants are unchanged.

### Automated checks run

- `cd scene-lab && npm run check` — typecheck (`tsc --noEmit` + `fighter-handoffs`), ESLint, **3288 model tests passing / 0 failing** (including new `tests/angelika-cutscene-proportions.test.ts` and updated geometry/scale/policy tests), production build.
- Browser desktop (`PREVIEW_PORT=4371 DEV_PORT=4372`, `--project=desktop`):
  - New `tests/angelika-cutscene-proportions.spec.ts` (3 tests): paired stance before/after + live canvas pixel height ratio assertions (`0.955–0.972`, measured `0.9647`/`0.9662`), both-facings real-input stance/walk/guard/crouch/attack/hurt/close-hit/far-miss, Story standing/walk/named-CPU landing/hurt/guard. All pass.
  - Broad Angelika & contact browser suites: `fighter-scale-calibration.spec.ts`, `boxer-standing-jab-calibration.spec.ts`, all 10 `angelika-*.spec.ts` suites (fighter, policy, release, and all 9 attack suites) — all pass (includes `320×568`, `390×844`, `844×390`, `768×1024`, `1366×768`, `1920×1080` framing, RU/EN and #1170 Story/Two-Players counterplay browser checks).
- Browser mobile (`--project=mobile`): `angelika-fighter`, `angelika-release`, and 6 attack specs — all runnable mobile touch-panel tests pass (6 passed; desktop-only guards skipped as designed).
- Character-sprite-animation `check_frames.py` preflight: exit `0` (`preflight/preflight.txt`).
- `python3 scripts/factory/lfs_gate.py preflight` — verified; no LFS-tracked files changed (approved art/handoff WebP and PNG files untouched).

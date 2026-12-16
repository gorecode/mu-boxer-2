# Issue #849 — Animator grounded high two-foot kick evidence

The owner-selected v8 package is pinned at
[`handoff/animator/high-kick-b-v8`](../../../handoff/animator/high-kick-b-v8/README.md)
(revision `fb23e2b3881a7f6debb778387a016bb9728b2eae`). The five left-facing
RGBA sources are verified against the package `SHA256SUMS`; the reproducible
exporter `assets/prototypes/gameplay/animator-high-kick-v8/export_runtime.py`
writes pixel-exact lossless WebP frames and its `runtime-assets.json` ledger
records source/runtime SHA-256, registration, measured alpha envelopes and the
boot strike zone.

## Runtime registration

| Cel | Source | Size | Origin | Scale | Clip role / duration |
| --- | --- | --- | --- | --- | --- |
| 0 | `kick-b-lean.png` | 721×724 | (560, 685) | 0.641437 | Windup 90 ms; recovery 90 ms |
| 1 | `kick-b-load.png` | 651×724 | (399, 676) | 0.648929 | Windup 90 ms; recovery 70 ms |
| 2 | `kick-b-press.png` | 988×724 | (894, 667) | 0.563063 | Windup 80 ms; recovery 70 ms |
| 3 | `kick-b-rise.png` | 1463×1075 | (1175, 989) | 0.41425 | Windup 80 ms; recovery 70 ms |
| 4 | `kick-b-extend.png` | 1254×1254 | (1016, 1131) | 0.508001 | Active 120 ms |

- The clip is `lean → load → press → rise → extend`, then staged recovery
  `rise → press → load → lean`, ending in the registered idle. Total clip
  760 ms: windup 340 ms, active 120 ms, recovery 300 ms. The planted root never
  advances, slides, jumps or launches.
- Every cel is registered in the separate `animatorHighKick` set
  (`animator-high-kick-0..4.webp`), not in the `animator` base set or another
  milestone's asset indices. Each cel binds its own measured hurt bands in
  `geometry.animatorHighKick` at the pinned anchor and scale; all five keep
  `sole_above_anchor = 0` with the palms/support on the floor line.
- `kick-b-extend` carries the one high strike zone measured from the two boots
  above 400 world px: `{left 259.6, bottom 400, right 456.2, top 506.5}`.
  `range` is 456.2 + 65. The active cel is the only cel with a hit box; the
  contact resolves at most one ordinary hit or block outcome even when both
  boots and multiple Boxer hurt boxes overlap.

## Combat tuning (provisional, grounded normals)

The provisional values use the existing grounded heavy normals as their basis:
damage 18 sits between the Officer's standing kicks (15/21), push 75 between
45/95, hitstun 0.42 matches the Boxer/Officer heavy normals, and hitstop
[0.06, 0.085] sits between the front/rear kick stops [0.045, 0.07] and
[0.065, 0.09]. `level` is `high`, `reaction` is `heavy`, and `lift` is 0 (not a
launcher). The timing is the staged five-cel v8 sequence; the mockup's GIF
holds and x positions are visual reference only.

The human Animator declares the shared Rear Kick button (`M` on default
keyboard, P2 `Digit4`/`Numpad3`, gamepad and touch `rearKick`). The command
answers only standing grounded starts; crouched, airborne and guarded presses
resolve no command and are not buffered. It stays on its own standalone route
with no combo recipe, neutral CPU policy, roster or picker changes, and other
fighters keep their existing Rear Kick bindings (`rearKick` for Boxer,
`overhead` for Worker, `officerRearKick` for Officer). `RULES_IDENTITY_VERSION`
is 75.

## Automated witnesses

From `scene-lab/`:

- `node --test tests/animator-high-kick.test.ts` — source/checksum/runtime
  certification, measured hurt and boot zone, clip/registration and grant
  declarations, both seats/facings, legal standing start, rejected
  crouched/airborne/guarded starts without buffering, every staged recovery
  cel to idle, extend-only strike geometry, one hit/block outcome, hitstop,
  no travel/launch, standing hit, guard meter block, crouched duck/whiff,
  out-of-range whiff, other fighters' shared bindings.
- `npx playwright test tests/animator-high-kick.spec.ts` — real Shopfront
  fight canvas with keyboard and CDP touch input on the p1 fixture, the real
  local-versus host staging the p2 Animator in the opposite facing, standing
  guard and crouched Boxer cases.

## Browser captures (this directory)

All desktop captures are 1366×768 CSS viewport, RU locale, Shopfront, from the
tested PR head SHA. The mobile touch capture is 360×800 RU.

| File | Witness |
| --- | --- |
| `animator-high-kick-approach-1366x768-ru.png` | Approach to the authored contact spacing before the press; planted idle on the p1 (mirrored) seat. |
| `animator-high-kick-brace-1366x768-ru.png` | Windup `press` cel: torso leans back and both palms brace on the floor. |
| `animator-high-kick-contact-1366x768-ru.png` | Head/neck contact at the `extend` cel against the standing Boxer; `−18` damage, Boxer 200→182, root x unchanged. |
| `animator-high-kick-contact-canvas.png` | Native 1600×900 canvas crop of the same contact frame. |
| `animator-high-kick-recovery-1366x768-ru.png` | Staged recovery cel after hitstop; no active strike zone. |
| `animator-high-kick-mirrored-contact-1366x768-ru.png` | Opposite facing on the real Versus host with the Animator in p2 facing left: head-height contact and the same 18 damage. |
| `animator-high-kick-guarded-1366x768-ru.png` | Standing Boxer guard holds the high boot zone: HP unchanged, guard meter spent. |
| `animator-high-kick-ducked-1366x768-ru.png` | Crouched Boxer passes under the measured 400..506.5 high zone; the kick whiffs and HP stays 200. |
| `animator-high-kick-touch-360x800-ru.png` | Real CDP touch on the shared `rearKick` panel button starts the same high kick on the mobile project. |

## Visual review

The screenshots were reviewed against the pinned v8 contact still and GIF:
both hands visibly support the planted body before and through the kick, the
torso lifts while the registered mask size and leg proportions remain stable,
both boots form the high contact, and the full silhouette stays in the
Shopfront frame on both facings. The standing guard case shows the boot zone
held without HP loss; the crouched case shows the Boxer under the measured high
zone with no hit. No approved drawing was regenerated or repainted (the WebP
encodings are pixel-exact lossless copies of the pinned PNGs).

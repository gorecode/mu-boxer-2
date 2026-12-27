# Issue #1197 — Last Dance loop on the posed leading ankle

Same-camera evidence for [issue #1197](https://github.com/gorecode/mu-boxer-2/issues/1197) (source PR #1192 / task #1188).

## Capture conditions

- Route: public `game.html?lang=ru` → **Versus** → **Two Players** (real menu clicks, two human seats on Street).
- Viewport `1366×768`, locale `ru`, game camera on (`data-camera="on"` on `#arena` in every scenario).
- Clock installed and paused, stepped via `page.clock.runFor`; round seed pinned to `1`; sound off. Input is real keyboard (`S` then hold `A` + `K` for P1, `ArrowDown` then `ArrowRight` + `Digit2` for P2).
- **Before source**: verified pre-fix `origin/main` `b96999e7a43e5372ab9c20767f480150eaee096b` (Last Dance loop code unchanged from issue-tested `6913fcd7`).
- **After source**: runtime code commit `f56ac485eb598ce95747700b7173b8b2f3a79af1` (its `scene-lab/src` tree is byte-identical to the PR head; evidence PNGs added in a following commit).
- Capture script: [`scene-lab/tests/capture-issue-1197.mjs`](../../../scene-lab/tests/capture-issue-1197.mjs). Full measurements: [`ledger.json`](ledger.json).

## Root cause and fix

- **Before**: alignment read `fighterGeometry` on the pre-reaction idle (`lowest` hurt band front edge: `65` wu for Boxer, `89.4` wu for Bandit) and stored `height` from band midpoint (`90` wu for Boxer), but `live.ankleHeight` never drove rendering. The loop stayed at the authored rope ankle (`LAST_DANCE_ANKLES`, height `58.12`) while `b.x` was pushed out to `a.x + 393.01 + ankleDx` (`~458` wu root gap on catch from `~395`–`404`), snapping Boxer/Bandit into `boxer-6`/`bandit-9` whose posed leading ankle sits elsewhere. At tug the root jumped once to the step-5 rope target and stayed static.
- **After**: each latch/tug sprite drawing carries its source-pixel leading ankle landmark (`LAST_DANCE_ANKLE_LANDMARKS`, mapped through `fighterSprites` + `spriteMatrix` and Angelika segment warp). The loop ring is translated so its centroid is that rendered posed ankle in arena coordinates (`lastDanceLoopGeometry`), and the free lash is fitted from the handle end (`draw.lash[0]`) to the loop entry (`ring[0]`) via `fitLastDanceLoopLash`: exact authored free-lash arc length whenever the loop is reachable above the floor clearance (`6` wu), so free lash + ring keep `WHIP_LASH_LENGTH_WU` (`386.14` wu); taut straight chord when beyond free-lash reach.
- **Bounded pull**: simulation `alignLink` keeps the rival root at `catchX` through latch/cinch (no lateral catch pop) and pulls linearly over tug (`0.38..0.48 s`) by `LAST_DANCE_TUG_TRAVEL` (`75` preview px = `148.5` wu, authored `timeline.json` victim root `x: 526 → 451`), clamped by `LAST_DANCE_BODY_GAP` (`140`), `LAST_DANCE_MAX_PULL` (`220`), arena `[minX, maxX]` and same-side direction. `live.ankleDx` and `live.ankleHeight` are refreshed from the live posed ankle and round-trip through snapshot/replay. `RULES_IDENTITY_VERSION` bumped `177 → 178`.
- **Scope kept**: far/near loop-half call sites and draw scheduling are untouched (seat-depth draw order is tracked separately by #1198). Catch geometry, `combat-data.json` and pinned handoff art are unchanged; pinned LFS `LAST_DANCE_STEPS` / `LAST_DANCE_ANKLES` export files are unchanged.

## Measured results on after build

| Scenario | Cast root gap (wu) | Victim root at latch → tug-early → tug-mid → tug-late → release | Loop centre at those beats | Max loop-vs-ankle offset (wu) | HP delta |
| --- | --- | --- | --- | --- | --- |
| P1 Angelika vs P2 Boxer (caster facing right, `S` → hold `A` + `K`) | 404.0 (before 404.0) | 1170.0 → 1152.7 → 1103.2 → 1053.7 → 1028.9 | (1078.75, 759.43) → (1061.42, 759.43) → (1011.92, 759.43) → (962.41, 759.43) → off (released) | 0.00 | 12 |
| Boxer P1 vs P2 Angelika (caster facing left, `ArrowDown` → hold `ArrowRight` + `Digit2`) | 404.0 (before 404.0) | 430.0 → 447.3 → 496.8 → 546.3 → 571.1 | (521.25, 759.43) → (538.58, 759.43) → (588.08, 759.43) → (637.59, 759.43) → off (released) | 0.00 | 12 |
| P1 Angelika vs P2 Bandit (`S` → hold `A` + `K`) | 404.0 (before 404.0) | 1170.0 → 1152.7 → 1103.2 → 1053.7 → 1028.9 | (1096.84, 765.98) → (1079.51, 765.98) → (1030.01, 765.98) → (980.50, 765.98) → off (released) | 0.00 | 12 |

- **Low guard block**: Boxer low block HP `200 → 200` (0 damage), `sawLatch = false`, `sawLoop = false`.
- **Whiff**: cast at root gap `628.0` wu: HP `200 → 200`, `sawLatch = false`, `sawLoop = false`, `player-action` after recovery `''`.
- **Left wall**: caster at `player-x = 215.0`, cast root gap `398.8`, latch root `613.8` → release `532.6` (bounded pull `81.2` wu), root range `[472.7, 613.8]` inside arena `[215, 1385]`, `sameSide = true`, HP `200 → 188`.
- **Right wall**: cast root gap `403.0`, latch root `1385.0` → release `1303.7`, root range `[1243.9, 1385.0]` inside arena, `sameSide = true`, HP `200 → 188`.
- Canvas pixel check: `ringBandDark` (dark lash-stroke pixels `#2a1b15` in an elliptical band around the rendered ankle) is positive on every attached sample (`433`–`953` across latch/tug samples in `ledger.json`).
- `pageErrors`: `[]` on both before and after runs.

## Comparison sheets

- [`before-after-comparison.jpg`](before-after-comparison.jpg) — full-camera crops, before vs after for latch and mid tug across all three scenarios.
- [`ankle-zoom-comparison.jpg`](ankle-zoom-comparison.jpg) — close-up on the leading boot/ankle at the same pixel box before vs after.

## File index

### Before / after pairs

| Scenario | Beat | Before | After |
| --- | --- | --- | --- |
| P1 Angelika vs P2 Boxer (caster facing right, `S` → hold `A` + `K`) | `latch` | [before-p1-boxer-latch-1366x768-ru.png](before-p1-boxer-latch-1366x768-ru.png) | [after-p1-boxer-latch-1366x768-ru.png](after-p1-boxer-latch-1366x768-ru.png) |
| P1 Angelika vs P2 Boxer (caster facing right, `S` → hold `A` + `K`) | `tug-mid` | [before-p1-boxer-tug-mid-1366x768-ru.png](before-p1-boxer-tug-mid-1366x768-ru.png) | [after-p1-boxer-tug-mid-1366x768-ru.png](after-p1-boxer-tug-mid-1366x768-ru.png) |
| Boxer P1 vs P2 Angelika (caster facing left, `ArrowDown` → hold `ArrowRight` + `Digit2`) | `latch` | [before-p2-boxer-latch-1366x768-ru.png](before-p2-boxer-latch-1366x768-ru.png) | [after-p2-boxer-latch-1366x768-ru.png](after-p2-boxer-latch-1366x768-ru.png) |
| Boxer P1 vs P2 Angelika (caster facing left, `ArrowDown` → hold `ArrowRight` + `Digit2`) | `tug-mid` | [before-p2-boxer-tug-mid-1366x768-ru.png](before-p2-boxer-tug-mid-1366x768-ru.png) | [after-p2-boxer-tug-mid-1366x768-ru.png](after-p2-boxer-tug-mid-1366x768-ru.png) |
| P1 Angelika vs P2 Bandit (`S` → hold `A` + `K`) | `latch` | [before-p1-bandit-latch-1366x768-ru.png](before-p1-bandit-latch-1366x768-ru.png) | [after-p1-bandit-latch-1366x768-ru.png](after-p1-bandit-latch-1366x768-ru.png) |
| P1 Angelika vs P2 Bandit (`S` → hold `A` + `K`) | `tug-mid` | [before-p1-bandit-tug-mid-1366x768-ru.png](before-p1-bandit-tug-mid-1366x768-ru.png) | [after-p1-bandit-tug-mid-1366x768-ru.png](after-p1-bandit-tug-mid-1366x768-ru.png) |

### After full-viewport sequence (loop tracks posed ankle through pull and detaches before landing)

| Scenario | Latch | Tug early | Tug mid | Tug late | Release (before landing) | Detached fall |
| --- | --- | --- | --- | --- | --- | --- |
| P1 Angelika vs P2 Boxer | [latch](after-p1-boxer-latch-1366x768-ru.png) | [tug-early](after-p1-boxer-tug-early-1366x768-ru.png) | [tug-mid](after-p1-boxer-tug-mid-1366x768-ru.png) | [tug-late](after-p1-boxer-tug-late-1366x768-ru.png) | [release-before-landing](after-p1-boxer-release-before-landing-1366x768-ru.png) | [detached-fall](after-p1-boxer-detached-fall-1366x768-ru.png) |
| Boxer P1 vs P2 Angelika | [latch](after-p2-boxer-latch-1366x768-ru.png) | [tug-early](after-p2-boxer-tug-early-1366x768-ru.png) | [tug-mid](after-p2-boxer-tug-mid-1366x768-ru.png) | [tug-late](after-p2-boxer-tug-late-1366x768-ru.png) | [release-before-landing](after-p2-boxer-release-before-landing-1366x768-ru.png) | [detached-fall](after-p2-boxer-detached-fall-1366x768-ru.png) |
| P1 Angelika vs P2 Bandit | [latch](after-p1-bandit-latch-1366x768-ru.png) | [tug-early](after-p1-bandit-tug-early-1366x768-ru.png) | [tug-mid](after-p1-bandit-tug-mid-1366x768-ru.png) | [tug-late](after-p1-bandit-tug-late-1366x768-ru.png) | [release-before-landing](after-p1-bandit-release-before-landing-1366x768-ru.png) | [detached-fall](after-p1-bandit-detached-fall-1366x768-ru.png) |

### Defense and wall after frames

- [`after-low-block-1366x768-ru.png`](after-low-block-1366x768-ru.png)
- [`after-whiff-active-1366x768-ru.png`](after-whiff-active-1366x768-ru.png)
- [`after-wall-left-latch-1366x768-ru.png`](after-wall-left-latch-1366x768-ru.png)
- [`after-wall-left-tug-1366x768-ru.png`](after-wall-left-tug-1366x768-ru.png)
- [`after-wall-right-latch-1366x768-ru.png`](after-wall-right-latch-1366x768-ru.png)
- [`after-wall-right-tug-1366x768-ru.png`](after-wall-right-tug-1366x768-ru.png)

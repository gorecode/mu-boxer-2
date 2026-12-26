# Angelika Back to Your Mark native facing (#1195) — before/after evidence

- Issue: #1195 — Honor native facing on Angelika’s Back to Your Mark release poses
- Before revision (pre-fix branch tree, identical to `main` `50bf179cecbad7205c34aa820f0d40147a50e14b`): `5fc0403f58c7d119389ed91b38369445d8173f97`
- After revision (branch commit with the sprite/geometry fix): `b91fbca62536ad3c89cd4634b35cbe368c30c752`
- Surface: public `game.html` Two Players (`#versus` → Two Players), game camera on (`data-camera="on"`), full viewport `1366×768`, locale RU (`lang=ru`), idle Boxer.
- Input: real keyboard via Playwright — P1 Angelika `D`, then `D+J`; P2 Angelika `Left`, then `Left+1` (`Digit1`, the P2 Light binding).
- Pairs share exact world positions and simulation clock: for every pair below `aX`, `bX` and `action-time` match exactly between before and after (background geometry and camera framing are pixel-identical; only Angelika's drawn orientation and her matching hurt envelope change).

## Root cause and fix

`mark-invite`, `mark-hold`, `mark-turn-front` and the reused `idle-a` are authored right-facing (`nativeFacing: 1`), while `mark-turn-back`, `mark-release` and `mark-point` are authored left-facing (`nativeFacing: -1`, pinned in `specials-v1/registration.json`). Drawing all Mark slots with `draw.facing = f.facing` mirrored the left-facing turn-back, release and point cels to the opposite side of the model facing, and then snapped to the correct side at the `idle-a` recovery.

The fix draws each `angelikaBackToMark` slot with canvas `scaleX = f.facing × nativeFacing` (`backToMarkDrawFacing`), so the drawn body faces `f.facing` through the committed turn (`alignLink` turns `a.facing` at the `turn` boundary on a legal swap), the release, the point and the recovery, and on same-side wall releases where `f.facing` stays on the rival side. Hurt bands measured in source image space are mapped by that same `scaleX` in `fighterGeometry`, so hurt envelopes coincide with the drawn warped silhouette. Catch zones, anchors, scales, `b.x` transfer path, 230 clearance, 12 damage and control hand-back are unchanged.

## Measured frames (before → after)

| Case | Pose slot | `action-time` (s) | Angelika `x` | Boxer `x` | Model `facing` | Boxer HP | Before art faced | After art faced (`data-mark-art-facing`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| p1-turn-front | `angelikaBackToMark:2` | 0.5633 | 992.7 | 1105.3 | +1 | 200 | right (+1) | right (+1) |
| p1-turn-back | `angelikaBackToMark:3` | 0.6383 | 992.7 | 959.9 | -1 | 200 | right (+1) | left (-1) |
| p1-release-0747 | `angelikaBackToMark:4` | 0.7550 | 992.7 | 762.7 | -1 | 188 | right (+1) | left (-1) |
| p1-point-0847 | `angelikaBackToMark:5` | 0.8633 | 992.7 | 762.7 | -1 | 188 | right (+1) | left (-1) |
| p1-recovery-1055 | `angelikaBackToMark:6` | 1.0717 | 992.7 | 762.7 | -1 | 188 | left (-1) | left (-1) |
| p2-turn-front | `angelikaBackToMark:2` | 0.5633 | 607.3 | 494.7 | -1 | 200 | left (-1) | left (-1) |
| p2-turn-back | `angelikaBackToMark:3` | 0.6383 | 607.3 | 640.1 | +1 | 200 | left (-1) | right (+1) |
| p2-release-0747 | `angelikaBackToMark:4` | 0.7550 | 607.3 | 837.3 | +1 | 188 | left (-1) | right (+1) |
| p2-point-0847 | `angelikaBackToMark:5` | 0.8633 | 607.3 | 837.3 | +1 | 188 | left (-1) | right (+1) |
| p2-recovery-1055 | `angelikaBackToMark:6` | 1.0717 | 607.3 | 837.3 | +1 | 188 | right (+1) | right (+1) |
| left-wall-release-0747 | `angelikaBackToMark:4` | 0.7550 | 241.7 | 418.6 | +1 | 188 | left (-1) | right (+1) |
| left-wall-point-0847 | `angelikaBackToMark:5` | 0.8633 | 241.7 | 418.6 | +1 | 188 | left (-1) | right (+1) |
| left-wall-recovery-1055 | `angelikaBackToMark:6` | 1.0717 | 241.7 | 418.6 | +1 | 188 | right (+1) | right (+1) |
| right-wall-release-0747 | `angelikaBackToMark:4` | 0.7550 | 1361.0 | 1184.4 | -1 | 188 | right (+1) | left (-1) |
| right-wall-point-0847 | `angelikaBackToMark:5` | 0.8633 | 1361.0 | 1184.4 | -1 | 188 | right (+1) | left (-1) |
| right-wall-recovery-1055 | `angelikaBackToMark:6` | 1.0717 | 1361.0 | 1184.4 | -1 | 188 | left (-1) | left (-1) |

For a sprite drawn with canvas `scaleX`, the art's world direction is `scaleX × nativeFacing`. Before the fix `scaleX = model facing`, so slots 3–5 (`nativeFacing = -1`) faced `−model facing` (away from Boxer at release/point) and only `idle-a` faced the rival at recovery. After the fix `scaleX = model facing × nativeFacing`, so `scaleX × nativeFacing = model facing` on every cel with no direction change into point or recovery.

## Same-camera before/after file pairs

### Public Versus assignment A — Angelika P1 (`angelika` vs `boxer`), `D` then `D+J`, ~198 start gap

| Beat | Before | After |
| --- | --- | --- |
| Turn-back (`mark-turn-back`, pose 3) | [before-versus-p1-turn-back-1366x768-ru.png](before-versus-p1-turn-back-1366x768-ru.png) | [after-versus-p1-turn-back-1366x768-ru.png](after-versus-p1-turn-back-1366x768-ru.png) |
| Release at 0.755 s (`mark-release`, pose 4) | [before-versus-p1-release-0747-1366x768-ru.png](before-versus-p1-release-0747-1366x768-ru.png) | [after-versus-p1-release-0747-1366x768-ru.png](after-versus-p1-release-0747-1366x768-ru.png) |
| Point at 0.863 s (`mark-point`, pose 5) | [before-versus-p1-point-0847-1366x768-ru.png](before-versus-p1-point-0847-1366x768-ru.png) | [after-versus-p1-point-0847-1366x768-ru.png](after-versus-p1-point-0847-1366x768-ru.png) |
| Recovery at 1.072 s (`idle-a`, pose 6) | [before-versus-p1-recovery-1055-1366x768-ru.png](before-versus-p1-recovery-1055-1366x768-ru.png) | [after-versus-p1-recovery-1055-1366x768-ru.png](after-versus-p1-recovery-1055-1366x768-ru.png) |

### Public Versus assignment B — Angelika P2 (`boxer` vs `angelika`), `Left` then `Left+1`, ~198 start gap

| Beat | Before | After |
| --- | --- | --- |
| Turn-back (`mark-turn-back`, pose 3) | [before-versus-p2-turn-back-1366x768-ru.png](before-versus-p2-turn-back-1366x768-ru.png) | [after-versus-p2-turn-back-1366x768-ru.png](after-versus-p2-turn-back-1366x768-ru.png) |
| Release at 0.755 s (`mark-release`, pose 4) | [before-versus-p2-release-0747-1366x768-ru.png](before-versus-p2-release-0747-1366x768-ru.png) | [after-versus-p2-release-0747-1366x768-ru.png](after-versus-p2-release-0747-1366x768-ru.png) |
| Point at 0.863 s (`mark-point`, pose 5) | [before-versus-p2-point-0847-1366x768-ru.png](before-versus-p2-point-0847-1366x768-ru.png) | [after-versus-p2-point-0847-1366x768-ru.png](after-versus-p2-point-0847-1366x768-ru.png) |
| Recovery at 1.072 s (`idle-a`, pose 6) | [before-versus-p2-recovery-1055-1366x768-ru.png](before-versus-p2-recovery-1055-1366x768-ru.png) | [after-versus-p2-recovery-1055-1366x768-ru.png](after-versus-p2-recovery-1055-1366x768-ru.png) |

### Same-side fallback at left wall (P1 near `minX`, facing right) and right wall (P2 near `maxX`, facing left)

| Beat | Before | After |
| --- | --- | --- |
| Left wall Release | [before-left-wall-release-0747-1366x768-ru.png](before-left-wall-release-0747-1366x768-ru.png) | [after-left-wall-release-0747-1366x768-ru.png](after-left-wall-release-0747-1366x768-ru.png) |
| Left wall Point | [before-left-wall-point-0847-1366x768-ru.png](before-left-wall-point-0847-1366x768-ru.png) | [after-left-wall-point-0847-1366x768-ru.png](after-left-wall-point-0847-1366x768-ru.png) |
| Left wall Recovery | [before-left-wall-recovery-1055-1366x768-ru.png](before-left-wall-recovery-1055-1366x768-ru.png) | [after-left-wall-recovery-1055-1366x768-ru.png](after-left-wall-recovery-1055-1366x768-ru.png) |
| Right wall Release | [before-right-wall-release-0747-1366x768-ru.png](before-right-wall-release-0747-1366x768-ru.png) | [after-right-wall-release-0747-1366x768-ru.png](after-right-wall-release-0747-1366x768-ru.png) |
| Right wall Point | [before-right-wall-point-0847-1366x768-ru.png](before-right-wall-point-0847-1366x768-ru.png) | [after-right-wall-point-0847-1366x768-ru.png](after-right-wall-point-0847-1366x768-ru.png) |
| Right wall Recovery | [before-right-wall-recovery-1055-1366x768-ru.png](before-right-wall-recovery-1055-1366x768-ru.png) | [after-right-wall-recovery-1055-1366x768-ru.png](after-right-wall-recovery-1055-1366x768-ru.png) |

### Whiff without transfer (gap ~540 wu)

- [Before whiff recovery](before-versus-whiff-recovered-1366x768-ru.png) · [After whiff recovery](after-versus-whiff-recovered-1366x768-ru.png) — Boxer HP unchanged at 200, no link, poses 0/1/6 only, Angelika recovers on initial facing and regains movement immediately.

## Automated checks run on the branch

- `scene-lab/` `npm run check` (typecheck + `fighter-handoffs.ts`, eslint, unit tests, `vite build`): **3348 passed / 0 failed** (includes new native-facing matrix/geometry/timestamp/wall/whiff tests in `tests/angelika-back-to-mark.test.ts`).
- Browser (`npx playwright test tests/angelika-back-to-mark.spec.ts`): all 12 desktop tests of the file pass on this code — 10 pre-existing #1178 tests passed in the full-file run and the 2 new #1195 public Versus tests passed on re-run after fixing their menu re-entry helper flag (`{ navigate: false }`); mobile-only/desktop-only project skips are unchanged.
- Related browser regression specs (`angelika-policy.spec.ts`, `angelika-fighter.spec.ts`, `angelika-start-again.spec.ts`, `angelika-lash-backhand.spec.ts`, `bandit-nine-can.spec.ts`, `training-snapshot.spec.ts`): **53 passed / 0 failed / 43 project-filtered skips**.

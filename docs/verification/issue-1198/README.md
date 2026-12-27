# Angelika Last Dance · caught-seat loop halves (#1198)

## Provenance

- **Runtime source revision of the fix and all screenshots in this folder**: `776ea6b5b8c27198fabb3e79bf999422f9bf676d` (issue #1198, merging `origin/main` `098add4f` with #1197's posed-ankle loop alignment; base `origin/main` `75d1429af77a6e697a629ffac6aed83cac2ecc9b`).
- Screenshots are captured by `tests/angelika-last-dance.spec.ts` (`Last Dance schedules one far and one near loop stroke around the caught seat in Canvas draw order (#1198)`) at viewport `1366x768`, locale `ru`, difficulty Street, public Two Players Versus, game camera on (`data-camera="on"`), fake clock paused on the matching frame.
- No LFS runtime art or manifest entries changed; the fix and tests are ordinary source/test blobs.

## Fix

`scene-lab/src/fight/render.ts` now schedules the Last Dance loop from the caught seat (`lastDanceHeldVictim(fightState) === drawn.slot`) instead of the drawn fighter's control family:

- The far half (`back`, 26 points) draws immediately before the caught seat's own sprite.
- The near half (`front`, 25 points) draws immediately after the caught seat's own sprite.
- The caster keeps only the free lash (handle plus the fitted lash polyline) attached to the caster's hand; the ring is no longer drawn from `angelikaWhip`. #1197's merged `lastDanceLoopGeometry` still anchors the ring on the caught fighter's posed leading ankle and fits the free lash to the loop entry; this fix only moves the half scheduling to the caught seat.
- `lastDanceHeldVictim` is `null` at the release boundary, so both halves clear before the fall; guard and whiff never create a live latch, so no loop strokes are scheduled.

## Automated verification

- `node --test tests/angelika-last-dance.test.ts` — **20 passed / 0 failed**, including the new caught-seat schedule contract test across Boxer (`control: 'boxer'`) and Bandit (`control: 'worker'`, same control family as Angelika) on P1/P2 caster seats, release clearing, low guard and out-of-range whiff.
- `npm run check` in `scene-lab/` — exit `0` on merged code: `tsc --noEmit` + handoff check, `eslint .`, `npm test` **3404 passed / 0 failed**, `vite build`. (This sparse task checkout initially lacked four out-of-cone/LFS-hydration asset groups used by pre-existing art-certification tests; the scoped assets and `scene-lab/public/audio` were hydrated for the full run with `scripts/factory/worker_checkout.py hydrate`, leaving tracked status clean.)
- `PREVIEW_PORT=24591 DEV_PORT=24592 npx playwright test tests/angelika-last-dance.spec.ts --project=desktop --grep "Canvas draw order" --workers=1` — **1 passed**.
- The browser test instruments `CanvasRenderingContext2D` on `#arena` before app load and records ordered `stroke` and `drawImage` operations per frame. On latch and tug for each matchup it asserts:
  - exactly two loop strokes matching the authored lash style: one 26-point far half and one 25-point near half;
  - the far half ends on the near half's first point (ring cut continuity);
  - every operation between the two halves is the caught victim's Boxer/Bandit sprite, and the far/near strokes are its immediate neighbors;
  - exactly one long free-lash stroke appears after the caster's sprite draw;
  - at release the current frame has zero loop strokes while the free lash remains, and no loop stroke appears through recovery;
  - during low guard and out-of-range whiff, cumulative ring-stroke events across every frame through the cast are zero.

## Evidence index (all paths relative to this folder)

`1366x768`, RU, public two-human Versus, same game camera; each image is a full viewport frame.

- **Boxer on P2 (Angelika P1 caster)**: `boxer-p2-latch-1366x768-ru.png`, `boxer-p2-tug-1366x768-ru.png`, `boxer-p2-release-1366x768-ru.png` — latch and tug show one far/near loop around Boxer's leading boot; release shows the free lash with no loop.
- **Boxer on P1 (Angelika P2 caster)**: `boxer-p1-latch-1366x768-ru.png`, `boxer-p1-tug-1366x768-ru.png` — same bracketing around Boxer's boot with P1 drawn on top (the old cast had both halves before/behind his sprite or on the caster).
- **Bandit on P2 (same worker control family as Angelika, Angelika P1)**: `bandit-p2-latch-1366x768-ru.png`, `bandit-p2-tug-1366x768-ru.png` — single far + single near around Bandit's leading shoe (no duplicate far stroke).
- **Bandit on P1 (Angelika P2)**: `bandit-p1-latch-1366x768-ru.png`, `bandit-p1-tug-1366x768-ru.png` — caught-seat schedule stays on P1 Bandit despite the caster's draw order and control family.
- **Defensive outcomes**: `guard-no-loop-1366x768-ru.png` — low guard active cast, free lash only, no ring; `whiff-no-loop-1366x768-ru.png` — out-of-range active cast, free lash only, no ring.

## Public URLs and expected results (after merge and publication, not yet verified live)

- `https://gorecode.github.io/mu-boxer-2/game.html` — Versus two players: Angelika on either seat performs Down → Back + Heavy at ~395 world units; the loop reads around the caught Boxer/Bandit leading ankle with the victim sprite drawn between the far and near halves; release, guard and whiff never leave a loop on screen.

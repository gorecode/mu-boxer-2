# Angelika special · Hot Set (#1180)

## Summary

Integrates Angelika's **Hot Set** («Горячая укладка») from the pinned `curlers-v2` handoff (`bc7ef7dba7c5f182de6a66cb6d35a2d05ec8116b`).

- **Input**: grounded standing relative **Back → Forward + Lead Kick** through the shared direction history (keyboard, pad, touch and remapped controls). Plain standing Lead Kick, crouching Lead Kick and every other Angelika chord keep their routes.
- **Readable startup**: four-cel `angelikaHotSet` clip (reused idle-a, load, release, recover) with the calibrated #1171 segment warp. The twelve registered sharp points emerge from the calibrated hair sockets during the reveal; the head flick at `release = 0.38 s` fires them. The actor carries no melee strike zone; an interrupted startup spawns nothing.
- **Twelve independent projectiles**: each track (`a1`–`c4`) is its own simulated spike with a unique session projectile id, registered release socket, fixed heading/velocity, fixed silhouette size, own age/lifetime and swept collision. Each spike resolves at most one hit or block and is consumed on contact; other spikes keep flying with active collision after one resolves. Several spikes in one volley can connect in the same or later steps. A spike also expires independently at the arena wall or its TTL.
- **Tuning** (`projectile.hotSet`): `damage = 2`, `guardCost = 8`, `hitstun = 0.09`, `stop = [0.015, 0.025]`, `push = 20`, `guardPush = 6`, `level = mid`, `ttl = 1.2 s`, `maxActivePerOwner = 1`. A clean standing medium-range volley lands 7–8 spike hits (14–16 damage on Boxer; 11 hits / 22 damage on a smaller Angelika hurt envelope); the absolute 12-spike ceiling is 24 damage. A held standing guard blocks the individual spikes (no HP damage; guard meter cost per spike), a crouching target passes below the complete high fan at the intended spacing, and the short hitstun plus the `0.38–0.72 s` clip leaves the defender a real turn after the volley.
- **Shared gates and lifecycle**: one live volley per owner through `hotSetReady` / `AbilityGate`; round, free-practice, training-restore and stage resets clear live spikes and learned results; `FightSession` snapshots and live replays round-trip before release, mid-flight and in a partially resolved volley; pause and hitstop freeze spike flight, ages and contacts on the shared fight clock.
- **Presentation and contracts**: each spike emits its own spawn/contact/expire `projectile` event with `trackId`, id, outcome and contact world point; the renderer draws each flying spike from its live position with its fixed sprite/angle and emits a per-spike contact spark plus the ordinary hit/block feedback at that point; audio stays quiet on spawns/expiries and plays per-contact impact/block feedback. The pause guide, ability labels, Animation Viewer scenarios (hit/block/whiff, both facings) and dummy recorder encode the move.
- **Named production `angelika` CPU policy**: Story chapter `service` at `dressing-room`, either Versus CPU seat and active Free Practice CPU. The policy selects Hot Set at medium range for a standing rival who is closing or recovering (inside the merged Overhead Crack's authored recovery reach the neutral Heavy keeps that opening, while Hot Set owns closing rivals and recovery openings beyond the whip tip; during the post-volley yield she holds spacing only inside an opponent action's reach so merged recovery reads such as Lash Backhand still enter their bands). Warmup uses longer reuse/yield gaps (`hotSetCooldown 2.2`, `hotSetYield 1.1`, defeat limit `2`) than Street (`1.3`, `0.65`, limit `3`) while keeping the same clip/cue timing. A wrong range, crouching target, held guard, protection hand-back, live volley or repeated miss charges the defeat memory and sends the policy back to ordinary movement, guard and normals. `RULES_IDENTITY_VERSION` is `174` (combining this feature with the concurrently merged Back to Your Mark #1178, Take It from the Top #1179, Overhead Crack #1185 and Lash Backhand #1186 specials).

## Art and runtime export

`assets/prototypes/gameplay/angelika-hot-set-v1/export_runtime.py` verifies the pinned handoff SHA-256 inventory and exports the lossless runtime WebPs plus ledger `runtime-assets.json`:

- Actor cels: `scene-lab/public/art/fight/angelika-hot-set-{1,2,3}.webp` (frame 0 reuses `angelika-0.webp`).
- Spike props: `scene-lab/public/art/fight/vfx/angelika-hot-set-{short,silver,warm}.webp`.
- Manifest registrations: `angelikaHotSet` (four frames) and `angelikaHotSetSpikes` (three silhouettes).
- Calibrated reveal/release sockets, spike world lengths and the twelve registered launch tracks are asserted against the ledger and handoff registration in the model suite.

## Verification

Run from `scene-lab/`:

```sh
node --test tests/angelika-hot-set.test.ts
npm run typecheck
npm run lint
npm run build
PREVIEW_PORT=4381 DEV_PORT=4382 npx playwright test tests/angelika-hot-set.spec.ts --project=desktop
PREVIEW_PORT=4381 DEV_PORT=4382 npx playwright test tests/angelika-hot-set.spec.ts --project=mobile
```

Results on the verification branch:

- Model suite: **11/11 pass** (`angelika-hot-set.test.ts`), covering handoff/ledger hashes, chord and refusals, 12 distinct spawn ids/tracks/calibrated sockets/fixed trajectories in both seats and facings, multiple independent contacts, moving targets, simultaneous and staggered opposing fans, single-resolution terminal events, block, crouch pass, protection, pre- and post-release interruption, facing change after release, per-spike arena/TTL expiry, gate/training resets, snapshots (before release, in-flight and partially resolved) and live replay, production CPU witnesses (both difficulties, both seats, both facings), Warmup-vs-Street pacing, crouch/guard defeat learning, on-cue defense, a usable defensive turn afterwards, Story/Versus/Practice host selection, guide/viewer registration.
- Focused regression suites also passed: `angelika-policy`, `angelika-toe-nudge`, `angelika-crouch-slip-nudge`, `fighter-scale-calibration`, `dummy-recorder`, `sprite-sets`, `lighting-lab` (84 tests).
- Full `npm test` after merging `origin/main` including #1178 Back to Your Mark, #1185 Overhead Crack and #1186 Lash Backhand: **3352/3356 pass**; the four failures are pre-existing sparse-worktree asset gaps unrelated to this change (`slider-jabs.test.ts` missing `public/audio/fight/slider-jab-tap.wav`, `walk-animation.test.ts` hash mismatch on unhydrated runtime texture, `worker-dirt-flick.test.ts` unhydrated `a-flick-0.png`, `worker-specials.test.ts` hash mismatch on unhydrated source). Log: `/tmp/opencode/merge3-fulltest.log`.
- `npm run typecheck`, `npm run lint`, `npm run build`: pass.
- Merged focused suites (`angelika-hot-set`, `angelika-back-to-mark`, `angelika-start-again`, `angelika-policy`, `sprite-sets`, `dummy-recorder`): **84/84 pass**. CI helpers (`browser-shards`, `browser-report`, `ci-workflow`): **35/35 pass**.
- Browser desktop: **5 passed, 1 skipped** (the mobile-only test); mobile: **1 passed, 5 skipped**.

## Visual evidence

All screenshots below are full viewport captures from the built public pages with real keyboard, pointer/touch input and the game camera at the match scale. The desktop suite uses `1366×768` (RU unless marked `en`); the touch capture uses the Pixel 7 project viewport `360×800` (`2.625×` pixel density) in RU.

| Evidence | File(s) |
| --- | --- |
| DEV P1 startup load, armed reveal within the hair, 12-spike release fan, first independent hit while others remain live, aftermath and recovery | [`hot-set-startup-load-1366x768-ru.png`](hot-set-startup-load-1366x768-ru.png) · [`hot-set-reveal-armed-1366x768-ru.png`](hot-set-reveal-armed-1366x768-ru.png) · [`hot-set-release-fan-1366x768-ru.png`](hot-set-release-fan-1366x768-ru.png) · [`hot-set-hit-1366x768-ru.png`](hot-set-hit-1366x768-ru.png) · [`hot-set-aftermath-1366x768-ru.png`](hot-set-aftermath-1366x768-ru.png) |
| Pause guide entry with remapped Lead Kick key (`H`) | [`hot-set-pause-guide-1366x768-ru.png`](hot-set-pause-guide-1366x768-ru.png) |
| Versus two-human P1 hit, standing guard block, crouch pass, P2 facing-left reveal/fan/guard/crouch/recovery and real-input startup interruptions | [`hot-set-versus-p1-fan-1366x768-ru.png`](hot-set-versus-p1-fan-1366x768-ru.png) · [`hot-set-versus-guard-1366x768-ru.png`](hot-set-versus-guard-1366x768-ru.png) · [`hot-set-versus-crouch-pass-1366x768-ru.png`](hot-set-versus-crouch-pass-1366x768-ru.png) · [`hot-set-versus-p2-facing-left-reveal-1366x768-ru.png`](hot-set-versus-p2-facing-left-reveal-1366x768-ru.png) · [`hot-set-versus-p2-facing-left-fan-1366x768-ru.png`](hot-set-versus-p2-facing-left-fan-1366x768-ru.png) · [`hot-set-versus-p2-facing-left-guard-1366x768-ru.png`](hot-set-versus-p2-facing-left-guard-1366x768-ru.png) · [`hot-set-versus-p2-facing-left-crouch-pass-1366x768-ru.png`](hot-set-versus-p2-facing-left-crouch-pass-1366x768-ru.png) · [`hot-set-versus-p2-facing-left-recovery-1366x768-ru.png`](hot-set-versus-p2-facing-left-recovery-1366x768-ru.png) |
| Animation Viewer armed/release stages for hit, block and whiff in both facings (`12` captures) | [`hot-set-viewer-armed-hit-side-1-1366x768-ru.png`](hot-set-viewer-armed-hit-side-1-1366x768-ru.png) · [`hot-set-viewer-release-hit-side-1-1366x768-ru.png`](hot-set-viewer-release-hit-side-1-1366x768-ru.png) · [`hot-set-viewer-armed-hit-side--1-1366x768-ru.png`](hot-set-viewer-armed-hit-side--1-1366x768-ru.png) · [`hot-set-viewer-release-hit-side--1-1366x768-ru.png`](hot-set-viewer-release-hit-side--1-1366x768-ru.png) · [`hot-set-viewer-armed-block-side-1-1366x768-ru.png`](hot-set-viewer-armed-block-side-1-1366x768-ru.png) · [`hot-set-viewer-release-block-side-1-1366x768-ru.png`](hot-set-viewer-release-block-side-1-1366x768-ru.png) · [`hot-set-viewer-armed-block-side--1-1366x768-ru.png`](hot-set-viewer-armed-block-side--1-1366x768-ru.png) · [`hot-set-viewer-release-block-side--1-1366x768-ru.png`](hot-set-viewer-release-block-side--1-1366x768-ru.png) · [`hot-set-viewer-armed-whiff-side-1-1366x768-ru.png`](hot-set-viewer-armed-whiff-side-1-1366x768-ru.png) · [`hot-set-viewer-release-whiff-side-1-1366x768-ru.png`](hot-set-viewer-release-whiff-side-1-1366x768-ru.png) · [`hot-set-viewer-armed-whiff-side--1-1366x768-ru.png`](hot-set-viewer-armed-whiff-side--1-1366x768-ru.png) · [`hot-set-viewer-release-whiff-side--1-1366x768-ru.png`](hot-set-viewer-release-whiff-side--1-1366x768-ru.png) |
| Free Practice host human hit (multiple independent spikes) | [`hot-set-free-practice-hit-1366x768-ru.png`](hot-set-free-practice-hit-1366x768-ru.png) |
| Production Story `service`/`dressing-room` CPU fan and Versus CPU P2 fan | [`hot-set-story-service-cpu-fan-1366x768-en.png`](hot-set-story-service-cpu-fan-1366x768-en.png) · [`hot-set-versus-cpu-p2-fan-1366x768-en.png`](hot-set-versus-cpu-p2-fan-1366x768-en.png) |
| Mobile touch panel real-finger chord and fan (360×800 CSS, RU) | [`hot-set-touch-360x800-game-camera-ru.png`](hot-set-touch-360x800-game-camera-ru.png) |

Visual checks: the 12 spikes leave the calibrated hair sockets as distinct tapered silhouettes (three registered shapes/sizes), preserve Angelika's face/robe/hair proportions and floor anchor from #1171, read clearly at match camera scale, show independent contacts at the hit point, remain absent on complete crouch passes, and the recovered actor returns to the idle stance. Reduced-motion guard and per-spike contact tags are implemented in the renderer; all captured frames are from the real browser hosts, not mock drawings.

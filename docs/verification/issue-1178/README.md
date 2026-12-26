# Angelika Back to Your Mark («На своё место») verification (#1178)

Issue: [gorecode/mu-boxer-2#1178](https://github.com/gorecode/mu-boxer-2/issues/1178)
Parent design: [#1118](https://github.com/gorecode/mu-boxer-2/issues/1118)
`RULES_IDENTITY_VERSION` is `171` on the merged branch (original branch `170` from `169` for the new standing Angelika special, its chord, its catch contact and the named policy branch; merged with `main` `7460a6bf8255562617aa4077a453edd9a83bc655` which integrated #1179 `angelikaStartAgain` at `170`, so the combined kit of nine normals plus both signature specials `angelikaBackToMark` and `angelikaStartAgain` is versioned `171` with combined policy memory, pacing and snapshot fields preserved).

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
- `scene-lab/tests/angelika-back-to-mark.spec.ts`: browser evidence on real hosts (see below), including game-camera keyboard/pad/touch input, Versus two-human P1 and P2 seats, held guards, defensive answers, walls, viewer and guide, Free Practice, Versus CPU and real Story `service`/`dressing-room` on Warmup and Street.
- `scene-lab/src/game/versus-fight.ts`: publishes the same five `data-back-to-mark*` diagnostic keys on Versus `#arena` from `session.view()` as the solo host (`app.ts`) already writes, mirroring the existing `data-side-throw*` contract; mechanics and inputs are unchanged.

## Base merge with #1179

Merged `origin/main` (`7460a6bf`, Take It from the Top #1179 and factory audit #1182) with a non-force `git merge` on top of adopt `68e023bfb3a180fdc1c3aa5a5951d7bb58c37fe5`. Both Angelika signature specials stay registered and reachable: `angelikaBackToMark` (`Forward → Forward + Light`) and `angelikaStartAgain` (`Back → Forward + Heavy`) keep separate chords, routes, `combat-data` moves and geometry tables, sprite sets and `reusedFrames` entries, `pose-registration` clips, viewer scenes and outcomes, guide rows and RU/EN labels. `AngelikaBrain` keeps both policy branches (`considerMark` guard read and `startAgain` approach/rush read) and both per-seat memory blocks (`mark*` and `startAgain*`) in `types.ts`, `state.ts` and `snapshot.ts` (`s.keys` allowlist is the union). `RULES_IDENTITY_VERSION` is `171` and all pinned version assertions in unit tests were updated.

## Browser checks and standing comparison

All browser runs use private Vite servers owned by the harness (`PREVIEW_PORT`/`DEV_PORT` set explicitly per run, preview serving this worktree's built `dist`) and `page.clock` virtual time with real `page.keyboard`, API-emulated `navigator.getGamepads` or CDP `Input.dispatchTouchEvent` input — no `force: true` and no JS-click input shortcuts.

- `tests/angelika-back-to-mark.spec.ts` (9 desktop tests + 1 mobile touch test across both Playwright projects): **10 passed / 0 failed / 10 project-filtered skips**.
- Related browser regression sweep on the merged head: `angelika-policy.spec.ts`, `angelika-start-again.spec.ts`, `angelika-fighter.spec.ts`, `angelika-release.spec.ts`, `angelika-crouch-elbow.spec.ts`, `angelika-crouch-sweep.spec.ts`, `angelika-rehearsal-kick.spec.ts`, `angelika-shoulder-bump.spec.ts` and `bandit-side-throw.spec.ts` together: **79 passed / 0 failed / 79 project-filtered skips**.
- Standing comparison beside Boxer in the game camera (`data-camera="on"`, full viewport 1366×768): inspected `standing-beside-boxer-facing-right-1366x768-ru.png` (DEV stand, Angelika P1 facing right beside Boxer P2), `versus-standing-beside-boxer-p2-facing-left-1366x768-ru.png` (Versus, Angelika P2 facing left beside Boxer P1) and the viewer release frames. Both figures stand on one floor line with complete silhouettes (coiffure, open hands, robe hem, leggings and slippers) unobstructed by HUD or touch controls. Angelika's crown sits slightly below Boxer's spiky hair crown — consistent with the #1171 cutscene calibration (`96.47%` / `96.62%` crown-to-floor ratio, inside the cutscene's 96–97% band) — and neither the seven-slot clip nor its geometry changes that standing calibration (`scaleAngelikaFrames(..., 'stand')` applied once to art and hurt/hit boxes).
- Self-inspection of the key frames confirmed: the `mark-invite` cue draws two open hands beside Boxer with «ПРИЁМ: НА СВОЁ МЕСТО» on the technique readout; the link keeps Boxer at `200/200` HP until the release boundary; `mark-release` shows Boxer on the opposite side with one `-12` tag and `188/200` HP while Angelika faces him; the whiff draws `mark-hold` reaching hands and then the `mark-invite` extended-hands tail and never draws poses `2..5` (pivot, turn, release, point); left and right wall releases keep the original side and readable facing with upright stumble hand-back.

## Capture manifest (42 full-viewport PNGs in this directory)

Locale is `ru` unless noted in the filename (`-en-`). Game-camera hosts assert `data-camera="on"`; Free Practice `practice.html` keeps its standard practice layout by host design.

| File | Viewport | Host / route | State demonstrated |
| --- | --- | --- | --- |
| `standing-beside-boxer-facing-right-1366x768-ru.png` | 1366×768 | DEV stand `fight.html`, P1 Angelika facing right | Standing comparison beside Boxer in idle stance on one floor line (game camera) |
| `versus-standing-beside-boxer-p2-facing-left-1366x768-ru.png` | 1366×768 | Public two-human Versus `game.html`, P2 Angelika facing left | Standing comparison beside Boxer on the second seat, facing left (game camera) |
| `standing-beside-boxer-after-second-swap-facing-right-1366x768-ru.png` | 1366×768 | DEV stand `fight.html`, after second swap | Back in facing-right stance beside Boxer after two real-input swaps |
| `mark-invite-cue-beside-boxer-1366x768-ru.png` | 1366×768 | DEV stand `fight.html` game camera, real keyboard Forward → Forward + Light | Windup `mark-invite` (pose 0) open-hands inactive cue beside Boxer; HUD «ПРИЁМ: НА СВОЁ МЕСТО» |
| `mark-linked-pivot-front-1366x768-ru.png` | 1366×768 | DEV stand `fight.html` game camera | Linked pivot `mark-turn-front` (pose 2) on `player>worker`; Boxer HP still 200 before release |
| `mark-turn-back-pivot-1366x768-ru.png` | 1366×768 | DEV stand `fight.html` game camera | Linked pivot `mark-turn-back` (pose 3) at 0.62–0.74 s, both grounded |
| `mark-release-single-hit-1366x768-ru.png` | 1366×768 | DEV stand `fight.html` game camera | Release boundary `mark-release` (pose 4): Boxer on opposite side, one `-12` tag, HP `188/200` |
| `mark-stance-handback-recovery-1366x768-ru.png` | 1366×768 | DEV stand `fight.html` game camera | Reused `idle-a` stance recovery (`recovery` cel phase) after swap, Boxer in upright stumble |
| `whiff-active-mark-hold-extended-1366x768-ru.png` | 1366×768 | DEV stand `fight.html` game camera, far gap (~540) | Neutral whiff active `mark-hold` (pose 1) extended hands; no link and no damage |
| `whiff-hands-extended-tail-1366x768-ru.png` | 1366×768 | DEV stand `fight.html` game camera, far gap (~540) | Hands-extended `mark-invite` whiff tail (`0.32–0.53` s); never reaches pivot or point |
| `versus-catches-standing-guard-pivot-1366x768-ru.png` | 1366×768 | Versus two-human, P2 Angelika vs P1 holding `KeyL` standing guard | P2 keyboard chord catches through standing guard (`back-to-mark="worker>player"`, `swap="true"`) |
| `versus-after-standing-guard-swap-1366x768-ru.png` | 1366×768 | Versus two-human, P2 Angelika vs P1 holding standing guard | Post-swap placement with victim on opposite side and both facings resolved, one `-12` |
| `versus-after-low-guard-catch-1366x768-ru.png` | 1366×768 | Versus two-human, P2 Angelika vs P1 holding `KeyS+KeyL` low guard | Catch through held crouching low guard and clean hand-back after one `-12` release |
| `versus-startup-interrupted-before-catch-1366x768-ru.png` | 1366×768 | Versus two-human, P2 Angelika interrupted by P1 `KeyJ` jab | Legal Light jab interrupts invitation windup before catch; no release damage |
| `left-wall-linked-before-same-side-release-1366x768-ru.png` | 1366×768 | Versus left wall, P1 Angelika facing right | Linked on left wall with `data-back-to-mark-swap="false"` |
| `left-wall-same-side-release-handback-1366x768-ru.png` | 1366×768 | Versus left wall after release | Same-side release in open space: original sides and facing `+1` kept, one `-12`, upright hand-back |
| `right-wall-linked-before-same-side-release-1366x768-ru.png` | 1366×768 | Versus right wall, P2 Angelika facing left | Linked on right wall with `data-back-to-mark-swap="false"` |
| `right-wall-same-side-release-handback-1366x768-ru.png` | 1366×768 | Versus right wall after release | Same-side release in open space: original sides and facing `-1` kept, one `-12`, upright hand-back |
| `pad-mark-link-1366x768-ru.png` | 1366×768 | DEV stand `fight.html` game camera, API-emulated standard pad | D-pad Forward → Forward + Light button 0 starts and links Mark |
| `touch-mark-link-360x800-game-camera-ru.png` | 360×800 | Mobile project `fight.html` touch panel, CDP real fingers | Touch Forward → Forward + Light catches at game camera; touch targets ≥44 px |
| `touch-mark-link-390x844-game-camera-ru.png` | 390×844 | Mobile project `fight.html` after live viewport resize, CDP real fingers | Touch Mark catch after rotation/resize to 390×844 at game camera |
| `viewer-hit-release-side-1-1366x768-ru.png` | 1366×768 | Animation Viewer `animations.html?char=angelika&id=angelikaBackToMark&out=hit&side=1` | Approved `mark-release` cel (`angelikaBackToMark-4`) on hit timeline; total one `-12` damage |
| `viewer-hit-release-side--1-1366x768-ru.png` | 1366×768 | Animation Viewer `out=hit&side=-1` | Approved `mark-release` cel (`angelikaBackToMark-4`) mirrored on `side=-1` |
| `viewer-whiff-tail-side-1-1366x768-ru.png` | 1366×768 | Animation Viewer `out=whiff&side=1` at `0.34` s | Whiff timeline draws `mark-invite` hands-extended tail (`angelikaBackToMark-0`), no pivot/point |
| `viewer-whiff-tail-side--1-1366x768-ru.png` | 1366×768 | Animation Viewer `out=whiff&side=-1` at `0.34` s | Whiff tail (`angelikaBackToMark-0`) mirrored on `side=-1`, target HP unchanged |
| `pause-guide-mark-1366x768-ru.png` | 1366×768 | DEV stand pause guide `#pause-guide` (`punches` group) | RU guide row «На своё место» with Light command and selected detail |
| `guide-200pct-zoom-390x844-ru.png` | 390×844 | DEV stand pause guide at 200% CSS zoom | Phone guide at 200% zoom: ≥16 px instruction font, card fits width, back button reachable |
| `mark-1366x768-en-game-camera.png` | 1366×768 | DEV stand `fight.html`, locale `en`, game camera | English HUD technique label «BACK TO YOUR MARK» during real keyboard Mark |
| `viewport-390x844-mark-link-game-camera-ru.png` | 390×844 | DEV stand `fight.html` game camera | Live Mark link framed at 390×844 |
| `viewport-844x390-mark-link-game-camera-ru.png` | 844×390 | DEV stand `fight.html` game camera | Live Mark link framed in low landscape 844×390 beside touch controls |
| `viewport-320x568-mark-link-game-camera-ru.png` | 320×568 | DEV stand `fight.html` game camera | Live Mark link framed at smallest required viewport 320×568 |
| `viewport-768x1024-mark-link-game-camera-ru.png` | 768×1024 | DEV stand `fight.html` game camera | Live Mark link framed on tablet portrait 768×1024 |
| `viewport-1366x768-mark-link-game-camera-ru.png` | 1366×768 | DEV stand `fight.html` game camera | Live Mark link framed on desktop 1366×768 |
| `viewport-1920x1080-mark-link-game-camera-ru.png` | 1920×1080 | DEV stand `fight.html` game camera | Live Mark link framed on desktop 1920×1080 |
| `viewport-683x384-200pct-zoom-game-camera-ru.png` | 683×384 | DEV stand `fight.html` game camera | 200% zoom-equivalent viewport (683×384) live Mark link framed |
| `versus-cpu-mark-after-guard-read-1366x768-ru.png` | 1366×768 | Public Versus Against CPU `game.html` (Street) game camera | Named `angelika` CPU answers Boxer's sustained close held guard with Mark |
| `free-practice-human-mark-handback-1366x768-ru.png` | 1366×768 | Free Practice `practice.html` human Angelika, idle Boxer dummy | Human chord catches and releases once for `-12` (minimum HP tracked before auto-restore) |
| `free-practice-cpu-mark-catch-1366x768-ru.png` | 1366×768 | Free Practice `practice.html` active CPU dummy Angelika | Active CPU dummy starts Mark from Boxer's held guard |
| `story-service-warmup-mark-invite-cue-1366x768-ru.png` | 1366×768 | Real Story `service` at `dressing-room` `game.html`, Warmup, game camera | Production `angelika` CPU starts Mark after legal guard read: same `mark-invite` cue on Warmup |
| `story-service-warmup-mark-catch-link-1366x768-ru.png` | 1366×768 | Real Story `service` at `dressing-room`, Warmup, game camera | Legal CPU Mark link in the real Story arena on Warmup |
| `story-service-street-mark-invite-cue-1366x768-ru.png` | 1366×768 | Real Story `service` at `dressing-room` `game.html`, Street, game camera | Same `mark-invite` cue on Street as on Warmup |
| `story-service-street-mark-catch-link-1366x768-ru.png` | 1366×768 | Real Story `service` at `dressing-room`, Street, game camera | Legal CPU Mark link in the real Story arena on Street |

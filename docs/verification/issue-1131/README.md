# Bandit eight-move finale verification and tuning (#1131)

## Scope and revision traceability

- Issue: [#1131](https://github.com/gorecode/mu-boxer-2/issues/1131) (`Verify the eight-move Bandit finale and its difficulty profiles`). Parent kit design: [#1119](https://github.com/gorecode/mu-boxer-2/issues/1119).
- Pinned move presentation / art handoff: `handoff/fighters/bandit/specials-v1` at `8e40da6592e39c32f3042b4ac9146d1f765c2b79` and `mechanics.md`. Approved art was **not** redrawn or edited.
- Base `main` revision: `8bbe847a66a1aea8c087bdcd22b08a7770d0277c`.
- Implementation commit (all `src/` and `tests/` behavior): `6609d1145c600891456a63fd0e69d3c321d87757`. Evidence/README commit sits directly on top with `docs/verification/issue-1131/**` only, so the `src/` and `tests/` trees of the implementation commit and the PR head are byte-identical.
- Final PR head SHA (`headRefOid` pushed to `feature/agent-issue-1131`) is recorded in the PR body; CI results on that exact SHA are tracked by GitHub PR checks, and `swarm_worker.py` merges only the matched green SHA and hands publication to `swarm-watch` with the exact merge SHA.
- Browser Story profiles: shipped `bandit` stage (`scene: bandit`, `mfc-manager-office`, `next: epilogue`) and named `bandit` policy in every case. All browser interactions used real keyboard events and public `data-*`/HUD DOM attributes; no HP/position/timing cheats on the browser host.

## What was tuned and why

Baseline sustained seeded runs on `8bbe847a` exposed three concrete policy defects against the #1131 goal and requirements:

1. **Repeated jumping paralyzed Bandit.** At mid/far gaps `waveStandoffHold` and `tileHold` kept returning true and planting Bandit while `waveStandoff` / `tileStandoff` reset to `0` on `p.y > 0`, and the `!targetReady` branch also planted on every airborne frame. In a 45 s repeated-jump run Bandit spent **45.00 s** of continuous stillness with **0** attacks and **0** foot movement on both profiles.
2. **No shared budget across the four special roles.** Only Tumble and Running Headbutt shared `approachUses`/`approachPause`. Projectiles (`Ground Wave`, `Floor slab`), transfer (`Tumble`, `Side Throw`), approach (`Headlong`) and landing (`Sky Belly`) had separate corridors and no cross-category pressure/reuse cap, and `tumbleReady` could bypass `memory.attackPause`.
3. **Narrow retreat band starved Running Headbutt.** Policy band `[465, 505]` was rarely held long enough during organic retreat (`mechanics.md` calls for an approach punish on observed retreat; the human connecting interval measures `[~442, ~534]`).

Shipped tuning (all inside `bandit-brain.ts` policy logic and replayable policy memory; `combat-data.json` and `fighters.ts` grants unchanged, so `rules` catalog digest and rules version `168` stay untouched):

- **Shared four-role pressure/reuse budget** (`BANDIT_BUDGET_SPECIALS` = `banditHeadlong` (approach), `banditGroundWave` + `banditFloorTile` (projectile), `banditTumble` + `banditSideThrow` (transfer), `banditSkyBelly` (landing)): `specialUses` counts starts; at `specialBudget` (Warmup `2`, Street `3`) resolution charges `specialResponse = specialYield` (Warmup `2.6 s`, Street `1.6 s`). While `specialResponse > 0` Bandit plants unguarded (`*Response` plant guard) and all six specials’ `*Hold` and `*Ready` checks refuse. When `specialResponse` finishes `specialUses` resets to `0`. Tumble/Headlong’s separate `approachUses`/`approachPause` budget and every move’s own cooldown/response timers are preserved; Belly Shove and Red `9` can do not spend this budget.
- **Response-window discipline:** `tumbleReady` now requires `memory.attackPause <= 0`, so Tumble never skips a declared neutral/burst/reuse pause. Belly Shove stays the intentional close-pressure reset and always pays its post-shove `shoveResponse` window.
- **Airborne and repeat-jump adaptation:** while the target is airborne (after live incoming-strike guard and open post-special response windows) Bandit walks on foot toward the target’s landing line until `AIRBORNE_GATHER_GAP = 175` px and turns via shared facing update instead of rooting in place. Observed airborne takeoffs are counted once per episode in `jumpReads` with a decaying `jumpWindow` (`jumpAirborne` edge flag prevents double counting across snapshots); at `jumpReads >= jumpAnswerAfter` (Street `2` jumps inside `3.0 s`, Warmup `4` inside `2.4 s`) the landing draws an in-reach normal from `banditHeavyDrop` / `banditNearStraight` / `banditShoeNudge` via the normal `start()`/`requestMelee` gate and normal burst accounting.
- **Headlong band:** widened to `[454, 522]` — still strictly inside the measured human connecting interval (`nearEdge` `438–448` < `454 - 4`; `farEdge` `530–544` > `522 + 4`).
- **State/codec/diagnostics:** five new per-seat `BanditPolicyMemory` fields (`specialUses`, `specialResponse`, `jumpReads`, `jumpWindow`, `jumpAirborne`) added to `types.ts`, `state.ts` and `snapshot.ts` with backward-compatible parser defaults (`0` / `false`) when absent (old moments on the same rules identity load cleanly). Story `app.ts` and Versus `versus-fight.ts` expose additive `data-*` diagnostics `player/workerBanditSpecialResponse` and `player/workerBanditSpecialUses`.

## Design targets vs shipped profile and actual severity (recorded separately)

### Design targets (from #1119, `mechanics.md` and per-move issues #1123–#1130)

| Move | Human chord (facing-relative) | Design role | Design defensive / response intent |
| --- | --- | --- | --- |
| Belly shove (#1123) | `Back → Forward + Light` | Close-range space reset | Interruptible close startup, punishable miss; step-out + punish or guard; scarce on Warmup. |
| Close grab and side throw (#1124) | `Forward → Back + Light` | Answer to stationary close guard (command throw) | Beats held stand/low guard on catch; back step, airborne or early interrupt defeats it; miss recovery = human. |
| Running headbutt (#1125) | `Forward → Forward + Heavy` | Mid-range approach / retreat punish | Meaningful load startup; guard or early interrupt stops momentum and opens punish; walk when route unfit. |
| Two-fist floor shockwave (#1126) | `Back → Forward + Heavy` | Separately timed low floor control | Low floor hazard: jump and low block are answers; standing guard fails; avoid repeating into repeated answers. |
| Offscreen belly drop / Sky Belly (#1127) | `Forward → Back + Rear Kick` | Slow overhead area commitment / movement check | Locked floor marker; full marker-to-land window on both profiles; movement beyond marker main answer, standing guard blocks overhead; Street reads stationary patterns. |
| Rolling knockdown and side transfer (#1128) | `Forward → Forward + Lead Kick` | Rolling transfer approach with position-swap reward | Block stops roll in front with recovery; shared Tumble/Headlong repeat-pressure budget; clean hit transfers into ordinary knockdown or same-side near wall. |
| Floor slab projectile (#1129) | `Back → Forward + Rear Kick` | Slow mid projectile from long separation | Bend/lift tell, hand-open release; advance or guard beats it, close interrupt beats lift; one live slab; never loop with wave. |
| Red '9' can and small recovery (#1130) | `Forward → Back + Heavy` | Interruptible one-charge healing gamble | Proposed heal 8% max HP capped at max HP only at completion frame; 1 charge/round; below roughly half HP with real separation for player to close and interrupt; no defensive coverage. |

### Shipped profile and actual severity (measured in code)

- Shipped HP: Boxer `200` / Bandit `90` (unchanged catalog vitals). Shipped `damageScale` by difficulty (AI seats only; human seats `1`): Warmup `0.65`, Street `1.0`. Human chord damage on clean hit is catalog damage × `1` (scale belongs to AI controller only).
- Shipped melee special base damage: Belly shove `12` (clean AI hit on Warmup `ceil(12*0.65) = 8`, Street `12`), Side throw `16` (release once; AI Warmup `ceil(16*0.65) = 11`, Street `16`), Running headbutt `16`, Sky Belly `14`, Tumble `14`, Ground Wave `14` (`projectile.banditWave.damage`), Floor slab `14` (`projectile.banditTile.damage`). Actual player clean-hit damage to Bandit in browser tests (Boxer light strike) measured per row below (`9` HP typical low/jab value; model/boxer catalog applies).
- Shipped can tuning: `healShare = 0.08` (8% target), `heal = max(1, round(90 * 0.08)) = 7` HP per completed can (actual shipped whole-HP heal is **7 HP**, i.e. `7.78%` of 90 — recorded separately from the 8% design proposal); capped at `maxHp`; one charge per round spent at reveal; `completion = 0.58 s` (start of `can-heal` active cel); CPU `cpuHpShare = 0.5` (policy starts only strictly below half HP, `<= 44` of `90`); unbroken unfrozen cast required (`advanceBanditNineCan` runs after gathered contacts, so a hit on or before the completion step prevents heal).
- Shipped shared-budget / repeat-jump parameters (`PACING` in `bandit-brain.ts`): `specialBudget` `2` (Warmup) / `3` (Street), `specialYield` `2.6 s` / `1.6 s`; `jumpAnswerAfter` `4` / `2` jumps, `jumpWindowSeconds` `2.4 s` / `3.0 s`; Headlong policy start band `[454, 522]` px; Sky Belly marker-to-touchdown window measured identically at `~0.97 s` on both profiles.

### Shipped pacing profile (`banditPacing`, seconds are combat seconds)

| Parameter | Warmup (shipped) | Street (shipped) | Design role |
| --- | ---: | ---: | --- |
| `neutralGap` | 0.5 | 0.28 | Neutral response gap after ordinary normal |
| `burstMax` | 2 | 3 | Max normal starts before burst yield |
| `burstYield` | 0.8 | 0.45 | Response yield after full burst / repeated guard |
| `heavyYield` | 1.5 | 1 | Heavy normal reuse pause / response window |
| `sweepYield` | 2.6 | 1.8 | Low sweep knockdown response / reuse window |
| `specialBudget` | 2 | 3 | #1131 shared four-role special budget before shared yield |
| `specialYield` | 2.6 | 1.6 | #1131 shared four-role planted unguarded special yield |
| `jumpAnswerAfter` | 4 | 2 | #1131 observed jumps before landing normal answer |
| `jumpWindowSeconds` | 2.4 | 3 | #1131 jump-repeat observation window |
| `shoveCooldown` | 4.5 | 2.4 | Belly Shove reuse pause |
| `shoveCrowdSeconds` | 0.85 | 0.4 | Belly Shove crowd read |
| `shoveBlockYield` | 1.1 | 0.75 | Belly Shove block response |
| `shoveWhiffYield` | 1.2 | 0.85 | Belly Shove whiff response |
| `throwCooldown` | 5 | 2.8 | Side Throw reuse pause |
| `throwObserveSeconds` | 0.9 | 0.4 | Side Throw guard/pause read |
| `throwChance` | 0.35 | 0.8 | Side Throw draw chance |
| `throwBlockYield` | 2.4 | 2 | Side Throw guarded outcome window |
| `throwWhiffYield` | 1.35 | 0.95 | Side Throw whiff window |
| `headlongCooldown` | 5 | 2.8 | Headlong reuse pause |
| `headlongRetreatSeconds` | 0.34 | 0.22 | Headlong retreat read |
| `headlongBlockYield` | 1.2 | 0.85 | Headlong block window |
| `headlongWhiffYield` | 1.3 | 0.95 | Headlong whiff window |
| `waveCooldown` | 5.5 | 3 | Ground Wave reuse pause |
| `waveStandoffSeconds` | 1.4 | 0.8 | Ground Wave standoff read |
| `waveChance` | 0.6 | 0.85 | Ground Wave draw chance |
| `waveBlockYield` | 2.5 | 2.05 | Ground Wave low-block window |
| `waveWhiffYield` | 1.15 | 0.85 | Ground Wave miss window |
| `skyCooldown` | 7 | 3.4 | Sky Belly reuse pause |
| `skyLullSeconds` | 1.5 | 0.85 | Sky Belly lull read |
| `skyStillSeconds` | 2 | 0.4 | Sky Belly stationary pattern read |
| `skyChance` | 0.35 | 0.85 | Sky Belly draw chance |
| `skyBlockYield` | 2.6 | 2.05 | Sky Belly block window |
| `skyWhiffYield` | 1.4 | 1.05 | Sky Belly miss window |
| `tumbleCooldown` | 4.8 | 2.6 | Tumble reuse pause |
| `tumbleValueSeconds` | 0.65 | 0.35 | Tumble swap-value read |
| `tumbleChance` | 0.45 | 0.85 | Tumble draw chance |
| `tumbleBlockYield` | 1.8 | 1.3 | Tumble block window |
| `tumbleWhiffYield` | 1.2 | 0.9 | Tumble whiff window |
| `approachBudget` | 4 | 4 | Shared Tumble/Headlong approach burst budget |
| `approachYield` | 5 | 2.8 | Shared Tumble/Headlong spent-budget pause |
| `tileCooldown` | 6 | 3.2 | Floor slab policy reuse pause |
| `tileStandoffSeconds` | 1.4 | 0.85 | Floor slab separation read |
| `tileChance` | 0.45 | 0.8 | Floor slab draw chance |
| `tileBlockYield` | 2.9 | 2.5 | Floor slab block window |
| `tileWhiffYield` | 1.3 | 1.1 | Floor slab miss window |
| `canStandoffSeconds` | 1.2 | 0.6 | Red '9' can separation read |
| `canChance` | 0.4 | 0.85 | Red '9' can draw chance |
| `canYield` | 1.4 | 0.85 | Red '9' can post-heal window |
| `canInterruptYield` | 2 | 1.3 | Red '9' can post-interrupt window |

## Sustained fixed-step model evidence (deterministic, no action injection)

All model sessions run a real `FightSession` `start()` and countdown into `fighting` with production round seeds. Per-family witnesses are independently runnable (`node --test --test-name-pattern="<Family>" tests/bandit-finale.test.ts`). After special start, zero position/HP/timer writes occur during defense and retaliation; human input is only held directions / guard / dodge / `press` events.

### Per-family model witness summary (2 CPU seats × 2 facings = 4 cells per profile, 8 cells per family, all passing)

| Family | Profile | Mean condition-to-start (s) | Min armed response window (s) | Declared window floor (s) | Mean idle interval after action end (s) | Marker-to-land window (s) | Result |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| Belly shove (#1123) | warmup | 2.121 | 1.100 | 1.100 | 1.167 | — | 4/4 cells pass |
| Belly shove (#1123) | street | 2.596 | 0.750 | 0.750 | 0.817 | — | 4/4 cells pass |
| Close grab and side throw (#1124) | warmup | 7.483 | 1.350 | 1.350 | 6.042 | — | 4/4 cells pass |
| Close grab and side throw (#1124) | street | 1.988 | 0.950 | 0.950 | 1.342 | — | 4/4 cells pass |
| Running headbutt (#1125) | warmup | 0.342 | 1.200 | 1.200 | 1.267 | — | 4/4 cells pass |
| Running headbutt (#1125) | street | 0.225 | 0.850 | 0.850 | 0.917 | — | 4/4 cells pass |
| Two-fist floor shockwave (#1126) | warmup | 1.400 | 2.500 | 2.500 | 4.975 | — | 4/4 cells pass |
| Two-fist floor shockwave (#1126) | street | 0.800 | 2.050 | 2.050 | 2.108 | — | 4/4 cells pass |
| Offscreen belly drop / Sky Belly (#1127) | warmup | 4.200 | 1.400 | 1.400 | 1.467 | 0.975 | 4/4 cells pass |
| Offscreen belly drop / Sky Belly (#1127) | street | 0.392 | 1.050 | 1.050 | 1.117 | 0.975 | 4/4 cells pass |
| Rolling knockdown and side transfer (#1128) | warmup | 3.042 | 1.800 | 1.800 | 1.867 | — | 4/4 cells pass |
| Rolling knockdown and side transfer (#1128) | street | 0.342 | 1.300 | 1.300 | 1.367 | — | 4/4 cells pass |
| Floor slab projectile (#1129) | warmup | 3.800 | 2.900 | 2.900 | 4.958 | — | 4/4 cells pass |
| Floor slab projectile (#1129) | street | 0.850 | 2.500 | 2.500 | 2.608 | — | 4/4 cells pass |
| Red '9' can and small recovery (#1130) | warmup | 4.200 | 2.000 | 2.000 | 5.967 | — | 4/4 cells pass |
| Red '9' can and small recovery (#1130) | street | 0.592 | 1.300 | 1.300 | 1.442 | — | 4/4 cells pass |

Note: `Mean idle interval after action end` runs until Bandit’s next action start with the test player pressing a real retaliation strike (player-inflicted hitstun is included in the measured idle count); `actionDuringResponse` and `guardedIdleSteps` inside `*Response` are `0` in every cell, and `punishBeforeNextStart` holds in every cell.

Additional model suites in `scene-lab/tests/bandit-finale.test.ts` (`21` tests total, ~7 s wall):

- Route, grants, policy paths and route audit: `bandit` Story encounter at `mfc-manager-office` with `next: epilogue` and original `scene: bandit`; all `9` normals + `8` specials granted and declared in `BANDIT_POLICY_PATHS`; `policyRouteAudit` empty.
- Core nine normals and shared selector/controller paths: human real chords for all 8 specials on both seats and facings via `stepRound` (plus human Free Practice chords and neutral Light `banditNearStraight` hand alternation), CPU Bandit on both `p1` and `p2` seats (via `FightSession` `stepRound` for `p1` AI and `PvPRound.stepCpuRound` for `p2` AI) and active Free Practice CPU dummy.
- Sustained carried scenarios: positions, health and cooldowns carried continuously across multiple exchanges (max per-step non-transfer root travel `< 80 px` — zero teleport resets; cooldown decay steps observed continuously); legal openers vary across 8 seeds.
- Conditioned sustained runs under repeated retreat (Headlong starts, foot movement continues), held low guard (`0` Ground Wave into held low guard; throws/Sky Belly answer), held high guard (low normals answer) and repeated jump (foot gathering while airborne, max continuous still `< 2.6 s` vs `45.0 s` before, landing normal hits).
- Play-side adaptation vs unadapted fixed-rhythm pressure: adaptive player takes strictly less damage on every seed/profile/seat and `< 55%` of unadapted aggregate damage, with more guard blocks (6-seed aggregate recorded in `model/policy-before-after.json`).
- Continued movement/attacks when specials unavailable (all special cooldown pauses staged high, and specials stripped via legal registry descriptor): zero ungranted special starts, normal starts and foot movement continue.
- Response intervals after guard, whiff, landing and corner transfer: measured `skyResponse` after standing-guard landing block; whiff defense windows for Sky walk-out and Throw back-step; corner Side Throw non-swap landing plans at `[380, 1]` and `[1220, -1]` land inside `[350, 1250]` on planned `landingX` with one `-16` release hit, zero attacks into down/getup/transfer, immediate voluntary player action on wake-up and positive next-start interval.
- Finite-combo sequence budget & protected hand-back: terminal contact at `SEQUENCE_CONTACTS` from real special contacts (Headlong, Floor slab, Belly shove) arms `handback`; hitstop never clears it and deals `0` HP; release happens only at the end of one full unfrozen free control step (contacts run before `settleSequences`); live projectile contacts during hand-back emit `suppressed` for `0` HP; Side Throw catch never attaches during hand-back. Sustained 40 s repeated pressure runs show `0` attacks started into down/getup/invulnerable/transfer protection and `0` clean hits during hand-back.
- Retry reset and real replay / save restore: production retry session construction clears HP, charge (`1`), live holds, transfer, waves, slabs, sequence and all policy timers. Save/restore round-trip through `serializeTrainingSnapshot` / `parseTrainingSnapshot` / `restoreTrainingSnapshot` at **six live phased points** (Sky Belly locked-marker hold and visible descent, Side Throw attached hold pre-release, Tumble pending side-transfer transport, Red `9` can pending pre-completion heal, Floor slab live flight) continues **identically for 480 frames** (`stateSignature` and full `bandit` policy memory `deepEqual`), and legacy JSON without the five new keys parses to defaults. `FightReplayRecorder` + `checkFightReplay` replays with **zero mismatches** for human eight-chord rounds and Story CPU special rounds on both profiles.

## Real browser Story and host evidence (Playwright, real keyboard, `1366×768`, `ru`, game camera on)

Browser spec files are split so each family and host path is independently testable and CI shardable:

- `tests/bandit-finale-story.spec.ts` — full Story lifecycle on Warmup and Street.
- `tests/bandit-finale-family-1.spec.ts` / `tests/bandit-finale-family-2.spec.ts` — 8 families × 2 profiles (`16` independent Story family tests).
- `tests/bandit-finale-versus.spec.ts`, `tests/bandit-finale-practice.spec.ts`, `tests/bandit-finale-restore.spec.ts` — human Versus P1/P2 eight-chord + can heal + neutral Light tests, Versus Against CPU selector path, Free Practice selector paths, stand retry reset mid-phased action, and training save/load restore mid-phased Sky Belly and Side Throw.

### Measured Story family results on the real production Story host

| Family | Profile | Attempts | Start gap | Cue cel phase / windup (ms) | Marker window (ms) | Clean HP lost before punish | Punish delay after Bandit action end (ms) | Damage dealt to Bandit (HP) | Extra ledger check |
| --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | --- |
| Belly shove (#1123) | warmup | 1 | 159 | `windup` / 160 | — | 0 | 92 | 9 | — |
| Belly shove (#1123) | street | 1 | 163 | `windup` / 160 | — | 0 | 92 | 9 | — |
| Close grab and side throw (#1124) | warmup | 1 | 173 | `windup` / 210 | — | 0 | 525 | 9 | back-step not caught; no release damage |
| Close grab and side throw (#1124) | street | 1 | 174 | `windup` / 210 | — | 0 | 525 | 9 | back-step not caught; no release damage |
| Running headbutt (#1125) | warmup | 1 | 506 | `windup` / 390 | — | 0 | 92 | 9 | — |
| Running headbutt (#1125) | street | 1 | 502 | `windup` / 390 | — | 0 | 92 | 9 | — |
| Two-fist floor shockwave (#1126) | warmup | 1 | 616 | `windup` / 260 | — | 0 | 1000 | 9 | — |
| Two-fist floor shockwave (#1126) | street | 1 | 616 | `windup` / 260 | — | 0 | 1000 | 9 | — |
| Offscreen belly drop / Sky Belly (#1127) | warmup | 1 | 318 | `windup` / 1420 | 967 | 0 | 92 | 9 | — |
| Offscreen belly drop / Sky Belly (#1127) | street | 1 | 316 | `windup` / 1420 | 967 | 0 | 92 | 9 | — |
| Rolling knockdown and side transfer (#1128) | warmup | 1 | 349 | `windup` / 360 | — | 0 | 92 | 9 | — |
| Rolling knockdown and side transfer (#1128) | street | 1 | 346 | `windup` / 360 | — | 0 | 92 | 9 | — |
| Floor slab projectile (#1129) | warmup | 1 | 880 | `windup` / 400 | — | 0 | 1692 | 9 | — |
| Floor slab projectile (#1129) | street | 1 | 880 | `windup` / 400 | — | 0 | 1692 | 9 | — |
| Red '9' can and small recovery (#1130) | warmup | 1 | 430 | `windup` / 580 | — | 0 | 400 | 19 | heal prevented=True, charge after=0 |
| Red '9' can and small recovery (#1130) | street | 1 | 427 | `windup` / 580 | — | 0 | 400 | 19 | heal prevented=True, charge after=0 |

Sky Belly `cueWindupMs` column reports the full clip windup-phase sum (`1420 ms` including offscreen preload/descent staging cels); the combat-relevant readable marker window is measured separately in `Marker window (ms)` (`~967 ms` marker-to-land on the browser host, matching the pinned `~0.975 s` model window).

### Lifecycle, shared selectors/controllers and mid-phased restore results

- **Story Warmup & Street full route:** saved `bandit` chapter -> menu `#continue` -> original opening cutscene (`#game-scene` `data-scene="bandit"`, `data-load="ready"`; Warmup played through full natural cutscene duration without skip, Street used real Space-hold skip) -> fight at `mfc-manager-office`, `data-opponent-character="bandit"`, `data-difficulty` matching profile, `data-camera="on"`, `90 / 90` and `200 / 200` HUD HP, can charge `1`. Real keyboard play landed defense/answers reducing Bandit HP below `90`. Idle Boxer then suffered real defeat (`data-result="loss"`, `data-phase="loss"`, `#result-card` and `#restart` visible, `#fight-continue` hidden). Clicking `#restart` relaunched same chapter on `token + 1` with `200/200` and `90/90`, fresh can charge `1`, cleared throw/transfer/sky-marker state. Real-keyboard `winBanditFight` route won by ordinary victory (`data-phase="win"`, `data-result="win"`), `#fight-continue` entered `epilogue` cutscene (`data-scene="epilogue"`, `data-load="ready"`), epilogue played to `completed`.

- **Human Versus (`game.html` two-human picker, real clicks):** P1 human Bandit vs P2 human Boxer and P2 human Bandit vs P1 human Boxer each started **all eight** specials on real seat-relative keyboard chords (`Key*` for P1, `Arrow*`/`Digit*` for P2) — `16/16` human special chord witnesses plus can charge spent `1 -> 0` and real heal after Bandit lowered below half HP, and neutral `J`/`Digit1` still started `banditNearStraight` after specials.
- **Versus CPU & Free Practice:** public `Versus -> Against CPU` selector path staged `boxer-bandit` with `data-p2-controller="ai"` and named policy attacks. Free Practice (`practice.html`) real pause/setup selector buttons staged `player=bandit, dummy=boxer, mode=idle` (human Belly shove and neutral Light chord routes) and `player=boxer, dummy=bandit, mode=cpu` (`data-free-dummy-mode="cpu"` — active CPU dummy runs the named `bandit` policy). Shipped browser hosts bind human to `p1` and AI to `p2`; named policy `p1` CPU behavior is covered by the fixed-step model tests across all families and sustained runs.
- **Retry reset midway through live phased actions:** on `fight.html` non-training stand `#pause-restart` during (a) airborne Sky Belly with locked floor marker, (b) attached Side Throw hold `player>worker`, and (c) live emitted Ground Wave hazard (`bandit-waves >= 1`) restored clean fighting state (`player-action`/`side-throw`/`transfer`/`sky-landing` cleared, `y = 0`, victim HP `200`, live wave count `0`).
- **Real training save/load midway through live phased actions (browser UI):** `#training-save` / `#training-load` / `#training-freeze` at (a) airborne Sky Belly locked-marker hold restored exact `player-y` and `player-sky-landing`, stayed frozen on load, and after release completed one `-14` landing; (b) attached Side Throw hold pre-release restored exact `side-throw`, `released=false`, `worker-x` and `worker-y`, and after release dealt exactly one `-16` release hit.

## Automated check results and LFS hygiene

- `cd scene-lab && npm run check` (typecheck `tsc --noEmit` + `fighter-handoffs.ts`, `eslint .`, full `node --test tests/*.test.ts`, `vite build`): **3271 unit tests pass** (includes all pre-existing Bandit per-move suites unchanged and 21 new `bandit-finale.test.ts` tests).
- Targeted existing Playwright regression on tuned policy: `bandit-release.spec.ts` (4/4 desktop tests) and `mvp-story-verification.spec.ts` (Warmup & Street full 7-fighter Story campaigns, 2/2 desktop tests) all passed.
- New finale browser suite: **24/24 desktop tests pass** on private ports (`PREVIEW_PORT`/`DEV_PORT` unique to this checkout, harness-owned servers). `browser-timings.json` received measured durations for all 24 new desktop entries (`plan --all --shards 6 --workers 2` verified: 6 shards balanced well inside the 35-minute CI timeout).
- Every story/family/restore screenshot in this directory was inspected by the author agent. Evidence layout: `before/` (base revision full viewports with `before-metadata.json`), `after/` (matched full viewports captured on the implementation commit build with `after-metadata.json`), `story/` (16 per-family JSON records + curated cue/marker/retaliation JPEGs), `paths/` (lifecycle, Versus, Practice, retry and save/restore records + JPEGs), `model/` (shipped pacing dump and before/after simulation tables).
- Git LFS stores and `/var/lib/lfs` were never modified, pruned or deleted. Sparse checkout scope was expanded only for `scene-lab/public/audio` (two non-LFS WAV blobs via `git sparse-checkout add` with smudge disabled) and scoped Bandit LFS source PNGs via `worker_checkout.py hydrate` from read-only stores. No committed file is an LFS pointer change.

## Public URLs and expected results (for publication verification)

Published base URL: `https://gorecode.github.io/mu-boxer-2/` (after `main` deployment includes the PR merge SHA):

1. `https://gorecode.github.io/mu-boxer-2/game.html` — Story `bandit` finale (Continue at saved Bandit chapter, or settings difficulty `Разминка`/`Улица` with `mu-boxer.campaign` stage `bandit`): original `bandit` opening cutscene leads to manager-office fight against `Бандит` (`90 / 90` HP, can badge `БАНКА 9` charge `1`), named CPU uses all eight special families plus grounded normals with longer windows on Warmup and brisker/more frequent specials on Street; Low guard blocks Ground Wave (`0` HP), standing guard blocks Headlong/Tumble/Sky Belly (`0` HP), walking off Sky marker avoids landing, back-step/jump/interrupt defeats Side Throw or Red `9` can; defeat shows Retry (`ЕЩЁ РАЗ`) which restores `90 / 90`, `200 / 200` and fresh can charge; winning shows `ПРОДОЛЖИТЬ →` into `epilogue` cutscene and campaign completion.
2. `https://gorecode.github.io/mu-boxer-2/game.html` — Versus (select `Бандит` on P1 or P2 in two-player, or CPU Bandit in Against CPU): human Bandit starts Belly Shove (`Back → Forward + Light`), Side Throw (`Forward → Back + Light`), Running Headbutt (`Forward → Forward + Heavy`), Ground Wave (`Back → Forward + Heavy`), Sky Belly (`Forward → Back + Rear Kick`), Tumble (`Forward → Forward + Lead Kick`), Floor slab (`Back → Forward + Rear Kick`) and Red `9` can (`Forward → Back + Heavy` below full HP, once per round); neutral `Light` still throws ordinary straights; CPU Bandit policy starts specials and response windows.
3. `https://gorecode.github.io/mu-boxer-2/practice.html` — Free Practice: select player `Бандит` or dummy `Бандит` with behavior `CPU` in pause Free Practice setup; human chords work on player Bandit and CPU dummy runs named policy.
4. `https://gorecode.github.io/mu-boxer-2/fight.html` — standalone stand: select P1 `Бандит` vs `Боксёр`, start fight; all eight human chords, Sky Belly marker flight, pause retry (`#pause-restart`) cleanup mid-flight and training moment save/load round-trip work as verified above.
5. `https://gorecode.github.io/mu-boxer-2/animations.html?char=bandit&id=banditSkyBelly&out=whiff&side=1` (and sibling special ids `banditBellyShove`, `banditSideThrow`, `banditHeadlong`, `banditGroundWave`, `banditTumble`, `banditFloorTile`, `banditNineCan`) — Animation Viewer still lists and stages all eight specials with their approved art unchanged.


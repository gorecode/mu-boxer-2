# MVP Story campaign verification (#1117)

Verified one build of the merged `main` (`2f582cc8`, Bandit release #1121)
with all seven promoted Story opponents (Worker, Officer, Animator, Slider,
Angelika, Grandma, Bandit) on Warmup and Street, using the production
`game.html` route, the real menu/cutscene/fight flow and real keyboard inputs. No gameplay, balance, catalog, policy or art changed in this pass:
`scene-lab/tests/mvp-story-verification.spec.ts` and its helper reproduce the
campaign and write `story-warmup.json` / `story-street.json`.

## Reproduction

```sh
cd scene-lab
npm run check
PREVIEW_PORT=4317 DEV_PORT=4318 MU_BOXER_PAGE_ORIGIN=http://127.0.0.1:4317 \
  npx playwright test tests/mvp-story-verification.spec.ts --project=desktop
```

The test starts from a fresh menu (no `Continue`), creates a new run, skips
the intro/prologue/worker cutscenes with the real hold gesture, plays every
chapter in authored order (`route.ts`), and after each win advances through
the cutscene, checks the saved checkpoint, reloads the page and resumes from
the menu `Continue` before the next fight. Street lets the first attack of
the mistake witnesses below land, then defends and answers the repeat.

That command is the normal verification run: each test writes its
`story-*.json` record and screenshots into its own Playwright output
directory under `scene-lab/test-results/` and leaves this checked-in folder
untouched. Refreshing the committed evidence is a separate explicit
operation — set `MVP_STORY_VERIFICATION_DIR=../docs/verification/issue-1117`
on the same command and commit only the intended run's files.

A rerun replays the same route and checks; exact millisecond offsets and the
chosen legal opener can vary slightly with load, while the committed run's
values are quoted below and stored in `story-*.json`.

## Warmup record (1366×768, ru)

| Chapter / actual fighter | Characteristic threat | Visible cue and readable window | Successful defense / evasion | Player answer window |
|---|---|---|---|---|
| `worker` — Рабочий | Two-turn spin | `worker-action=spin`, windup cel at 1.458 s, 0.650 s windup; cue visible 1234 ms to impact at gap 740 | `KeyL` standing guard; guard impact at 2.692 s, guard 100→73, HP 200→200 | `KeyJ` jab at 3.000 s inside spin recovery (action time 1.558 s > 1.550 s active end); landed 3.092 s, Worker 240→231 |
| `precinct` — Участковый | Shot + shepherd dog sequence | `shot` windup at 3.542 s, flight 3.992 s, contact 4.158 s (cue visible 617 ms); dog call @0.017 s, run @0.792 s, snap @2.792 s | `KeyL` standing guard: shot blocked (guard 100→65, HP 200); dog snap guarded at 2.792 s (HP 200) | `KeyJ` jab at 4.900 s after both defended events; landed 4.992 s, Officer 240→231 |
| `animator` — Аниматор | Claw Pounce pressure and follow-up bite | `animatorClawPounce` at 0.017 s (0.150 s windup, 0.708 s active); block contact 0.675 s (cue visible 658 ms); second action `animatorStandingBite` at 1.675 s | `KeyL` standing guard absorbed Pounce (guard 100→67, HP 200); repeated pressure guarded | `KeyJ` jab at 1.225 s in Pounce recovery; landed 1.350 s, Animator 240→230 |
| `slider` — Неформал | Underfoot slide | `sliderKneeSlide` windup at 4.358 s, 0.150 s windup; cue visible 125 ms to contact 4.483 s | `KeyS+KeyL` low guard; impact at 4.483 s, guard 100→67, HP 200 | `KeyS+KeyJ` low strike at 4.733 s inside recovery (542 ms left); landed 4.917 s, Slider 90→79 |
| `service` — Анжелика | Near palm (grounded strike) | `angelikaNearPalm` at 0.867 s, 0.060 s windup; cue visible 67 ms to contact 0.933 s | `KeyS+KeyL` low guard; impact at 0.933 s, guard 100→78, HP 200 | `KeyS+KeyJ` low strike at 1.000 s inside recovery (248 ms left); landed 1.233 s, Angelika 90→79 |
| `queue` — Бабка | Ticket No. 111 | `grandmaTicket` windup starts 0.017 s, ticket flight observed; block contact 1.017 s (cue visible 1000 ms) | `KeyL` standing guard; impact at 1.017 s, guard 100→81, HP 200 | `KeyM` rear kick at 3.083 s during her recovery, landed 3.175 s, Grandma 90→69 |
| `bandit` — Бандит | Heavy Drop office normal | `banditHeavyDrop` at 0.792 s, 0.140 s windup; cue visible 133 ms to contact 0.925 s | `KeyS+KeyL` low guard; impact at 0.925 s, guard 100→73, HP 200 | `KeyS+KeyJ` low strike at 1.033 s inside recovery (312 ms left); landed 1.225 s, Bandit 90→79 |

Every Warmup bout finished by KO (`endingReason=ko`, opponent HP 0) with the
real opponent, arena and non-temporary shell; all seven shell checks passed.

## Street record (1366×768, ru)

Street deliberately lets the first hostile reaction of each mistake witness
land, then shows the genuine exit on the repeat.

| Chapter / actual fighter | Characteristic threat | Visible cue and window | Successful defense / evasion | Player answer window | Repeated mistake punished |
|---|---|---|---|---|---|
| `worker` — Рабочий | Spin then close pressure | `spin` at 1.300 s, 0.650 s windup (cue 650 ms); later `shove` at 3.992 s (cue visible 217 ms) | `KeyL` standing guard on `shove`: impact 4.208 s, guard 100→78, HP 186 | `KeyJ` jab at 4.367 s in recovery (action time 0.408 s > 0.400 s); landed 4.458 s, Worker 240→231 | Ignored spin hit at 2.542 s for 14 HP (200→186), recovered at 2.842 s and finished KO |
| `precinct` — Участковый | Shot + shepherd dog sequence | Blocked shot windup 3.492 s, flight 3.683 s, contact 3.767 s (cue 275 ms); dog call @0.017 s, run @0.275 s, snap @1.533 s | `KeyL` standing guard: second shot blocked (guard 65→30, HP 150), dog snap guarded at 1.533 s (HP 150) | `KeyJ` jab at 5.350 s after two defended events; landed 5.442 s, Officer 240→231 | Ignored first shot hit at 0.850 s for 50 HP (200→150), then guarded every repeat |
| `animator` — Аниматор | Claw Pounce pressure then close bite | Pounce at 0.017 s (cue 150 ms windup, contact 0.675 s); `animatorLightLeft` at 1.450 s (cue visible 67 ms to contact 1.517 s) | `KeyL` standing guard on the Light: impact 1.517 s, guard 100→78, HP 180 | `KeyJ` jab at 1.617 s inside recovery (148 ms left); landed 1.725 s, Animator 240→231 | Ignored Pounce hit at 0.675 s for 20 HP (200→180, heavy stun), recovered and defended/answered the repeat |
| `slider` — Неформал | Underfoot slide | First slide windup 3.558 s; second `sliderKneeSlide` windup 6.267 s, 0.150 s windup, cue 150 ms to contact 6.417 s | `KeyS+KeyL` low guard on second slide: impact 6.417 s, guard 100→67, HP 180 | `KeyS+KeyJ` low strike at 6.667 s inside recovery (542 ms left); landed 6.850 s, Slider 90→79 | Ignored first slide hit at 3.683 s: 20 HP (200→180), `down` knockdown and side transfer; exited on the repeat |
| `service` — Анжелика | Grounded strike then crouching shoo | `angelikaToeNudge` at 0.900 s (cue 50 ms to impact 0.950 s), later `angelikaCrouchElbow` at 1.525 s (cue 117 ms to contact 1.642 s) | `KeyS+KeyL` low guard on Elbow: impact 1.642 s, guard 100→73, HP 191 | `KeyS+KeyJ` low strike at 1.750 s inside recovery (278 ms left); landed 1.942 s, Angelika 90→79 | Ignored first toe nudge hit at 0.950 s for 9 HP (200→191), then defended/answered |
| `queue` — Бабка | Ticket No. 111 | `grandmaTicket` windup 0.033 s, flight observed; block contact 1.017 s (cue visible 984 ms) | `KeyL` standing guard: impact 1.017 s, guard 100→81, HP 200 | `KeyM` rear kick at 4.342 s in recovery, landed 4.433 s, Grandma 90→69 | Not a deliberate Street mistake witness; blocking the ticket and answering remains the recorded counterplay |
| `bandit` — Бандит | Office grounded normals (Heavy Drop, low sweep) | Heavy Drop at 0.792 s (cue 133 ms to impact 0.925 s), Low Rising at 2.358 s (cue 108 ms to contact 2.467 s) | `KeyS+KeyL` low guard on Low Rising: impact 2.467 s, guard 100→73, HP 186 | `KeyS+KeyJ` low strike at 2.558 s inside recovery (295 ms left); landed 2.767 s, Bandit 90→79 | Ignored Heavy Drop hit at 0.925 s for 14 HP (200→186), then low-guarded and answered the repeat |

All Street bouts finished by KO (`endingReason=ko`, opponent HP 0), at full
HP/guard costs recorded in `story-street.json`.

### Rechecked exchanges and repeated reactions

- **Officer shot + dog:** Warmup blocked shot (guard 100→65, cue 617 ms) and
  guarded the dog snap (HP 200) before the answer; Street blocked a later
  shot (cue 275 ms, guard 65→30) and the dog snap after its deliberate
  first-shot mistake (50 HP), with a jab answer after both
  `defendedEvents=2`. `shots[]` and `dogs[]` preserve both events.
- **Animator pressure/recovery:** two hostile starts and a guard defense were
  observed in each bout; the answer was initiated inside recovery. On Street
  the first Pounce landed (20 HP punish) and the next pressure action
  (`animatorLightLeft`) was guarded and answered, showing control returns
  after a hostile reaction.
- **Slider slide:** two slides were observed in each bout. Warmup guarded
  both (guard 67 then 38) with the first answered in its 542 ms recovery;
  Street took the first slide's knockdown/side switch (20 HP) and
  low-guarded and answered the second in its 542 ms recovery.
- **Bandit office bout:** the Street run first observed a real idle loss
  (`data-result=loss`, result card, Retry visible, Continue hidden, token 2),
  retried the same `mfc-manager-office`/`bandit` bout with full 200/90 HP on
  token 3, then defended/answered and won by KO. The entity stayed non-temporary
  and the action trace shows the named Bandit kit (`banditHeavyDrop`,
  `banditLowSweep`, `banditNearStraight`/`banditFarStraight`, etc.).
- **No repeatable lockout:** every hostile repeat was followed by a recorded
  guard or avoid and a landed answer; all six bouts with a deliberate Street
  mistake recovered control and completed the bout by KO.

## Saves, reloads, completion and menu

Both campaigns saved the next chapter on every win (`precinct`, `animator`,
`slider`, `service`, `queue`, `bandit`, `epilogue`), reloaded the page before
each of the six non-final next fights, saw `Continue` on the menu, resumed the
same cutscene/fight identity, and wrote the expected checkpoint. `story-*.json`
contains the full `checkpointAdvance` and `reloads` arrays. After the Bandit
win both campaigns entered the epilogue cutscene, let it finish naturally to
`completed`, confirmed the save was cleared, returned to the menu without
`Continue`, and opened/closed Settings successfully (`settingsFocused=true`).
Bandit Street also has the explicit loss/Retry evidence above.

## Evidence files (1366×768, ru, JPEG q82)

- JSON traces: [story-warmup.json](story-warmup.json), [story-street.json](story-street.json)
- Per-chapter defense frames: `{warmup,street}-{worker,precinct,animator,slider,service,queue,bandit}-defense-1366x768-ru.jpg`
  (Officer also has `-precinct-dog-guard-` and `-precinct-shot-blocked-`; Street has `-slider-street-mistake-` showing the knockdown).
- Progression: [street-bandit-loss](street-bandit-loss-1366x768-ru.jpg), [street-bandit-retry](street-bandit-retry-1366x768-ru.jpg),
  [street-bandit-story-epilogue](street-bandit-story-epilogue-1366x768-ru.jpg),
  [warmup-completed](warmup-completed-1366x768-ru.jpg), [street-completed](street-completed-1366x768-ru.jpg),
  [warmup-menu-completed](warmup-menu-completed-1366x768-ru.jpg), [street-menu-completed](street-menu-completed-1366x768-ru.jpg).

## Checks

- `cd scene-lab && npm run check` — typecheck, lint, unit tests (including the
  named policy/counterplay suites) and production build passed.
- `npx playwright test tests/mvp-story-verification.spec.ts --project=desktop`
  — Warmup + Street campaigns passed (see output/JSON above).
- Street punish/repetition semantics for every named policy are also pinned by
  the existing model suites (`tests/bandit-policy.test.ts`,
  `tests/grandma-policy.test.ts`, `tests/angelika-policy.test.ts`,
  `tests/animator-counterplay.test.ts`, `tests/slider-policy-slide.test.ts`,
  `tests/officer-policy-*.test.ts`, `tests/worker-*.test.ts`).

# Issue #792 — Temporary dummy fights for the five Story placeholders

Evidence for replacing the `animator`, `slider`, `service`, `queue` and `bandit`
placeholder screens with real Story fights against the registered passive
`story-dummy`, preserving narrative opponent names and authored arenas.

## Captures

All captures are full-viewport Chrome screenshots from production preview
(Playwright, device scale factor 1), with the fake clock frozen at the captured
state. Before is the placeholder screen on base `main` `5d9ef11`; after is the
production build of this branch's implementation commit `b0a08df` (the later
test/evidence commits change no application code).

| File | Source | Size | Locale | State | Bytes |
| --- | --- | --- | --- | --- | ---: |
| `before/animator-stub-1366x768-ru.png` | main `5d9ef11` | 1366×768 | ru | Stub placeholder card for `animator` (before) | 188588 |
| `after/temporary-animator-1366x768-ru.png` | branch implementation `b0a08df` | 1366×768 | ru | Production Story fight on `shopfront` with `story-dummy` P2, RU temporary-opponent label, full HUD | 969517 |
| `after/temporary-animator-hurt-1366x768-ru.png` | branch implementation `b0a08df` | 1366×768 | ru | Real Boxer jab contact on the mannequin: hurt sprite, `-9` HP and label | 969361 |
| `after/temporary-slider-hurt-1366x768-ru.png` | branch implementation `b0a08df` | 1366×768 | ru | Real contact on the `underpass` encounter (`slider`) with hurt sprite and label | 957780 |
| `after/temporary-label-390x844-ru.png` | branch implementation `b0a08df` | 390×844 | ru | Portrait phone: label readable below arena, Pause and touch controls clear | 210312 |
| `after/temporary-label-844x390-ru.png` | branch implementation `b0a08df` | 844×390 | ru | Short landscape: wrapped label in toolbar beside Pause, arena and controls visible | 353368 |
| `after/temporary-label-844x390-en.png` | branch implementation `b0a08df` | 844×390 | en | English label “Temporary opponent: dummy” on short landscape, paused-state check passed | 351440 |
| `after/temporary-label-320x568-en.png` | branch implementation `b0a08df` | 320×568 | en | Smallest viewport: English label readable without HUD/control overlap | 143051 |
| `after/temporary-timeout-draw-390x844-ru.png` | branch implementation `b0a08df` | 390×844 | ru | No-contact timeout result: draw “ОБА ПРИ СВОЁМ.” with Retry and Menu reachable, no Continue | 72725 |
| `after/temporary-art-error-390x844-ru.png` | branch implementation `b0a08df` | 390×844 | ru | Shopfront plate failure: recovery alert with Retry and Menu, result empty, stage stays `animator` | 33979 |
| `after/temporary-art-retry-390x844-ru.png` | branch implementation `b0a08df` | 390×844 | ru | Retry after the art failure: same stage, arena and opponent identity with fresh token | 210312 |

## Browser and model verification

- `story-temporary-fights.test.ts` covers all five authored narrative names,
  `story-dummy` opponent IDs and arena IDs; real `FightSession` idle-to-timeout
  on every stage ends in `draw` (200/200 vs 90/90, never a free win), real
  ordinary Boxer contacts show the hurt pose and reach the usual KO/win.
- `game-flow.test.ts` covers natural cutscene end and skip, win + Continue,
  loss/draw retry with a fresh token on the same stage/arena/identity, stale
  launch-token rejection, and art-load errors that cannot complete the fight or
  launch the next stage.
- `game-page.spec.ts` full run (production New Game → epilogue, desktop
  1366×768) mounts seven fights in order: Worker, Officer, then five
  `story-dummy` fights on `shopfront`, `underpass`, `dressing-room`, `mfc-queue`
  and `mfc-manager-office`. It checks the Worker and Officer CPU seats, lands
  real keyboard contacts, observes `data-worker-pose=1` hurt frames on every
  dummy fight, wins each round to the win result and continues after Bandit to
  the epilogue. `gamepad-route.spec.ts` repeats the full route with the pad.
- `story-temporary-fights.spec.ts` checks the localized temporary-opponent
  label (RU/EN), label readability and non-overlap with HUD/input at 320×568,
  390×844, 768×1024, 1366×768, 1920×1080, 844×390 and 683×384, keyboard pause /
  resume, small-viewport touch target reachability, the idle no-contact timeout
  draw and same-stage retry reset, and image-load failure Retry and Exit paths.
- No special timeout result was added: the existing health-fraction round rule
  already makes a no-contact timeout a draw (not a win for the lower-HP dummy)
  and keeps the existing Retry / Menu affordances; temporary Story encounters
  therefore share the existing scoped behavior rather than a new mode rule.

## Checks run

- `npm run check` (typecheck, ESLint, all Node tests, production build).
- Playwright desktop specs: `story-temporary-fights.spec.ts`,
  `game-page.spec.ts`, `game-cutscene.spec.ts`, `game-cutscene-hold.spec.ts`,
  `game-cutscene-menu.spec.ts`, `game-campaign-continue.spec.ts`,
  `gamepad-route.spec.ts`, `game-mobile-fight.spec.ts`, `game-shell.spec.ts`,
  `shopfront-arena.spec.ts`, `underpass-arena.spec.ts`, `queue-arena.spec.ts`,
  `dressing-room-arena.spec.ts`, `bandit-arena.spec.ts`, `i18n-page.spec.ts`,
  `story-dummy.spec.ts` (relevant production flow/regression tests).

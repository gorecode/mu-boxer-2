# Issue #152 — practice entry from the main menu and return without a second intro

Before: `origin/main` at `d4414c4` (temporary worktree built from that commit).
After: implementation `1098245`, merged with `origin/main` `1c04546` (#169, sound-lab removal) into `2a0865c`; the frames were captured from that merged build.

All frames are real Chromium captures of the production build (`vite build` + `vite preview`), DPR 1, RU unless the filename says EN, reduced motion, real clock. The viewport is identical in the before and after column.

## States

- **menu** — root game page after skipping the intro (ordinary root still starts at the intro on this branch; the new launch route is #155). The menu keeps all existing items and adds «Практика» with its purpose.
- **practice entry** — briefing with the selected exercise, goal and explicit start. Before, practice was reachable only from the fight header and its exit was «К БОЮ»; after, the menu link carries `from=menu`, so the same card exits with «В МЕНЮ». The `from=fight` entry keeps «К БОЮ».
- **result** — `K` pressed as the first combo input, `wrong-command` result. The exit is visible in briefing, result and pause.
- **return** — the menu opened by `index.html?focus=practice`; no intro scene is mounted and «Практика» has focus.

## Viewport measurements (CSS px, top..bottom)

Measured with `getBoundingClientRect()` after the art loaded. `page` is `documentElement.scrollWidth / scrollHeight`; the menu viewport is checked by the browser spec at 320×568, 390×844, 844×390, 768×1024, 1366×768 and 1920×1080.

| viewport | state | page | menu | practice item | note | exit |
| --- | --- | --- | --- | --- | --- | --- |
| 1366×768 | before menu | 1366/768 | 362.7..608.7 | — | — | — |
| 1366×768 | after menu | 1366/768 | 330.7..640.7 | 394.7..448.7 | 422.9..437.2 | — |
| 1366×768 | after practice (menu entry) | 1366/768 | — | — | — | 527.9..571.9, 44 px |
| 1366×768 | after practice (fight entry) | 1366/768 | — | — | — | 527.9..571.9; masthead exit 6..50 |
| 390×844 | after menu | 390/844 | 321.4..604.7 | 379.4..430.7 | 405.4..419.7 | — |
| 390×844 | after practice | 390/844 | — | — | — | 595.1..639.1, 44 px |
| 768×1024 | after practice | 768/1024 | — | — | — | 764.9..808.9, 44 px; masthead exit 2..46 |
| 844×390 | after practice | 844/390 | — | — | — | 221..265, 44 px |

The menu keeps all five actions inside the viewport at every checked size. The phone and short-landscape practice hosts hide the masthead row and use the 44 px card exit; the tablet/desktop hosts keep both the 44 px masthead exit and the card exit. No page scroll is introduced.

## What changes

- **Entry.** `game/flow.ts` exposes a menu state with `focus: 'practice'`; `game/main.tsx` reads only `?focus=practice` and opens that state, so the return path does not replay the intro. `game/navigation.ts` is the single source for the named `from=menu|fight` entries and the fixed exit targets. There is no query-supplied return URL and no general hash route: unknown values fall back to the menu, and the legacy `#scene=` redirect is untouched.
- **Menu.** `game/app.tsx` adds the real anchor `#practice` with «Практика» / «Practice» and a one-line purpose, after «Начать игру». The keyboard and pad list now includes anchors as well as buttons, so the existing arrows/Enter/South route follows the actual five-item list; returning from practice focuses this item.
- **Practice page.** `practice/main.ts` passes the fixed exit and label key to the card and the masthead. `fight/practice.ts` renders the exit from that context instead of hard-coding `./fight.html`. Direct visits and reloads exit to the menu with the item focused; `from=fight` exits back to the standalone fight. The menu wordmark also returns to the menu, not to a fresh intro.
- **Terms.** Practice entry/exit, the live label and the page title use «Практика» / «Practice» and distinguish it from the DEV fight editor. The standalone fight header link is «ПРАКТИКА ↗» (was «ТРЕНИРОВКА ↗») and passes `from=fight`.
- **Lifecycle.** Navigation to the menu is a normal page transition. Focus, blur, `pagehide` and visibility only pause the attempt, and browser Back/BFCache restores it paused or as a fresh briefing, never with a running attempt. No progress, rewards or savegame are added; only the existing locale/settings storage remains.

## Reproduction

```bash
GIT_LFS_SKIP_SMUDGE=1 git worktree add --detach /tmp/mu-boxer-152-before d4414c4
cd /tmp/mu-boxer-152-before/scene-lab && npm run build
npx vite preview --host 127.0.0.1 --strictPort --base=/mu-boxer/ --port 4329
# after (the merged branch)
cd <branch>/scene-lab && npm run build
npx vite preview --host 127.0.0.1 --strictPort --base=/mu-boxer/ --port 4327
```

Capture with Playwright and `/usr/bin/google-chrome`: skip the intro, screenshot the menu; click `#practice`, wait for `#arena[data-loaded="true"]`, screenshot the briefing; click `#start`, wait for `data-phase="fighting"`, press `K`, wait for `data-lesson-stage="result"`, screenshot the result; click `#practice-card [data-practice-exit]`, wait for `body[data-screen="menu"]`, screenshot the focused return. Each viewport gets a fresh context with `deviceScaleFactor: 1`, `locale: 'ru-RU'` and reduced motion. The before full-resolution frames are under `before/`, the after frames under `after/`; the `comparison-*.jpg` sheets put the same state side by side.

## Checks

- `cd scene-lab && npm run check` after merging `origin/main` `1c04546` — typecheck, lint, 650 unit tests, production build.
- `npx playwright test tests/menu.spec.ts tests/game-practice-entry.spec.ts tests/practice.spec.ts tests/dev-tools.spec.ts tests/game-settings.spec.ts tests/game-shell.spec.ts tests/gamepad-route.spec.ts tests/game-page.spec.ts` — 83 passed, 51 project-guard skips.
- New unit coverage: `tests/practice-route.test.ts` (allowed `from` values, unknown/external returns, fixed exit targets, narrow menu focus, legacy redirect); `tests/fight-shell.test.ts` (the card uses the supplied exit target and label); `tests/game-flow.test.ts`/flow state (menu state without an intro token).
- New browser coverage: menu item and purpose, keyboard entry, failed attempt, result exit, focus restore, repeat entry, reload, direct URL, fight entry, unknown query values, touch at 390×844 and 844×390, pad entry/exit, pause exit, and browser Back not resuming an attempt.
- `tests/game-entry-graph.test.ts` remains green: the game bundle still ships no practice harness/DEV DOM, and the existing `game/page/fight/practice` routes and scene-hash redirect stay intact.

Root initial-menu is still #155's route on this branch. The practice return uses its own named `?focus=practice` entry, which already opens the menu directly; once #155 changes the ordinary root start, the same menu item and focus restore apply without another practice change.

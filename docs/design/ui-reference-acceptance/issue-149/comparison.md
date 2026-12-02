# Issue #149 — practice on one screen

Before: `origin/main` at `208051e` (a temporary worktree built from the same commit).
After: `87919df` (merge of `origin/main` `d1c939f` into implementation `f707a1f`); this document is the following evidence commit.

All frames are real Chromium captures of the production build (`vite build` + `vite preview`), RU unless the filename says EN, reduced motion, real clock. Viewport, DPR 1 and locale are identical in the before and after column. States:

- **entry** — menu, combo selected, art loaded, start enabled;
- **running** — combo started, about 0.7–0.9 s of simulation;
- **failure** — `K` pressed as the first input, the lesson reports `wrong-command`;
- **success** — `J`, `J`, `K` with 80 ms between presses, confirmed series.

The four `comparison-*.jpg` sheets put the before and after frame for each state side by side. Full-resolution frames are under `before/` and `after/`. Extra after-only states: `after/390x844-en-running.jpg`, `after/844x390-en-entry.jpg`, `after/390x844-heel-running.jpg`, `after/844x390-heel-running.jpg`, `after/844x390-goal-open.jpg`, `after/390x844-pause.jpg`.

## Visible DOM rects (CSS px, top..bottom)

Measured with `getBoundingClientRect()` after the art loaded. `page` is `documentElement.scrollHeight / innerHeight`.

| viewport | state | page | arena | card | touch | toolbar | start | retry | reason |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1366×768 | entry | 768/768 | 68..589 | 68..589 | hidden | 613..661 | 428..476 | hidden | 348 |
| 1366×768 | running | 768/768 | 68..589 | 68..589 | hidden | 613..661 | hidden | hidden | 348..389 |
| 1366×768 | failure | 768/768 | 68..589 | 68..589 | hidden | 613..661 | hidden | 428..476 | 348..389 |
| 1366×768 | success | 768/768 | 68..589 | 68..589 | hidden | 613..661 | hidden | 428..476 | 348..389 |
| 1920×1080 | entry | 1080/1080 | 68..653 | 68..653 | hidden | 677..725 | 492..540 | hidden | 362 |
| 1920×1080 | running | 1080/1080 | 68..653 | 68..653 | hidden | 677..725 | hidden | hidden | 362..409 |
| 1920×1080 | failure | 1080/1080 | 68..653 | 68..653 | hidden | 677..725 | hidden | 492..540 | 362..409 |
| 1920×1080 | success | 1080/1080 | 68..653 | 68..653 | hidden | 677..725 | hidden | 492..540 | 362..409 |
| 390×844 | entry | 844/844 | 56..264 | 272..650 | 658..760 | 768..816 | 543..591 | hidden | 534 |
| 390×844 | running | 844/844 | 56..264 | 272..598 | 606..708 | 716..764 | hidden | hidden | 534 |
| 390×844 | failure | 864/844 | 56..264 | 272..696 | 704..806 | 814..862 | hidden | 589..637 | 534..580 |
| 390×844 | success | 864/844 | 56..264 | 272..696 | 704..806 | 814..862 | hidden | 589..637 | 534..580 |
| 844×390 | entry | 390/390 | 6..274 | 6..274 | 282..326 | 334..382 | 173..217 | hidden | 177 |
| 844×390 | running | 390/390 | 6..274 | 6..274 | 282..326 | 334..382 | hidden | hidden | 177 |
| 844×390 | failure | 390/390 | 6..274 | 6..274 | 282..326 | 334..382 | hidden | 173..217 | 89..124 |
| 844×390 | success | 390/390 | 6..274 | 6..274 | 282..326 | 334..382 | hidden | 173..217 | 89..124 |

At 390×844 the failure and success cards grow by the reason text; the result and the primary «ПОВТОРИТЬ» stay inside 844 px, while the optional toolbar row ends 20 px below the fold. Entry and running fit exactly.

## What changed

- Wide screens: the lesson card is a side panel next to the arena; the shared start control moved from the old intro overlay into the card, so entry shows the chosen exercise, its command, the goal and the start together.
- Phones: the card sits under the arena, followed by two 44 px base touch rows; the toolbar stays under them. At 844×390 the card moves to the right of the arena and the goal is disclosed by a real 44 px «ЦЕЛЬ» button, because the full prose cannot share 390 px with the arena and controls.
- The live label is practice-specific («ТРЕНИРОВКА» / «TRAINING») instead of the fight phase label.
- Fight-only service rows (guard advice, technique, Worker state/tell, gamepad legend) and the arena caption are hidden on this host. The shared HUD, pause card, guide-less toolbar and base controls stay from `fight/shell.ts`.
- Secondary touch macros collapse to the ones the current lesson needs (`leadKick` for heel/slide); the needed base buttons get a persistent highlight. Hiding a hint button changes only the presentation; no input is pressed or disabled and `LessonAttempt` is untouched.
- `#start`, `#practice-lesson`, `#practice-title`, `#practice-goal`, `#practice-hint`, `#practice-reason`, `#practice-retry`, `#practice-next`, `#practice-card` ids and the `data-lesson*` diagnostics are preserved.

## Reproduction

```bash
# before: a worktree of origin/main, after: the branch under test
GIT_LFS_SKIP_SMUDGE=1 git worktree add --detach /tmp/before-main origin/main
cd /tmp/before-main/scene-lab && npm run build
npx vite preview --host 127.0.0.1 --strictPort --base=/mu-boxer/ --port 4227
# after (this branch)
cd <branch>/scene-lab && npm run build
npx vite preview --host 127.0.0.1 --strictPort --base=/mu-boxer/ --port 4217
```

The capture uses Playwright with `/usr/bin/google-chrome`: open `practice.html`, wait for `#start`, screenshot entry; click `#start`, wait 700 ms, screenshot running; press `K`, wait 500 ms, screenshot failure; click `#practice-retry`, press `J`, `J`, `K` (80 ms apart), wait 800 ms, screenshot success. Each viewport creates a fresh context with `deviceScaleFactor: 1`, `locale: 'ru-RU'`; touch contexts use `isMobile/hasTouch` at widths below 900.

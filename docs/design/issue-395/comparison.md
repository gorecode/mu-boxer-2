# Issue #395: PvP HUD accessible names and values — before/after

Fix revision: this branch (work on top of claim `efb0a1e`, main `cbe5105`).
Both stages captured by `scene-lab/tests/capture-issue-395.mjs` against the
live Vite build of the same checkout: Chrome, reduced motion, RU locale,
1366×768, `game.html` → «Играть вдвоём» → Боксёр/Боксёр → ready, real route
without a fake clock, frame taken right after the round reaches `fighting`.
`facts.json` in each folder records what the accessibility tree announces for
the four bars. The visible HUD is unchanged at this state — the fix is in the
announced names and values, so the facts JSON is the primary evidence and the
frames prove the visible HUD stays intact.

## Before (claim revision, no fix)

- `before/fighting-1366x768-ru.png` + `before/facts.json` — the right plate
  shows «P2 Боксёр», `200 / 200`, but the accessibility tree announces
  «Здоровье Рабочего» with `aria-valuemax=240`, `aria-valuenow=240`; the right
  guard bar announces «Защита Рабочего». The left bars announce the story names
  («Здоровье Боксёра») that only happen to match this lineup. After a hit the
  visible numbers moved while the announced values stayed at 240/240 (issue
  observation); the guard bars never updated their announced or labelled
  values, and the visible `#*-guard-value` label stayed at 100%.

## After (the fix)

- `after/fighting-1366x768-ru.png` + `after/facts.json` — identical lineup:
  the bars announce «Здоровье P1 Боксёра» / «Здоровье P2 Боксёра» and
  «Защита P1 Боксёра» / «Защита P2 Боксёра», `aria-valuemax`/`aria-valuenow`
  follow the seated fighter's own 200/200 and the guard percent.
- `after/fighting-after-hit-1366x768-ru.png` — after a real P1 jab the P2
  plate and bar drop together; the announced values match the visible HUD
  (covered by the regression spec below for hits, blocks, round changes and
  both locales).
- Mixed lineups keep the #302 practice contract: the bars name the characters
  («Здоровье Рабочего» / «Здоровье Боксёра»), RU and EN.

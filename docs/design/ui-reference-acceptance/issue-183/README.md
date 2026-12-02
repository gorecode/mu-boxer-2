# Issue #183 — fast finite ground series

Evidence for «Бой: быстрые конечные комбо в стиле MK3 и надёжный JJK с обеих очередных рук».

- Code head: `feature/agent-issue-183@478e3d3` (on `origin/main@24f643e`); this folder is
  added by a docs-only commit on the same branch.
- Host: built `dist` (`npm run build` from that head), standalone `fight.html?renderScale=1`,
  training on, dummy «Блок после первого попадания», 1× (no fake clock, no slow motion).
- Viewport 1366×768, device scale factor 1. Real keyboard presses with ~100 ms between
  them: `J J K` for the triple and `J J N M` for the mixed series.
- `jjk-boxer-series.gif`, `jjnm-mixed-series.gif` — short 1× recordings (12 fps,
  960 px wide) from the first press through the full series and the HUD callout.
- `jjk-3-hits-diagnostics.jpg`, `jjnm-4-hits-diagnostics.jpg` — full-viewport stills at
  the completed series: both silhouettes, HP `95 / 120` and `90 / 120`, and the callout
  `3 УДАРА ПОДРЯД · −25 HP (21%)` / `4 УДАРА ПОДРЯД · −30 HP (25%)`.
- `jjnm-diagnostics-timings.jpg` — one tall still with the arena, HP `90 / 120`, the
  callout and the training diagnostics row (`остаток приёма/оглушения 247 мс / 212 мс ·
  серия 4`), captured immediately after the four-hit series.
- The recordings are real-time captures of the final build; the timing checks and the
  exact contact windows are asserted in `scene-lab/tests/combo-series.test.ts`.

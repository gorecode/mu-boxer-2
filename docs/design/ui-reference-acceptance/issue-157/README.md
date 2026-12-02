# Issue #157 — whole move in the guide preview

Evidence for «Справочник: весь приём в кадре, без обрезания и кнопок поверх ног».

- Before: `main@6354311` (the state the issue was filed against, before the
  compact one-pane guide from #178).
- After: `feature/agent-issue-157` code head `95b6f00` on top of `origin/main`
  (`35f0b84`, includes #177 and #178); the evidence commit adds only this folder.
- Host: standalone `fight.html` → «НАЧАТЬ БОЙ» → `Escape` → «Приёмы»;
  locale RU unless the file name says `en`; state is the open pause guide with
  `Подкат пяткой` selected. Device scale factor 1, viewport screenshots.
- The `after` matrix covers 320×568, 390×844, 844×390, 768×1024, 1366×768,
  1920×1080, RU and EN at the layout-changing sizes; `683x384-zoom200` is the
  desktop spread at 200% zoom.
- `1366x768-rising-*` and `1366x768-heelSlide-*` are the preview canvas itself
  at windup/contact/throw/return, showing both silhouettes, the jump and the
  thrown victim inside the source crop.
- `1366x768-rising.gif` and `844x390-heelSlide.gif` are short recordings of the
  looping preview.

Notes:

- The approved compact one-pane layout (#178) keeps the looping preview without
  a transport in low landscape (`max-height: 500px`); the canvas is whole there.
  Reduced motion still shows the transport as a reserved row under the canvas.
- The preview source crop (`guide-frame.ts`) was not changed: a unit test now
  checks every move across its duration, including hops, knockdowns and the
  heel-slide throw.

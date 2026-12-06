# Story pause settings entry — acceptance frames (#309)

The story fight pause offered only «Продолжить» and «Приёмы»: the
difficulty choice lived in the title settings, so changing it mid-story
required quitting to the menu and losing the fight. `before` shows the
pause card on `main`, `after` shows the same card and the new settings
panel on the fix commit. Every frame is a full-viewport screenshot of a
real story fight driven in the browser (fake clock, keyboard and mouse
input), with the recorded states in the neighboring `verification.json`
files.

- Before: `main@579d5d9` (origin/main at the time of the fix);
  after: `fix@3a91dd58`.
- The settings open over a fixed viewport layer (the same approach the
  practice pause uses), so phones and short screens keep the exit
  reachable; the paused fight (HP bars, clock 88) stays visible behind.

| Frame | Viewport | Locale | State |
| --- | --- | --- | --- |
| `pause-card-1366x768-ru` | 1366×768 | RU | story pause card: before without the entry, after with «Настройки» |
| `settings-open-1366x768-ru` | 1366×768 | RU | shared settings open over the paused fight, «Разминка» active |
| `settings-street-1366x768-ru` | 1366×768 | RU | «Улица» picked; live fight still `data-difficulty=warmup`, phase paused |
| `pause-after-back-1366x768-ru` | 1366×768 | RU | back on the pause card, focus on «Продолжить», pick stored |
| `settings-390x844-ru` | 390×844 | RU | phone portrait: panel fills the viewport, exit visible |
| `settings-844x390-ru` | 844×390 | RU | phone landscape after rotating the open panel; rows scroll, exit pinned |
| `settings-1366x768-en` | 1366×768 | EN | English panel over the same paused fight |

Recorded states (`after/verification.json`): the fight stays `paused`
with the acting warmup profile while the panel is open; the pick lands
in the shared snapshot (`street`) only; after Back the focus sits on
«Продолжить», and the settings exit (`#settings-back`) is inside the
viewport on every captured size.

The automated regression lives in
`scene-lab/tests/game-settings.spec.ts` (story pause: state kept across
the panel, RU/EN switch inside it, no-change close, resume continues the
same fight, the next launch runs «Улица»; plus the pad route through the
pause card); frames are written by
`scene-lab/tests/story-pause-settings-capture.spec.ts` (gated with
`CAPTURE_STORY_PAUSE_SETTINGS=1`).

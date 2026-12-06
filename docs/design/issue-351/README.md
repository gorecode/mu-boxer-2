# Issue #351 — одно нажатие Escape — одно действие, фокус не теряется

Снимки состояний исправленных DEV-страниц и просмотрщика сцен. Источник:
сборка `scene-lab/dist` коммита `ab14b43` (`fix(dev): one Escape press acts
once and a keyboard close keeps the focus`, ветка
`feature/agent-issue-351`). Локаль `ru-RU`, реальный браузер Chrome,
реальные keyboard-события; повтор удержанной клавиши — штатный
`KeyboardEvent` c `repeat: true`, как его выдаёт ОС. Снято
`scene-lab/tests/capture-issue-351.mjs`.

До правки (сборка Pages `1b7f104`): первый keydown Escape открывал панель,
следующий штатный autorepeat keydown закрывал её, фокус падал на BODY;
внутренний слой от повторного keydown перескакивал. Лог захвата до правки
не снимался — поведение воспроизводится на сборке `1b7f104` и покрыто
падающими проверками.

## Состояния

| Файл | Viewport | Состояние |
| --- | --- | --- |
| `replay-hold-open-1366x768.png`, `replay-hold-open-320x568.png` | 1366×768, 320×568 | `replay.html`, фокус на ссылке «В МЕНЮ ↗» в шапке; Escape удержан, получен autorepeat keydown — панель «Возврат» осталась открыта, фокус на её действии |
| `replay-closed-focus-link-1366x768.png`, `replay-closed-focus-link-320x568.png` | те же | Отпускание и отдельное нажатие закрыли панель; видимая обводка `:focus-visible` вернулась на ссылку в шапке (`#home-link`), не на BODY |
| `scenes-layer-held-closed-390x844.png` | 390×844 | Просмотрщик сцен: Esc закрыл развёрнутый в окне просмотр, autorepeat при удержании не переоткрыл слой и не открыл панель; фокус на кнопке `#fullscreen` |
| `scenes-panel-open-390x844.png` | 390×844 | Одно новое Esc после отпускания открыло панель — обычное следующее действие |

Лог захвата: `hold 1366/320: panelHidden=false, focus=a`;
`closed 1366/320: panelHidden=true, focus=home-link`;
`layer held: panelHidden=true, focus=fullscreen`;
`panel open: panelHidden=false, focus=a`.

Прочее: поля и нативный fullscreen сохраняют приоритет (покрыто тестами
«a field keeps its Escape…» и «native fullscreen keeps the browser-owned
Escape…»); шапка, панель и компоновка не изменялись — правка только
поведения ввода и возврата фокуса. Проверено глазами на всех снятых
размерах; полные наборы состояний — на размерах, где меняется компоновка.

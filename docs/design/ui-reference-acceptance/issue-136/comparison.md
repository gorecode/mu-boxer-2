# Общий CSS-каркас A/B-лабораторий: визуальная самопроверка

Issue: #136. Ветка: `feature/agent-issue-136`, исполнитель `deepseek-2`.
Это рефакторинг без редизайна: камера, свет и подъём используют один каркас,
специфические панели остаются у своего инструмента. Внешний вид и поведение
сохранены; единственное намеренное отличие — исправление дефекта baseline
в сенсорной панели подъёма (описано ниже).

## Что стало общим

`scene-lab/src/lab-shell/lab-shell.css`, слой `dev`, подключается первым в
`main.ts` каждой страницы. Все правила каркаса ограничены страницей с
`<main class="lab-page">`: компонентные селекторы записаны как
`:where(.lab-page) ...` (область видимости не повышает специфичность), а
документные — `:root:has(.lab-page)` / `body:has(.lab-page)`. Импорт файла в
другую страницу не перекрашивает её кнопки, canvas или footer.

- masthead, wordmark, chapter, back;
- lead и его сетка;
- controls: подписи, select, range, output, кнопки, check, `#status`;
- двухоконная сетка `.views`/`.view`, frame/canvas, лабораторный HUD и часы;
- meta под окнами, notes, footer;
- breakpoint-поведение 1100 и 620 px;
- акцент второго окна: общий класс `view-alt` вместо трёх копий
  `.view-camera` / `.view-experiment` / `.view-lit` (значения совпадали).

## Что осталось локальным

- камера: K.O.-бейдж и подпись кадра;
- свет: пресеты, выравнивание ряда источников, вывод замера, WebGL-оверлей и
  маркер источника;
- подъём: `kbd`, `select:disabled`, более узкий range (110 px) и широкий output
  (50 px), padding у check, состояние `.lab-state`, сенсорные и геймпад-панели,
  подсветка `[data-param]`, правила панели на 620 px;
- намеренные отличия сохранены: disabled-состояние кнопок подъёма задаётся
  страницей, у камеры/света — общим `.controls button:disabled`.

Локальные правила получили префикс своей страницы (`.camera-page`,
`.getup-page`, `.lighting-page`): сборка выносит общий CSS в отдельный файл и
подключает его после страничного, поэтому равная специфичность решалась бы не
в пользу лаборатории. Пиксельное сравнение ниже показывает, что от этого
ничего не поехало.

## Условия съёмки

- Исходное состояние: чистый worktree `a3558ee5bebfb47e4e2acd9cfcb22939f9bf5e92`
  (база issue), в него скопирована только gated-спека захвата.
- Финальное состояние: `be5ea86` (код и тесты); коммит с этим каталогом после
  него меняет только `docs/design/...`.
- Chrome 154.0.8037.97, headless, deviceScaleFactor 1.
- Viewport: 1600×900, 390×844, 844×390.
- `document.fonts.ready` + загрузка арта (`data-ready="true"`) + 250 ms на
  завершение CSS-переходов.
- Часы: `page.clock.install` на `2026-12-01T09:00:00Z`, пауза, фиксированный seek.
- Состояния:
  - камера: `?scenario=strikes`, seek 500/1000;
  - подъём: `?scenario=wake`, seek 500/1000;
  - свет: `?scenario=jabs&light=moderate`, `seek(1.02)` + `render()`.
- Полный кадр — PNG 1:1 без масштабирования; детали — 1:1 кропы элементов того
  же состояния.

### Команда воспроизведения

```bash
cd scene-lab
npm run build
CAPTURE_LAB_SHELL=1 CAPTURE_PREFIX=after \
CAPTURE_OUT=../docs/design/ui-reference-acceptance/issue-136 \
npx playwright test tests/lab-shell-capture.spec.ts --project=desktop
```

Для кадра «до» та же спека запускалась на неизменённом `a3558ee` с
`CAPTURE_PREFIX=before`. Спека пропускается в обычном прогоне.

## Пиксельное сравнение до/после

Разница считается по RGBA каждого пикселя (максимум по каналам).

| Файл | Размер | Отличающихся пикселей | Макс. Δ | Где |
| --- | --- | --- | ---: | --- |
| `*-camera-1600x900` | 1600×900 | 0 | 0 | — |
| `*-camera-390x844` | 390×844 | 13 | 35 | буква «Д» в `#status` + край полосы здоровья Рабочего |
| `*-camera-844x390` | 844×390 | 3 | 35 | буква «Д» в `#status` |
| `*-getup-1600x900` | 1600×900 | 0 | 0 | — |
| `*-getup-390x844` | 390×844 | 42 948 | 1 | фоновая радиальная заливка: страница стала выше на 120 px |
| `*-getup-844x390` | 844×390 | 0 | 0 | — |
| `*-lighting-*` (все) | — | 0 | 0 | — |
| `*-camera-detail-*` (masthead/controls/focus/frame/notes/footer) | — | 0 | 0 | — |
| `*-getup-detail-*` (кроме touch) | — | 0 | 0 | — |
| `*-lighting-detail-*` | — | 0 | 0 | — |
| `*-getup-detail-touch` | 370×202 → 370×322 | — | — | исправленная сенсорная панель |

Пояснения:

- 13 и 3 пикселя камеры — это антиалиасинг первой буквы статуса и край
  заполнения полосы здоровья с `transition: width 80ms`; тот же шум 3 px
  появляется между двумя прогонами одного и того же кода. Это фаза анимации,
  а не перенос стилей.
- 42 948 пикселей подъёма отличаются ровно на 1/255: `body` рисует
  `radial-gradient(ellipse at 50% 15%)` по высоте документа, а документ вырос с
  2016 до 2136 px после исправления сенсорной панели. Текст, панели и кадры
  совпадают (см. таблицу метрик).

## Метрики layout/состояний

`metrics-before.json` / `metrics-after.json` снимают rects, computed styles,
focus/disabled и overflow каждого кадра. Совпадают на всех страницах и
viewport: masthead (76/58 px), controls (flex, gap 10×18, border 1 px), frame
(16:9, рамка `rgb(104,71,74)`, акцент `rgb(167,107,90)`), HUD (absolute, 3
колонки, drop-shadow), notes (3/2/1 колонок), footer, размеры range/output,
состояния focus (`2px solid rgb(249,191,134)`, offset 3 px), disabled
(`opacity .45`, `cursor: wait`) и пресеты света.

Отличия метрик — только ожидаемые:

| Где | До | После |
| --- | --- | --- |
| `getup-390x844` `document.scrollWidth` | 398 (overflow 8 px) | 390 |
| `getup-390x844` `document.scrollHeight` | 2016 | 2136 |
| `getup-390x844` notes/footer `y` | 1472 / 1992 | 1592 / 2112 |
| второй `<figure>` | `view view-<lab>` | `view view-alt view-<lab>` |
| корень | класс страницы | `lab-page <page>` |

## Дефект baseline и единственное намеренное отличие

На 390×844 сенсорные кнопки техник подъёма наследовали от
`.touch-controls button` ширину 37 px, хотя на desktop у них `width: auto`.
Подписи «ПЕРЕДНЯЯ НОГА · N», «ПОДСЕЧКА С ОПОРОЙ · …» вылезали за кнопки и
обрезались, последний ряд уходил за экран, документ давал 8 px горизонтального
overflow. Это было и до рефакторинга.

Исправление — одна локальная строка в `getup-lab/style.css`:
`.getup-page .technique-controls button { width: auto; }` внутри `max-width: 620px`.
Стрелки и удары сохраняют touch-размер 37 px, техники получают ширину по
подписи и переносятся строками. Desktop и landscape не меняются (там уже было
`width: auto`). Доказательства: `before-getup-detail-touch.png` (370×202,
обрезанные подписи) и `after-getup-detail-touch.png` (370×322, подписи целиком),
плюс `before/after-getup-390x844.png`.

## Просмотр кадров

Все PNG открыты инструментом `read` (рендер в vision-контекст): полные кадры
трёх страниц на трёх viewport, кропы masthead, controls, controls с
keyboard-focus, controls с disabled select (подъём), frame с HUD, notes, footer
и сенсорной панели. Сравнивались композиция, размеры текста, видимость,
акценты, focus/disabled и отсутствие обрезки.

## Проверки

- `npm run check` (typecheck, lint, unit, build) — зелёный.
- `npx playwright test tests/lab-shell.spec.ts` — 3/3: общий каркас загружен на
  всех трёх страницах (правило `:where(.lab-page) ...` присутствует, а
  незасоренных копий `.masthead/.controls/.views/.lab-hud/.notes/footer` нет),
  различия лабораторий сохранены, focus/disabled/пресеты, портрет и ландшафт
  без overflow и обрезки.
- `tests/camera-lab.spec.ts`, `tests/getup-lab.spec.ts`,
  `tests/lighting-lab.spec.ts` на desktop и mobile — все проходят.

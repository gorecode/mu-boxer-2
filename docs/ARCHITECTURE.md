# Архитектура scene-lab

Короткая памятка об исполняемых границах импортов. Правила проверяет
`npm run lint` (ESLint 10, flat config), поэтому `npm run check` и CI не
пропускают новую запрещённую зависимость. Импортные правила закрепляют границы; боевое ядро использует небольшую
ООП-композицию, описанную в [COMPONENT_SYSTEM.md](COMPONENT_SYSTEM.md).
Исторический аудит и предложение по компонентам: [research/ARCHITECTURE_AUDIT.md](research/ARCHITECTURE_AUDIT.md).

## Слои

| Слой | Что входит | Может импортировать |
| --- | --- | --- |
| `core` | Чистая симуляция, данные и кодеки: `fight/model`, `session`, `fighter`, `components/*`, `player-controller`, `worker-brain`, `officer-brain`, `animator-brain`, `slider-brain`, `bandit-brain`, `grandma-brain`, `angelika-brain`, `cpu-policy`, `cpu-policy-keys`, `fighters`, `arenas`, `matchup`, `matchup-calibration`, `abilities`, `dirt-flick-policy`, `contacts`, `shot`, `dog`, `projectiles`, `round`, `state`, `types`, `context`, `math`, `moves`, `commands`, `difficulty`, `geometry`, `fighter-scale`, `grandma-scale`, `grandma-stool`, `grandma-tumble`, `umbrella-flight`, `umbrella-boomerang`, `hot-set`, `boxer-animation`, `sprite`, `sprite-sets` (состав кадров и проверка manifest), `time`, `control-input`, `legacy-input`, `training-controls`, `dummy-recipe`, `combat-data.ts/json`, `profile`, `snapshot`, `replay`, `lessons`, `free-practice`, `history`, `result`; `game/flow`, `route`, `navigation`, `legacy`, `settings`, `controls`, `versus-select`, `versus-match`. | только `core` || `shared` | Общая runtime-библиотека без DEV-страниц: `audio/synth.ts` — маршрутизация событий боя в звук и параметры голоса. | `core`, `shared` |
| `presentation` | Браузерное представление: рендер, UI, ввод, звук, сюжет, player, `fight/render`, `fight/shell`, регистрация версии спрайтов Бандита в `fight/bandit-proportions`. | `core`, `shared`, `presentation` |
| `dev` | DEV-страницы и их браузерные модули: animation-viewer, camera-lab, getup-lab, lab-common, lab-shell (общий CSS A/B-лабораторий), lighting-lab, DEV-инструменты боя `fight/training` (редактор и панель тренировки) и `fight/practice` (страница упражнений). | `core`, `shared`, `presentation`, `dev`, `perf` |
| `entry` | Bootstrap страниц: `main.tsx`, `game/main.tsx`, `fight/main.ts`, `practice/main.ts`, `replay/main.ts` и `main.ts` DEV-страниц. | `core`, `shared`, `presentation`, `dev` |
| `node-tool` | Node-скрипты вне браузера: `scripts/` и префикс `node-tool/` для скриптов в `src`. | `core`, `shared`, `node-tool` |
| `perf` | `scripts/perf/stats.ts`. | `core`, `shared`, `perf` |
| `test` | `tests/` и прочие тестовые модули. | всё; правило границ к тестам не применяется |

Направление зависимостей: `entry`/`dev` → `presentation` → `shared` → `core`
(стрелка — «может использовать»). Обратные импорты запрещены.

Дополнительные инварианты:

- `core` не импортирует React, DOM/UI/браузерные адаптеры, `shared`, DEV,
  entry, тесты и Node built-ins и не использует runtime-globals (`document`,
  `window`, `navigator`, `requestAnimationFrame`, таймеры, `AudioContext`,
  `globalThis` и т.п.). Обратные type-only импорты из `presentation` тоже запрещены.
- `core` не читает системные часы и не использует неинъектированную
  случайность: `Date.now`, `new Date()` без аргумента, вызов `Date()`,
  `Math.random`, включая `Math['random']` и деструктуризацию `{ now } = Date` /
  `{ random } = Math`. Время и seeded-значения передаются явно; чистые операции
  `Math.*`, `Date.parse`, `new Date(explicitValue)` и локальные одноимённые
  объекты разрешены.
- `presentation` не импортирует `dev`, `entry`, тесты, `node-tool` и `perf`.
- Никто не импортирует `entry` как библиотеку, в том числе через re-export.
- Production-код не импортирует `tests/`, `.perf`, Node-harness и `perf`.
- Игра не запускает DEV-инструмент. DEV-инструменты используют разрешённый
  runtime API и общие helpers, а не наоборот.
- Игровой хост (`game/main.tsx`) не подключает DOM-модули редактора и
  тренировочной панели (`fight/training.ts`) и practice harness
  (`fight/practice.ts`) — они в слое `dev`. `createFightApp` получает их
  только через mount-контракты `FightAppOptions.training` / `FightAppOptions.practice`,
  и передают эти контракты только страницы инструментов (`fight/main.ts`,
  `practice/main.ts`). Игровой entry их не передаёт, поэтому код инструментов
  не попадает в runtime-граф игры.
- CSS, `?raw`, `?url` и прочие ассеты разрешены только `presentation`, `dev`
  и `entry`; чистые слои их не импортируют.
- Зарегистрированный `fight/combat-data.json` — данные `core`; импорт без query
  разрешён. Остальные JSON остаются ассетами и не получают общего исключения.
- Внутренние сборочные классы и контекст симуляции доступны только `core`:
  `fighter`, `context`, `components/*`, `contacts`, `shot`, `projectiles`,
  `player-controller`, `worker-brain`, `round`, `training-controls`,
  `legacy-input`. Внешний хост использует `FightSession`, readonly view и
  явные операции; запрет касается также type-only imports/re-export. DTO API
  fixtures остаётся совместимым.

Контракты состояния, ввода, времени и данных: [COMBAT_CONTRACTS.md](COMBAT_CONTRACTS.md).

## Классификация

Карта слоёв — `scene-lab/eslint/architecture.ts`. Смешанные каталоги
(`fight`, `game`, корень `src`) перечислены по файлам. Однородные
каталоги используют префикс: `audio/` — shared; `player/`, `input/`, `i18n/` —
presentation; `animation-viewer/`, `camera-lab/`, `getup-lab/`, `lab-common/`,
`lab-shell/` (общий CSS A/B-лабораторий), `lighting-lab/`, `replay/` — dev;
`node-tool/` — node-tool. Bootstrap-файлы перечислены явно и имеют приоритет
над префиксом.

- Новый файл в смешанном каталоге без классификации — ошибка `unknownFile`.
- Импорт в неклассифицированный файл — ошибка `unknownTarget`.
- Новый файл в однородном каталоге наследует слой каталога; если он относится
  к другому слою, его нужно явно добавить в карту.

Так новые правки не выпадают из правил: сначала классификация, затем код.

## Что именно проверяется

Штатные правила ESLint не покрывают эту границу: `no-restricted-imports`
сопоставляет строку импорта и не резолвит относительный путь в файл, не знает
карту слоёв и не умеет падать на неклассифицированном новом исходнике. Отдельный
плагин границ не установлен. Поэтому в `eslint/architecture.ts` есть небольшое
flat-config-правило: оно резолвит импорт в файл и сверяет слой цели с картой.
Совместимость с установленными ESLint 10.15, TypeScript 5.9 и flat config
проверяется обычным `npm run check`.

Правило `architecture/imports` резолвит импорт в файл и проверяет слой цели.
Покрыты:

- static `import`, `export … from`, `export * from` (re-export);
- `import()` с литералом; динамический импорт без статического литерала
  запрещён везде, кроме `node-tool`/`perf`;
- inline type imports `import('./x.ts').Type` — те же границы, что у runtime
  импортов, включая внутренние модули ядра;
- относительные пути с расширением и без, `index.ts`, `/src/...`;
- ассеты и `?raw`/`?url`;
- bare-пакеты и Node built-ins;
- обращения к runtime-globals в `core`;
- системные часы и неинъектированная случайность в `core` (прямые ссылки,
  `Math['random']`, статическая деструктуризация, `new Date()`, `Date()`).

Настроенных alias в `vite.config.ts`/`tsconfig.json` нет. Если alias появится,
его нужно добавить в резолвер правила и покрыть fixture-тестом; production alias
только ради проверки не добавляется. Неразрешённый относительный импорт — ошибка,
а не «пропустить проверку».

Осознанные случаи:

- `audio/synth.ts` — `shared`-модуль звука боя: маршрутизация `FightEvent` в
  категорию и материал, детерминированный шум и параметры baseline-голоса.
  Его используют `fight/fight-audio.ts` (`FightAudio`), `fight.html`, игровой
  хост и animation-viewer; DEV-страниц и A/B-кандидатов здесь нет. Параметры
  звука закреплены `tests/fight-audio.test.ts`. Настройки включения, пауза,
  продолжение и dispose остаются у боевого приложения (`fight/app.ts`), а не у
  аудиомодуля. Озвучка кат-сцен (`audio.ts` и `speech.ts`) остаётся отдельной.
- `scripts/perf/stats.ts` — `perf`; импортировать его может только `dev`
  (сейчас `lighting-lab/lab.ts`).
- `player/app.tsx` и `player/store.ts` — единственная страница стенда сцен
  (`scenes.html`). Компактный вид — состояние того же `PlayerStore`
  (`?view=compact`), а не второй entry: `film.html` удалён, `film.ts`
  остаётся общей композицией глав. Переключение компактного вида не
  пересоздаёт плеер и не меняет сцену, время, скорость или звук.
- `fight/camera.ts` — `presentation`, общий алгоритм боевой камеры
  (fit/constrain/update, world↔screen, `FightCamera` для хоста). Его используют
  и боевой runtime, и `camera-lab`; обратной зависимости нет, production-граф
  не импортирует `camera-lab/main` или fixtures.
- `fight/cues.ts` — `presentation`, общий путь одноразовых игровых сигналов
  (имя + снятый контекст: позиция, направление, прицел) от события боя к его
  показу. Реестр не держит состояния сигнала, поэтому часы и сброс эффектов
  остаются у хоста; обработчик регистрирует `FightRenderer`, а не экран боя.
  Текущий сигнал — вспышка выстрела участкового. Памятка: [FIGHT_CUES.md](FIGHT_CUES.md).
- `fight/shell.ts` — единственный источник общей разметки арены, HUD и
  паузы для `fight.html`, `practice.html` и встроенного боя игры. Хосты
  передают свои секции (редактор, карточка упражнения, инструкции, шапка и
  футер); игровой `game/fight-screen.tsx` собирает оболочку из того же модуля
  без страничных секций, поэтому `fight.html?raw` больше не нужен.
- `fight/training.ts` и `fight/practice.ts` — `dev`, хотя живут рядом с боевым
  приложением: это DOM-код инструментов (редактор, панель тренировки, страница
  упражнений), а не представление игры. Их подключают только страницы
  инструментов через mount-контракты `createFightApp`; production-граф игры
  проверяет `tests/game-entry-graph.test.ts`.
- `lab-common/scenario-script.ts` — общие сценарные helpers лабораторий
  камеры и света (`ScriptBeat`, применение fixture-операций по tick, ввод на
  tick, постановка и сброс пары). Граница модуля — только механика битов: без
  DOM, WebGL, камеры, света и строк интерфейса; данные сценариев, keyframes и
  настройки остаются у лабораторий. Это `dev`-модуль: production его не
  импортирует, `getup-lab` со своим реактивным Director не переносится на
  beat-формат. Сброс пары всегда восстанавливает здоровье, защиту, transient-
  состояние бойцов, hitstop и ввод; счётчики комбо — политика владельца:
  lighting-lab очищает их (`clearCombo`), camera-lab сохраняет.
- `lab-common/lab-panel.ts` — общее раскрытие панели настроек A/B-лабораторий:
  на широком/landscape-экране панель открыта рядом со сравнением, на телефоне
  свёрнута и прокручивает содержимое внутри себя; явный выбор пользователя
  сохраняется при смене размера/ориентации. Модуль держит только состояние
  `<details>` и не знает данных, сценариев и рендера лаборатории.
- Вычисляемый `import(moduleId)` с `@vite-ignore` разрешён только слоям
  `node-tool`/`perf`; fixture-проверка остаётся в `tests/architecture.test.ts`.
- Общая часть предпросмотра изолированной сцены на паузе и в animation-viewer:
  `fight/scene-preview.ts` — `core` (плеер без DOM и уведомлений, общая постановка
  контакта); `fight/move-preview.ts` — `core`-фасад справочника; DEV-политики
  (марки, скорость, звук, каталог) остаются в `animation-viewer` (`dev`).
- `game/versus-match.ts` — `core`-редьюсер локального матча до двух побед:
  счёт по Seat после fade, ничья без очка, один живой launch-токен, явный вид
  контроллера p2 с проверкой AI-профиля и намерения launch/select/exit.
  Сессию боя и ввод устройств он не создаёт. Матч связан с одним разрешённым
  контекстом (`resolveVersusMatchup`): замороженные составы мест, контроллер p2
  и реестр дескрипторов, который редьюсер требует явно — внутренний вызов без
  контекста не откатывается к штатному реестру (#715); новое подтверждённое
  событие confirm создаёт новый контекст, устаревший результат раунда отсекается
  текущим launch-токеном. Правило `architecture/versus-context` проверяет
  арность этих вызовов исполняемо.
- `fight/matchup.ts` — `core`-резолвер одного матча боя: зарегистрированные
  места, контроллер каждого места и реестр-источник правил, замороженные против
  поздней мутации (#715). Его читает `FightSession.matchup` — тренировочная
  сессия видит собственные разрешённые правила, и кодек момента позже
  переиспользует тот же контекст.
- `game/settings.ts` — `core`-модель версионированного снимка настроек: defaults,
  разбор, слияние и копирование без DOM и storage. `game/controls.ts` — чистые
  клавиатурные и пад-профили: стандартные раскладки P1/P2 обоих устройств,
  нормализация, конфликты назначений и физические подписи клавиш и кнопок
  Standard mapping; адаптеры и справочники читают их из снимка на каждое
  событие, отдельного каталога подписей нет. Браузерная часть —
  `game/settings-store.ts` (localStorage, синхронизация языка, подписки),
  `game/settings-react.ts` (хук), `game/settings-screen.tsx` и
  `game/settings-controls.tsx` — `presentation`.
  Экран настроек и `fight.html` используют один снимок; второй модели хранения
  для языка, звука, хитбоксов или клавиш не добавлять. Контракт и операции
  камеры — [SETTINGS.md](SETTINGS.md).
- `game/campaign.ts` — `core`-кодек одного версионированного id главы; маршрут
  остаётся источником стадий. `game/campaign-store.ts` — `presentation`-доступ
  к отдельному ключу localStorage. Редьюсер истории хранит позицию главы в
  памяти и не читает storage.

Blanket `eslint-disable`/`ignore` для `core` или новых файлов не добавляются.
В конфиге игнорируются только `dist`, артефакты тестов и fixture-каталог
`tests/fixtures/architecture` (он исключён из `tsconfig` и не входит в Vite-граф).

## Как добавить модуль

1. Определите слой по обязанностям, а не по каталогу.
2. Добавьте точный путь в `FILES` (смешанный каталог) или используйте префикс
   (однородный каталог).
3. Если нужна новая разрешённая зависимость между слоями, измените матрицу
   `ALLOWED` и эту памятку; для нового поведения добавьте fixture-пример в
   `tests/architecture.test.ts`.
4. Запустите `npm run check` из `scene-lab/`.

Контракт правила проверяется на изолированных модулях в
`tests/architecture.test.ts`: разрешённые и запрещённые импорты, re-export,
литеральный и нелитеральный dynamic import, inline type imports, расширение/`/src/`,
ассеты, неизвестный файл, неизвестная цель, а также часы и случайность в `core`.
Fixture-модули не попадают в production bundle.

## Оставшиеся ограничения

- Классификация файловая, а не по отдельным экспортам: `presentation`-модуль
  с чистой функцией всё равно нельзя импортировать из `core`.
- Bare-пакеты разрешены в `presentation`/`dev`/`entry` без отдельного списка;
  пустой allowlist действует только для `core`/`shared`.
- `import.meta.glob` не анализируется (сейчас не используется). Перед введением
  такого сценария нужно добавить конкретное правило и тест.
- Тесты не подчиняются границам: они могут импортировать любые слои.
- Запрет часов/случайности в `core` разбирает прямые ссылки и статические формы
  (member, строковый computed-литерал, статические ключи деструктуризации,
  `new Date()`, `Date()`); произвольная рефлексия вроде `Reflect.get(Date, 'now')`
  или вычисляемые нелитеральные ключи не анализируются.

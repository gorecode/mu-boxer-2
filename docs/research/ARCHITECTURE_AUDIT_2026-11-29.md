# Технический аудит mu-boxer-2 — 29 ноября 2026

Статус: результаты исследования и **предлагаемая** архитектура. Это не принятое решение о переписывании проекта. Игровой код, ESLint, зависимости и очередь ранее захваченных задач не изменялись этим аудитом.

Проверенная ревизия: `a286d97b7b8ab46c839cd689ff47c95222a1c103` (`main`, feat(game): add story route and flow contract #34). Незамерженные реализации #31/#32 и следующие задачи не оценивались как готовый продукт. Срез — 38 production TS/TSX-файлов, 4450 физических строк. Большие данные сцен/графические исходники в это число не входят.

## Вывод

Уже пора закрепить границы симуляции, браузерных адаптеров, представления и DEV-инструментов и поэтапно разделить несколько обязанностей. Оснований вводить собственный Unity/GameObject engine или полноценный ECS сейчас не найдено. Два бойца с фиксированным порядком обновления хорошо выражаются обычными типизированными данными и явными функциями-системами.

Композиция нужна на уровне состояния/политик/представления, а не в виде произвольных Update у каждого компонента. Из FSD полезны направленные зависимости, локальные публичные API и независимость страниц/инструментов. Перенос семи стандартных папок FSD сам по себе не решит ownership состояния боя.

Это архитектурное заключение по коду и ограниченным экспериментам, не доказательство отсутствия всех дефектов, оптимальной производительности или удобства игры на физическом устройстве.

## Что уже сделано хорошо

- `fight/model.ts` можно исполнять в Node без Canvas/DOM. Время передаётся явно, `stepFight` проверяет dt. Это основа воспроизводимых сценариев и существующих unit-тестов.
- Контакты обоих бойцов собираются до применения урона (`model.ts:426`), поэтому размен не зависит от того, чей урон применили первым. При рефакторинге этот порядок — контракт, а не случайная деталь.
- Runtime imports в изученном статическом графе ацикличны. Есть type-only обратные связи с model; они не являются JS-циклами.
- Модель, геометрия и renderer используют общие фазы/зоны. Общие чистые выборщики кадров помогают сохранять совпадение видимой позы и hurtbox. Их нельзя механически объявить «чисто графическим слоем» и отрезать от геометрии.
- У `PlayerStore` уже есть `PlayerServices`, connect/disconnect, abort загрузки и освобождение анимаций (`player/store.ts:23,149,168`). Это пригодный местный образец разделения среды и логики; новый DI-контейнер для этого не нужен.
- Новый игровой `game/flow.ts` использует discriminated union и токены запусков для запоздалых callbacks. Можно сохранить его в качестве владельца маршрута, не размазывая переходы по страницам.
- Есть unit и browser coverage настоящих keyboard/pointer inputs, hit/block/whiff, паузы, загрузочных ошибок, кадров и KO. CI уже запускает typecheck/lint/tests/build/browser и проверяет гидратацию LFS. Защитные проверки не требуется начинать с нуля.

## Риски и свидетельства

| Приоритет | Установлено | Почему это мешает следующим задачам | Минимальное направление |
|---|---|---|---|
| Высокий | `fight/model.ts:12–29,139–294,301–431` содержит типы, распознавание/буферы, control, Worker AI, движение, контакты, round lifecycle и training state | Изменения #35/#46/#52/#53 конкурируют за один контракт и файл; порядок вызовов легко нарушить | Сохранить один явный step orchestrator; выделять policy, contacts/reactions и motion по одной ответственности без изменения порядка шага |
| Высокий | `moves.ts:25,179–192`: изменяемый module-level `moves`; editor мутирует cels, доступные всем Fight | Нельзя иметь два независимых набора настроек на странице; snapshot состояния не фиксирует определения; будущие A/B/повторы могут зависеть от чужого редактора | Неизменяемый baseline каталога + явный каталог/профиль сессии; редактор создаёт валидный кандидат и атомарно заменяет профиль через API |
| Высокий | `main.ts:33,58–71` использует собственную историю directions и `performance.now`; `model.ts:110–136` тоже распознаёт команды по `s.time` | Две истории и два времени могут расходиться на паузе/hitstop. Конкретный пользовательский дефект этим аудитом не приписывается этой причине | #35 уже отвечает за один recognizer; после её завершения архитектурно закрепить единственный путь normalize→history→command→accept |
| Средний | `training.ts:47–80` напрямую очищает/назначает поля Fight/Fighter, `render.ts:6` получает полный mutable Fight | Любой новый UI может не сбросить новые поля переноса/подъёма; типы не мешают renderer изменить симуляцию | Узкие validated training operations и read-only view для представления; fixtures остаются в tests, не в production globals |
| Средний | Gameplay и кадры привязаны к специальным индексам: ram `model.ts:79–80,183–191`, `boxer-animation.ts:39–61`, `moves.ts:157–175` | Даже допустимая правка фаз может затронуть другую смысловую привязку. Общие фазы полезны, но числовые ссылки разбросаны | Сначала именованные точки/ID контактов и общий чистый sample позы, затем данные для root motion там, где это реально повторяется; без универсального DSL |
| Средний | `fight/main.ts` выполняется при импорте, захватывает document, регистрирует handlers и запускает rAF (`15–35,240–303`); `FightAudio` находится в `render.ts:272` | Импорт bootstrap в лабораторию запускает посторонний бой. Несколько lifecycle владельцев дадут дублирование ввода/звука/циклов | Извлекаемый mount/session с dispose; entrypoint только создаёт его; отдельные audio/assets/render адаптеры при первом реальном переиспользовании |
| Средний | ESLint сейчас только recommended typescript-eslint + React hooks; нет import boundaries, typed promise rules, запрета среды в core | Агент может добавить React/DOM/tools в модель или импортировать bootstrap без ошибки линтера | Сначала небольшое число ошибок на конкретные границы, затем расширять классификацию |

Глобальный каталог проверен минимальным экспериментом: созданы два Fight, после `editCel('jab',0,{duration:.2})` общий startup меняется с .08 на .2, собственного каталога у Fight нет. **Сейчас это документированное поведение редактора в пределах страницы, а не неожиданная регрессия.** Риск возникает при независимых сессиях/профилях. После эксперимента каталог восстановлен, файловые изменения отсутствуют.

### Измерения сложности — указатели, не доказательства дефекта

Временный ESLint override `complexity: ['warn',0]` использован только для измерения, не добавлен в конфиг:

| Функция | Файл:строка | ESLint complexity |
|---|---|---:|
| update | fight/main.ts:92 | 90 |
| reduceFlow | game/flow.ts:134 | 90 |
| control | fight/model.ts:139 | 89 |
| ai | fight/model.ts:210 | 85 |
| fighter | fight/render.ts:119 | 63 |
| Stage | player/app.tsx:17 | 41 |
| readInput | fight/model.ts:110 | 36 |
| applyContact | fight/model.ts:321 | 31 |

`reduceFlow` — разбор конечного набора событий с guards; его число не обосновывает произвольное дробление switch. У control/ai/update число согласуется с наблюдаемым смешением обязанностей. Физические строки также обманчивы: model — 431 строка/28 КБ, app — 448 строк/15 КБ; много операций сжато на одной строке. Нельзя лечить это одним `max-lines`.

## Компоненты и ECS

В Unity GameObject служит контейнером компонентов; ECS отдельно описывает entities/data/systems. Для нас полезно отделить данные от поведения и выбирать явные политики. Из описания Unity не следует, что собственный контейнер компонентов решит наши проблемы ownership/lifecycle.

Предлагаемая лёгкая композиция:

- Данные `FighterState`: группы transform/motion, action, health/guard, reaction/knockdown. На первом шаге можно сохранить плоское хранение/совместимость, выделив типы и владельцев. Не менять все тесты ради красивого вложенного объекта.
- Непересекающиеся состояния action/knockdown/getup описывать явными вариантами; hitstop и другие ортогональные состояния не загонять в огромный декартов FSM.
- Неизменяемая `FighterDefinition`: допустимые move IDs, ссылки на утверждённые frame sets/регистрацию и policy; рабочие таймеры не живут в definition.
- Явные функции-системы: input/control, motion, AI policy, contacts/reactions, round. Один orchestrator определяет порядок, таймеры и сбор событий.
- Canvas/WebGL/audio читают состояние/представление и события. Они не решают попадание, не уменьшают HP и не продвигают симуляцию.

Полноценный ECS стоит повторно рассматривать, если появятся многочисленные динамические сущности/эффекты с реально независимыми наборами поведения или измеренный выигрыш массовой обработки. Наличие двух разных бойцов само по себе этого требования не создаёт. Не нужны сейчас reflection/registry/GetComponent, собственный scene graph/editor, service locator, произвольные component Update и всеобщая event bus вместо прямых вызовов.

## Предлагаемые зависимости модулей

Имена будущих папок иллюстрируют ответственность; это не требование одним PR переименовать весь `src`.

```mermaid
flowchart TD
  game[Игровая оболочка] --> session[Сессия боя]
  tools[DEV и упражнения] --> api[Публичные операции и наблюдение]
  api --> session
  session --> simulation[Явный шаг симуляции]
  session --> adapters[Ввод, Canvas/WebGL, audio, assets]
  simulation --> domain[Типы, definitions, commands, geometry]
  adapters --> view[Read-only view и события]
  view --> domain
```

Практический вариант:

- `combat/domain/*`: types, definitions, commands, phase/geometry и общие **чистые** правила выбора поз, влияющие на hurtbox. Без DOM/Node/React/MobX/GSAP/Canvas/WebGL.
- `combat/simulation/*`: step, control, motion, contacts/reactions, round, Worker policy. Импортирует domain; правила порядка шага видны в step.
- `combat/session/*`: экземпляр боя, каталог, управление pause/reset/step/replace, выдача read-only snapshot/events. Общий lifecycle; зависимости среды передаются небольшими ports только при реальной необходимости.
- `combat/browser/*` и `combat/presentation/*`: input devices, clock/scheduler, asset loader, canvas/webgl/audio/HUD. Сопоставляют браузер и semantic input/view. Никаких изменений мира из draw.
- `game/*`: сюжетный маршрут и интеграция lifecycle адаптеров. Не знает тренировочных drag/undo/fixtures.
- `tools/*`: training/editor/viewer/labs; используют разрешённый API. Production core/game не импортируют tools. Игровые упражнения могут иметь отдельный page/controller на том же API.
- Entry files только собирают зависимости и mount/dispose; другие модули их не импортируют. API контекстный, без общего barrel, экспортирующего всё из всех слоёв.

Текущие файлы кат-сцен и `player/*` сохраняются; переезд всех scene definitions не является условием исправления боёвки. Можно сначала выразить границы glob-группами существующих файлов. Type-only обратные зависимости лучше постепенно устранить выносом нейтральных типов; они не оправдывают runtime-импорт high-level bootstrap.

Важный контракт миграции step: порядок чтения ввода/часов, body/control/AI, separation, **сбор двух contacts**, применение обоих, финальная separation/finish и выбор walk не меняется в «чистом» рефакторинге. Явное продуктовое изменение в этой последовательности — отдельная задача с тестом поведения.

## Какие правила включать

| Область | Правило/проверка | Что ловит и предел |
|---|---|---|
| Архитектурные группы | `eslint-plugin-boundaries`: `dependencies`, `no-unknown-files`, `no-unknown-dependencies`; `no-ignored-dependencies` после явной классификации | Запрещённые направления, неизвестные пути/модули. Начинать с ограниченного combat/tools scope, не включать весь legacy мир через широкое исключение |
| Core | `no-restricted-imports` для React/MobX/GSAP/browser/Node/test packages | Полезный простой запрет; штатное правило проверяет static imports/re-exports, **не закрывает dynamic import**. Для разрешённых локальных путей нужен resolver-aware boundary rule |
| Core | `no-restricted-globals` и `no-restricted-properties` для browser API/`Math.random`/`Date.now`/`performance.now`, плюс запрет `new Date` как скрытых часов | Помогает удержать simulation pure. Учитывать `globalThis.*`; alias/reflective access и скрытая нечистота внутри разрешённого helper требуют анализа/тестов. Это не формальное доказательство детерминизма |
| Код с Promise | Typed `@typescript-eslint/no-floating-promises`; адресно `no-misused-promises` | Нужен parser projectService и проверка времени lint. `void promise` само по себе не обрабатывает rejection — согласовать явные safe wrappers/catch |
| State/variants | `@typescript-eslint/switch-exhaustiveness-check`, `consistent-type-imports` | Новые виды событий не теряются и type-only связи видны. Не добавлять default, который прячет пропущенный вариант |
| Browser runtime | Запрет импортов `tests`, Node API и bootstrap; tools только через узкий API | Playwright fixtures/прямые entry imports не проникают в игру. Public API не должен отдавать mutable internals под другим именем |
| Упорядоченный core graph | Runtime cycle check с TypeScript-aware resolution | Layer DAG не исключает циклы внутри слоя. Нужна отдельная проверка всех runtime import/re-export/dynamic literal edges; type-only edges учитывать отдельно |
| Сложность | `complexity`, `max-depth`, `max-lines-per-function` как адресные сигналы/лимиты для новых небольших модулей | Не включать одинаковый порог 20 для reducer/data tables и всего legacy. Не дробить в тривиальные forwarding helpers ради числа |

Не добавлять ещё один инструмент проверки границ FSD параллельно с boundaries без реального пробела. Одного resolver-aware механизма для направлений достаточно. Для runtime cycles можно выбрать подходящий существующий TS-aware lint/dependency checker после отдельной проверки; в аудит не установлен непроверенный второй plugin.

### Проверка выполнимости правил

В отдельном `/tmp` установлен `eslint-plugin-boundaries@7.4.5` с `eslint@10.15.0`. Проверены пять разрешённых и пять запрещённых файлов. Корректно обнаружены core→renderer static import, re-export из tools, literal dynamic import, window/Math.random/Date.now, неизвестный файл; допустимые связи прошли. Использованы актуальные `policies` и object selectors, а не deprecated `element-types`/legacy descriptor syntax. Ни package.json, ни lockfile приложения не менялись.

Это проверка JS fixtures на установленном ESLint. Она **ещё не подтверждает** работу всех наших TS aliases, type-only imports, вычисляемых dynamic imports, CSS/GLSL imports и исключений. Перед включением в проект нужен маленький тестовый набор именно этих случаев и запуск на текущем графе. Вычисляемый import нельзя считать разрешённым только потому, что resolver его не увидел: внутри core он запрещён отдельной политикой/AST rule.

Ключевая часть проверенного конфигурационного подхода (схема для будущих папок, не готовый drop-in к нынешнему репозиторию):

```js
{
  plugins: { boundaries },
  settings: {
    'boundaries/elements': [
      { type: 'core', pattern: 'core' },
      { type: 'render', pattern: 'render' },
      { type: 'tools', pattern: 'tools' },
    ],
  },
  rules: {
    'boundaries/dependencies': ['error', {
      default: 'allow',
      policies: [{
        from: { element: { type: 'core' } },
        disallow: [{ to: { element: { type: ['render', 'tools'] } } }],
      }],
    }],
    'boundaries/no-unknown-files': 'error',
    'boundaries/no-unknown-dependencies': 'error',
  },
}
```

Сначала небольшая явная матрица. При переходе к default-deny перечислить разрешённые связи и убедиться, что ни новый файл, ни alias/реэкспорт не обходят классификацию. Ошибки boundaries должны быть errors, а не бессрочными warnings. Исключение — конкретный путь с основанием и ограниченным scope, не `eslint-disable` на весь core.

### Что показало пробное усиление типов

Временный type-aware lint четырёх правил (`no-floating-promises`, `no-misused-promises`, `switch-exhaustiveness-check`, `no-unnecessary-type-assertion`) дал два сообщения `no-misused-promises` в async click handlers `fight/main.ts:226,233`. Оба тела имеют try/catch; это **не установленный баг с необработанным rejection**. Остальные три правила на этом source-срезе сообщений не дали.

Пробное `tsc --noEmit --noUncheckedIndexedAccess` дало **479 diagnostics по src/tests**. Это объём миграции при включении флага, не 479 доказанных runtime-багов. Включать глобально сейчас с массовым добавлением `!` вредно. Сначала убрать подтверждённые unchecked внешние данные и описать непустые tuple/validated indexes; более строгий режим вводить ограниченно и постепенно.

## Порядок внедрения без остановки роя

1. **Сейчас: границы и архитектурный контракт.** Короткий `docs/ARCHITECTURE.md`, explicit matrix и небольшой конфиг, закрывающий новые нарушения в текущей структуре. Не совмещать с wholesale rename. Новые tools/labs используют модель и разрешённые operations; не импортируют bootstrap.
2. **После #32/#35: экземпляр сессии и ввод.** Не переписывать действующую работу агентов. Взять готовый mount/adapter, закрепить dispose/сброс ввода, один recognizer; отделить аудио/asset loader по фактическому переиспользованию #39/#40/#44/#54.
3. **Перед независимыми профилями #47/#48: catalog ownership.** Передать профиль сессии явно, immutable baseline, общий проверяемый codec; UI не мутирует singleton. Если задачи уже захвачены — согласовать контракт в их ТЗ/свежем main, не параллельно переписывать moves.
4. **С учётом #46/#52/#53: системы и state transitions.** Выделить AI policy/contacts/motion последовательно, сохранить порядок и поведение. Тестовые traces на обе стороны/стены, hit/block/whiff, trades, pause/hitstop/KO и snapshot сравниваются до/после.
5. **Расширять правила по мере переезда.** Новые каталоги полностью классифицированы; runtime cycles запрещены; удалять временные точечные legacy исключения после миграции. Не заставлять художника менять pipeline или переносить все кат-сцены ради линтера.

Это рекомендации для последующей реализации. Аудит не создаёт дополнительные архитектурные issues и не меняет зависимости уже выданных задач без отдельного поручения. Весь проект замораживать до рефакторинга не требуется.

## Проверки и ограничения

- Отдельный checkout/worktree от проверенного main; Node v24.22.2, npm ci из существующего lockfile.
- `npm run check`: **PASS**, typecheck + текущий lint + **305 unit tests** + production build, 18.83 с в этой среде. Это baseline текущих правил, не новых предлагаемых правил.
- Browser: отдельный production preview, `reuseExistingServer:false`, порт 4297 и base `/mu-boxer-2/`. Выбранные существующие сценарии fight/fight-lab/fight-ending/kick-specials, desktop + эмулированный mobile: **58/58 PASS**, 322.31 с (5.3 мин). Прогон использовал настоящие production assets/renderer и keyboard/pointer inputs; browser clock контролируемый, не замер физической задержки.
- Статический граф импортов: все 38 production TS/TSX, relative static imports/re-exports, type-only отдельно; runtime-циклов не найдено. Это не анализ произвольного runtime-loading/рефлексии.
- Два диагностических lint/type probes, проверка изоляции каталога и изолированная проверка boundary plugin описаны выше. Временно включённые диагностические правила/flags не меняли проверенный проект.
- Не проводились полный browser suite всех кат-сцен, тест на физическом телефоне/геймпаде/GPU, замер физического input latency, баланс плейтестом или performance profiling. Часть этих работ уже поставлена отдельными задачами. Ни зелёный baseline, ни линтер не доказывают художественное качество анимации или баланс.

Численные результаты и диагностические сообщения: [машиночитаемый срез](architecture-audit-2026-11-29.json). Временные полные логи/пробы находятся на VPS в `/tmp/mu-boxer-architecture-audit/`; файл отчёта не зависит от их сохранности.

## Первичные источники

Проверены 29 ноября 2026; рекомендации по нашему коду — вывод аудита, не предписание этих источников.

- [Unity 6: GameObjects](https://docs.unity3d.com/6000.0/Documentation/Manual/GameObjects.html): контейнер и композиция компонентов.
- [Unity Entities 1.3: ECS concepts](https://docs.unity3d.com/Packages/com.unity.entities@1.3/manual/concepts-intro.html): entities/data/systems, отдельный архитектурный подход.
- [Feature-Sliced Design: Layers](https://feature-sliced.design/docs/reference): направления импортов и исключения App/Shared; все слои не обязательны.
- [JS Boundaries: правила](https://www.jsboundaries.dev/docs/rules/) и [settings](https://www.jsboundaries.dev/docs/settings/): классификация, dependencies, unknown files, способы импортов. Версия подтверждена npm registry и локальным fixture-прогоном.
- [ESLint: no-restricted-imports](https://eslint.org/docs/latest/rules/no-restricted-imports): static imports only; одно это правило не закрывает dynamic import.
- [typescript-eslint: no-floating-promises](https://typescript-eslint.io/rules/no-floating-promises/) и [no-misused-promises](https://typescript-eslint.io/rules/no-misused-promises/): typed lint и границы того, что он устанавливает.

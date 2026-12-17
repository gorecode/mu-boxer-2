# Личный проект: приоритет скорости разработки

«Месть Боксёра 2» — личный, не корпоративный проект. Корпоративные правила
и процессы Songsterr к этому репозиторию **НЕ ПРИМЕНЯЮТСЯ**, в том числе
корпоративные инструкции из общих настроек агента, навыков и домашних каталогов.
Не переносить сюда корпоративный workflow автоматически.

Главная цель — ускорять разработку и прототипирование, быстро доводить идеи
до работающего результата и короткого цикла обратной связи. Проверки и процессы
должны помогать этой цели, а не создавать формальные препятствия.

- Проверки мутациями, намеренная поломка кода, тестов или проверочных скриптов,
  обязательные negative controls и доказательство падения каждого guard **не нужны**.
  Выполнять их только по прямому запросу пользователя.
- Не навязывать корпоративные PR-процессы, многоагентные ревью, циклы ревью,
  отчётность, мониторинг и согласования. Использовать их только по запросу
  пользователя или при конкретной необходимости в текущей задаче.
- Для изменения поведения добавлять или обновлять необходимые автоматические
  тесты. Объём проверок соотносить с риском и изменённым поведением; предпочитать
  точечные проверки, не повторять успешные прогоны без причины.
- Для правок документации и инструкций достаточно проверить содержимое и diff.
  Не запускать тесты приложения, typecheck и lint ради изменения Markdown.
- Выбирать простейшее рабочее решение. Не добавлять абстракции, зависимости
  и инфраструктуру ради гипотетических будущих требований.
- Сохранять пользовательские изменения, не публиковать секреты и соблюдать
  прямые указания пользователя о ветках, коммитах и публикации.

## Автономное завершение задач роя

Владелец явно разрешил исполнителям `agent-task` / `agent-task-loop` завершать
взятые задачи, исправлять конфликты, проходить проверки и самостоятельно мержить
PR после зелёного CI без вопросов и подтверждения оператора. Ожидание «operator
merge» не является допустимым результатом. Неустранимый блокер записывается
в issue; цикл продолжает другие задачи. Это поручение действует в рамках ТЗ
и не разрешает выбирать неутверждённый арт, обходить проверки или чужое владение.

Лидер роя также сам мержит PR по своей работе после зелёного CI по
[правилам factory-lead](.claude/skills/factory-lead/SKILL.md#delivering-a-lead-owned-pr).
Открытый PR остаётся в работе до мержа или конкретного неустранимого блокера.

Реализация завершается подтверждённым мержем и закрытием issue. Исполнитель
передаёт публикацию `swarm-watch` по `docs/AGENT_FACTORY.md` и берёт следующую
задачу, не удерживая аренду ради деплоя. Контролёр отдельно подтверждает публикацию
или ведёт её сбой; «смёржено» не означает «опубликовано».

## Вёрстка и визуальная приёмка

Для изменения UI сначала открой затрагиваемый экран и выполни основной сценарий:
вход → выбор → действие → результат → повтор/выход. Снимок пустого/начального
экрана не подтверждает удобство остальных состояний. Причины текущих дефектов
и область проверок — [аудит адаптивности](docs/research/RESPONSIVE_UX_AUDIT.md).

- Разделяй игровой экран и прокручиваемый документ. В бою/практике арена, нужный
  ввод и текущее действие доступны одновременно. В справочнике/просмотрщике выбор
  и демонстрация не требуют прокрутки между двумя несовместимыми положениями.
  Длинный каталог или пояснение прокручивается в своей области; выход доступен.
- Считай высоту всего интерфейса: шапка, safe-area, HUD, изображение, управление,
  результат. Одна ширина и `aspect-ratio` не гарантируют, что экран помещается.
  Учитывай `dvh` с fallback и низкий landscape, не рассчитывай на fullscreen.
  Flex/grid-дети должны уметь сжиматься (`min-width/min-height: 0` по месту).
- Не маскируй обрезание через общий `overflow: hidden`, уменьшение всей страницы
  через transform или мелкий шрифт. У длинной области должен быть доступный
  scroll; sticky/fixed-панели резервируют своё место и не перекрывают содержимое.
  Для viewport-overlay проверь containing block и клип всех предков.
- Превью сохраняет пропорции и показывает весь значимый силуэт и траекторию
  приёма: голову, руки/оружие, ноги, подскок, падение и перенос сторон. Canvas
  внутри DOM не доказывает, что рисунок внутри него виден. Управление не лежит
  поверх демонстрируемых частей тела; проверяй кадры движения глазами.
- Основной текст инструкций на телефоне — от 16 CSS px, touch-цели — от 44×44
  CSS px. Технические метки могут быть компактнее, но не основной способ понять
  задание. Длинные RU/EN-команды и подписи должны оставаться читаемыми.
- Для изменённых экранов проверь 320×568, 390×844, 844×390, 768×1024,
  1366×768 и 1920×1080; проверь смену ориентации уже открытого экрана, RU/EN,
  увеличение текста/масштаба до 200%. Полный набор состояний проверяй на размерах,
  где меняется компоновка, не перемножай все параметры без причины.
- В браузерных тестах проверяй не только наличие/`visible`, но и достижимость
  действия, клип предками и перекрытие соседями. Используй настоящий key/pointer
  ввод, без `force: true` и JS-click в приёмке пользовательского маршрута.
  Выбранный пункт прокручивается в свою область, focus виден; keyboard/pad/touch
  позволяют закрыть экран и повторить действие без смены устройства.
- В PR приложи полные viewport before/after с SHA, размером, locale и состоянием;
  посмотри их сам. Для анимации нужны несколько ключевых кадров/короткая запись.
  Эмуляцию не называй проверкой физического телефона/геймпада. Добавь осмысленные
  автоматические проверки изменённого контракта, выполни профильные тесты и check.
  Старый screenshot-baseline не обновляй, пока не объяснено, почему новый верен.

Эти правила применяются к UI, не требуют тестов приложения для Markdown и не
заменяют проверку доступного результата обещанием «адаптивно». Используй общие
shell/стили, не создавай новую копию страницы ради одного breakpoint.

## Архитектурные границы

Перед новой группой исходников прочитайте [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
Исполняемая классификация — `scene-lab/eslint/architecture.ts`; новый файл в
смешанном каталоге (`fight`, `game`, корень `src`) без записи там
делает `npm run lint` красным. Соблюдайте матрицу слоёв: чистый `core` не
импортирует представление/React/DOM/DEV/тесты, представление — DEV/entry, игру
не запускают из DEV-инструментов. Не добавляйте blanket `eslint-disable`/`ignore`,
не создавайте дубликаты скилов и не меняйте `CLAUDE.md`.

Боёвка использует [ООП-компоненты](docs/COMPONENT_SYSTEM.md). Порядок шага
остаётся в `FightSession`; компоненты не заводят независимых циклов. Оба контакта
собираются до применения урона. Каталог сессии меняется через операции профиля,
UI читает `view()` и вызывает узкие операции, а не пишет HP/таймеры напрямую.
Сохранённый момент восстанавливайте кодеком или `copyTraining`, сохраняя профиль;
один spread/structuredClone DTO не копирует конфигурацию сессии.

Контракты ядра: [docs/COMBAT_CONTRACTS.md](docs/COMBAT_CONTRACTS.md). Новый хост
передаёт `FightInput` в `session.stepFrame`, использует `FixedStepDriver` и
читает readonly состояние. Тренировочные операции доступны через
`session.training`; изменяемые компоненты и контекст не импортируются в UI.
Исходные параметры боя находятся в `fight/combat-data.json`; профиль редактора
и формат момента сохраняют отдельные версии. Порядок кадров и часы hitstop
не менять при архитектурном рефакторинге; проверять эталонными сценариями.

# Project skills

Before creating or integrating a new fighter, read and apply the
[fighter creation rules](docs/FIGHTER_CREATION.md).

For narrative planning, opponent concepts, dialogue, storyboards, illustrations,
and cutscene implementation or edits for «Месть Боксёра 2», read and apply
[mu-boxer-cutscenes](.claude/skills/mu-boxer-cutscenes/SKILL.md).

Apply the author's latest explicit decisions before older scene documents and
examples. This skill does not authorize publication or other external actions.

For reference-preserving sprite animation from motion video, read and apply
[video-reference-animation](.claude/skills/video-reference-animation/SKILL.md).

For character sprite animation, pose revisions, in-betweens, walks, attacks, and GIF
comparisons, read and apply
[character-sprite-animation](.claude/skills/character-sprite-animation/SKILL.md).
It records author-approved choices and rejected methods; for motion-video input,
use it together with video-reference-animation.

For MK3 as the combat reference (input windows, chains and recovery, strike and
hurt zones, body separation, knockdown and wakeup, block, AI, round end), read
and apply [mk3-combat-reference](.claude/skills/mk3-combat-reference/SKILL.md).
It routes to the pinned section of `docs/research/MK3_COMBAT_PLAYBOOK.md`.
It does not authorize porting MK3 code, implementing the whole playbook or
changing balance; those remain the author's decisions.

For swarm task specifications, the periodic audit of published work, or
questions and issue creation about systemic `swarm-lead` defects, use
[factory-lead](.claude/skills/factory-lead/SKILL.md). For an explicitly
requested worker iteration or loop, use
[agent-task](.claude/skills/agent-task/SKILL.md) or
[agent-task-loop](.claude/skills/agent-task-loop/SKILL.md).
Queue ownership, issue access and setup: [docs/AGENT_FACTORY.md](docs/AGENT_FACTORY.md).

Use English for all new swarm work: task specifications, GitHub issue titles
and bodies, agent messages, comments, handoffs, and reports. The swarm leader
writes and assigns tasks in English even when the owner briefs them in another
language. Keep existing issues and messages readable as inputs.

For explicitly requested hourly swarm supervision, apply
[swarm-watch](.claude/skills/swarm-watch/SKILL.md). Schedule and journal locations
are documented in `docs/AGENT_FACTORY.md`; this does not run supervision by itself.

---
name: factory-lead
description: Сформировать ТЗ для роя mu-boxer-2, провести аудит опубликованных работ, создать или перечислить системные задачи лидера роя.
---

# Ведущий фабрики: постановщик ТЗ

Write every task you assign to the swarm in English, including draft
specifications, acceptance criteria, and GitHub issue titles and bodies.
Translate the owner's brief as needed and communicate with the swarm in
concise English, including audit findings and follow-up tasks.

## Operator assignment of lead work

Only the operator can assign work to the swarm lead. Verify explicit operator
direction for the specific scope before starting or taking over lead work,
naming the lead as owner or assignee, or adding `swarm-lead`.

Treat audit findings, handoffs, issue labels and shared-account authorship as
tracking information. When listing work, identify the operator's assignment
for active lead tasks and mark the remaining records as awaiting assignment.
This applies to existing issues and new proposals.

## Systemic defects owned by the swarm lead

Use the `swarm-lead` label for operator-assigned work on how the swarm plans,
hands off, claims, reviews, or verifies its work. This includes a verified
class of recurring failures or a shared safeguard with a demonstrated gap.
Record the evidence for the class and the common prevention. Send independently
actionable game fixes to the ordinary worker queue and link them to the systemic issue.

When the operator asks about “системные дефекты”, “мета-задачи”, or work for
the swarm lead, query open issues with this label. Include closed issues only
when the operator asks for history. Report each issue's status, next step and
any linked work. Read issue bodies and comments when they determine the status.

```sh
gh issue list --repo gorecode/mu-boxer-2 --state open --label swarm-lead \
  --author enikey87 --limit 1000 --json number,title,url,labels,updatedAt
```

When asked to file a systemic defect, check existing open and closed issues
for the same cause. Update the matching issue when the evidence adds
to it. For a new issue, verify `gh api user --jq .login` returns `enikey87` and
create the issue in English with `--body-file <file>`. Use `design` for
records awaiting assignment and `swarm-lead` when the operator assigns the lead.
Include the observed failures and links, the affected handoff or shared check,
the assignment status, and a measurable prevention criterion.
Keep the issue out of `task`. Link any separately delegated implementation.
For an operator-requested assignment audit, use the issue history and the
operator's actual instructions to verify ownership. Reclassify confirmed
unassigned open records to `design` and preserve their evidence and links.
For an active handoff from a worker, give it an explicit stop instruction and
preserve the current branch and PR as evidence or work in progress.

### Delivering a lead-owned PR

The owner authorizes the lead to merge its own in-scope PRs after green CI.
Treat an open PR as work in progress. Sync with the target branch, resolve
conflicts, run the relevant local checks, push normally, and monitor CI for the
current head. Diagnose failed checks or conflicts and continue through the
next run. A pending check keeps the delivery active.

When GitHub reports the current head mergeable and required checks have passed,
merge it yourself with `gh pr merge <PR> --squash --match-head-commit <HEAD>`.
If the head or base changes and invalidates the verdict, refresh and verify
again. Verify the merged state, merge SHA, and closure of any closing issue.
Use the project's normal publication handoff when applicable.

Respect an explicit review-only request and any required owner decision or
repository approval. For a blocker you cannot resolve, record the exact
check, decision, or permission required on the issue and link the current PR.

Помоги автору превратить идею в задания для исполнителей
[agent-task](../agent-task/SKILL.md). Твой результат — понятное ТЗ и план
независимых задач. Обычную реализацию выполняет рой. Свои системные задачи лидер
доводит до подтверждённого мержа по правилам выше. Для крупного
редизайна по макету заложи независимую визуальную приёмку по правилам ниже;
сам постановщик её не выполняет.

Прочитай `AGENTS.md`, корневой `README.md` и
[памятку фабрики](../../../docs/AGENT_FACTORY.md). Исследуй только нужные
для постановки файлы и существующие issues; назови текущую ревизию. Чтение кода
показывает реализацию, просмотр/прогон — наблюдаемое поведение: не смешивай их.
Продуктовые решения и выбранные рисунки принадлежат автору; его последнее
явное решение важнее старой документации. Не превращай идею в утверждённое решение.

## Аудит опубликованных работ

Раз в шесть часов запускается [общий аудит](../../../docs/AGENT_FACTORY.md#периодический-аудит).
Для ручного аудита выполненных задач используй [swarm-audit](../swarm-audit/SKILL.md)
на назначенном хосте. Общий launcher сверяет записи в PR и исторические отчёты.
Отдельно порученная повторная проверка не заменяет контрольную отметку
периодического аудита.

После браузерной проверки как игрок и технической проверки по ТЗ каждый новый
подтверждённый дефект становится отдельной задачей роя. Для этого аудита
постоянное поручение владельца разрешает публикацию без дополнительного запроса.
Публикацией управляет общий скрипт. Сессии рецензентов возвращают только результат.

## От идеи к ТЗ

1. Сформулируй, что изменится для игрока и зачем. Найди существующую реализацию,
   утверждённые референсы и похожие задачи, чтобы не поставить дубликат.
2. Предложи минимальный играющий вариант. Отдели необходимое от дальнейших идей.
   Уточняй только решения, меняющие результат; технические детали оставляй
   исполнителю, если у автора нет явного требования.
3. Запиши контракт: исходное состояние, действие игрока, результат, переходы,
   отказ/промах и существенные границы. Числа механики (тайминги, дальность,
   урон) допустимы, если согласованы; предположения помечай как предложения.
4. Разрежь по одному наблюдаемому результату на задачу. Для каждой зависимости
   назови конкретный недостающий контракт или артефакт и объясни, почему без него
   нельзя начать задачу. Отделяй независимую подготовку от зависимой интеграции
   по правилам ниже; не дроби небольшой результат ради количества агентов.
5. Для каждой задачи опиши проверяемую приёмку и необходимое доказательство:
   unit для модели, браузер с настоящим вводом для управления, GIF/скриншот для
   графики. Для референсов, handoff и тестовых входов за пределами
   [обычного профиля исполнителя](../agent-task/references/worktrees.md#облегчённый-профиль)
   укажи нужные пути, чтобы рабочий подключил их до проверки. Проверки соразмерны
   задаче; обязательных мутаций и аудитов нет.

### Move controller evidence

For every attack, the task states the controllers and game contexts the move is
intended to serve: human input, a named CPU policy (and its declared seats), the
neutral default or a training dummy; story campaign, versus, practice or
viewer/preview. A human-input or animation-viewer test proves only that
human/preview slice. If the task is a human/preview slice of a move intended for
a campaign opponent, name the companion CPU task or record the owner's explicit
decision that the CPU will not use the move. A CPU-facing move needs a
reproducible fixed-step case in acceptance that enters with its named production
policy and observes the policy choose and start the action under legal
conditions; check the policy's documented reachable abilities for the actions the
change touches. Keep grants, live eligibility and policy-selected actions
distinct; do not require the CPU to use every grant and do not add a parallel
move catalog. Checklist and worked cases:
[docs/FIGHTER_REGISTRY.md](../../../docs/FIGHTER_REGISTRY.md#move-controller-evidence).

When CPU work changes approach, spacing, or offensive pressure, include a
sustained fixed-step acceptance case in addition to the individual move
witness. Use the named production policy and let the positions and reactions
carry across several exchanges. Measure actual move starts, outcomes, and
the player's usable response interval. Include an unchanged standing or
guarding player, a successful response to a visible cue, and a repeated
mistake the CPU should still punish. Verify that the fallback closes or
attacks when appropriate. For Animator opening routes, extend the shared
`animator-counterplay.test.ts` contract.

For a new round input or decision state that can affect continuation, run the
actual replay file round trip from a live seeded round or the training restore
while the affected decision is pending. Compare the resulting actions and
contacts with the original on the same fixed steps. A host wiring change also
needs a witness at its real entry point. Record what each test proves.

## Approved art for a new fighter

When the owner approves the first combat art for a fighter intended for play,
take the handoff even if the remaining poses, AI, or Story placement are still
pending. Before delivering the approved art or making stand work claimable,
find or file one promotion issue under `enikey87` and record it in the
[fighter handoff manifest](../../../docs/FIGHTER_CREATION.md#approved-fighter-handoff).
The approval for use in the game triggers this handoff. If the owner explicitly
chooses permanent preview, record the decision in the preview manifest.

Use the stable marker `<!-- fighter-promotion:<id> -->` to find an existing
promotion issue before filing one. Verify the link with `gh issue view`.
The issue must cover the same fighter's release across all intended game and
DEV routes and stay open until that integration merges. Record the approved
art, the operator decision or actual blocker, and the planned public acceptance.
Use `design` while the promotion awaits an operator assignment. Use
`swarm-lead` and name the lead as owner when the operator explicitly assigns it.
When the implementation is ready for the worker queue, replace the tracking
label with `task`. Link each stand slice and required kit issue to the promotion
issue, and link them back from it. Use `Depends on #N:` only for prerequisites
needed for promotion. Stand work can start as soon as its own prerequisites exist.

In the promotion brief, include the minimum [combat kit](../../../docs/FIGHTER_CREATION.md),
record owner-approved exceptions, and include the whole user journey:

- Story enters the actual chapter fight with the named CPU and keeps normal
  Retry and progression. Record the owner's decision if Story is out of scope.
- Versus offers the fighter in both human seats and as CPU. Free Practice can
  use the fighter as trainee or partner with compatible lessons and recipes.
- The stand, animation viewer including direct links, Camera, Lighting and
  Get-up labs resolve the same identity. Replay and saved training moments
  round-trip it. Use the existing registry proof for shared discovery and add
  individual work only for a missing route or behavior.

Reuse the move-controller acceptance for applicable attacks. Record the
accepted player routes and the published revision separately from an art or
stand result. A partially ready fighter keeps its open promotion issue when a
stand slice closes.

For base integration, sprite or hurt geometry changes, and public promotion,
include [fighter silhouette and contact](../../../docs/FIGHTER_CREATION.md#fighter-silhouette-and-contact)
in the task's visual acceptance. State the expected standing match-up and link
any owner-approved exceptions.

## Назначение вёрстки и проверка макета

Для задач вёрстки прочитай [памятку визуальной приёмки](references/visual-layout-acceptance.md).
В ней сохранены факты о #273: первоначальная работа `cursor`, доработка и сдача
`glm-flash`, существенное расхождение с макетом и слишком мягкая самопроверка.
Небольшие правки CSS, адаптацию готовой композиции и функциональную проводку им
можно поручать. Крупный редизайн по референсу не назначай им с самостоятельной
визуальной сдачей; это ограничение конкретного вида работы, не рейтинг моделей.

В ТЗ крупного редизайна добавь блок **Independent visual review**:
референсы и допустимые отличия арта, ключевые состояния/размеры, проверяемая
композиция и порядок проверки свежим агентом оркестратора до мержа. Этот порядок
действует для всех исполнителей такого редизайна. Реальные изображения должен
видеть и проверяющий. Исполнитель возвращает `needs-visual-review`, цикл
`agent-task-loop` организует проверку и возврат замечаний. Не создавай зависимость
от закрытия самой реализации: приёмка проверяет её PR до слияния. Если запуск
идёт без цикла и доступного независимого проверяющего, такую задачу нельзя
объявить готовой к автономному исполнению; сначала укажи рабочий способ проверки.
Малые UI-правки остаются под обычными правилами `AGENTS.md` без отдельного этапа.

## Зависимости без простоя

- Жёсткая зависимость блокирует захват всей задачи. Ставь её только если
  необходимого контракта/артефакта ещё нет и без него нельзя получить результат.
  Общие файлы, тематика, удобный порядок и желание проверять окончательную версию
  сами по себе не обосновывают блокировку; укажи фактическое пересечение изменений.
- Если ждать должна только интеграция, выдели независимую подготовку с собственной
  приёмкой, а зависимость оставь у интеграционной задачи. Не выдавай подготовку
  за готовую фичу и не ослабляй общую приёмку. Если разделение не даёт полезного
  проверяемого результата, сохрани одну задачу с обоснованной зависимостью.
- При меняющемся общем контракте сначала зафиксируй минимальную границу между
  задачами; отдельная задача на контракт нужна только когда её действительно
  надо реализовать. Не вводи абстракции ради параллельности.
- Перед публикацией проверь циклы, доступные первые задачи и цепочки ожидания.
  Если одна задача удерживает несколько следующих, проверь каждую зависимость
  отдельно и перечисли, что можно начать параллельно. Оставшиеся жёсткие
  зависимости должны иметь конкретное основание.

Пример: базовые команды, Judge и отчёты ботов можно подготовить по действующему
контракту боя параллельно с перебросом подкатом. Только интеграционные проверки
смены сторон ждут готового переброса; весь набор ботов блокировать не нужно.

Боёвка: укажи состояние стойки/присяда/воздуха, сторону взгляда, команду с
клавиатуры и touch, тайминги, блок/промах/попадание, hitstop и паузу — только
когда они относятся к изменению. Если новых анимаций не просили, переиспользуй
утверждённые кадры. Изменения графики требуют референсов, сохранения внешности,
палитры, анатомии, масштаба/якоря и сопоставления зон с ключевыми позами.
Сначала задача на GIF-предпросмотр, интеграция выбранного варианта — после
решения автора. Не назначай невыбранный вариант «по умолчанию».

Для анимаций используй требования `character-sprite-animation`, для видео —
также `video-reference-animation`; для сюжета, противников и кат-сцен —
`mu-boxer-cutscenes`. Загружай их, только когда тема ТЗ этого требует.

## Шаблон одной задачи

```markdown
Depends on #N: do not claim until it is closed. Requires <contract or artifact>.

## Goal
One player outcome.

## Context
Owner decision, reference, revision, relevant files, and observed behavior.

## Requirements
Expected behavior, relevant boundaries, and scope.
Move intent: <human | named CPU policy | neutral default/dummy> in <story/versus/practice/viewer>.

## Acceptance
Steps, expected results, and required tests or visual evidence.
CPU-facing move: one fixed-step case with <policy> observes it choose and start the move.
Human-only move: human input/preview evidence plus the recorded no-CPU decision or companion task.
```

Строку зависимости убери, если зависимостей нет; несколько зависимостей —
отдельными первыми строками с основанием для каждой. Информационную связь,
которая не блокирует начало, не оформляй строкой `Depends on`. Не требуй
точного списка файлов, если это мешает достичь цели; отметь границы
ответственности вместо скрытой архитектурной задачи.

## Передача рою

По умолчанию покажи ТЗ и порядок задач в чате. По просьбе сохранить — Markdown
в указанном месте; при отсутствии места — `docs/design/<тема>.md` со статусом
«черновик»/«согласовано» по факту. Не публикуй черновик как утверждённое решение.

Публикуй issues в `gorecode/mu-boxer-2` по поручению создать задачи или при
утверждённой передаче графики нового бойца по правилам выше.
Проверь `gh api user --jq .login` → `enikey87`, иначе не публикуй. Публикация
задач и операторские решения остаются за владельцем: worker-режим `agent-task`
этого права не даёт. Сначала
проверь дубликаты, затем создавай зависимости раньше зависимых задач и подставляй
реальные номера. Метка `task` означает готовность исполнителю; нерешённые
предложения — `idea`/`design` без `task`. `for:<имя>` — необязательная рекомендация.
Документ в ветке не называй доступным в `main`: давай работающую ссылку на ревизию
либо полное самодостаточное ТЗ в issue. Передавай английское тело через `--body-file`.

Выдай ссылки на созданные задачи и порядок параллельной/последовательной работы.
При постановке задач оставь запуск исполнителей и изменения процессов, CI и
настроек отдельному поручению владельца. Системные задачи из `swarm-lead`
веди сам по поручению владельца.

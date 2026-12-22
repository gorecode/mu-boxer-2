# Фабрика задач mu-boxer-2

Три роли перенесены и адаптированы из
[`enikey87/mu-sim@6e716b6`](https://github.com/enikey87/mu-sim/tree/6e716b66a2f86e0123e276bf2707fbe1f664a109/.claude/skills).
Лицензия исходных инструкций: [MIT](licenses/mu-sim-skills.txt).

- [factory-lead](../.claude/skills/factory-lead/SKILL.md) — ТЗ, декомпозиция,
  зависимости, приёмка и периодический аудит опубликованной работы.
- [agent-task](../.claude/skills/agent-task/SKILL.md) — одна задача из `task`,
  восстановление работы, реализация, проверки и PR/мерж.
- [agent-task-loop](../.claude/skills/agent-task-loop/SKILL.md) — цикл исполнителя
  с новым рабочим контекстом на задачу и ожиданием пустой очереди.

Claude: `/factory-lead <идея>`, `/agent-task <имя>`, `/agent-task-loop <имя>`.
Codex: `$factory-lead`, `$agent-task <имя>`, `$agent-task-loop <имя>`.
Канонический текст — `.claude/skills/`; `.agents/skills/` и `.claude/commands/`
ссылаются на него. Копии вне репозитория для этих ролей не нужны.
Перенос навыков сам по себе не запускает рой или расписание.

[Быстрый ввод нового исполнителя](SWARM_WORKER_QUICKSTART.md) — один пробный issue и подключение к существующему диспетчеру.

## Автономное завершение

Владелец поручил рою самостоятельно доводить задачи до мержа после зелёного CI.
Подтверждение оператора не запрашивается. Готовый PR без мержа — незавершённая
итерация; ожидать можно CI/deploy, аренду или отсутствие допустимых задач.
Собственные старые сообщения агента «жду оператора» не отменяют поручение.
При неустранимой неоднозначности сохранить работу, зафиксировать `blocked`
без вопроса оператору и продолжить другую задачу. Явное ограничение роли в ТЗ
обязательно, даже если метка `for:*` сама по себе рекомендательная.

## Удаление завершённых веток

В репозитории включён `delete_branch_on_merge`. После мержа исполнитель
подтверждает отсутствие своей head-ветки в `origin`. Если она осталась,
исполнитель удаляет её с условием точного совпадения SHA по
[agent-task](../.claude/skills/agent-task/SKILL.md#удаление-ветки-из-origin-после-мержа).
Новый SHA, открытый PR или повторно открытая issue требуют сохранить ветку.
Если исполнитель пропустил проверку, цикл завершает её перед следующей задачей.
Итог различает мерж, очистку и публикацию. Проверка remote ref сохраняет checkout
и все Git LFS stores.

## Декомпозиция

Строка `Depends on #N:` запрещает захват всей задачи, пока #N открыт.
В старых issues продолжает действовать `Зависит от #N:`.
Постановщик добавляет к ней основание: какой конкретно контракт/артефакт
отсутствует и почему без него нельзя начать. Связанные темы и общие файлы
сами по себе не требуют такой блокировки. Если независимо проверяемую подготовку
можно выполнить сейчас, отделите её от интеграции; зависимость остаётся только
у интеграционной задачи. Полная приёмка фичи при этом сохраняется.
Перед публикацией проверьте циклы и цепочки: один незавершённый контракт
не должен удерживать независимую работу. Пример и критерии — в `factory-lead`.

## Реализация и публикация — отдельные результаты

Исполнитель завершает реализацию после зелёного CI актуального head, подтверждённого
мержа, закрытия issue и снятия своей метки. Затем передаёт публикацию контролёру
`swarm-watch` и сразу может брать следующую допустимую задачу. Деплой не продлевает
аренду реализации и не требует оставлять рабочий контекст в ожидании. Зависимым
задачам, которым нужен код из main, достаточно закрытия реализации; если нужен
именно работающий публичный сервис, это отдельное явное условие приёмки.

Передача — комментарий в смёрженном PR с маркером `factory-publication:v1`.
Перед созданием проверь, нет ли уже такой записи; при повторе обнови её:

```text
factory-publication:v1
Status: awaiting
Implementation: issue #N, PR #P, merge SHA <full SHA>
Verify: <public URLs and expected results>
Workflow/run: <link or pending discovery>
Owner: swarm-watch
Updated: <UTC>
Next action: Find the main run and verify publication.
```

Контролёр обновляет этот комментарий вместо потока одинаковых сообщений:

| Статус | Что установлено |
| --- | --- |
| `awaiting` | Код смёржен, публикация передана, нужный run ещё не найден. |
| `publishing` | Найден конкретный выполняющийся main-run. |
| `published` | Deployment успешен, SHA проверен, нужные публичные страницы проверены. |
| `deploy-failed` | Установлен сбой публикации; записаны run, причина и следующее действие. |

Исполнитель не ждёт появления run. Если записать передачу не удалось, сохраняет
PR/merge SHA/URL в итоге цикла и сообщает техническую ошибку; контролёр также
ищет смёрженные PR без передачи. Отсутствие комментария не означает публикацию.
Если контроль отключён, публикация остаётся явно незавершённой в отчёте.

На каждом проходе контролёр восстанавливает незаконченные передачи из предыдущего
отчёта и проверяет PR, смёрженные после предыдущего успешного просмотра, с перекрытием
интервала и пагинацией. При первом проходе без сохранённого состояния проверяет
последние смёрженные PR и продолжает историю, пока не найдёт подтверждённую границу
публикации; не объявляет необработанный хвост проверенным. Ошибка API не продвигает
границу просмотра. Незавершённые передачи сохраняются в следующем отчёте с SHA,
run, статусом и действием; закрытие issue не исключает их из контроля.

Не требуется публиковать каждый промежуточный main: успешный деплой более нового
коммита может закрыть несколько передач, если включение merge SHA подтверждено
по истории Git и проверены соответствующие страницы. Запиши фактический SHA
деплоя, не приписывай успех отменённому run. HTTP 200 или зелёный LFS job отдельно
не доказывают публикацию нужной версии. Ошибка деплоя не переоткрывает автоматически
реализацию и не блокирует несвязанные задачи; контролёр ведёт её до разрешения.

## Очередь

The swarm leader writes and assigns tasks in English, including drafts and
new GitHub issue titles and bodies. All swarm agents use English in messages,
GitHub comments, handoffs, and reports.

Задачи создаются от имени владельца `enikey87`. Исполнители берут только его
открытые issues с `task`; `swarm-lead`, `blocked`, `idea`, `design` и незакрытая зависимость
исключают задачу из работы. Метка `for:<имя>` — рекомендация роли,
`agent:<имя>` — аннотация текущего исполнителя.
Метки `task`, `blocked`, `idea`, `design` уже созданы в репозитории;
свою `agent:<имя>` исполнитель создаёт при первом захвате.

`swarm-lead` отмечает системный дефект с ответственностью лидера. Метка
исключает исполнение и автоматический мерж даже при `task` или существующей
аренде. Лидер ведёт эти issues через [factory-lead](../.claude/skills/factory-lead/SKILL.md#systemic-defects-owned-by-the-swarm-lead).

Worker mode changes only the writing actor: task authorship, operator direction
and audit receipts stay with the owner. See
[Worker identity and authorization boundary](#worker-identity-and-authorization-boundary).

Все роли конкурируют за **одну** удалённую ветку `feature/agent-issue-N`.
Первый обычный push пустого `claim:` от свежего `main` захватывает задачу;
последний `claim:`/`adopt:` хранит UUID запуска. Аренда — 60 минут тишины
в ветке и PR. Принятие — обычный push `adopt:` от точного увиденного tip;
force push запрещён. Локальные ветки и worktree уникальны для каждого запуска.
В отличие от исходного протокола, имя роли не входит в удалённый ref: иначе
две разные роли могли одновременно захватить одну issue.

## Доступ к issues

27 ноября 2026 через GitHub API включено `collaborators_only` на шесть месяцев.
Повторный GET подтвердил `expires_at: 2027-05-27T10:05:41Z`.
На момент настройки единственный участник организации и collaborator —
`enikey87` с ролью admin. Поэтому сейчас новые issues доступны владельцу.

Это временное **общее ограничение взаимодействий** GitHub: оно также касается
комментариев и создания PR. Оно пропускает пользователей с write-доступом;
добавление collaborators изменит круг допущенных. GitHub не предоставляет
бессрочную отдельную ACL «создание issues только одному логину».
Проверка автора в навыке исполнителя сохраняет очередь владельца даже после
истечения настройки, но не запрещает посторонним открыть issue на GitHub.

Состояние: `gh api repos/gorecode/mu-boxer-2/interaction-limits`.
Продление владельцем (максимум шесть месяцев, автоматическое продление не настроено):

```sh
gh api --method PUT repos/gorecode/mu-boxer-2/interaction-limits \
  -f limit=collaborators_only -f expiry=six_months
```

Основание: [GitHub — interaction limits](https://docs.github.com/en/communities/moderating-comments-and-conversations/limiting-interactions-in-your-repository).

## Worker identity and authorization boundary

Two entry modes share the same queue and ownership protocol:

| Mode | Actor | Configuration |
| --- | --- | --- |
| `legacy` (default) | owner `enikey87` | none; the existing entry stays valid |
| `worker` | operator-selected non-owner login | `MU_BOXER_WORKER_LOGIN` or `--expected` |

The preflight is read-only and must pass before the first GitHub write:

```sh
python3 scripts/factory/worker_identity.py check                 # legacy owner
MU_BOXER_WORKER_LOGIN=<login> python3 scripts/factory/worker_identity.py check --mode worker
```

Exit code 0 prints one receipt without credentials; a missing, invalid or
mismatched identity exits 2 before any write path is used. `--mode legacy`
refuses an ambient worker login, and `--mode worker` refuses the owner login:
work under the owner identity cannot establish independent owner approval.

The receipt names the two write boundaries separately:

- `gh=<login>` comes from `gh api user`. It is the actor for issue and PR
  comments, labels and merges.
- `git=<login>` comes from the push URL, not the fetch URL. SSH remotes read the
  GitHub greeting of `ssh -T git@github.com`; HTTPS remotes resolve the
  configured credential through `api.github.com/user`. A verified gh login alone
  does not prove who pushes; when the two actors differ the preflight stops.

Both boundaries must also point at the `gorecode/mu-boxer-2` push URL.

Worker mode changes the writing actor, not the owner contract:

- Task selection stays owner-authored (`--author enikey87`); a non-owner issue
  is not a task.
- Operator direction and approval of human-only decisions, required verifiers,
  protected checks, independent visual review requirements and repository
  settings remain owner decisions (`enikey87`). A worker comment, label or
  approval never substitutes for an owner decision.
- Audit receipts and task-delivery receipts are accepted only from the owner;
  worker comments never count.
- A worker may claim, implement, open a PR and merge its own green PR under the
  standing autonomy grant. It may not create tasks, renew or change the
  interaction limit, add collaborators, or change `.github/` or protected
  checks without a direct owner task.

The interaction limit above also applies to worker mode: only actors with write
access can comment, open PRs and merge. Granting that access is an owner action
outside an agent task. Until a real owner-controlled trial verifies the account,
push key, interaction-limit admission and merge permission, worker mode is
prepared but not enforcement-active. The dry rollout, fixtures and rollback
checklist are in
[the worker identity rollout](design/issue-729/README.md).

## Рабочие копии и проверки

Приложение и npm-команды находятся в `scene-lab/`, не в корне. CI:
`npm run check` и браузерные тесты; Pages публикует успешный `main`.
Рабочие ветки начинаются с `feature/`; проверки CI запускаются на `pull_request`
и на push в `main`.
Правки только инструкций проверяются чтением, ссылками и diff, без тестов игры.

LFS не требует нового пароля в worktree. В нём достаточно `git lfs pull`.
В отдельном checkout на VPS используйте существующий helper:

```sh
git lfs install --local
git config --local credential.helper ''
git config --local --add credential.helper /home/enikey/projects/mu-boxer-rnd/migration/private/git-lfs-credential.py
git config --local credential.useHttpPath true
git config --local lfs.https://lfs.77-42-113-122.nip.io/api/gorecode/mu-boxer-2.locksverify false
git lfs pull
```

Путь helper специфичен для VPS; на другой машине используйте системное хранилище
по корневому README. Не читайте/не выводите ответ helper или файл пароля.

## Scheduled swarm task dispatch

Use `scripts/factory/swarm_dispatch.py` from an operator-approved checkout of
`main` to run a deterministic queue check. The Paseo job uses **script** mode,
runs once every two minutes, and uses history-only notifications. Keep one
job and one state directory for the worker pool. The scheduled publication
audit is a separate job.

The script filters open owner-authored tasks, looks up dependencies in batches,
and reads the existing Git task refs and their first-parent claim markers. A
non-draft PR with pending checks waits for those checks. Fresh foreign leases
and tasks with unresolved dependencies stay ineligible. An idle OpenCode
session receives one task number and its stable worker marker. This is a hint.
The worker checks the full issue instructions and uses the existing atomic
claim or adopt push before changing anything. It completes one `agent-task`
iteration, then returns. Both worker entry points use
[`worker_checkout.py prepare`](../.claude/skills/agent-task/references/worktrees.md#облегчённый-профиль)
for fresh tasks. It records the sparse checkout and selective hydration budget
before installation. Use the factory state's `ops/checkout-receipts/` directory
for the small JSON receipts. Resume uses the existing task path.
The script does the next queue check. Give the
dispatcher dedicated sessions with no enrolled legacy loop or subagents.

On the designated host, create the private configuration outside the checkout:

```json
{
  "workers": [
    {"name":"glm-flash","marker":"glm-flash-abc123","session":"ses_example123"},
    {"name":"glm-flash-2","marker":"glm-flash-2-def456","session":"ses_example456"}
  ]
}
```

Use the actual idle OpenCode session IDs and stable unique markers. Create
each session in its worker base checkout with the operator-selected model
and normal worker permissions. Use OpenCode's existing local service.
Before enabling the job, have the old loops finish and hand off their
current tasks, then stop those loops. Preserve any owned worktree and record
its marker for resumption. An old and a scheduled loop must never run with
the same marker or write to the same worktree.

```sh
python3 scripts/factory/swarm_dispatch.py \
  --config ~/projects/mu-boxer-workers/ops/dispatch/config.json \
  --state-dir ~/projects/mu-boxer-workers/ops/dispatch \
  --observe
```

Observe mode reports a proposed dispatch without sending it. Configure Paseo
to run the same command without `--observe` in the approved checkout.
Ensure `gh`, `git` and `opencode` are on the script job's PATH and the local
OpenCode service is running. Job output records idle, busy, actionable,
backoff and failures separately. A failure before dispatch stays in the
script's backoff and honors GitHub's rate-limit response headers. A failed
or ambiguous OpenCode send retains the attempt reservation for 15 minutes.
Busy sessions, pending inbox entries, overlapping checks and recently
attempted unchanged work do not wake duplicate workers.

For idle verification, temporarily scope the live config with `"onlyIssues":[N]`
to a real task blocked by open dependencies. Use this same script job and
the real configured sessions. Compare the OpenCode session token counters
(`opencode api GET /api/session/<id>`, field `data.tokens`) across at least
ten scheduled outcomes with `wakeAttempts:0`. Verify separately that a
lookup failure records failure and backoff with no wake. Remove the test
scope and verify that an eligible work item wakes one worker and retains the
atomic Git claim. State when the comparison used a scoped queue. Use
`onlyIssues` only for an intentional scoped run.

To roll back, disable the Paseo job and let any dispatched iterations finish.
The existing manual `agent-task-loop` command can resume service with its
usual ownership checks. Keep the job history, dispatcher state and all Git
and LFS stores.

## Ежечасный контроль по поручению владельца

29 ноября 2026 владелец отдельно разрешил постоянный контроль и исправление
задержек без вопросов оператору. Инструкция —
[swarm-watch](../.claude/skills/swarm-watch/SKILL.md), исполняемый launcher —
`scripts/factory/swarm_watch.py`. Он получает свежие GitHub/OpenCode сведения,
сохраняет snapshot, запускает один ограниченный non-interactive Codex-проход;
lock не допускает пересечения. Ошибка API/агента — ошибка прохода с записью,
а не пустая очередь/успех. Таймаут одного агента — 40 минут.

На этом VPS launcher запускается пользовательским cron каждый час в :00.
Существующие cron entries сохраняются. Рабочая копия контролёра:
`/home/enikey/projects/mu-boxer-gameplay/.workspaces/mu-boxer-2-swarm-ops`.
Операционные файлы находятся отдельно от checkout:

- `/home/enikey/projects/mu-boxer-workers/ops/SWARM_STALLS.md` — единый журнал
  подтверждённых задержек/ошибок и их разрешения, без повторов неизменного случая;
- `latest-report.md` — итог последнего успешного прохода;
- `runs/<UTC>/` — snapshot, private transcript и итог конкретного запуска;
- `scheduler.log` — ошибки/результаты launcher. Права новых файлов — только владельцу.

Разовый безопасный сбор без агента/записей в GitHub:

```sh
python3 scripts/factory/swarm_watch.py \
  --state-dir /home/enikey/projects/mu-boxer-workers/ops --snapshot-only
```

Проверки launcher: `python3 -m unittest discover -s tests/factory -v`.
Сам навык не создаёт расписания: cron установлен отдельно по поручению автора.
Отключение: удалить только строку с маркером `mu-boxer-swarm-watch` из `crontab -e`.
Не удалять чужие задания. Остановка расписания не стирает журнал и артефакты.


## Периодический аудит

`scripts/factory/swarm_audit.py` запускается каждые шесть часов на одном
назначенном хосте. The versioned entry point for this audit and for the manual
mode is `scripts/factory/audit_runner.py`; its update contract and the host
activation commands are in the
[audit pack section](#audit-pack-entry-point-and-host-updates) below. На
текущем VPS он работает под `enikey`. Состояние всех
сессий лидера хранится в `~/projects/mu-boxer-workers/ops/audit`. С других
хостов обращайтесь к этому запуску и его результатам. `--status` сверяет
опубликованный диапазон. `--initialize <полный SHA>` однократно задаёт уже
проверенную ревизию.

Единица периодической проверки — PR и точный merge SHA. Отчёт по диапазону может содержать несколько записей,
и каждая проверяется отдельно: своя ревизия, технические и браузерные
доказательства, причина блокировки и findings. Прямые изменения main без PR
хранятся отдельно в `direct/<merge SHA>/`. Задача и PR-квитанция создаются
только после готовности собственных доказательств этого элемента; заблокированный
элемент остаётся доступным для следующего прохода и не мешает завершить соседние.
Неоднозначная доставка задачи или комментария сверяется по стабильному маркеру
до повтора.

Блокировка удерживается от выбора опубликованной ревизии до отметки о завершении.
Незавершённый аудит сохраняет диапазон. Готовый отчёт сохраняется перед публикацией
задач и используется при повторном запуске. Метка в теле issue позволяет найти
её по API даже после прерывания доставки. Контрольная отметка продвигается после
публикации всех задач. Отчёт и ссылки лежат в `runs/<SHA>/` рядом с журналом прогона.
Занятый общий lock печатает `Audit busy` и завершается кодом 3, отличимым от
пустой очереди и от ошибки проверки.

## Manual audit of completed swarm tasks

Run `$swarm-audit` in Codex or `/swarm-audit` in Claude on the designated factory host.
The same audit runs from the repository root with:

```sh
python3 scripts/factory/audit_runner.py --mode manual
```

The command pins one current GitHub `main` SHA, including when Pages is behind.
Completed tasks inform a consolidated set of user journeys and targeted
regressions on that build. The manual mode uses the snapshot journal and the
scheduled mode uses its publication range journal. The legacy
`swarm_audit.py --swarm` entry runs the same snapshot review.

Use `--mode manual --status` to preview the current SHA without GitHub writes.
The resulting `scenarios.md` and `defects.md` live in
`audit/snapshots/<SHA>/` in the same factory state directory. A completed
snapshot has its own GitHub receipt on the associated PR or commit, plus links
to confirmed defect tasks. Repeat runs reuse saved evidence for that SHA.
The scheduled range journal and previous per-PR receipts remain available for
scheduled audits.

## Audit pack entry point and host updates

`scripts/factory/audit_runner.py` is the one versioned entry point for both audit
modes. It reports the resolved launcher/skill revision, state compatibility, the
real mode and the busy/completed disposition. Both modes use the existing audit
state directory and the shared `audit.lock`; the state layout version is recorded
in `state_format.json`, and each pack declares the formats it accepts in
`scripts/factory/pack.json`.

The launcher resolves its pinned revisions in the existing source repository
before starting the reviewer. `audit_checkout.py` exports checked source and
selected runtime assets into the current audit scratch. The reviewer keeps Git
repositories and fetches outside scratch. The cleanup guard continues to
preserve unexpected Git or object storage.

```sh
python3 scripts/factory/audit_runner.py --version           # installed pack report
python3 scripts/factory/audit_runner.py --mode scheduled    # published-range audit (cron semantics)
python3 scripts/factory/audit_runner.py --mode manual       # current main snapshot
python3 scripts/factory/audit_runner.py --mode manual --status
python3 scripts/factory/audit_runner.py --update --dry-run  # rehearse a pack switch
python3 scripts/factory/audit_runner.py --update [main|SHA] # authorized host activation
```

An update verifies the prepared revision as a unit — manifest, launchers, skills,
state compatibility and the prepared pack's own factory tests — then takes the
audit lock briefly and switches the operational checkout with LFS smudge disabled.
When the target is already the installed revision, the updater still checks the
installed manifest and the selected state's compatibility before reporting
`already-current`. A compatible no-op leaves the checkout, receipts and pending
state unchanged and does not rerun the prepared-pack tests.
Failure rolls back to the previous revision; the old working pack, every pending
run and every receipt stay untouched, and each attempt is appended to
`updates.jsonl` in the state directory. A held audit lock reports `busy` (exit 3)
and preserves the installed pack. Exit codes: 0 completed, 1 failed, 2 refused by
contract, 3 busy. A locally present revision can be restored offline with
`--update <revision>`.

Host activation is a separate owner action, never part of a code delivery. After
an authorized rehearsal on the designated host, the owner points the cron line at
the entry point once, keeping the interval and the state location stable:

```cron
0 0,12 * * * /usr/bin/env PATH=/home/enikey/.n/bin:/home/enikey/.opencode/bin:/usr/local/bin:/usr/bin:/bin /usr/bin/python3 /home/enikey/projects/mu-boxer-gameplay/.workspaces/mu-boxer-2-audit-ops/scripts/factory/audit_runner.py --mode scheduled >> /home/enikey/projects/mu-boxer-workers/ops/audit/scheduler.log 2>&1
```

Updates never delete checkouts, `.git/lfs`, `/var/lib/lfs`, or any other Git LFS
storage, and they never remove untracked user files.

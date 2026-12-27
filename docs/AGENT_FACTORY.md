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

## Visual verification artifacts

Playwright captures and measurements belong in the test's own output directory.
Use `verificationDirectory(test.info(), 'issue-N')` for a new visual
scenario. Browser CI uploads the selected evidence on success or failure for
30 days. Link the artifact, its exact checked revision, and the scenario in
the issue or PR. Record the viewport and language for visual review.

The required candidate check rejects generated results, dependency directories,
and new files in the retired verification archive. Put stable test inputs in
test fixtures and approved art in its normal source paths. The
[historical evidence](https://github.com/gorecode/mu-boxer-2/tree/098add4f9051230ff816c3a2b6aa1d28d5aedf00/docs/verification)
remains available at its pinned revision.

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

### CI and worker acceptance

- The task specifies the initial state, action, result, relevant boundary and recovery. Name the affected game modes and controllers when they change the contract.
- Before marking the PR ready, run relevant local tests on its final head. Cover behavior changes with automated tests. Put deterministic rules and boundaries in unit tests. Use ordinary input on the real browser route for changed wiring, controls, or visible results. In the PR record the head SHA, test commands, outcomes, and links to visual evidence. Keep visual evidence in artifacts or PR attachments when it is outside the runtime.
- CI starts the heavy checks when a PR is ready. `Contract verdict` binds them to the tested candidate and its base. Documentation and approved evidence file types take the documentation profile. Localization has a targeted browser selection with the same typecheck, lint, unit, build, staged release smoke and LFS requirements. Unknown paths and shared gameplay or infrastructure changes use the full browser suite. Mark `ci-full` before requesting checks to force the full localization profile.
- Full checks remain authoritative during the localization pilot. Compare the shadow step and `targeted-browser` artifact in `Release validation` with `Contract verdict` on the same SHA. Enable `CI_TARGETED_ENFORCEMENT=on` after at least 30 applicable paired PR heads meet the rollout criteria. A p90 over 12 minutes, less than a threefold median improvement, or a missed blocking regression keeps the profile in shadow. Remove the variable to restore full verification if a blocker escapes after cutover.
- The release workflow keeps one running `main` SHA and the latest pending candidate. On the first push attempt it can reuse the final merged PR's successful full checks when the complete Git tree, merge base and browser environment match. The release still hydrates LFS assets, builds the actual `main` SHA, runs fresh Versus and Replay browser checks and passes the staged Pages smoke. Missing or incompatible evidence selects the full suite. Dispatch the Pages workflow manually or set `CI_RELEASE_REUSE=off` to force a full run. If the hosted runner image changes between selection and release, rerun all jobs to use the full suite.
- After deploy the monitor verifies the public manifest, index and task-specific publication handoffs. Track first attempt and retry latency, final PR verdict, merge-to-publication latency and confirmed escapes at seven days. The scheduled publication audit tracks task-level defects. A release failure stays visible until a later verified release includes the affected merges.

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

## Worker-owned queue polling

Each worker runs its own local `scripts/factory/swarm_worker.py` process and
timer. OpenCode runs one bounded turn for implementation, terminal CI repair,
or delivery review. The local process keeps the task when the model returns.
It waits for CI and can merge an authorized, checked head with the exact SHA.
The audit schedule and publication watcher continue independently.

Put one private configuration file per worker outside Git. Set `name`, a
unique stable `marker`, the chosen OpenCode `model`, the established GitHub
`actor`, `pool`, `worktrees`, and `receiptDir`. Optionally set `cwd` to an
existing worker base checkout for OpenCode. Workers sharing credentials
and repository visibility use the same `cacheScope` and state directory.
Use distinct scopes for credential views with different permissions. See the
[worker quickstart](SWARM_WORKER_QUICKSTART.md) for a configuration example.

The shared directory contains passive file locks, a conditional GitHub issue
cache, and quota backoff. Each process picks its own candidates. Expired
leases require the exact first-parent marker and the 60-minute freshness
check. A foreign PR with pending CI is skipped before ancestry lookup.
Polling reads GitHub metadata without fetching Git objects, creating
worktrees, or calling the model. Claim and adoption still require the
canonical Git push and the approved [sparse checkout
receipt](../.claude/skills/agent-task/references/worktrees.md#облегчённый-профиль).

Use one zmx session per worker and launch this command from the approved
runtime checkout:

```sh
python3 scripts/factory/swarm_worker.py \
  --config ~/projects/mu-boxer-workers/ops/worker-loop/glm-flash.json \
  --state-dir ~/projects/mu-boxer-workers/ops/worker-loop/state
```

Add `--observe --once` to inspect queue selection without starting OpenCode
or writing to GitHub. Set `onlyIssues` only for an intentional scoped trial.
The worker's private `worker.json` records the last result, outstanding
task, exact head where known, native session, and model attempt history.
An unchanged failed phase is retained across restarts. Look there and in
the native task session before resetting an attempt or resuming a blocked
task. Network and quota failures keep existing work.

Cut over each worker at its task boundary. Let its earlier model turn
finish before starting the local loop. For an outstanding canonical lease,
preserve its exact marker, PR and registered worktree so discovery can resume
it. The worker may open a fresh bounded delivery review if it has no verified
readiness receipt. Keep the prior Paseo dispatcher disabled. To stop one
worker use `SIGTERM` on its supervisor, then wait for its current OpenCode
turn to exit before restarting with the same configuration. Preserve the
state directory and every Git LFS store.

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

`scripts/factory/swarm_audit.py` запускается каждые двенадцать часов на одном
назначенном хосте. The versioned entry point for this audit and for the manual
mode is `scripts/factory/audit_runner.py`; its update contract and the host
activation commands are in the
[audit pack section](#audit-pack-entry-point-and-host-updates) below. На
текущем VPS он работает под `enikey`. Состояние всех
сессий лидера хранится в `~/projects/mu-boxer-workers/ops/audit`. С других
хостов обращайтесь к этому запуску и его результатам. `--status` сверяет
опубликованный диапазон. `--initialize <полный SHA>` однократно задаёт уже
проверенную ревизию.

Квитанция периодического аудита привязана к PR и точному merge SHA. Аудитор
собирает сценарии по изменениям в диапазоне и проверяет их на одной опубликованной
ревизии. Квитанция указывает сборку проверки, результаты по конкретному
изменению и причину блокировки, если она есть. Прямые изменения main без PR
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

The audit saves findings marked `queue: swarm-lead` in `operator-findings.md`
alongside the PR, direct change, or manual snapshot's `result.json` and prints
the report path. GitHub issue delivery is limited to worker findings, including
when replaying a saved report.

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
selected runtime assets into the audit scratch. Reuse one primary build and
its installed dependencies. Use `--run` for foreground commands, with
Playwright traces off and test output in the command's `TMPDIR`. A historical
comparison requires `--run` and its build is retired after the command exits
or times out. At most one comparison can coexist with the primary build.
The reviewer keeps Git repositories and fetches outside scratch. Cleanup
preserves Git and object storage and refuses to remove a workspace while a
managed check holds its lock.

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

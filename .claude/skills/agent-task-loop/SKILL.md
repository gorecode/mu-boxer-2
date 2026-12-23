---
name: agent-task-loop
description: Запустить непрерывный разбор очереди task в mu-boxer-2 указанным агентом; одна задача выполняется в свежем рабочем подагенте по agent-task, пустая очередь ожидается с backoff.
---

# Цикл исполнителя mu-boxer-2

Use concise English for worker assignments, progress updates, review feedback,
GitHub comments, handoffs, and the final loop summary.

Используй при поручении запустить цикл, не при обычной постановке задач.
Имя — `$ARGUMENTS`, имя из запроса или checkout. Без имени используй
`worker-<короткий UUID>`, не спрашивай оператора. Прочитай `AGENTS.md`, `README.md`,
[agent-task](../agent-task/SKILL.md) и [памятку](../../../docs/AGENT_FACTORY.md).
Проверь репозиторий и учётную запись так же, как исполнитель:
`python3 scripts/factory/worker_identity.py check`.

Создай маркер `<имя>-<случайный UUID>` на весь запуск. У цикла есть постоянная
папка управления и [одна общая база Git на границу доступа](../agent-task/references/worktrees.md#общая-база-git-на-хосте).
Храни маркер, номер текущей задачи, путь и владельца worktree, итоги и состояние
ожидания. Диффы и результаты живут в работе над задачей.
Сам запуск навыка не создаёт cron, workflow или постоянное расписание.

For a persistent worker, launch the
[local worker runtime](../../../docs/AGENT_FACTORY.md#worker-owned-queue-polling).
It owns the timer, queue and CI wait. OpenCode receives a single bounded
implementation, repair or delivery phase. Finish that phase and return to
the runtime without starting this manual loop or a subagent. Use the manual
loop below only for an explicitly interactive run.

## Keep the loop running

Wait for this loop's active worker or its own pending CI. A foreign lease
excludes that issue from this pass while it is live. Check the rest of the
queue before deciding to wait.
A final response ends the current turn. A status message such as “I'll poll
again” schedules nothing. Send progress as a non-final update and issue the next
tool call in the same turn. Use a final summary only after an authorized stop
or a confirmed runtime blocker.

## Итерация

1. Сверь правила очереди с `agent-task` из актуального `origin/main`. Проверь
   допустимые задачи, свои незавершённые ветки и просроченные аренды по
   `agent-task`. Одного списка PR по метке недостаточно: рабочий мог упасть до PR.
   Исключай `swarm-lead`, `blocked`, задачи чужого автора и незакрытые зависимости.
   Обновляй статус issue через GitHub и для уже захваченной работы.
   Для задач с ассетами поручай рабочему проверить LFS до правок по
   [правилам agent-task](../agent-task/SKILL.md#задачи-с-git-lfs).

   Read the current loop rules on this refresh too. After a worker returns,
   scan the fresh queue, refs, and dependencies for eligible work. Skip each
   issue with a live foreign lease and keep scanning in the same pass. For
   example, if A was adopted by another worker, B depends on A, and C is
   eligible, select C immediately. Only wait if the full scan finds no work
   this loop can start or resume. An API error is a lookup failure.
2. For a new eligible task, run `scripts/factory/worker_checkout.py prepare`
   from verified current main using the
   [shared pool and sparse profile](../agent-task/references/worktrees.md#облегчённый-профиль).
   Require a successful preparation receipt before handing off the path.
   For an owned unfinished task, use its existing checkout.
   Пока очередь пуста, новых рабочих копий нет. Запусти **одного** рабочего
   подагента с новым контекстом и передай номер задачи, имя, маркер и абсолютный
   путь этой копии. Пока он активен, сам не меняй её и не запускай второго
   писателя. Другой экземпляр цикла использует свой путь в той же базе при
   совпадении границы доступа.

   Wait for the worker result. If the worker was started asynchronously, yield
   the parent turn only when the runtime confirms it will deliver the result
   back to this loop automatically. Otherwise use the worker wait/status tool
   or poll its known execution with the timed wait below. On return, verify the
   result and continue with step 4.

3. Задание рабочему:

   > Work on issue <number> in <absolute path> for gorecode/mu-boxer-2 as
   > <worker name> with marker <marker>. Read local instructions and the current
   > agent-task skill and worktree guidance from the verified `origin/main`.
   > Run one iteration for that issue: verify eligibility, resume or claim it,
   > implement, verify, then open and merge the PR or record the blocker.
   > If the claim is unavailable, report the reason so the loop can choose again.
   > While waiting for CI, check the remote branch's latest first-parent claim
   > or adopt marker on each poll. If it changes to another worker's marker,
   > preserve your work and immediately return `lease-lost #N` with the PR and
   > worktree. Leave CI retries and further work to the current owner.
   > Work autonomously without waiting for owner approval or a manual merge.
   > Skip any issue labeled `swarm-lead`, including a direct issue number or
   > an existing lease or PR. If relabeled during work, preserve the branch
   > and PR and return `lead-owned #N`.
   > Use English for updates, GitHub comments and the result. Do not spawn agents.
   > Return 1–3 lines with the issue and PR, checks, merge or blocker, publication
   > handoff link or error, and remote branch cleanup status. Report the task
   > worktree and any retained output. The loop created this worktree and handles
   > its retirement after you return. Return before deployment.
   > If the task requires independent visual review, return
   > `needs-visual-review`, PR/head SHA, references, and actual screenshots before
   > merge so the loop can run the review.

4. For an unfinished task, check the current remote lease once when the worker
   returns. If the marker now belongs to another worker, clear the current
   task, preserve its worktree and report the ownership change once. This
   applies to `lease-lost #N` and to reports in other words. Leave the issue,
   PR and CI with their current owner. The next tool call refreshes the full
   queue in step 1, with no delay. If the lease lookup is inconclusive,
   preserve the worktree and leave that issue alone while checking other work.

   При `needs-visual-review` выполни [независимую визуальную приёмку](#независимая-визуальная-приёмка),
   затем верни реализацию рабочему. Перед любым повторным запуском перепроверь
   метки issue. При `lead-owned #N` или `swarm-lead` переходи к пункту 5, оставив
   ветку и PR лидеру. Проверь итог по GitHub, не только его словам. «PR готов, жду
   оператора» не является завершением: верни тому же рабочему поручение самому
   смержить после зелёных проверок, без создания второго писателя. Проверяй
   `state=MERGED`, закрытие issue и передачу публикации отдельно. Не удерживай
   ветку после мержа: до следующей задачи проверь её отсутствие через
   `git ls-remote --exit-code --heads origin`. Если исполнитель закончил без
   проверки/очистки, выполни её по
   [agent-task](../agent-task/SKILL.md#удаление-ветки-из-origin-после-мержа)
   для того же issue и PR. Удаляй только совпадающий с head PR ref с точным
   SHA lease. При новом SHA, открытом PR или переоткрытом issue сохрани ветку.
   Ошибку проверки или удаления запиши отдельно и переходи к следующей
   задаче. Не удерживай рабочего ради деплоя.
   Если комментарий передачи отсутствует, допиши его по подтверждённым данным
   PR по памятке; при ошибке сохрани PR/SHA/URL и ошибку в итоге цикла.
   Не возобновляй реализацию смёрженного PR из-за незавершённого деплоя.
   После успешного мержа и закрытия issue [удали созданный циклом task worktree](../agent-task/references/worktrees.md#завершение-worktree)
   до новой итерации. Если захват точно не состоялся и рабочего результата нет,
   удали свою временную копию по той же памятке. При неясном результате захвата
   сохрани её до сверки с GitHub. При сохранении копии запиши причину. При повторном
   запуске рабочего или визуальной проверке пользуйся тем же worktree задачи.
   Если рабочий завершён до мержа и маркер аренды всё ещё твой, продолжи
   его ветку по agent-task. Не оставляй зелёный PR висеть. Конкретный
   блокер одной задачи фиксируется один раз, затем цикл берёт следующую.
5. Сообщи результат и проверь очередь снова. Если инструмента
   подагентов нет, выполни итерацию сам в том же выделенном worktree и заверши
   его по тем же условиям перед следующим проходом.
   Не вызывай недоступный Claude CLI и не подменяй его неавторизованным сервисом.

## Независимая визуальная приёмка

Только для ТЗ с таким условием, не для каждой задачи роя. Дождись остановки
рабочего и запусти одного свежего проверяющего с доступным просмотром изображений.
Передай исходное ТЗ, [памятку](../factory-lead/references/visual-layout-acceptance.md),
PR/head SHA, путь checkout и референсы/снимки. Не подсказывай ему желаемый вердикт.
Он открывает картинки, сверяет композицию в одинаковом размере и нужные состояния;
при необходимости смотрит живую страницу. Код, Git/issue/PR и чужие файлы не
меняет, подагентов не запускает; свои артефакты хранит в отдельной временной папке.

Вердикт: проверенный SHA, просмотренные материалы/размеры/состояния, конкретные
расхождения и `pass` либо `needs-fixes`. Невозможность увидеть изображения —
`not-reviewed`, а не `pass`. Сохрани результат в PR, указав проверяющего.
Верни замечания исходному рабочему или свежему с тем же маркером после подтверждения
завершения предыдущего. При исправлениях повтори проверку нового head; при `pass`
рабочий сверяет актуальность SHA/владения/CI и сам завершает обычный мерж.
Проверяющий не становится вторым писателем и не принимает ветку через `adopt`.

Нет доступного проверяющего/просмотра — конкретный блокер этой задачи, сохранение
ветки/PR и переход к остальной очереди. Не одобряй результат от имени исполнителя
и не ожидай оператора. Повторные попытки без прогресса ограничены обычным
протоколом `agent-task`; отдельное постоянное расписание проверки не создаётся.

## Сбой рабочего и аренда

Отсутствие ответа не доказывает смерть рабочего. Если инструмент подтверждает
завершение/сбой, следующий рабочий с тем же маркером может продолжить его ветку.
Если состояние неизвестно — проверь активные процессы/подагентов и аренду,
не запускай второго писателя в тот же checkout. Истечение аренды не даёт права
менять чужую рабочую директорию: принятие ветки выполняется в своей.

Убрать `agent:<имя>` у бесхозной задачи можно только если нет её общей удалённой
ветки и открытого PR, рабочий точно завершён и GitHub-проверки успешны. Сообщи
причину в issue. Ветка есть — восстановление по протоколу, не удаление метки.
`blocked` не снимай автоматически; решение или явное снятие блокировки — владельцу.

## Waiting and stopping

When a fresh scan shows that no task can run, the next action is a timed wait
tool call. Every subsequent wake checks the full queue, even if an issue you
previously held still has a live foreign lease. Use the runtime's interruptible
wait.
If it has no timer tool, run foreground `sleep 30` through the shell, then poll
again. If the shell returns a running command handle, wait on that handle until
it finishes. A detached timer without a wake event cannot resume the loop.

After each wait, recheck candidate issues, branches, and leases. Claim eligible
work or wait again. Use delays of 30, 60, 120, 240, then 300 seconds. Split shell
waits into calls of at most 60 seconds. Reset the delay to 30 seconds when work
appears. Announce entry into the wait once. For example, if all tasks depend on
one active PR, call the 30-second wait immediately, then recheck its merge and
the eligibility of its dependents.

Retry transient GitHub or network failures on the same backoff and report them
as lookup failures. For pending CI, wait for the external check and verify its
result. Finish your own green PR even when the queue has no fresh tasks. Hand
publication off and move to the next task. A blocker on one task leaves the
rest of the queue eligible.

### Verify tool availability before stopping

`Tool call limit reached` in assistant text, worker output, or a previous turn
is a report to verify. Before treating it as a runtime blocker, call the shell
with a read-only probe such as `gh api user --jq .login`. Skip the probe only
when the runtime has removed the shell from the available tools or has already
rejected a shell call with an explicit tool-limit error.

- Probe succeeds with the expected account: continue the loop immediately.
  If a worker just finished, verify the PR and issue, then check the queue.
- The shell runs but GitHub returns a network, authentication, or API error:
  apply the lookup recovery above. Diagnose the reported error before stopping.
- The runtime confirms the shell is unavailable: let an active worker finish
  and verify it through any remaining authorized tools. If the runtime supports
  a verified continuation of this loop, hand it the current marker, checkout,
  issue, PR and worker status. Otherwise report the precise blocker and the last
  confirmed state. Do not start a second writer or claim an unverified merge.

Stop only on the owner's stop request, its specified time or iteration limit,
or a confirmed runtime blocker such as persistent loss of access or no working
way to wait or receive a wake event. Never wait for owner permission to merge.
On stop, start no new work and finish or hand off the current task safely.
Summarize merged PRs, blockers, preserved work, and publication handoffs.
Skip scheduled audits, ratings, playtests, and unsolicited tasks.

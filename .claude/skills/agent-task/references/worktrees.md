# Рабочие копии исполнителей

## Общая база Git на хосте

Для новой задачи используй связанный worktree совместимой существующей копии
`gorecode/mu-boxer-2`. У каждой активной задачи свой путь, HEAD, индекс,
локальная ветка и порты проверок. Общими остаются обычные Git-объекты и refs.
Захват и принятие задачи по-прежнему проверяются через её ветку в `origin`.

Выбери опорную копию один раз на запуск. Если оператор передал
`MU_BOXER_WORKER_POOL`, используй этот абсолютный путь после
`worker_identity.py check` из этой копии с тем же режимом и ожидаемым актором,
что у цикла. На VPS для легаси-актора `enikey87` общий источник — существующий
`$HOME/projects/mu-boxer-workers/glm-flash`. Если этого пути нет, используй
совместимую копию, из которой запущен цикл. Для отдельного worker-актора используй
совместимую копию этого актора. Пропущенная проверка или несовпадение GitHub и
Git блокируют запись. Не меняй общий `origin`, credential helper, LFS storage,
hooks или настройки других worktree. Не создавай отдельный clone для задачи.

Папка цикла и опорная копия остаются доступны. Новую папку задачи создаёт цикл
перед запуском рабочего. При прямом запуске одной задачи её создаёт сам
исполнитель, если ему не передали готовую рабочую копию. Сохрани абсолютный путь,
номер issue, маркер и владельца создания. На повторный запуск рабочего или
визуального проверяющего по тому же issue передавай этот же путь. Для текущей
незавершённой задачи сохрани существующий checkout и продолжи обычное
восстановление по маркеру. Подготавливай новый профиль на границе задач.

## Облегчённый профиль

For a new task, verify the pool identity and pin the starting commit before
creating its checkout. For a fresh claim use the verified `origin/main` SHA.
For an adoption use the verified task-branch tip. A resume keeps the original
task path and any existing work.

Run the versioned helper from verified current main. If the pool or the
worker's base checkout is on an older revision, extract only `scripts/factory`
from the verified revision to a private temporary directory and run the
helper from there. Keep the existing pool and task branches where they are.

```sh
python3 "$tools_dir/scripts/factory/worker_checkout.py" prepare \
  --pool "$pool" --revision "$start_sha" --worktree "$task_dir" \
  --receipt-dir "$HOME/projects/mu-boxer-workers/ops/checkout-receipts"
```

Use a fresh absolute task path under `$HOME/projects/mu-boxer-workers/worktrees/`
with the issue number and unique marker. The helper applies the sparse
profile before checking out files, copies required runtime LFS files from
read-only stores and records allocated bytes before dependencies or builds.
Pass explicit `--asset <path>` inputs at creation when the task needs them.
A missing object or a checkout over the 1.2 GiB budget is a preparation
failure. Preserve any created path and report the reason. Never fall back to
a plain `git worktree add`, a new clone or unscoped LFS hydration.

The default cone includes `docs/design/issue-481/evidence` for
`dash-evidence.test.ts`. Live verification captures go to Playwright artifacts.
See the [verification artifacts guide](../../../../docs/AGENT_FACTORY.md#visual-verification-artifacts)
for the pinned archive. Bring in an art or test fixture outside the default
cone only when the scenario needs it. Read individual Git blobs with
`git show "$sha:$path"` when a checkout copy is unnecessary. To add an
out-of-cone directory, run `GIT_LFS_SKIP_SMUDGE=1 git sparse-checkout add <directory>`
in the task worktree. Use smudge disabled when switching or updating branches.
After a branch update, recheck required assets and fixtures.

```sh
python3 "$tools_dir/scripts/factory/worker_checkout.py" hydrate \
  --worktree "$task_dir" --asset "$required_path"
```

Repeat `--asset` for additional required files or directories. The helper
checks pointer hashes and sizes before copying. Use exact fixture paths from
the relevant tests, or from the LFS step of `.github/workflows/pages.yml`
when running the complete local suite. Record deliberate expansions and their
byte deltas. Missing required inputs leave the affected check incomplete.

## Завершение worktree

После подтверждённого мержа и закрытия issue создатель временного worktree
завершает его очистку. В цикле это оркестратор после остановки рабочего,
проверяющих и запущенных для задачи серверов. При прямом запуске это
исполнитель, если он создал эту копию. Передай запись о публикации и сохрани
нужные артефакты и результат проверки до удаления. При блокере, передаче,
открытом PR или незавершённой приёмке сохрани рабочую копию с результатами.
Готовую, но ещё не мёрженную ветку продолжай в существующей копии.
Созданную для неудавшегося захвата копию можно убрать теми же проверками
владения и безопасности, если захват и запись работы не состоялись, а
единственный дополнительный коммит — её собственный пустой `claim:`.

Перед удалением сверяй сохранённые путь/маркер и регистрацию в
`git worktree list --porcelain`. После мержа HEAD worktree должен совпадать
с точным `headRefOid` смёрженного PR, включая squash-мерж. Если HEAD вышел за
проверенное состояние или есть незакоммиченные/неотслеживаемые файлы, сохрани
копию и назови причину. Удали
только свои известные воспроизводимые каталоги сборки, тестов или зависимостей
после их проверки. Затем удали чистый связанный worktree обычной командой
`git -C "$pool" worktree remove "$task_dir"` без `--force`. Точка запуска
команды должна быть вне удаляемого пути. Проверь отсутствие каталога и записи
worktree. Ветка в `origin` очищается отдельно по `agent-task`.

Удаление допустимо для своего временного связанного worktree с `.git`-файлом.
Сверь абсолютные `--git-dir`, `--git-common-dir` и пути LFS из
`git lfs env`, включая `LocalMediaDir`, `TempDir` и используемые reference
stores. Сохраняй опорный checkout, папку цикла, все LFS-хранилища и
существующие пользовательские checkouts. Если внутри удаляемого дерева или его
служебного gitdir есть LFS store, mount или отдельный checkout либо не удалось
установить их расположение, сохрани worktree. Запиши
`worktree removed` или `worktree preserved: <reason>` после проверки. Сбой
очистки фиксируется отдельно и не удерживает цикл.

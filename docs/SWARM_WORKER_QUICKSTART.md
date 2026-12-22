# Add a swarm worker

Use this when adding a model or session to the existing `gorecode/mu-boxer-2` worker pool. Start with one normal task in one session. A new worker needs a unique name and lease marker, an authorized identity, and a session on the existing OpenCode service. The [factory runbook](AGENT_FACTORY.md) and [agent-task skill](../.claude/skills/agent-task/SKILL.md) define the full protocol.

## Operator

1. **Reuse the existing pool.** On the trusted worker host, open a dedicated OpenCode session from the approved worker base checkout. Choose an already available model and use the existing permissions. Pick a unique worker name and marker, such as `worker-extra` and `worker-extra-8ac02f`. Preserve the marker across restarts if the worker has unfinished work. A base checkout shares Git objects with the [sparse worktree that the worker creates for its task](../.claude/skills/agent-task/references/worktrees.md). Bring in dependencies, test fixtures and LFS files only as the assigned task needs them.
2. **Check both write identities.** From the same checkout and environment the session will use, run the preflight below. It reads the GitHub CLI actor and Git push actor independently. Continue when it reports the expected identity and repository. For a separate, operator-provisioned account, use `MU_BOXER_WORKER_LOGIN=<login>` and `check --mode worker`. A separate account needs the [owner-controlled access trial](design/issue-729/README.md#owner-controlled-trial-required-before-enforcement-is-active). Keep the dispatcher on the configured owner identity.

   ```sh
   python3 scripts/factory/worker_identity.py check --mode legacy
   ```

3. **Run one real task.** Pick a small, unclaimed, eligible issue already in the owner queue and send the prompt below to the new session. Keep the session out of the dispatcher during this manual trial. If the task is taken meanwhile, the worker returns an unavailable result. Pick another existing task when needed. The trial is complete when the task has a checked, merged PR, the issue is closed, and any required publication handoff is recorded. Keep the issue, PR and merge SHA as the receipt.
4. **Enroll the idle session.** After the trial, use `opencode session list --max-count 5` from that checkout to find the trial session's `ses_…` ID. Find the private config in the current job's `--config` argument and add one entry to its `workers` array. Use the actual name, marker and session ID from the trial. Keep the existing Paseo **script** job, interval and shared state directory. The dispatcher reads the config on each tick.

   ```json
   {"name":"worker-extra","marker":"worker-extra-8ac02f","session":"ses_example123"}
   ```

   Use the existing Paseo job history to confirm the next scheduled check. If you need a diagnostic, the [dispatcher's observe command](AGENT_FACTORY.md#scheduled-swarm-task-dispatch) shows candidates with `wakeAttempts:0`. On the first eligible item, confirm real delivery in the job history and ownership in the Git claim. An idle check should use zero model invocations. Keep this session dedicated to one-task dispatches.

GitHub quota is shared with the rest of the pool. Reuse an existing watcher, query a known issue or PR directly, and keep list queries bounded. On a rate-limit response, honor `Retry-After` or the exhausted quota's reset time. Treat an API failure separately from an empty queue.

## Copy into the worker session

Substitute the real issue number, name and marker. The dispatcher sends the same one-iteration contract on later tasks.

```text
Run exactly one agent-task iteration for gorecode/mu-boxer-2 issue #<N>
as <name> with marker <marker>. Read current AGENTS.md, README.md, applicable
CLAUDE.md and .claude/skills/agent-task/SKILL.md from verified origin/main.
Run the repository identity preflight for your configured mode before writes.
Verify eligibility, dependencies and the exact remote lease and PR. Claim or
adopt atomically as the skill directs. Resume your owned worktree or use
`scripts/factory/worker_checkout.py prepare` from current main with the approved
shared base and require its before-install receipt. Preserve all LFS stores.

Do the task and its relevant checks. Merge your own green PR under the
repository's rules, verify closure and record the publication handoff when
applicable. If the issue is unavailable or there is a concrete blocker, report
it with the relevant links. Return after this iteration. Queue discovery and
the next dispatch belong to the script. Use English and run no subagents.
```

## Recover or stop

| Observation | Action |
| --- | --- |
| Identity check fails | Resolve the identity or remote mismatch with the operator before any write. |
| Queue is idle or a task is leased | Let the existing script check again at its next tick. Preserve the current lease and worktree. |
| Dispatch reports a lookup failure or backoff | Read the existing job history and resolve the indicated lookup failure. Let the scheduled job retry after backoff. |
| A run stopped with work in progress | Resume through the current lease and marker checks. Keep the same worktree and marker for owned work. |
| The new worker needs to be removed | Remove only its entry from the private config and let its current iteration finish. If it was the last entry, disable the job. Preserve the shared state and all Git and LFS storage. |

---
name: swarm-audit
description: Audit one current mu-boxer-2 main build with consolidated player scenarios and targeted regression checks. Use on operator invocation to audit completed swarm work and file confirmed defects.
---

# Audit the current game build

From the mu-boxer-2 checkout on the designated factory host, run:

```sh
python3 scripts/factory/audit_runner.py --mode manual
```

The launcher pins the current GitHub `main` SHA and runs one review of that
build. Use completed tasks as requirements for that review and keep the
scheduled range in its own journal.

Use `--mode manual --status` to see the selected SHA and its audit status.
The host supplies the shared lock, `gh` authenticated as `enikey87`, Codex CLI,
Node 24, Git LFS and Chrome. Reports are stored in `audit/snapshots/<SHA>/`:

- `scenarios.md` lists the manual checks and targeted regression routes.
- `defects.md` records the results, reproductions, existing tasks and limits.

The launcher files confirmed new defects after review and records one GitHub
receipt for the tested snapshot. Repeating the SHA reuses completed evidence
and resumes any interrupted delivery. A blocked run reports the obstruction
and leaves the snapshot eligible for review. Return both Markdown paths, the
receipt and any issue links. Leave game changes, merges, and deployment to
their owners.

## Review checklist

Use the scoped revision and the accepted requirements. For a manual snapshot,
group completed work by player journey. Use recent merged task titles and the
last relevant scenario coverage as context. Open individual issue bodies only
when their acceptance criteria change a check. Write the manual scenarios
before entering the game. Include the starting state, player action, observable
result and a significant retry, exit, or boundary. Use the
[player scenario catalog](references/playtest-scenarios.md). For a current-main
snapshot, plan its four short smoke routes once, then select scoped regressions.
For a published-range item, select its affected routes. Record scenario IDs,
build, setup, inputs, visible expectations and observed outcomes in the report.

When a fighter's approved handoff or promotion changes in scope, verify the
handoff once for that fighter on the current snapshot or at the end of the
published range. Use the [fighter handoff contract](../../../docs/FIGHTER_CREATION.md#approved-fighter-handoff)
and the linked issue. Confirm it covers the same fighter's release across the
intended game and DEV routes, names an accountable owner and next step, and
stays open until that integration merges. A blocked issue
with known prerequisites can satisfy a stand milestone. An explicit
preview-only handoff has an owner decision link. Check a newer merge if the
issue closed after the tested revision. Record a missing, unrelated or
prematurely closed handoff as one systemic finding and link an existing fix
when available. For a promotion, record the affected public routes and exact
tested revision. Confirm publication against the Pages revision separately.

Verify Pages' release manifest before using Pages. Reuse an exact CI package
or build the scoped SHA once in isolated scratch when the published SHA differs.
Check required runtime assets before calling an asset failure a game defect.
Disable the LFS filter when archiving so Git exports the exact pointers.
Hydrate only required assets as ordinary scratch files after matching their
pointer hash and size. Read existing LFS stores without writing to them.

```sh
GIT_LFS_SKIP_SMUDGE=1 git -c filter.lfs.process= -c filter.lfs.smudge= \
  -c filter.lfs.required=false archive <pinned-sha>
```

Play the selected routes in Chrome with actual input. Prefer the repository's
Playwright runner for scripted input and reproducible checks. Use interactive
Chrome when exploring a route. If Chrome DevTools MCP is unavailable, drive
local Chrome with Playwright. Check both rendered Canvas and visible UI. Use
screenshots for stable states and a short capture or ordered frames for timing.
Record test setup and label outcomes Pass, Fail, Incomplete or Blocked. An
unseen event remains Incomplete. For internal changes, use the relevant
automated check and the nearest player route where applicable. Reuse any
exact-revision evidence for assertions it covers.

Report the scenario ID, tested SHA, reproduction input, expected and actual
behavior and a regression check. Reproduce a mismatch on the pinned build or
confirm it with a focused scripted replay. Keep the report reproducible after
scratch cleanup. Link an open fix for the same confirmed cause. Check closed
issues for prior fixes and treat recurrence as a regression with fresh evidence.
Group manifestations of one cause across fighters, locales or modes.

The lead returns each distinct, confirmed, actionable new defect in
`findings`. Provide a stable cause-based `key`, English title, observation, fix
and acceptance. Use `queue: task` for a worker fix and `queue: swarm-lead` only
for a systemic coordination or safeguard defect. Keep uncertain observations,
unexercised assertions and environment failures in the report. The existing
launcher publishes the issues and records the receipt after a completed audit.

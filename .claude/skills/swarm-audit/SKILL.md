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
result and a significant retry, exit, or boundary. Cover affected routes and a
short regression pass across the main menu, story fight, Versus and practice.
Add saves, Replay, or DEV routes when changes touch them.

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
Use git archive with LFS smudge disabled. Hydrate only required assets as
ordinary scratch files, using the existing stores as read-only sources. Keep
all Git LFS stores, existing checkouts and worker files intact.

Play the selected routes in Chrome with actual controls and observe results.
Use keyboard, touch, gamepad, layouts and locales where they affect the
scenario. Name emulation as such. For internal-only work, use the relevant
unit or command check and its nearest player route where applicable. Reuse
exact-revision results that already answer a technical check. Record the
limits of the pass and stop when the selected scenarios have outcomes.

Report defects with reproducible steps, tested SHA, expected and actual
behavior, and a regression check. Search open and closed issues for the same
underlying defect and link existing tasks. For each new confirmed finding use
`queue: task` for a scoped worker fix. Use `queue: swarm-lead` for a demonstrated
gap in swarm coordination or a shared safeguard. Link examples, identify the
common cause and name an objective prevention check. Look up existing
`swarm-lead` issues across revisions before reporting a new systemic issue.
Keep hypotheses and environment blockers in the report. The launcher handles
GitHub delivery.

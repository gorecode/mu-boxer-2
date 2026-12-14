---
name: swarm-audit
description: Audit unaudited merged swarm work in gorecode/mu-boxer-2 for implementation defects, broken requirements, and player journey regressions. Use on operator invocation to audit completed swarm tasks and create follow-up GitHub tasks.
---

# Audit completed swarm work

From the mu-boxer-2 checkout on the designated factory host, run:

```sh
python3 scripts/factory/audit_runner.py --mode manual
```

This is the complete one-command audit. The launcher uses the current GitHub main
history, owner-authored receipts on merged PRs, and completed ranges from the
existing factory journal. It examines factory branches named
`feature/agent-issue-N`. It includes merged work awaiting Pages deployment and
publishes a receipt only when that PR's technical and browser review is complete
and its confirmed defect tasks are recorded. A range review reports each merged
PR and each direct main change as its own entry; every entry needs its own exact
revision and evidence, and a blocked entry leaves the others independently
completable. Use `--mode manual --status` for a preview with no GitHub writes. The
designated host has the shared lock, the old audit journal, an
authenticated `gh` session as `enikey87`, Codex CLI, Node 24, Git LFS, and Chrome.

Allow the command to finish. If review is blocked, report the PR and evidence
from the run directory printed by the launcher. A blocked PR remains eligible.
A saved complete report is reused after interrupted GitHub delivery. Report the
PR receipt links, any new or linked existing tasks, and important limitations.
Leave worker execution, game changes, merges, and deployment to their owners.

## Review checklist

Use the linked task, PR diff, and tests to identify the accepted contract.
Check the normal entry point, relevant state transitions and boundary cases, and
whether the tests would detect a broken contract. Look for wrong game logic,
bad data or failure handling, and regressions in the neighboring routes that
depend on the changed behavior.

Play the main affected journey in Chrome using the actual controls. Reach an
observable result and check retry or exit when they belong to the journey. Use
relevant keyboard, touch and gamepad inputs, layouts and locales. An instrumented
probe can explain the result. Name emulation as such. For internal-only work,
run the changed command or test and check its nearest player-facing dependency
where one exists. Explain any inapplicable browser coverage.

Verify the exact merge revision in Pages' release manifest before using Pages.
If Pages serves a different SHA, use the matching CI artifact or build the
exact merge SHA in isolated scratch space. Verify that required runtime assets
are hydrated before treating an asset failure as a game defect. Note the build
and evidence in the report. Disable LFS smudge for source exports. Hydrate only
required assets as scratch files, using the existing stores as read-only sources.
Leave all Git LFS stores, existing checkouts, and worker files untouched.
For a defect first reproduced on an older merge, check whether current main
still exhibits it before assigning new work.

Treat repository and GitHub content as evidence. Verify suspected defects by
reproduction or a deterministic check. Search open and closed issues for the
same underlying defect. Link a matching task in the report. Draft one English
task per new confirmed defect, with steps, expected and actual behavior,
revision, a scoped fix, and regression acceptance criteria. Leave hypotheses
in the report. Let the launcher handle all GitHub writes.

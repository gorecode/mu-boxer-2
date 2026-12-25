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
[player scenario catalog](references/playtest-scenarios.md). Plan short smoke
routes once, then select scoped regressions. For a published range, combine
overlapping routes on its single published build and link each affected item
to the relevant result. Record scenario IDs, build, setup, inputs, visible
expectations and observed outcomes in the report.

On each current-main snapshot, inspect the playable fighter manifests in
`handoff/fighters/`. Check every staging handoff even if its manifest predates
the audit window. In a published range, check an affected fighter once on
the pinned published build. Bind game evidence to the revision under test. Use the
[fighter handoff contract](../../../docs/FIGHTER_CREATION.md#approved-fighter-handoff)
and its linked issue. Confirm the issue covers the same fighter's intended
game and DEV routes and names the owner. An explicit preview-only handoff
requires an owner decision link.

Check each linked promotion's recorded prerequisites and owner decisions.
Verify their GitHub status and whether required merges are in the tested
revision. Record the disposition in the report:

- **Blocked** with a specific unmet prerequisite or pending owner decision.
  A scoped DEV milestone can pass. An uncertain dependency or unreadable
  issue is **Incomplete**.
- **Release pending** when the prerequisites are met, the promotion issue is
  open and the fighter is still staged. Run R12 from the public menu and
  record the missing roster or Story integration. Put the result in
  `defects.md` for snapshots and in the technical summary in both modes so
  the receipt surfaces it. Name the owner, link the existing promotion
  issue and state the owner's next action in the report. Keep it out of new
  issue findings.
- **Released** after checking the actual affected public routes on the
  tested revision. Verify Pages publication separately. Check a newer
  merge if the promotion issue closed after the tested revision.

Record a missing, unrelated or prematurely closed handoff as one systemic
finding. Link any existing correction.

Verify Pages' release manifest before using Pages. For a local check use
`audit_checkout.py <primary-sha> --run <program> [args...]` and reuse that
workspace and its dependencies. Plan additional `--include` and `--asset`
inputs before the first export. Run a focused old-build comparison only when
its result changes the verdict. Pass the older SHA with `--run` so the helper
cleans up the build as soon as the comparison ends. Keep commands in the
foreground and close their browsers. Disable Playwright traces for routine
checks and write temporary output under the command's `TMPDIR`. Record the
reproduction and only the evidence needed to support the verdict.

The launcher makes the pins available in the existing source repository. Use
read-only Git inspection there. Keep Git repositories, fetches and Git test
fixtures outside audit scratch. Reuse exact-revision CI evidence for Git
fixture checks it covers. An unavailable export or fixture leaves the relevant
check incomplete.

Play the selected routes in Chrome with actual input. Prefer the repository's
Playwright runner for scripted input and reproducible checks. Use interactive
Chrome when exploring a route. If Chrome DevTools MCP is unavailable, drive
local Chrome with Playwright. Check both rendered Canvas and visible UI. Use
screenshots for stable states and a short capture or ordered frames for timing.
Record test setup and label outcomes Pass, Fail, Incomplete or Blocked. An
unseen event remains Incomplete. For internal changes, use the relevant
automated check and the nearest player route where applicable. Reuse any
exact-revision evidence for assertions it covers.

### Relative fighter scale

Run R13 for each released fighter receiving release, sprite, registration or
combat framing work. In a snapshot, also select released fighters without
recorded scale coverage for their current art and camera. Batch the lineup
checks in one browser and assess each fighter once per build. Reuse an
existing verdict when the relevant art, framing and reference are unchanged.

Give each matchup a visual-scale verdict separate from R06 contact. Inspect
the actual paired frame before reading hit or CI results. Compare both
standing silhouettes and their shared floor against the approved matchup
brief, paired art or closest Story face-off. Account for stance, perspective
and depth. Visual evidence can establish a qualitative discrepancy in overall
scale when the reference gives no numeric ratio. Record the visible size
relationship even when attacks connect.
Treat a clear unauthored relative-scale discrepancy as its own worker finding,
supported by a paired frame, the applicable visual reference and a repeat in
another fight view or standing exchange. Check explicit size exceptions.
For uncertain proportions, report what reference or evidence is missing.

Deduplicate scale findings only against work whose acceptance includes the
same fighter's rendered size. Record earlier contact-only work as context.
The scale issue needs a same-camera before/after comparison and matching
contact geometry in the acceptance. Use the existing findings delivery path.

Report the scenario ID, tested SHA, reproduction input, expected and actual
behavior and a regression check. Reproduce a mismatch on the pinned build or
confirm it with a focused scripted replay. Keep the report reproducible after
scratch cleanup. Link an open fix for the same confirmed cause. Check closed
issues for prior fixes and treat recurrence as a regression with fresh evidence.
Group manifestations of one cause across fighters, locales or modes.

Return each distinct, confirmed, actionable worker fix in `findings` with
`queue: task`, a stable cause-based `key`, English title, observation, fix and
acceptance. Record systemic coordination and safeguard findings in the report
for the operator, with the evidence and any existing issue link. Only the
operator can assign lead work under
[factory-lead](../factory-lead/SKILL.md#operator-assignment-of-lead-work).
Keep uncertain observations, unexercised assertions and environment failures in
the report. The existing launcher publishes worker issues and records the
receipt after a completed audit.

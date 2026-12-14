# #729 — worker identity rollout and rollback

Status: prepared, not enforcement-active. This work adds configuration, a
read-only preflight, fixtures and instructions only. It changes no account,
credential, repository setting, interaction limit or active session.

## Identity model

| Actor | Boundary | May write | Must not act as |
| --- | --- | --- | --- |
| Owner `enikey87` (legacy default) | `gh api user` and the Git push credential | everything the factory already allows, including tasks and owner decisions | — |
| Configured worker (`MU_BOXER_WORKER_LOGIN`) | `gh api user` **and** the Git push credential, verified separately | claim, implementation, PR, merge of its own green PR, publication handoff | task author, operator direction, owner receipt, verifier/protected-check changes, repository settings |

The preflight receipt includes `owner_decisions=true|false`. In worker mode it is
always `false`, so a worker comment or approval cannot be recorded as an owner
decision.

## Configuration

- Legacy entry: no configuration. `python3 scripts/factory/worker_identity.py check`
  expects `enikey87`.
- Worker entry: the operator selects the login with `MU_BOXER_WORKER_LOGIN=<login>`
  and runs `--mode worker`. `--expected <login>` overrides the variable.
- `--mode legacy` refuses an ambient worker login; `--mode worker` refuses the
  owner login and fails when no login is configured.
- The owner login is the fixed `OWNER` constant in `scripts/factory/swarm_watch.py`;
  worker mode does not change it.

## Fixtures

Fixtures live in `tests/factory/fixtures/worker_identity/`.

| Fixture | Preflight result | Proves |
| --- | --- | --- |
| `matching-worker.json` | exit 0, `mode=worker owner_decisions=false`, steps `claim`, `pr`, `merge`, `handoff` | a matching test identity reaches the full handoff |
| `legacy-owner.json` | exit 0, `mode=legacy owner_decisions=true` | the existing entry is preserved |
| `mismatched-git.json` | exit 2, no steps | a verified gh login cannot hide a different push actor |
| `missing-expected.json` | exit 2, no steps | missing worker configuration stops before the first write |

## Dry rollout (no GitHub writes)

Run from the repository root. Every command below is read-only.

1. Rehearse the full write path offline:

   ```sh
   python3 scripts/factory/worker_identity.py rehearse \
     --fixture tests/factory/fixtures/worker_identity/matching-worker.json
   ```

   Expected: one `worker-identity: dry-run ... owner_decisions=false` line,
   then `step=claim`, `step=pr`, `step=merge`, `step=handoff`.

2. Rehearse the refusals:

   ```sh
   python3 scripts/factory/worker_identity.py rehearse \
     --fixture tests/factory/fixtures/worker_identity/mismatched-git.json
   python3 scripts/factory/worker_identity.py rehearse \
     --fixture tests/factory/fixtures/worker_identity/missing-expected.json
   ```

   Expected: `git push actor ... does not match` and `no expected login`, both
   exit 2, and no step lines.

3. Confirm the legacy entry on the current host:

   ```sh
   python3 scripts/factory/worker_identity.py check
   ```

   Expected: `mode=legacy expected=enikey87 gh=enikey87 git=enikey87
   repo=gorecode/mu-boxer-2 owner_decisions=true`.

4. Rehearse a mismatched worker configuration:

   ```sh
   MU_BOXER_WORKER_LOGIN=someone-else python3 scripts/factory/worker_identity.py check --mode worker
   python3 scripts/factory/worker_identity.py check --mode worker
   python3 scripts/factory/worker_identity.py check --mode worker --expected enikey87
   ```

   Expected: exit 2 for the gh mismatch, for the missing login and for the owner
   login; no GitHub write is attempted.

5. Run the factory tests:

   ```sh
   python3 -m unittest discover -s tests/factory -v
   ```

   The owner contract is also covered by
   `test_swarm_watch.QueueTests.test_foreign_issues_do_not_enter_the_owner_queue`
   (non-owner tasks are refused) and
   `test_swarm_audit.SwarmAuditTest.test_only_accepts_owner_receipts_on_the_pr_number_in_the_marker`
   (worker comments do not count as receipts).

## Auth boundary rehearsal

`gh` and Git push are separate credentials and must be checked separately:

```sh
gh api user --jq .login                 # GitHub writes: comments, labels, merges
ssh -T git@github.com 2>&1 | head -1    # Git push over SSH
```

For an HTTPS push URL the preflight resolves `git credential fill` through
`api.github.com/user` instead. Never paste the credential or its output into a
report.

The repository interaction limit is `collaborators_only` until
`2027-05-27T10:05:41Z`. A worker needs write access to comment, open a PR and
merge, so adding the trial account as a collaborator is an owner action, not
part of this task. The limit is not changed by the rollout or rollback.

## Owner-controlled trial required before enforcement is active

These checks cannot be proven by fixtures and need a real trial identity the
owner provisions and observes:

- [ ] Worker `gh api user` returns the trial login.
- [ ] The push credential resolves to the same login through the SSH greeting or
      the HTTPS credential/API probe.
- [ ] The trial identity passes `collaborators_only` and can comment on the
      trial issue.
- [ ] The trial identity can push a `claim:` commit to
      `feature/agent-issue-<trial>` and open a PR from it.
- [ ] The trial identity can merge its own green PR with
      `--match-head-commit <SHA>`.
- [ ] A non-owner-authored trial issue is not claimable, and a trial worker
      approval is not accepted as an owner receipt.
- [ ] The owner confirms the worker could not change required verifiers,
      protected checks or repository settings.

Record the observed logins, PR and merge SHA in the trial issue. Only then
declare worker mode enforcement-active.

## Rollback

1. Unset `MU_BOXER_WORKER_LOGIN` in the worker launcher/environment and start no
   new worker iteration.
2. Run `python3 scripts/factory/worker_identity.py check`; expected receipt is
   `mode=legacy ... owner_decisions=true`.
3. Owner revokes the trial token and SSH key and removes the trial collaborator
   seat. Do not change the interaction limit as part of rollback; the owner
   renews it separately per the factory memo if it expired.
4. Delete only the unchanged, completed trial head branch and its PR after the
   owner confirms. Preserve the checkout, local branches and all LFS storage.
5. Confirm the audit receipt filter and task-author filter still report only
   owner-authored records.
6. Record the rollback result in the trial issue. The repository itself needs no
   migration or settings edit.

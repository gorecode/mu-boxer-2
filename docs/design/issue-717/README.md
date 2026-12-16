# Contract verdict for PR and merge-group candidates (issue #717)

A candidate verdict is green only when its required model and real-browser
checks ran on the expected tree and produced complete results. This document is
the dry activation and rollback checklist. It records exact status names, the
source app, observed timings and the owner-side prerequisites. It does not
change any live repository setting, branch protection rule, secret or
credential.

## What ships

- `scripts/verdict/verdict.py` — the fail-closed engine: narrow diff
  classification, per-event mandatory manifest, check-run evaluation, shard
  evidence evaluation, Versus route evidence and an active Git LFS pointer
  re-verification against the verified target base. Rejection reasons always
  start with their keyword: `missing`, `duplicate`, `skipped`, `neutral`,
  `incomplete`, `failed`, `mismatched`, `invalid`, `unexpected`, `empty`.
- `.github/workflows/pages.yml` — `merge_group` trigger; `Candidate
  classification` job; the shard matrix keeps the stable names
  `check (1)`..`check (6)` (expanded from four shards by #853) and is skipped
  only by the docs-only fast path; the
  `Contract verdict` job runs on every non-cancelled candidate (failure paths
  included) from real check runs plus evidence artifacts of the same run.
- `.github/workflows/lfs-objects.yml` — `merge_group` trigger; on a merge
  group the gate verifies LFS pointers across the complete group against
  `github.event.merge_group.base_sha` (the verified target base). The
  multi-PR case — an asset introduced by the earlier PR of a two-PR group — is
  pinned by
  `tests/factory/test_lfs_gate.py::MergeGroupRangeTest::test_group_range_catches_an_asset_introduced_by_the_earlier_pr`.
- `scene-lab/tests/fight-versus-acceptance.spec.ts` — the one short real
  Versus acceptance route: it enters through the production menu (Play
  Together → Against CPU), explicitly selects Boxer against the Worker CPU
  opponent, asserts the live lineup and controller assignment, accepts a real
  keyboard walk and jab, and reaches the Versus result board. It runs inside
  the existing browser pass (six shards since #853) — no extra full browser
  run per candidate.
- GitHub Pages is unchanged: it keeps deploying only from the trusted
  `push` → `main` path with its own build identity. `merge_group` candidates
  never deploy.

## Required status check names (exact)

| Check run name | Producing job | Event paths | Source app |
| --- | --- | --- | --- |
| `check (1)` .. `check (6)` | pages.yml shard matrix | `pull_request`, `merge_group`, `push` | GitHub Actions (`app.slug: github-actions`) |
| `LFS objects available` | lfs-objects.yml `objects` | `pull_request` (base main), `merge_group` | GitHub Actions |
| `Contract verdict` | pages.yml `verdict` | `pull_request`, `merge_group`, `push`, `workflow_dispatch` | GitHub Actions |
| `Candidate classification` | pages.yml `classify` | `pull_request`, `merge_group` | GitHub Actions (evidence producer, not itself a mandatory dimension) |

The verdict evaluates check runs by exact name, requires exactly one completed
run per name from the `github-actions` app on the candidate SHA, and rejects
anything else (`missing`, `duplicate`, `skipped`, `neutral`, `incomplete`,
`failed`, `mismatched`). Shard evidence artifacts are validated per shard
(version, index, candidate SHA, exit status, failed/missing/extra counts), and
the Versus route record must appear exactly once with a passed status and a run
SHA equal to the candidate SHA; a result that omits or nulls its run SHA is
rejected as missing identity.

## Dry activation checklist

1. On a pull request (the delivery PR of #717 is the first observation path):
   open the Checks tab and confirm the names above, each from the GitHub
   Actions app.
2. Open the `Contract verdict` run summary. It must list every required check
   with its source app, conclusion and wall seconds, the LFS pointer count
   verified against the base, and the Versus route record. A green verdict on
   the PR's own head is the pull_request path proof.
3. Rehearse the engine offline (no GitHub writes):
   - `python3 -m unittest discover -s tests/verdict -v`
   - positive fixture (the two-PR merge group, LFS verification stubbed):
     `python3 scripts/verdict/verdict.py evaluate --mode merge_group --sha ffffffffffffffffffffffffffffffffffffffff --tree 1111111111111111111111111111111111111111 --base eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee --require-lfs true --no-lfs-verify --evidence-dir tests/verdict/fixtures/merge-group-two-pr/evidence --check-runs tests/verdict/fixtures/merge-group-two-pr/check-runs.json --summary -` → exit 0, verdict pass.
   - negative drill: copy
     `tests/verdict/fixtures/merge-group-two-pr/evidence` to a temp directory,
     delete `shards/browser-shard-report-2`, rerun the same command → exit 1
     with `missing: shard 2 evidence report`.
4. Tamper drill on a scratch branch (optional): introduce a deliberately red
   browser test → `check (n)` fails → `Contract verdict` fails with a
   `failed:` reason; revert → verdict green again.

## Observed wall times (pull_request path, delivery PR run)

Historical four-shard delivery record, kept for reference after #853 moved the
matrix to six shards. Recorded from the delivery PR's green run on
ubuntu-latest hosted runners (GitHub-hosted 4-core, run 49358885199, PR head
`81b0088`, merge commit `64d7533`):

| Dimension | Check run | Wall time |
| --- | --- | --- |
| classification | `Candidate classification` | 47 s |
| shard 1 (core checks + browser + packaging) | `check (1)` | 24 m 37 s |
| shards 2–4 (browser) | `check (2)` 13 m 33 s, `check (3)` 18 m 55 s, `check (4)` 11 m 44 s | slowest 18 m 55 s |
| LFS gate | `LFS objects available` | 53 s |
| aggregate | `Contract verdict` | 58 s |

The verdict summary reports the same numbers from the check-runs API, with
source app `github-actions` per check, the LFS pointer count verified against
the verified target base, and the Versus route record
(`browser-shard-report-2`, status `expected`) bound to the merge commit.

## Owner-side activation prerequisites (not part of this change)

- Branch protection on `main`: add `check (1)`..`check (6)`,
  `LFS objects available` and `Contract verdict` to the required status checks
  (source app: GitHub Actions). Owner admin access to repository settings is
  required; agents must not change branch protection.
- Merge queue on `main`: enable the queue (group size, wait timer) so
  `merge_group` events start firing. Owner admin access required.
- Nothing else: the verdict uses the workflow's own token with `checks: read`
  and the existing `LFS_USERNAME` / `LFS_PASSWORD` repository secrets. No new
  apps, secrets or permissions.

## Live merge-group trial (after owner activation)

1. Merge a trivial PR through the queue and open the
   `gh-readonly-queue/main/...` run: the same check names appear with event
   `merge_group`; `LFS objects available` verifies pointers from the group
   base; `Contract verdict` is green.
2. Queue two PRs together where the earlier PR introduces an LFS asset: the
   group LFS verification must cover the asset even though the later PR does
   not touch it (logic pinned by the `MergeGroupRangeTest` unit test; the
   fixture above documents the expected verdict).
3. If a docs-only group enters the queue, the shards are skipped by the
   fast path and the verdict stays green with `fast path: docs-only` in the
   summary; any code change in the group restores the full set.

## Rollback checklist

1. Branch protection: remove `Contract verdict` (and the rest of the new
   required checks) from required status checks; direct merges work again.
2. Disable the merge queue on `main` if it was enabled for this change.
3. Revert the workflow/engine commit: `merge_group` triggers disappear,
   `classify` and `verdict` jobs disappear, `lfs-objects.yml` returns to the
   `HEAD^1` base, and the pre-existing check names `check (1..6)` and
   `LFS objects available` keep their old semantics. The shard matrix names
   (`check (n)`) are explicit but identical to the previous auto-generated
   names, so required-check registration survives the revert.
4. `scene-lab/tests/fight-versus-acceptance.spec.ts` can stay (it is a normal
   browser test) or be removed together with its
   `browser-timings.json` entry.
5. No repository settings, branch protection, secrets or interaction limits
   were touched by the implementation — nothing to roll back there.

## Assumptions

- Fork pull requests already cannot reach the LFS-backed checks on main
  (repository secrets are not passed to fork runs); the verdict inherits that
  limitation unchanged.
- The wait step uses `gh api --slurp --paginate`, which needs the runner's
  `gh` ≥ 2.49 (current hosted runners satisfy this).
- The docs-only fast path applies to `pull_request` and `merge_group`
  candidates; `push` to `main` and `workflow_dispatch` always run the full
  set. An empty diff is never classified docs-only.
- The `deploy` job runs only on the trusted main push path, after both the
  shard matrix and the contract verdict succeeded. Its condition carries the
  explicit `!cancelled()` continuation GitHub requires to run past the skipped
  candidate classification (issue #768), and failed or cancelled release
  checks or verdicts never deploy.
- The verdict's classification audit trusts the classification artifact's file
  list (produced by `verdict.py classify` in the same run) and re-validates it
  against the exclusion rules; the diff itself is computed once per run on the
  verified base.
- On `pull_request` events there are two identity domains: check runs attach
  to the PR head commit (`github.event.pull_request.head.sha`, passed to the
  verdict as `--check-sha`), while the workflow's own evidence — shard
  reports and the classification artifact — binds to the merge commit
  `GITHUB_SHA` that the workspace checks out. The tree recorded by the
  classification is the merge tree, and the LFS pointer verification runs on
  the workspace HEAD (the merge result, exactly what the LFS gate job
  verifies) via `--lfs-head`.

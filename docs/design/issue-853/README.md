# Issue #853 — six browser shards pilot and decision

## Decision

Adopt **six browser shards** with two workers per shard for CI. On the pinned
revision `b935e23727964be80dfc61ee94323b0b25029557` (tree
`bff8d624c373dfa3ce17d1f388779d4ce42fb2e8`) two comparable four-shard runs and
two comparable six-shard runs used the same refreshed timing map (#852 / PR
#863), the same 2120-test desktop+mobile inventory, both browser projects and
two workers per shard.

The six-shard median was **34.4% lower critical browser wall time** (the
slowest `Browser shard` step), **28.4% lower critical check-job wall time** and
**26.4% lower whole-workflow time**, above the pilot's 20% target in both
waves. The runner-minute and queue tradeoff is recorded below; the measured
runner minutes were slightly lower for six shards in this sample, while the
fixed cost of two extra shard setups is about +4.4 runner-minutes per workflow
at equal test speed.

## Pinned control and method

- **Pinned revision:** `b935e23727964be80dfc61ee94323b0b25029557`, same commit
  SHA for both arms in both waves. Wave 1 started at 15:00 UTC and wave 2 at
  15:30 UTC on 16 December 2026.
- **Timing map:** `scene-lab/scripts/ci/browser-timings.json` refreshed in #852
  / PR #863: 2120 entries, 1494 measured weights, 626 consistently skipped
  zero weights, fallback 0, stale 0. The test weight does not depend on shard
  assignment.
- **Test inventory:** 2120 browser ids, desktop 1060 + mobile 1060, every
  expected id assigned and reported exactly once per shard set.
- **Pilot switch:** the temporary commit on `feature/agent-issue-853` added a
  `workflow_dispatch` input `shards=4|6`, a matrix derived from it, a matching
  planner `--shards` value, a matching verdict `--shard-count`, and an input
  key in the `check` concurrency group so the two arms did not cancel each
  other. No test implementation or production code changed. The final commit
  fixes the matrix, planner, mandatory check names, reports and verdict at six
  shards and removes the temporary input.
- **Workflow contract in the pilot:** every run executed the full
  `classify -> check -> verdict` graph (candidate classification is skipped on
  `workflow_dispatch`), all `check (n)` jobs ran LFS hydration, `npm ci`,
  shard-1 `npm run check`, `npm run build` on the other shards, the browser
  shard, shard-1 package/smoke sequencing and artifact upload, with the
  `check` jobs dependent on `classify` and `verdict` dependent on
  `[classify, check]`. Package, smoke and deploy sequencing is unchanged.
- **Verdict note for the dual-arm pilot:** both arms of a wave execute on the
  same commit SHA, so GitHub exposes duplicate check-run names on that SHA
  (`check (1)`..`check (4)` shared by both arms; after wave 2, `check (5)` and
  `check (6)` are also duplicated between the two six-shard runs).
  `verdict.py evaluate` correctly rejects duplicate mandatory check run names
  (`duplicate: mandatory check 'check (1)' has 2 github-actions runs on this
  commit`, etc.; wave 2 reports 4 runs for `check (1)`..`(4)` and 2 for
  `check (5)`..`(6)`), so all four pilot workflows conclude `failure` at the
  `Contract verdict` job even though every browser check job succeeded. The
  verdict summary accepts all shard reports and the candidate-bound Versus
  result; its only rejection reasons are the duplicate check-run names caused
  by comparing two arms on one SHA. A single workflow run per SHA (the final PR
  run, or the #852 four-shard baseline) has no such duplicates. The pilot's
  duplicate-check failure is the required fail-closed behavior, not a browser
  or shard-evidence failure.

## Measured runs

All four runs were `workflow_dispatch` on `feature/agent-issue-853` at
`b935e23727964be80dfc61ee94323b0b25029557`.

| Wave | Arm | Run | Workflow | Slowest browser step | Slowest check job | Verdict job | Max queue | Check runner-min | All executed runner-min |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 4 | [49826699999](https://github.com/gorecode/mu-boxer-2/actions/runs/49826699999) | 28:19 (1699 s) | 25:05 (1505 s, shard 2) | 26:39 (1599 s, shard 2) | 1:34 (94 s) | 4 s | 97.67 | 99.23 |
| 1 | 6 | [49826706688](https://github.com/gorecode/mu-boxer-2/actions/runs/49826706688) | 21:25 (1285 s) | 16:34 (994 s, shard 4) | 19:32 (1172 s, shard 1) | 1:42 (102 s) | 7 s | 97.48 | 99.18 |
| 2 | 4 | [49833498299](https://github.com/gorecode/mu-boxer-2/actions/runs/49833498299) | 28:01 (1681 s) | 23:54 (1434 s, shard 4) | 26:44 (1604 s, shard 1) | 1:10 (70 s) | 10 s | 100.23 | 101.40 |
| 2 | 6 | [49833504091](https://github.com/gorecode/mu-boxer-2/actions/runs/49833504091) | 20:02 (1202 s) | 15:33 (933 s, shard 5) | 18:40 (1120 s, shard 1) | 1:15 (75 s) | 8 s | 93.52 | 94.77 |

| Median metric | 4 shards | 6 shards | Change |
| --- | ---: | ---: | ---: |
| Slowest browser step | 24:29.5 (1469.5 s) | 16:03.5 (963.5 s) | **-34.4%** |
| Slowest check job wall | 26:41.5 (1601.5 s) | 19:06 (1146 s) | **-28.4%** |
| Whole workflow | 28:10 (1690 s) | 20:43.5 (1243.5 s) | **-26.4%** |
| Check shard runner-minutes | 98.95 | 95.50 | -3.45 min (-3.5%) |
| All executed runner-minutes | 100.315 | 96.975 | -3.34 min (-3.3%) |
| Max job queue | 7.0 s | 7.5 s | +0.5 s |

Pairwise critical browser-step reductions were 34.0% in wave 1 and 34.9% in
wave 2.

### Queue, setup and runner-minute tradeoff

- **Queue:** every check job started within 4–10 s of its workflow start in all
  four runs, including twelve simultaneous browser workers in the six-shard
  runs. Six shards add two runner slots to each workflow queue, but hosted
  runner availability added no measurable queue delay in this pilot (median
  max queue 7.0 s vs 7.5 s, worst 10 s vs 8 s).
- **Setup:** the sum of setup time before the browser step across all shards
  was 501.5 s median for four shards and 766.5 s median for six (+265 s, about
  +4.4 runner-minutes per workflow). Checkout (including runner image and
  action checkout), LFS hydration, `npm ci`, `npm run build`, and the shard-1
  `npm run check` account for that fixed overhead. Median setup before the
  browser step on a non-shard-1 job was about 90 s (four shards) vs 98 s (six);
  shard 1 adds the one-per-revision `npm run check` and post-browser package
  and smoke steps.
- **Runner minutes:** measured check-job runner-minutes were 97.67 / 100.23
  for four shards and 97.48 / 93.52 for six; including the verdict job they
  were 99.23 / 101.40 vs 99.18 / 94.77. Six shards therefore did not increase
  measured runner minutes in these samples because the six-shard runs also
  observed 7–12% lower summed per-attempt test time (9,705,813 ms and
  9,314,774 ms vs 10,382,146 ms and 10,592,772 ms), which is run-to-run
  runner-speed variance rather than a shard-count effect. Conservatively, the
  fixed runner-minute cost of two extra shard jobs is about **+4.4 minutes per
  workflow** at equal test speed, traded for roughly **7–8 minutes less
  critical wall time** and a 26% shorter whole workflow.
- **Verdict:** the contract verdict job itself took 70–102 s, so the added
  browser jobs do not lengthen the verdict beyond its existing timeout and
  polling behavior.

## Exact-once assurance and evidence checks

Every pilot run's downloaded artifacts passed the same checks the verdict
applies:

| Run | Arm | Report dirs | Tests assigned to shards | Unique expected ids | Desktop / mobile | Failed / missing / extra | Fallback / stale | Flaky / retries | Versus result |
| --- | ---: | ---: | --- | ---: | --- | --- | --- | --- | --- |
| 49826699999 | 4 | 4 | 771 / 437 / 418 / 494 | 2120 | 1060 / 1060 | 0 / 0 / 0 | 0 / 0 | 2 / 2 | expected, `[desktop] fight-versus-acceptance.spec.ts ...`, sha `b935e237...` |
| 49826706688 | 6 | 6 | 267 / 628 / 272 / 396 / 294 / 263 | 2120 | 1060 / 1060 | 0 / 0 / 0 | 0 / 0 | 2 / 2 | expected, same id, sha `b935e237...` |
| 49833498299 | 4 | 4 | 771 / 437 / 418 / 494 | 2120 | 1060 / 1060 | 0 / 0 / 0 | 0 / 0 | 4 / 4 | expected, same id, sha `b935e237...` |
| 49833504091 | 6 | 6 | 267 / 628 / 272 / 396 / 294 / 263 | 2120 | 1060 / 1060 | 0 / 0 / 0 | 0 / 0 | 0 / 0 | expected, same id, sha `b935e237...` |

For each shard artifact: `browser-shard-report.json` is version 2 with the
expected shard index and shard count, candidate SHA `b935e237...`, matching
`runId`, `status: 0`, no `resultsError`, and `summary.failed = 0`,
`summary.missing = 0`, `summary.extra = 0`. `browser-test-results.json` has
matching run SHA/shard count, disjoint `plan.expectedTestIds` whose union is
exactly the current `playwright test --list` catalog (2120 ids, desktop 1060,
mobile 1060), every reported test in its shard plan, no duplicates, no
missing/extra arrays, and 1492/1490/1494 passed plus flaky and 626 skipped
summing to 2120. The Versus acceptance route appears exactly once in
`browser-shard-report-2` with `status: "expected"` and the candidate SHA in all
four runs.

## Contract changes shipped with the decision

- `.github/workflows/pages.yml`: matrix `[1, 2, 3, 4, 5, 6]`, browser command
  `--shards 6 --workers 2`; all other jobs, check dependencies (`classify ->
  check -> verdict` and `deploy` after `check` and `verdict`), shard-1
  `npm run check`, package, smoke, Pages upload and LFS steps unchanged.
- `scene-lab/scripts/ci/browser-shards.ts`: exports `CI_SHARDS = 6` and
  `CI_WORKERS = 2`; CLI rejects any other count. `browser-timings.ts` uses the
  same constants for its plan comparison.
- `scene-lab/tests/browser-shards.test.ts` and
  `scene-lab/tests/ci-workflow.test.ts`: pin the current catalog plan, matrix,
  browser command, worker count and verdict shard count together.
- `scripts/verdict/verdict.py`: `SHARD_COUNT = 6`, hence mandatory check names
  `check (1)`..`check (6)`; added validation that the mandatory Versus result
  declares the expected shard count and a shard index matching its evidence
  directory. Existing fail-closed rejection of missing, duplicate, skipped,
  neutral, incomplete, failed, mismatched or invalid shard reports and Versus
  results is kept.
- `tests/verdict/test_verdict.py` and the merge-group fixture now cover six
  shards, pull-request, merge-group, push and workflow-dispatch modes plus
  wrong-shard, wrong-count, extra-result and malformed-Versus-result rejection.
  The fixture's six-shard merge-group rehearsal passes.

## Verification

- Result: **adopt six shards**. Reverting to four shards only requires changing
  `CI_SHARDS`, `SHARD_COUNT`, the workflow matrix/browser `--shards`, the
  merge-group fixture/tests and these notes; the timing map and browser specs
  are independent of the shard count.
- No browser test implementation, production behavior, timing weights or
  repository settings were changed.
- Local checks: `npm run check` in `scene-lab`
  (typecheck, lint, 2045 unit tests, build), `python3 -m unittest discover -s
  tests/verdict -v` (77 tests), `python3 -m unittest discover -s tests/factory
  -v` (129 tests), `node scripts/ci/browser-shards.ts plan --all --shards 6
  --workers 2` (2120 tests, fallback 0, stale 0, 6 non-empty shards).
- Pull-request path: the delivery PR CI run on its unique head SHA executes the
  six-shard matrix and a green `Contract verdict` (run link recorded in the PR).
- Merge-group path: the updated six-shard merge-group fixture and tests pass;
  main push path: the existing workflow contract tests verify main push runs
  all shards, then verdict, then deploy only after green check and verdict.

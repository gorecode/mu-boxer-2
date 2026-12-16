# Issue #856 — identical-tree release evidence rehearsal

## Decision

A limited fast path is worth a later, separately reviewed rollout, but only as a
fail-closed alternative to the existing full main run. This rehearsal does not
change `.github/workflows/pages.yml`, repository settings or deployment.

Reuse is admissible only when the source is the final merged PR's successful,
current-attempt Pages run and the PR merge commit and main merge commit have
**exactly the same Git tree**. The selector must also prove the PR/base/head
relationship, same-repository trust, successful contract verdict and LFS check,
complete unexpired artifacts from that run and attempt, a compatible
shard/worker recipe, and a complete disjoint browser inventory. Test count,
test IDs, PR number, proximity in time or a green workflow alone are not enough.

The main run must still build and test the **actual main SHA**, stage and smoke
the package for that SHA, and deploy only that exact-SHA artifact. Candidate
packages and candidate Versus results are never release artifacts.

## Recorded positive case

[PR #793](https://github.com/gorecode/mu-boxer-2/pull/793), its
[PR run 49776163950](https://github.com/gorecode/mu-boxer-2/actions/runs/49776163950)
and [main run 49780557389](https://github.com/gorecode/mu-boxer-2/actions/runs/49780557389)
are the pinned positive control.

| Evidence | PR candidate | Main release |
| --- | --- | --- |
| Checked-out/evaluated commit | `c5c2ff90282e933f372abeadcdeb1d5a9701da86` | `feaea1b7c4d60d2bb47329f9bed01f65430a9ce2` |
| Final PR head | `f7d0ed81ed43ac6f6f42f698aae0d383b3e39548` | merged as the main commit |
| Git tree | `294d10ca42b18ff816fb4c41e693bac384edb73b` | same |
| Workflow result | success | success |
| Contract verdict | success | success |
| Browser recipe | 4 shards, 2 workers | 4 shards, 2 workers |
| Unique planned/reported test IDs | 2,096 | 2,096 |
| Sorted inventory SHA-256 | `69aa24629c400014b321394c0f5ad5a486c48c429df36eff51d62037352cf1d8` | same |
| Mandatory real Versus result | shard 3, expected | shard 3, expected |
| Whole workflow | 24:24 (1,464 s) | 22:24 (1,344 s) |

The candidate merge commit's parents are the verified main base `65523ce6…` and
final PR head `f7d0ed8…`; the main squash commit's first parent is that same
base. Thus this is not an unrelated run that happens to contain similar files.
The source run's `LFS objects available` check also completed successfully on
the final PR head.

`positive-case.json` records the API evidence. `positive-result.json` is the
checked-in replay result. The replay independently read every detailed shard
artifact, checked report/result run identity and attempt, exact planned versus
reported IDs, status counts, missing/extra/duplicate IDs, artifact provenance,
the Versus route and candidate/release recipe. It returned `decision: reuse`
with no rejection reasons.

## What the identical tree covers — and what main must rerun

The tree ID covers the workflow source, test code, browser planner and timing
map, package/build configuration, lockfiles, application source, Git LFS
pointer values and asset manifests. A changed tree therefore falls back even
when the test inventory is unchanged. Artifact metadata and embedded run IDs
are still required because an equal tree does not make an unrelated artifact
trustworthy.

The build is not tree-invariant in every output byte:
[`vite.config.ts`](../../../scene-lab/vite.config.ts) embeds `GITHUB_SHA` as
`VITE_BUILD_ID`, and [`src/replay/app.ts`](../../../scene-lab/src/replay/app.ts)
uses it for replay compatibility. The release packager also writes the main
revision into `release-manifest.json`. Consequently a later fast path must:

1. Resolve and validate the merged PR candidate **before** choosing the fast
   path. Any ambiguity starts the existing full browser matrix.
2. Check out the exact main SHA, hydrate and validate LFS content, run `npm ci`
   and `npm run check`. This produces a fresh actual-main-SHA `dist` rather than
   reusing a candidate build.
3. Run the following real browser routes on that build with two workers:

   ```sh
   cd scene-lab
   npx playwright test \
     fight-versus-acceptance.spec.ts \
     fight-replay.spec.ts \
     replay-import-race.spec.ts \
     --workers 2
   ```

   The first is the existing mandatory real Versus acceptance route. The two
   replay specs cover the only production consumer of `VITE_BUILD_ID`; their
   fixtures also derive their recording build from `GITHUB_SHA`. The candidate
   Versus result does not satisfy this main-SHA requirement.
4. Run `npm run package:pages -- --revision <full-main-SHA>`, require the staged
   manifest revision to equal that SHA, recompute the package file hashes and
   run `npm run release:smoke` on the staged package.
5. Upload and deploy only that staged main-SHA Pages artifact after the fresh
   checks and the contract verdict pass. A later verdict implementation must
   bind the reuse decision, source run/attempt, main SHA, fresh Versus/replay
   results, package manifest and smoke to one another. Failure of any of these
   steps blocks deployment; it does not silently publish the candidate package.

The current full path remains the fallback for direct main changes, docs-only
or missing candidates, changed trees, forked/untrusted sources, old PR heads,
rerun/current-attempt mismatches, missing or expired artifacts, failed or
incomplete checks, recipe/inventory changes and malformed evidence.

### Environment compatibility boundary

Equal trees pin repository-controlled recipes and dependency lockfiles. They
do not pin a mutable external action tag or the hosted runner image. A rollout
should record the resolved action/runtime/browser environment and require it to
be compatible; unavailable environment evidence means the full path. The fresh
main build, Versus/replay routes and release smoke are still mandatory. This
rehearsal establishes Git/artifact admissibility, not universal equivalence of
different runner images.

## Fallback rehearsal

`tests/verdict/test_release_reuse.py` supplies two-shard fixtures with complete
reports and detailed results. It exercises:

- the positive distinct-SHA/equal-tree case and matching inventory;
- changed tree with identical test IDs;
- incomplete detailed artifacts and a missing mandatory Versus result;
- failed, canceled and superseded candidate runs;
- wrong artifact run, repository/SHA provenance and current attempt;
- direct main changes without a verified PR candidate;
- workflow, worker and inventory incompatibility;
- missing/failed LFS and an incomplete contract verdict;
- malformed input and representative-sample accounting.

Every negative case returns `decision: full`. No test invokes GitHub, changes a
workflow or starts a deployment.

## Representative sample and time estimate

The original #72 comparison had two same-tree pairs among four. To avoid
estimating from only those four, `sample.json` screens 153 Pages runs from
15–16 December and pairs the latest successful final-head PR run before merge
with the successful main run for that PR's merge commit.

After excluding two historical runs whose deploy was skipped under the
since-fixed #768 contract, the sample contains **31 fully matched releases**:

- **22 / 31 (71.0%)** have identical PR/main trees and pass the initial
  eligibility screen;
- **9 / 31** have changed trees and must take the full path;
- direct pushes, failed/canceled main runs and the two skipped-deploy releases
  are not counted as published PR/main pairs.

For the 22 eligible releases, the observed main workflow median was **25:07**
(1,507 s), the slowest repeated browser step median was **21:53.5** (1,313.5 s),
and the slowest check-job median was **23:39** (1,419 s). Package took at most
1 s and release smoke 16–18 s in this sample.

A planning scenario reserving **5:00** for candidate resolution plus the fresh
main-SHA Versus/replay routes gives an estimated median fast path of **7:54.5**
and median post-merge saving of **16:53.5** (1,013.5 s), with per-case estimated
savings from **11:23** to **26:31**. This is explicitly an estimate, not a
measured fast-path run. `sample-result.json` is generated by the same command
below; changing `--reserve-seconds` exposes the assumption.

The sample supports a pilot because duplicate work is common, not because every
merge is eligible. The 29% changed-tree minority and all failed provenance
checks must remain on the full path.

## Reproduction

Run the offline unit/replay tests and summarize the checked-in sample:

```sh
python3 -m unittest tests/verdict/test_release_reuse.py -v
python3 -m unittest discover -s tests/verdict -v
python3 scripts/verdict/release_reuse.py summarize \
  --sample docs/design/issue-856/sample.json \
  --reserve-seconds 300
```

To replay the pinned positive artifacts, download the already recorded runs
(the evaluator itself performs no network or write operations beyond its
optional JSON output):

```sh
work=$(mktemp -d /tmp/opencode/issue-856.XXXXXX)
gh run download 49776163950 --repo gorecode/mu-boxer-2 \
  --dir "$work/candidate" --pattern 'browser-shard-report-*'
gh run download 49780557389 --repo gorecode/mu-boxer-2 \
  --dir "$work/release" --pattern 'browser-shard-report-*'
python3 scripts/verdict/release_reuse.py evaluate \
  --case docs/design/issue-856/positive-case.json \
  --candidate-evidence "$work/candidate" \
  --release-evidence "$work/release"
```

Expected positive output includes `decision: "reuse"`, empty `reasons`, 2,096
tests and identical inventory hashes. The fallback unit cases return `full`;
the CLI uses exit status 2 for that rehearsal decision so an automation cannot
mistake fallback for reuse.

#!/usr/bin/env python3
"""Offline rehearsal for reusing PR browser evidence on an identical main tree.

The input is a recorded PR/main pair plus the two downloaded shard-artifact
sets. No command queries GitHub, starts a workflow, changes a checkout or
publishes anything. Every validation failure selects the existing full path.
"""

import argparse
from collections import Counter
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
import statistics
import sys

WORKFLOW_PATH = ".github/workflows/pages.yml"
LFS_JOB_NAME = "LFS objects available"
VERSUS_TEST_ID = (
    "[desktop] fight-versus-acceptance.spec.ts › "
    "the versus route launches boxer versus worker, accepts keyboard input and reaches a knockout"
)
REQUIRED_MAIN_WORK = [
    "Resolve the merged PR and validate its current-attempt run, contract verdict, LFS check and artifacts before selecting the fast path.",
    "Check out the exact main SHA, hydrate and verify the LFS assets, run npm ci and npm run check so the actual main SHA is built.",
    "Run fight-versus-acceptance.spec.ts, fight-replay.spec.ts and replay-import-race.spec.ts on that actual-SHA build with two workers.",
    "Package with npm run package:pages -- --revision <main SHA>; require the staged manifest and every input to identify that SHA.",
    "Run npm run release:smoke on the staged package, then deploy only that exact-SHA artifact after every gate is green.",
    "Use the existing full browser path on any missing, stale, mismatched, incomplete or failed evidence; never reuse the candidate package or Versus result.",
]


def load_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def integer(value):
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


def timestamp(value):
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def inventory_digest(test_ids):
    payload = json.dumps(sorted(test_ids), ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(payload).hexdigest()


def read_json_file(path, label, reasons):
    if not path.is_file():
        reasons.append(f"missing: {label} does not exist")
        return None
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        reasons.append(f"invalid: {label} is unreadable ({error})")
        return None
    if not isinstance(value, dict):
        reasons.append(f"invalid: {label} is not a JSON object")
        return None
    return value


def run_identity_matches(run, sha, run_id, attempt, index=None, shards=None, workers=None):
    expected = {"sha": sha, "job": "check", "shard": index, "shards": shards, "workers": workers}
    for key, value in expected.items():
        if value is not None and run.get(key) != value:
            return False
    return integer(run.get("runId")) == run_id and integer(run.get("runAttempt")) == attempt


def inspect_evidence(root, sha, run_id, attempt):
    """Validate one complete downloaded browser-shard-report-* artifact set."""
    reasons = []
    root = Path(root) if root is not None else None
    result = {
        "sha": sha,
        "runId": run_id,
        "runAttempt": attempt,
        "shards": None,
        "workers": None,
        "tests": 0,
        "inventorySha256": None,
        "versus": None,
    }
    if root is None or not root.is_dir():
        reasons.append(f"missing: artifact evidence directory {root} does not exist")
        return reasons, result

    directories = {}
    declared_counts = set()
    reports = {}
    results = {}
    for entry in sorted(root.iterdir()):
        match = re.fullmatch(r"browser-shard-report-(\d+)", entry.name)
        if not entry.is_dir() or match is None:
            reasons.append(f"unexpected: artifact evidence entry {entry.name!r} is not a shard directory")
            continue
        index = int(match.group(1))
        if index < 1:
            reasons.append(f"unexpected: shard index {index} is outside the positive range")
            continue
        directories[index] = entry
        report = read_json_file(entry / "browser-shard-report.json", f"{entry.name}/browser-shard-report.json", reasons)
        result_set = read_json_file(entry / "browser-test-results.json", f"{entry.name}/browser-test-results.json", reasons)
        if report is not None:
            reports[index] = report
            count = report.get("shards")
            if isinstance(count, int) and not isinstance(count, bool) and count > 0:
                declared_counts.add(count)
            else:
                reasons.append(f"invalid: shard {index} declares invalid shard count {count!r}")
        if result_set is not None:
            results[index] = result_set

    if len(declared_counts) != 1:
        reasons.append(f"mismatched: shard reports declare inconsistent counts {sorted(declared_counts)!r}")
        return reasons, result
    shard_count = next(iter(declared_counts))
    result["shards"] = shard_count
    for index in range(1, shard_count + 1):
        if index not in directories:
            reasons.append(f"missing: browser-shard-report-{index} artifact directory")
    for index in directories:
        if index > shard_count:
            reasons.append(f"unexpected: shard {index} is outside 1..{shard_count}")

    all_ids = []
    versus = []
    worker_values = set()
    plan_totals = set()
    for index in sorted(directories):
        report = reports.get(index)
        result_set = results.get(index)
        if report is None or result_set is None:
            continue
        prefix = f"shard {index}"
        if report.get("version") != 2:
            reasons.append(f"invalid: {prefix} report is not version 2")
        if result_set.get("version") != 2 or result_set.get("kind") != "browser-test-results":
            reasons.append(f"invalid: {prefix} results are not a version 2 browser-test-results set")
        for key, expected in (("sha", sha), ("shard", index), ("shards", shard_count), ("job", "check")):
            if report.get(key) != expected:
                reasons.append(f"mismatched: {prefix} report {key} is {report.get(key)!r}, expected {expected!r}")
        if integer(report.get("runId")) != run_id or integer(report.get("runAttempt")) != attempt:
            reasons.append(
                f"mismatched: {prefix} report belongs to run {report.get('runId')!r} attempt {report.get('runAttempt')!r}, "
                f"expected {run_id} attempt {attempt}"
            )
        if report.get("status") != 0 or report.get("resultsError"):
            reasons.append(f"failed: {prefix} report status is {report.get('status')!r}, error {report.get('resultsError')!r}")
        summary = report.get("summary")
        if not isinstance(summary, dict):
            reasons.append(f"invalid: {prefix} report has no summary")
            summary = {}
        for key in ("status", "failed", "missing", "extra"):
            if summary.get(key) != 0:
                reasons.append(f"failed: {prefix} summary {key} is {summary.get(key)!r}, expected 0")

        run = result_set.get("run")
        workers = report.get("workers")
        if isinstance(workers, int) and not isinstance(workers, bool) and workers > 0:
            worker_values.add(workers)
        else:
            reasons.append(f"invalid: {prefix} worker count is {workers!r}")
        if not isinstance(run, dict) or not run_identity_matches(run, sha, run_id, attempt, index, shard_count, workers):
            reasons.append(f"mismatched: {prefix} results run identity does not match its report and recorded run")
            run = {}

        plan = result_set.get("plan")
        expected_ids = plan.get("expectedTestIds") if isinstance(plan, dict) else None
        tests = result_set.get("tests")
        if not isinstance(expected_ids, list) or not expected_ids or any(not isinstance(item, str) for item in expected_ids):
            reasons.append(f"invalid: {prefix} plan expectedTestIds is not a non-empty string list")
            continue
        if len(expected_ids) != len(set(expected_ids)):
            reasons.append(f"duplicate: {prefix} plan contains duplicate test ids")
        if not isinstance(tests, list) or any(not isinstance(item, dict) for item in tests):
            reasons.append(f"invalid: {prefix} tests is not an object list")
            continue
        test_ids = [test.get("id") for test in tests]
        if len(test_ids) != len(set(test_ids)) or set(test_ids) != set(expected_ids):
            reasons.append(f"mismatched: {prefix} reported tests do not equal its planned ids exactly once")
        if result_set.get("missingTestIds") != [] or result_set.get("extraTestIds") != []:
            reasons.append(f"mismatched: {prefix} reports missing or extra test ids")
        if report.get("tests") != len(tests):
            reasons.append(f"mismatched: {prefix} report test count disagrees with the detailed results")
        plan_total = report.get("planTests")
        if isinstance(plan_total, int) and not isinstance(plan_total, bool) and plan_total > 0:
            plan_totals.add(plan_total)
        else:
            reasons.append(f"invalid: {prefix} report has invalid total plan count {plan_total!r}")
        counts = Counter(test.get("status") for test in tests)
        for status in counts:
            if status not in ("expected", "flaky", "skipped"):
                reasons.append(f"failed: {prefix} contains test status {status!r}")
        for key, status in (("passed", "expected"), ("flaky", "flaky"), ("skipped", "skipped"), ("retries", None)):
            actual = sum(test.get("retries", 0) for test in tests) if status is None else counts[status]
            if summary.get(key) != actual:
                reasons.append(f"mismatched: {prefix} summary {key} is {summary.get(key)!r}, detailed count is {actual}")
        all_ids.extend(expected_ids)
        for test in tests:
            if test.get("id") == VERSUS_TEST_ID:
                versus.append((index, test))

    if len(all_ids) != len(set(all_ids)):
        reasons.append("duplicate: a browser test id appears in more than one shard")
    if len(plan_totals) != 1 or next(iter(plan_totals), None) != len(all_ids):
        reasons.append(f"mismatched: shard total plan counts {sorted(plan_totals)!r} do not equal {len(all_ids)} planned tests")
    result["tests"] = len(set(all_ids))
    if all_ids:
        result["inventorySha256"] = inventory_digest(all_ids)
    if len(worker_values) == 1:
        result["workers"] = next(iter(worker_values))
    elif worker_values:
        reasons.append(f"mismatched: shards use inconsistent worker counts {sorted(worker_values)!r}")
    if len(versus) != 1:
        reasons.append(f"missing: expected exactly one real Versus result, found {len(versus)}")
    else:
        index, test = versus[0]
        result["versus"] = {"shard": index, "status": test.get("status")}
        if test.get("status") not in ("expected", "flaky"):
            reasons.append(f"failed: the real Versus route ended {test.get('status')!r}")
    return reasons, result


def successful_job(job, run_id, attempt, head_sha):
    return (
        job.get("run_id") == run_id
        and integer(job.get("run_attempt")) == attempt
        and job.get("head_sha") == head_sha
        and job.get("status") == "completed"
        and job.get("conclusion") == "success"
    )


def validate_jobs(jobs, shard_count, run_id, attempt, head_sha):
    reasons = []
    jobs = jobs if isinstance(jobs, list) else []
    required = ["Candidate classification", "Contract verdict"]
    if shard_count is not None:
        required.extend(f"check ({index})" for index in range(1, shard_count + 1))
    for name in required:
        matching = [job for job in jobs if isinstance(job, dict) and job.get("name") == name]
        if len(matching) != 1:
            reasons.append(f"missing: expected one candidate job {name!r}, found {len(matching)}")
        elif not successful_job(matching[0], run_id, attempt, head_sha):
            reasons.append(f"failed: candidate job {name!r} is incomplete, failed or attached to another attempt/SHA")
    return reasons


def validate_artifacts(artifacts, shard_count, run_id, head_sha, repository_id):
    reasons = []
    artifacts = artifacts if isinstance(artifacts, list) else []
    by_name = {}
    for artifact in artifacts:
        if not isinstance(artifact, dict) or not isinstance(artifact.get("name"), str):
            reasons.append("invalid: artifact metadata has no name")
            continue
        name = artifact["name"]
        if name in by_name:
            reasons.append(f"duplicate: artifact {name!r} appears more than once")
        by_name[name] = artifact
    expected = {"verdict-classification"}
    if shard_count is not None:
        expected.update(f"browser-shard-report-{index}" for index in range(1, shard_count + 1))
    else:
        expected.update(name for name in by_name if re.fullmatch(r"browser-shard-report-\d+", name))
    for name in sorted(expected - set(by_name)):
        reasons.append(f"missing: artifact metadata for {name!r}")
    for name in sorted(set(by_name) - expected):
        reasons.append(f"unexpected: candidate artifact {name!r}")
    for name in sorted(expected & set(by_name)):
        artifact = by_name[name]
        source = artifact.get("workflow_run") if isinstance(artifact.get("workflow_run"), dict) else {}
        if artifact.get("expired") is not False or integer(artifact.get("size_in_bytes")) in (None, 0):
            reasons.append(f"incomplete: artifact {name!r} is expired or empty")
        if source.get("id") != run_id or source.get("head_sha") != head_sha or source.get("repository_id") != repository_id:
            reasons.append(f"mismatched: artifact {name!r} has the wrong run, head SHA or repository provenance")
    return reasons


def validate_lfs(check_runs, head_sha):
    matching = [
        run for run in (check_runs if isinstance(check_runs, list) else [])
        if isinstance(run, dict) and run.get("name") == LFS_JOB_NAME
        and isinstance(run.get("app"), dict) and run["app"].get("slug") == "github-actions"
    ]
    if len(matching) != 1:
        return [f"missing: expected one GitHub Actions {LFS_JOB_NAME!r} check, found {len(matching)}"]
    run = matching[0]
    if run.get("head_sha") != head_sha or run.get("status") != "completed" or run.get("conclusion") != "success":
        return ["failed: the candidate LFS check is incomplete, failed or attached to another SHA"]
    return []


def evaluate_case(case, candidate_evidence=None, release_evidence=None):
    reasons = []
    if not isinstance(case, dict) or case.get("kind") != "release-evidence-rehearsal" or case.get("version") != 1:
        return decision("full", ["invalid: input is not a version 1 release-evidence-rehearsal"])
    pr = case.get("pr")
    candidate = case.get("candidate") if isinstance(case.get("candidate"), dict) else {}
    release = case.get("release") if isinstance(case.get("release"), dict) else {}
    crun = candidate.get("run") if isinstance(candidate.get("run"), dict) else {}
    ccommit = candidate.get("commit") if isinstance(candidate.get("commit"), dict) else {}
    rrun = release.get("run") if isinstance(release.get("run"), dict) else {}
    rcommit = release.get("commit") if isinstance(release.get("commit"), dict) else {}

    if not isinstance(pr, dict) or not pr:
        reasons.append("missing: a direct main push has no verified merged-PR candidate")
        pr = {}
    head = pr.get("head") if isinstance(pr.get("head"), dict) else {}
    base = pr.get("base") if isinstance(pr.get("base"), dict) else {}
    head_repo = head.get("repo") if isinstance(head.get("repo"), dict) else {}
    base_repo = base.get("repo") if isinstance(base.get("repo"), dict) else {}
    head_sha = head.get("sha")
    run_id = crun.get("id")
    attempt = integer(crun.get("run_attempt"))
    repository_id = (crun.get("repository") or {}).get("id") if isinstance(crun.get("repository"), dict) else None

    if pr.get("merged") is not True or base.get("ref") != "main" or not pr.get("merge_commit_sha"):
        reasons.append("mismatched: candidate is not a merged pull request targeting main")
    if rcommit.get("sha") != pr.get("merge_commit_sha") or rrun.get("head_sha") != rcommit.get("sha"):
        reasons.append("mismatched: release is not the merge commit of the candidate PR")
    if rrun.get("event") != "push" or rrun.get("head_branch") != "main" or rrun.get("status") != "completed" or rrun.get("conclusion") != "success":
        reasons.append("failed: recorded main release run is not a successful main push")
    if crun.get("event") != "pull_request" or crun.get("status") != "completed" or crun.get("conclusion") != "success":
        reasons.append(f"failed: candidate run is {crun.get('status')!r}/{crun.get('conclusion')!r}, not a successful pull_request run")
    if crun.get("head_sha") != head_sha or crun.get("head_branch") != head.get("ref"):
        reasons.append("superseded: candidate run does not match the final merged PR head")
    if attempt is None or attempt < 1:
        reasons.append("invalid: candidate run attempt is missing or invalid")
    if crun.get("path") != WORKFLOW_PATH or rrun.get("path") != WORKFLOW_PATH or crun.get("workflow_id") != rrun.get("workflow_id"):
        reasons.append("mismatched: candidate and release do not use the same trusted Pages workflow recipe")
    repository = crun.get("repository") if isinstance(crun.get("repository"), dict) else {}
    run_head_repository = crun.get("head_repository") if isinstance(crun.get("head_repository"), dict) else {}
    if len({repository.get("id"), run_head_repository.get("id"), head_repo.get("id"), base_repo.get("id")}) != 1 or None in (
        repository.get("id"), run_head_repository.get("id"), head_repo.get("id"), base_repo.get("id")
    ):
        reasons.append("untrusted: candidate, PR head and base are not all from the same repository")

    candidate_tree = (ccommit.get("commit") or {}).get("tree", {}).get("sha") if isinstance(ccommit.get("commit"), dict) else None
    release_tree = (rcommit.get("commit") or {}).get("tree", {}).get("sha") if isinstance(rcommit.get("commit"), dict) else None
    run_tree = (crun.get("head_commit") or {}).get("tree_id") if isinstance(crun.get("head_commit"), dict) else None
    if not candidate_tree or candidate_tree != release_tree or run_tree != release_tree:
        reasons.append(f"mismatched: candidate tree {candidate_tree!r} and run tree {run_tree!r} do not equal release tree {release_tree!r}")
    if ccommit.get("sha") == rcommit.get("sha"):
        reasons.append("mismatched: rehearsal requires distinct candidate and release commit SHAs")
    cparents = ccommit.get("parents") if isinstance(ccommit.get("parents"), list) else []
    rparents = rcommit.get("parents") if isinstance(rcommit.get("parents"), list) else []
    cparent_shas = [parent.get("sha") for parent in cparents if isinstance(parent, dict)]
    rparent_shas = [parent.get("sha") for parent in rparents if isinstance(parent, dict)]
    if len(cparent_shas) != 2 or not rparent_shas or cparent_shas[0] != rparent_shas[0] or cparent_shas[1] != head_sha or base.get("sha") != rparent_shas[0]:
        reasons.append("mismatched: candidate merge parents do not bind the PR head to the release's first parent")

    merged_at = timestamp(pr.get("merged_at"))
    candidate_finished = timestamp(crun.get("updated_at"))
    release_started = timestamp(rrun.get("created_at"))
    if merged_at is None or candidate_finished is None or release_started is None or not candidate_finished <= merged_at <= release_started:
        reasons.append("superseded: candidate completion, PR merge and main push timestamps are missing or out of order")

    evidence_reasons, candidate_summary = inspect_evidence(candidate_evidence, ccommit.get("sha"), run_id, attempt)
    reasons.extend(f"candidate {reason}" for reason in evidence_reasons)
    shard_count = candidate_summary["shards"]
    reasons.extend(validate_artifacts(candidate.get("artifacts"), shard_count, run_id, head_sha, repository_id))
    reasons.extend(validate_jobs(candidate.get("jobs"), shard_count, run_id, attempt, head_sha))
    reasons.extend(validate_lfs(candidate.get("checkRuns"), head_sha))

    release_summary = None
    if release_evidence is not None:
        release_reasons, release_summary = inspect_evidence(release_evidence, rcommit.get("sha"), rrun.get("id"), integer(rrun.get("run_attempt")))
        reasons.extend(f"release {reason}" for reason in release_reasons)
        for key in ("shards", "workers", "inventorySha256"):
            if candidate_summary.get(key) != release_summary.get(key):
                reasons.append(f"mismatched: candidate/release {key} differ despite the identical-tree claim")
    return decision("full" if reasons else "reuse", reasons, case, candidate_summary, release_summary)


def decision(kind, reasons, case=None, candidate=None, release=None):
    result = {
        "version": 1,
        "kind": "release-reuse-decision",
        "decision": kind,
        "reasons": reasons,
        "candidate": candidate,
        "recordedRelease": release,
        "requiredMainWork": REQUIRED_MAIN_WORK if kind == "reuse" else ["Run the existing complete main workflow; do not reuse candidate browser evidence."],
    }
    if isinstance(case, dict):
        result["pullRequest"] = (case.get("pr") or {}).get("number") if isinstance(case.get("pr"), dict) else None
        result["candidateSha"] = ((case.get("candidate") or {}).get("commit") or {}).get("sha")
        result["mainSha"] = ((case.get("release") or {}).get("commit") or {}).get("sha")
        result["tree"] = ((((case.get("release") or {}).get("commit") or {}).get("commit") or {}).get("tree") or {}).get("sha")
    return result


def summarize_sample(sample, reserve_seconds=300):
    if not isinstance(sample, dict) or sample.get("kind") != "release-evidence-sample" or sample.get("version") != 1:
        raise ValueError("input is not a version 1 release-evidence-sample")
    if reserve_seconds < 0:
        raise ValueError("reserve seconds must be non-negative")
    cases = sample.get("cases")
    if not isinstance(cases, list) or not cases:
        raise ValueError("sample cases must be a non-empty list")
    eligible = [case for case in cases if case.get("sameTree") is True]
    changed = [case for case in cases if case.get("sameTree") is False]
    if len(eligible) + len(changed) != len(cases):
        raise ValueError("every sample case must declare sameTree true or false")
    required = ("mainSeconds", "browserMaxSeconds")
    if any(any(not isinstance(case.get(key), (int, float)) for key in required) for case in eligible):
        raise ValueError("eligible cases need numeric mainSeconds and browserMaxSeconds")
    fast = [case["mainSeconds"] - case["browserMaxSeconds"] + reserve_seconds for case in eligible]
    savings = [case["mainSeconds"] - estimate for case, estimate in zip(eligible, fast)]
    return {
        "matchedReleases": len(cases),
        "eligible": len(eligible),
        "changedTree": len(changed),
        "eligiblePercent": round(100 * len(eligible) / len(cases), 1),
        "medianMainSeconds": statistics.median(case["mainSeconds"] for case in eligible),
        "medianRepeatedBrowserSeconds": statistics.median(case["browserMaxSeconds"] for case in eligible),
        "medianCheckSeconds": statistics.median(case["checkMaxSeconds"] for case in eligible),
        "reserveSeconds": reserve_seconds,
        "estimatedMedianFastPathSeconds": statistics.median(fast),
        "estimatedMedianSavedSeconds": statistics.median(savings),
        "estimatedSavingRangeSeconds": [min(savings), max(savings)],
        "excluded": sample.get("excluded", []),
        "estimateOnly": "The reserve is a planning assumption, not a measured fast-path run.",
    }


def command_evaluate(args):
    try:
        case = load_json(args.case)
        result = evaluate_case(case, args.candidate_evidence, args.release_evidence)
    except (OSError, ValueError, TypeError, AttributeError) as error:
        result = decision("full", [f"invalid: rehearsal input could not be evaluated ({error})"])
    text = json.dumps(result, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
    print(text, end="")
    return 0 if result["decision"] == "reuse" else 2


def command_summarize(args):
    try:
        result = summarize_sample(load_json(args.sample), args.reserve_seconds)
    except (OSError, ValueError, TypeError) as error:
        print(f"release reuse sample: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    evaluate = commands.add_parser("evaluate", help="replay one recorded PR/main pair without network or deployment")
    evaluate.add_argument("--case", required=True)
    evaluate.add_argument("--candidate-evidence", required=True, help="directory containing browser-shard-report-N directories")
    evaluate.add_argument("--release-evidence", help="optional observed main artifacts for post-hoc inventory comparison")
    evaluate.add_argument("--out", help="also write the JSON decision to this path")
    summarize = commands.add_parser("summarize", help="summarize a recorded representative PR/main sample")
    summarize.add_argument("--sample", required=True)
    summarize.add_argument("--reserve-seconds", type=int, default=300, help="planning reserve for evidence resolution and actual-SHA browser checks")
    args = parser.parse_args(argv)
    return command_evaluate(args) if args.command == "evaluate" else command_summarize(args)


if __name__ == "__main__":
    raise SystemExit(main())

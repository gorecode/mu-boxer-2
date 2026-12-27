#!/usr/bin/env python3
"""Fail-closed contract verdict for pull-request and merge-group candidates.

The verdict is green only when every mandatory check ran to completion on the
candidate commit and produced a complete, consistent result set. Evidence
sources:

- completed check runs of the candidate commit from the GitHub Actions app:
  the pages.yml shard jobs, release validation and, on pull_request/merge_group
  candidates, the LFS gate;
- the shard evidence artifacts of the same workflow run (per-shard reports
  bound to the candidate SHA plus the real Versus acceptance route result);
- on pull_request and merge_group candidates, the narrow diff classification
  that authorizes the docs-only fast path;
- an active re-verification of the changed Git LFS pointers against the
  verified target base (pull_request: the merge commit's first parent;
  merge_group: the event's verified target base across the complete group).

Missing, duplicate, skipped, neutral, incomplete, failed, mismatched,
invalid, unexpected or empty mandatory evidence fails the verdict. Every
rejection reason starts with its keyword so run summaries stay greppable.
"""

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path, PurePosixPath

SOURCE_APP_SLUG = "github-actions"
SHARD_COUNT = 10
RELEASE_JOB_NAME = "Release validation"
LFS_JOB_NAME = "LFS objects available"
TARGETED_JOB_NAME = "Targeted browser"
VERSUS_TEST_ID = (
    "[desktop] fight-versus-acceptance.spec.ts › "
    "the versus route launches boxer versus worker, accepts keyboard input and reaches a knockout"
)
CLASSIFICATION_KIND = "candidate-classification"
EVENT_MODES = ("pull_request", "merge_group", "push", "workflow_dispatch")

# The docs-only fast path may skip the browser shards only when every changed
# path is a Markdown documentation file. These exclusions are explicit so the
# narrow classification can never widen silently.
EXCLUDED_PREFIXES = (".github/", ".claude/", ".agents/", "scripts/factory/", "tests/factory/")
EXCLUDED_BUILD_NAMES = {"package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "vite.config.ts", "vite.config.js"}
EXCLUDED_BUILD_PREFIXES = ("tsconfig",)


def classification_reason(path):
    """Return why `path` blocks the docs-only fast path, or None when it is a doc."""
    normalized = str(PurePosixPath(path))
    if normalized.startswith(EXCLUDED_PREFIXES):
        return "workflow, skill or factory change excluded from the docs-only fast path"
    name = PurePosixPath(normalized).name
    if name in EXCLUDED_BUILD_NAMES or name.startswith(EXCLUDED_BUILD_PREFIXES) or name.endswith(".lock"):
        return "build change excluded from the docs-only fast path"
    if not normalized.endswith(".md"):
        return "not a documentation file"
    return None


def classify_paths(paths):
    """Classify changed paths: a positive docs-only verdict or the full set."""
    if not paths:
        return "full", {"": "empty diff is never classified docs-only"}
    excluded = {}
    for path in paths:
        reason = classification_reason(path)
        if reason:
            excluded[path] = reason
    return ("docs-only", {}) if not excluded else ("full", excluded)


def candidate_classification(base, head, event, allow_targeted):
    from ci_profiles import select_profile

    records = git("diff", "--raw", "--no-renames", "-z", base, head).rstrip("\0").split("\0")
    changes = {path: header.split()[:2] for header, path in zip(records[::2], records[1::2], strict=False)}
    files = sorted(changes)
    mode, excluded = classify_paths(files)
    regular = all(set(modes) <= {":100644", ":000000", "100644", "000000"} for modes in changes.values())
    profile, specs = select_profile(files) if regular else ("full", [])
    if not regular or (profile == "full" and mode == "docs-only"):
        mode = "full"
    if profile == "docs-only":
        mode = profile
    if profile == "targeted" and allow_targeted and event == "pull_request":
        mode = profile
    return {
        "version": 2, "kind": CLASSIFICATION_KIND, "mode": mode, "suggested": profile,
        "specs": specs, "event": event, "base": base, "head": head, "sha": head,
        "tree": git("rev-parse", f"{head}^{{tree}}"), "files": files, "excluded": excluded,
    }


def shard_job_names(count=SHARD_COUNT):
    return [f"check ({index})" for index in range(1, count + 1)]


class Manifest:
    """The mandatory evidence set for one candidate event mode."""

    def __init__(self, check_names, shard_reports, versus_route, classification):
        self.check_names = check_names
        self.shard_reports = shard_reports
        self.versus_route = versus_route
        self.classification = classification

    def required_names(self):
        return list(self.check_names)


def manifest_for(mode, require_lfs, classification, shard_count=SHARD_COUNT):
    """Build the mandatory set. An absent classification never shrinks it."""
    full_checks = shard_job_names(shard_count) + [RELEASE_JOB_NAME]
    if mode == "push" and classification == "release-reuse":
        return Manifest([RELEASE_JOB_NAME], False, False, False)
    if mode in ("pull_request", "merge_group"):
        lfs = [LFS_JOB_NAME] if require_lfs else []
        if classification == "docs-only":
            return Manifest(lfs, False, False, True)
        if classification == "targeted" and mode == "pull_request":
            return Manifest([RELEASE_JOB_NAME, TARGETED_JOB_NAME, *lfs], False, False, True)
        names = full_checks + lfs
        return Manifest(names, True, True, True)
    return Manifest(full_checks, True, True, False)


def read_check_runs(payload):
    """Accept one check-runs page or the --slurp array of pages."""
    if isinstance(payload, list):
        runs = []
        for page in payload:
            if isinstance(page, dict):
                runs.extend(page.get("check_runs") or [])
        return runs
    if isinstance(payload, dict):
        return payload.get("check_runs") or []
    raise ValueError("check-runs payload must be an object or an array of pages")


def evaluate_check_runs(payload, expected_names, expected_sha, source_app=SOURCE_APP_SLUG):
    """Judge the candidate's check runs against the mandatory name set.

    `expected_sha` is the commit the check runs attach to. On pull_request
    events that is the PR head, while the workflow's own evidence artifacts
    bind to the merge commit GITHUB_SHA; the caller passes both domains.
    """
    reasons, records = [], []
    try:
        runs = list(read_check_runs(payload))
    except (TypeError, ValueError) as error:
        return [f"invalid: check-runs payload unreadable ({error})"], records
    if not runs:
        reasons.append(f"empty: the candidate commit has no check runs for {expected_sha}")
    for name in expected_names:
        named = [run for run in runs if isinstance(run, dict) and run.get("name") == name]
        owned = [run for run in named if isinstance(run.get("app"), dict) and run["app"].get("slug") == source_app]
        foreign = len(named) - len(owned)
        if not owned:
            detail = f" ({foreign} run(s) from other sources)" if foreign else ""
            reasons.append(f"missing: mandatory check {name!r} has no completed {source_app} run{detail}")
            continue
        if len(owned) > 1:
            reasons.append(f"duplicate: mandatory check {name!r} has {len(owned)} {source_app} runs on this commit")
            continue
        run = owned[0]
        started, completed = run.get("started_at"), run.get("completed_at")
        wall = wall_seconds(started, completed)
        record = {
            "name": name,
            "source": run.get("app", {}).get("slug"),
            "conclusion": run.get("conclusion"),
            "status": run.get("status"),
            "headSha": run.get("head_sha"),
            "startedAt": started,
            "completedAt": completed,
            "wallSeconds": wall,
        }
        if run.get("status") != "completed":
            record["verdict"] = "rejected"
            reasons.append(f"incomplete: mandatory check {name!r} is still {run.get('status')!r}")
            records.append(record)
            continue
        conclusion = run.get("conclusion")
        if conclusion == "skipped":
            record["verdict"] = "rejected"
            reasons.append(f"skipped: mandatory check {name!r} was skipped")
        elif conclusion == "neutral":
            record["verdict"] = "rejected"
            reasons.append(f"neutral: mandatory check {name!r} was neutral")
        elif conclusion != "success":
            record["verdict"] = "rejected"
            reasons.append(f"failed: mandatory check {name!r} concluded {conclusion!r}")
        elif run.get("head_sha") != expected_sha:
            record["verdict"] = "rejected"
            reasons.append(f"mismatched: mandatory check {name!r} ran on {run.get('head_sha')!r}, not the candidate {expected_sha}")
        else:
            record["verdict"] = "accepted"
        records.append(record)
    return reasons, records


def wall_seconds(started, completed):
    """Wall seconds between two ISO timestamps, or None when unavailable."""
    if not isinstance(started, str) or not isinstance(completed, str):
        return None
    from datetime import datetime

    try:
        start = datetime.fromisoformat(started.replace("Z", "+00:00"))
        end = datetime.fromisoformat(completed.replace("Z", "+00:00"))
    except ValueError:
        return None
    return round((end - start).total_seconds(), 1)


def load_json(path):
    return json.loads(Path(path).read_text())


def evaluate_shard_evidence(evidence_dir, expected_sha, shard_count=SHARD_COUNT):
    """Judge the per-shard evidence artifacts of the same workflow run."""
    reasons, reports = [], []
    shards_dir = Path(evidence_dir) / "shards"
    if not shards_dir.is_dir():
        return [f"missing: shard evidence directory {shards_dir} does not exist"], reports
    seen = {}
    for entry in sorted(shards_dir.iterdir()):
        match = re.fullmatch(r"browser-shard-report-(\d+)", entry.name)
        if entry.is_dir() and not match:
            reasons.append(f"unexpected: shard evidence directory {entry.name!r} is not a known shard artifact")
            continue
        if not entry.is_dir():
            reasons.append(f"unexpected: stray file {entry.name!r} in the shard evidence directory")
            continue
        index = int(match.group(1))
        if not 1 <= index <= shard_count:
            reasons.append(f"unexpected: shard evidence {entry.name!r} is outside 1..{shard_count}")
            continue
        if index in seen:
            reasons.append(f"duplicate: shard {index} evidence appears twice")
            continue
        seen[index] = entry
    for index in range(1, shard_count + 1):
        if index not in seen:
            reasons.append(f"missing: shard {index} evidence report")
    for index, directory in sorted(seen.items()):
        report_path = directory / "browser-shard-report.json"
        if not report_path.is_file():
            reasons.append(f"missing: shard {index} evidence has no browser-shard-report.json")
            continue
        try:
            report = load_json(report_path)
        except (OSError, ValueError) as error:
            reasons.append(f"invalid: shard {index} browser-shard-report.json is unreadable ({error})")
            continue
        summary = report.get("summary") if isinstance(report, dict) else None
        if not isinstance(report, dict) or report.get("version") != 2:
            reasons.append(f"invalid: shard {index} evidence is not a version 2 shard report")
            continue
        if report.get("shard") != index:
            reasons.append(f"mismatched: shard {index} directory carries a report for {report.get('shard')!r}")
            continue
        if report.get("shards") != shard_count:
            reasons.append(f"mismatched: shard {index} report declares {report.get('shards')!r} shards, expected {shard_count}")
            continue
        if report.get("sha") != expected_sha:
            reasons.append(f"mismatched: shard {index} evidence ran on {report.get('sha')!r}, not the candidate {expected_sha}")
            continue
        if report.get("status") != 0:
            reasons.append(f"failed: shard {index} evidence reports exit status {report.get('status')!r}")
            continue
        if report.get("resultsError"):
            reasons.append(f"failed: shard {index} evidence collection failed ({report.get('resultsError')})")
            continue
        if not isinstance(summary, dict):
            reasons.append(f"invalid: shard {index} evidence has no per-test summary")
            continue
        failed = summary.get("failed")
        if failed != 0:
            reasons.append(f"failed: shard {index} reports {failed!r} failed browser test(s)")
            continue
        for key, label in (("missing", "missing"), ("extra", "unexpected extra")):
            if summary.get(key) != 0:
                reasons.append(f"mismatched: shard {index} reports {summary.get(key)!r} {label} browser test(s)")
        reports.append({"shard": index, "directory": directory.name})
    return reasons, reports


def evaluate_versus_route(evidence_dir, expected_sha, test_id=VERSUS_TEST_ID, shard_count=SHARD_COUNT):
    """Judge the real Versus acceptance route result inside the shard evidence."""
    reasons, found = [], []
    shards_dir = Path(evidence_dir) / "shards"
    if not shards_dir.is_dir():
        return ["missing: the Versus acceptance route evidence has no shard directory"], []
    for directory in sorted(shards_dir.iterdir()):
        results_path = directory / "browser-test-results.json"
        if not results_path.is_file():
            continue
        try:
            results = load_json(results_path)
        except (OSError, ValueError) as error:
            reasons.append(f"invalid: {directory.name}/browser-test-results.json is unreadable ({error})")
            continue
        if not isinstance(results, dict) or results.get("kind") != "browser-test-results":
            reasons.append(f"invalid: {directory.name}/browser-test-results.json is not a browser test result set")
            continue
        run = results.get("run") if isinstance(results.get("run"), dict) else {}
        for test in results.get("tests") or []:
            if isinstance(test, dict) and test.get("id") == test_id:
                found.append((directory.name, test, run))
    if not found:
        reasons.append(f"missing: the Versus acceptance route {test_id!r} reported no result")
        return reasons, []
    if len(found) > 1:
        names = ", ".join(name for name, _test, _run in found)
        reasons.append(f"duplicate: the Versus acceptance route reported {len(found)} results ({names})")
        return reasons, []
    source, test, run = found[0]
    status = test.get("status")
    run_sha = run.get("sha")
    record = {"source": source, "status": status, "sha": run_sha}
    route_reasons = []
    if run:
        if run.get("shards") != shard_count:
            route_reasons.append(
                f"mismatched: the Versus acceptance route result declares {run.get('shards')!r} shards, expected {shard_count}"
            )
        shard_index = run.get("shard")
        source_match = re.fullmatch(r"browser-shard-report-(\d+)", source)
        if isinstance(shard_index, bool) or not isinstance(shard_index, int) or not 1 <= shard_index <= shard_count:
            route_reasons.append(
                f"mismatched: the Versus acceptance route result declares shard {shard_index!r}, expected 1..{shard_count}"
            )
        elif source_match is None:
            route_reasons.append(f"unexpected: the Versus acceptance route result came from {source!r}")
        elif shard_index != int(source_match.group(1)):
            route_reasons.append(
                f"mismatched: the Versus acceptance route result reports shard {shard_index} from {source}"
            )
    if run_sha is None:
        route_reasons.append(f"missing: the Versus acceptance route result does not identify its run SHA (expected the candidate {expected_sha})")
    elif run_sha != expected_sha:
        route_reasons.append(f"mismatched: the Versus acceptance route ran on {run_sha!r}, not the candidate {expected_sha}")
    elif status == "skipped":
        route_reasons.append("skipped: the Versus acceptance route was skipped")
    elif status not in ("expected", "flaky"):
        route_reasons.append(f"failed: the Versus acceptance route ended {status!r}")
    reasons.extend(route_reasons)
    return reasons, [] if route_reasons else [record]


def evaluate_classification(evidence_dir, mode, expected_sha, expected_tree, expected_base, bind=True,
                            git_classification=None):
    """Judge the diff classification evidence binding the fast-path decision.

    With bind=False the identity fields are not compared: manifest resolution
    before the candidate identity is known only needs the decision itself.
    """
    path = Path(evidence_dir) / "classification" / "classification.json"
    if not path.is_file():
        return None, [f"missing: classification evidence {path} does not exist"]
    try:
        artifact = load_json(path)
    except (OSError, ValueError) as error:
        return None, [f"invalid: classification.json is unreadable ({error})"]
    if not isinstance(artifact, dict) or artifact.get("kind") != CLASSIFICATION_KIND or artifact.get("version") not in (1, 2):
        return None, ["invalid: classification.json is not a candidate classification"]
    if bind:
        for field, expected in (("event", mode), ("sha", expected_sha), ("tree", expected_tree), ("base", expected_base)):
            if artifact.get(field) != expected:
                return None, [f"mismatched: classification {field} is {artifact.get(field)!r}, expected {expected!r}"]
    files = artifact.get("files")
    if not isinstance(files, list) or any(not isinstance(item, str) for item in files):
        return None, ["invalid: classification files must be a list of paths"]
    if bind and git_classification is not None:
        if artifact != git_classification:
            return None, ["mismatched: classification disagrees with the verified candidate diff"]
        return artifact["mode"], []
    if not bind and artifact["version"] == 2:
        return artifact.get("mode"), []
    recomputed, _excluded = classify_paths(files)
    if artifact.get("mode") != recomputed:
        return None, [f"mismatched: classification mode {artifact.get('mode')!r} disagrees with its own file list ({recomputed!r})"]
    return artifact.get("mode"), []


def real_lfs_verify(base, head):
    """Re-verify changed LFS pointers against the verified target base."""
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "factory"))
    import lfs_gate

    pointers = lfs_gate.changed_pointers(lfs_gate.commit(base), lfs_gate.commit(head))
    if pointers:
        lfs_gate.check_actions("download", pointers, lfs_gate.credentials(ci=True))
    return {"base": base, "head": head, "changedPointers": len(pointers)}


def evaluate(
    mode,
    sha,
    tree,
    base,
    require_lfs,
    evidence_dir,
    check_runs_payload,
    lfs_verify=real_lfs_verify,
    source_app=SOURCE_APP_SLUG,
    shard_count=SHARD_COUNT,
    lfs_head=None,
    check_sha=None,
    git_classification=None,
    release_source=None,
):
    """Produce the fail-closed verdict record for one candidate.

    `sha` is the candidate identity the workflow's own evidence binds to: on
    pull_request events that is the merge commit GITHUB_SHA (shard reports and
    the classification artifact carry it, and the workspace checks it out).
    `check_sha` overrides the commit the check runs attach to, which for
    pull_request events is the PR head instead of that merge commit.
    `lfs_head` overrides the commit whose pointer diff is verified; on
    pull_request the workspace is the merge commit and the PR head object is
    not fetched, so the workflow passes the workspace HEAD there.
    """
    reasons = []
    if mode not in EVENT_MODES:
        reasons.append(f"mismatched: unknown event mode {mode!r}")
    classification_mode = None
    if mode in ("pull_request", "merge_group"):
        classification_mode, classification_reasons = evaluate_classification(
            evidence_dir, mode, sha, tree, base, git_classification=git_classification,
        )
        reasons.extend(classification_reasons)
    if mode == "push" and release_source is not None:
        if all(release_source.get(field) == expected for field, expected in (
            ("mainSha", sha), ("tree", tree), ("base", base),
        )):
            classification_mode = "release-reuse"
        else:
            reasons.append("mismatched: browser reuse decision belongs to another release")
    manifest = manifest_for(mode, require_lfs, classification_mode, shard_count)
    check_reasons, check_records = evaluate_check_runs(
        check_runs_payload, manifest.required_names(), check_sha if check_sha is not None else sha, source_app
    )
    reasons.extend(check_reasons)
    shard_reports = []
    versus_route = []
    if manifest.shard_reports:
        shard_reasons, shard_reports = evaluate_shard_evidence(evidence_dir, sha, shard_count)
        reasons.extend(shard_reasons)
    if manifest.versus_route:
        versus_reasons, versus_route = evaluate_versus_route(evidence_dir, sha, shard_count=shard_count)
        reasons.extend(versus_reasons)
    if classification_mode == "targeted":
        from ci_profiles import verify_targeted

        try:
            verify_targeted(load_json(Path(evidence_dir) / "targeted" / "browser.json"),
                            sha, git_classification["specs"])
        except (OSError, ValueError, TypeError, KeyError) as error:
            reasons.append(f"failed: targeted browser evidence: {error}")
    lfs = None
    if require_lfs:
        if lfs_verify is None:
            lfs = {"verified": False, "note": "live pointer verification skipped for the rehearsal (--no-lfs-verify)"}
        else:
            try:
                lfs = lfs_verify(base, lfs_head if lfs_head is not None else sha)
            except Exception as error:  # noqa: BLE001 - any gate failure must fail the verdict
                reasons.append(f"failed: LFS pointer verification error: {error}")
    return {
        "verdict": "pass" if not reasons else "fail",
        "mode": mode,
        "fastPath": classification_mode in ("docs-only", "targeted", "release-reuse"),
        "classification": classification_mode,
        "sha": sha,
        "tree": tree,
        "base": base,
        "requiredChecks": manifest.required_names(),
        "checks": check_records,
        "shards": shard_reports,
        "versusRoute": versus_route[0] if versus_route else None,
        "lfs": lfs,
        "releaseBrowserSource": release_source if classification_mode == "release-reuse" else None,
        "reasons": reasons,
    }


def git(*args):
    result = subprocess.run(["git", *args], capture_output=True)
    if result.returncode:
        raise RuntimeError(f"git {' '.join(args[:2])} failed: {result.stderr.decode(errors='replace').strip()}")
    return result.stdout.decode().strip()


def write_summary(verdict, path):
    """Append a human-readable verdict table to a step summary file."""
    lines = ["### Contract verdict", ""]
    state = "✅ **pass** — all mandatory checks ran on the expected tree with complete results" \
        if verdict["verdict"] == "pass" else "❌ **fail**"
    lines.append(f"- verdict: {state}")
    lines.append(f"- candidate: mode `{verdict['mode']}`, SHA `{verdict['sha'][:12]}`, tree `{verdict['tree'][:12]}`, base `{verdict['base'][:12]}`")
    if verdict["checks"] and verdict["checks"][0].get("headSha") and verdict["checks"][0]["headSha"] != verdict["sha"]:
        lines.append(f"- check-run commit: `{verdict['checks'][0]['headSha'][:12]}` (PR head; evidence binds the merge commit)")
    lines.append(f"- fast path: {verdict['classification'] if verdict['fastPath'] else 'not taken'}")
    if verdict["lfs"] is not None:
        if verdict["lfs"].get("verified") is False:
            lines.append(f"- LFS pointers: not verified ({verdict['lfs'].get('note', 'rehearsal')})")
        else:
            lines.append(f"- LFS pointers: {verdict['lfs']['changedPointers']} changed, verified against base `{verdict['lfs']['base'][:12]}`")
    if verdict["requiredChecks"]:
        lines.append("")
        lines.append("| required check | source | conclusion | wall s |")
        lines.append("| --- | --- | --- | --- |")
        for record in verdict["checks"]:
            lines.append(
                f"| `{record['name']}` | {record.get('source') or '—'} | {record.get('conclusion') or '—'} | {record.get('wallSeconds') if record.get('wallSeconds') is not None else '—'} |"
            )
    if verdict["versusRoute"]:
        route = verdict["versusRoute"]
        lines.append("")
        lines.append(f"- Versus acceptance route: `{route.get('source')}` status `{route.get('status')}`")
    if verdict["reasons"]:
        lines.append("")
        lines.append("Rejections:")
        lines.extend(f"- {reason}" for reason in verdict["reasons"])
    lines.append("")
    text = "\n".join(lines)
    if path in ("-", "", None):
        print(text)
        return
    with open(path, "a", encoding="utf-8") as handle:
        handle.write(text)


def command_classify(args):
    base = git("rev-parse", "--verify", "--end-of-options", f"{args.base}^{{commit}}")
    head = git("rev-parse", "--verify", "--end-of-options", f"{args.head}^{{commit}}")
    event = args.event or "unknown"
    artifact = candidate_classification(base, head, event, args.allow_targeted)
    artifact["sha"] = args.sha or head
    Path(args.out).write_text(json.dumps(artifact, indent=2, sort_keys=True) + "\n")
    print(artifact["mode"])


def resolved_manifest(args):
    classification_mode = None
    if args.mode == "push" and args.release_source:
        classification_mode = "release-reuse"
    if args.mode in ("pull_request", "merge_group"):
        candidate, reasons = evaluate_classification(args.evidence_dir, args.mode, "", "", "", bind=False)
        if not reasons:
            classification_mode = candidate
    return manifest_for(args.mode, args.require_lfs, classification_mode)


def command_required_names(args):
    manifest = resolved_manifest(args)
    print("\n".join(manifest.required_names()))


def command_pending_names(args):
    manifest = resolved_manifest(args)
    try:
        payload = load_json(args.check_runs)
    except (OSError, ValueError) as error:
        print(f"check-runs payload unreadable: {error}", file=sys.stderr)
        return 1
    try:
        runs = read_check_runs(payload)
    except (TypeError, ValueError) as error:
        print(f"check-runs payload unreadable: {error}", file=sys.stderr)
        return 1
    completed = {
        run.get("name")
        for run in runs
        if isinstance(run, dict)
        and run.get("status") == "completed"
        and isinstance(run.get("app"), dict)
        and run["app"].get("slug") == SOURCE_APP_SLUG
    }
    pending = [name for name in manifest.required_names() if name not in completed]
    print("\n".join(pending))
    return 0


def command_evaluate(args):
    try:
        payload = load_json(args.check_runs)
    except (OSError, ValueError) as error:
        payload = None
        pre_reason = f"invalid: check-runs payload unreadable ({error})"
    git_classification = None
    if args.verify_git_classification and args.mode in ("pull_request", "merge_group"):
        git_classification = candidate_classification(args.base, git("rev-parse", "HEAD"), args.mode, args.allow_targeted)
    verdict = evaluate(
        mode=args.mode,
        sha=args.sha,
        tree=args.tree,
        base=args.base,
        require_lfs=args.require_lfs,
        evidence_dir=args.evidence_dir,
        check_runs_payload=payload,
        lfs_verify=None if args.no_lfs_verify else real_lfs_verify,
        source_app=args.source_app,
        lfs_head=args.lfs_head,
        check_sha=args.check_sha,
        git_classification=git_classification,
        shard_count=args.shard_count,
        release_source=json.loads(args.release_source) if args.release_source else None,
    )
    if verdict["verdict"] == "pass" and args.mode == "pull_request" and verdict["classification"] == "full":
        from pages_ci_reuse import full_browser_evidence

        if args.run_id and args.run_attempt:
            verdict["fullBrowserEvidence"] = full_browser_evidence(
                Path(args.evidence_dir) / "shards", args.sha, args.run_id, args.run_attempt, args.shard_count,
            )
    if payload is None:
        verdict["reasons"].insert(0, pre_reason)
        verdict["verdict"] = "fail"
    write_summary(verdict, args.summary)
    print(json.dumps(verdict, indent=2, sort_keys=True))
    return 0 if verdict["verdict"] == "pass" else 1


def parse_bool(value):
    if isinstance(value, bool):
        return value
    if str(value).lower() in ("true", "1", "yes"):
        return True
    if str(value).lower() in ("false", "0", "no", "", "none"):
        return False
    raise argparse.ArgumentTypeError(f"expected a boolean, got {value!r}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)

    classify = commands.add_parser("classify", help="classify the candidate diff and write the evidence artifact")
    classify.add_argument("--base", required=True)
    classify.add_argument("--head", default="HEAD")
    classify.add_argument("--event", default=None)
    classify.add_argument("--sha", default=None, help="candidate SHA to bind into the artifact (defaults to the head commit)")
    classify.add_argument("--out", default="classification.json")
    classify.add_argument("--allow-targeted", type=parse_bool, default=False)

    names = commands.add_parser("required-names", help="print the mandatory check names for the mode")
    for sub in (names,):
        sub.add_argument("--mode", required=True)
        sub.add_argument("--evidence-dir", default="evidence")
        sub.add_argument("--require-lfs", type=parse_bool, default=False)
        sub.add_argument("--release-source", default="")

    pending = commands.add_parser("pending-names", help="print mandatory names without a completed run")
    pending.add_argument("--mode", required=True)
    pending.add_argument("--evidence-dir", default="evidence")
    pending.add_argument("--check-runs", required=True)
    pending.add_argument("--require-lfs", type=parse_bool, default=False)
    pending.add_argument("--release-source", default="")

    evaluate_cmd = commands.add_parser("evaluate", help="emit the fail-closed contract verdict")
    evaluate_cmd.add_argument("--mode", required=True)
    evaluate_cmd.add_argument("--sha", required=True)
    evaluate_cmd.add_argument("--tree", required=True)
    evaluate_cmd.add_argument("--base", required=True)
    evaluate_cmd.add_argument("--require-lfs", type=parse_bool, default=False)
    evaluate_cmd.add_argument("--evidence-dir", default="evidence")
    evaluate_cmd.add_argument("--check-runs", required=True)
    evaluate_cmd.add_argument("--source-app", default=SOURCE_APP_SLUG)
    evaluate_cmd.add_argument("--no-lfs-verify", action="store_true", help="rehearsal only: skip the live pointer verification")
    evaluate_cmd.add_argument("--lfs-head", default=None, help="commit whose pointer diff is verified (defaults to --sha; pass the workspace HEAD on pull_request)")
    evaluate_cmd.add_argument("--check-sha", default=None, help="commit the check runs attach to (defaults to --sha; pass the PR head on pull_request)")
    evaluate_cmd.add_argument("--verify-git-classification", action="store_true")
    evaluate_cmd.add_argument("--allow-targeted", type=parse_bool, default=False)
    evaluate_cmd.add_argument("--shard-count", type=int, default=SHARD_COUNT)
    evaluate_cmd.add_argument("--run-id", type=int)
    evaluate_cmd.add_argument("--run-attempt", type=int)
    evaluate_cmd.add_argument("--release-source", default="")
    evaluate_cmd.add_argument("--summary", default="-", help="append the markdown summary to this file ('-' prints to stdout)")

    args = parser.parse_args(argv)
    if args.command == "classify":
        command_classify(args)
        return 0
    if args.command == "required-names":
        command_required_names(args)
        return 0
    if args.command == "pending-names":
        return command_pending_names(args)
    return command_evaluate(args)


if __name__ == "__main__":
    raise SystemExit(main())

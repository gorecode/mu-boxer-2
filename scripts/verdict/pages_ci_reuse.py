"""Reuse complete PR browser evidence for the same Pages release tree."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

from release_reuse import WORKFLOW_PATH, inspect_evidence, timestamp


def command(*args):
    return subprocess.check_output(args, text=True, timeout=30).strip()


def browser_environment():
    return [
        os.environ["ImageOS"], os.environ["ImageVersion"], os.environ["RUNNER_ARCH"],
        command("node", "--version"), command("/usr/bin/google-chrome", "--version"),
    ]


def full_browser_evidence(root, sha, run_id, attempt, shard_count):
    try:
        reasons, report = inspect_evidence(root, sha, run_id, attempt)
        if reasons or report["shards"] != shard_count or report["workers"] != 2 or not report["tests"]:
            return None
        environments = [
            json.loads((root / f"browser-shard-report-{index}" / "browser-environment.json").read_text())
            for index in range(1, shard_count + 1)
        ]
    except (OSError, TypeError, ValueError):
        return None
    environment = environments[0]
    if not valid_environment(environment) or any(entry != environment for entry in environments):
        return None
    return {**report, "environment": environment}


def valid_environment(environment):
    return isinstance(environment, list) and len(environment) == 5 and all(
        isinstance(part, str) and part for part in environment
    )


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def find_source(api, download, repository_id, sha, tree, base, environment, shard_count):
    pulls = api(f"commits/{sha}/pulls?per_page=5")
    matches = [
        pr for pr in pulls if pr["merge_commit_sha"] == sha and pr["merged_at"]
        and pr["base"]["ref"] == "main" and pr["base"]["repo"]["id"] == repository_id
        and pr["head"]["repo"] and pr["head"]["repo"]["id"] == repository_id
    ]
    require(len(matches) == 1, "no unique same-repository merged PR for this push")
    pr = matches[0]
    head = pr["head"]["sha"]
    require(re.fullmatch(r"[a-f0-9]{40}", head), "invalid PR head")
    runs = api(f"actions/workflows/pages.yml/runs?event=pull_request&head_sha={head}&per_page=5")
    require(runs["workflow_runs"], "no PR workflow run for the final head")
    run = runs["workflow_runs"][0]
    finished_at, merged_at = timestamp(run["updated_at"]), timestamp(pr["merged_at"])
    require(
        run["event"] == "pull_request" and run["path"] == WORKFLOW_PATH
        and run["status"] == "completed" and run["conclusion"] == "success"
        and run["head_sha"] == head and run["head_branch"] == pr["head"]["ref"]
        and run["repository"]["id"] == run["head_repository"]["id"] == repository_id
        and run["run_attempt"] == 1 and type(run["id"]) is int and run["id"] > 0
        and finished_at and merged_at and finished_at <= merged_at,
        "latest PR run is not a trusted successful first attempt completed before merge",
    )
    verdict = download(run["id"])
    candidate = verdict["sha"]
    report = verdict["fullBrowserEvidence"]
    require(
        verdict["verdict"] == "pass" and verdict["mode"] == "pull_request"
        and verdict["classification"] == "full" and verdict["tree"] == tree and verdict["base"] == base
        and re.fullmatch(r"[a-f0-9]{40}", candidate) and candidate != sha,
        "PR verdict does not cover the full suite on this tree and base",
    )
    require(
        report["sha"] == candidate and report["runId"] == run["id"] and report["runAttempt"] == run["run_attempt"]
        and report["shards"] == shard_count and report["workers"] == 2 and report["tests"] > 0
        and report["environment"] == environment,
        "PR browser evidence does not match the run, suite or runner environment",
    )
    commit = api(f"git/commits/{candidate}")
    require(
        commit["sha"] == candidate and commit["tree"]["sha"] == tree
        and [parent["sha"] for parent in commit["parents"]] == [base, head],
        "PR merge commit does not bind this tree, base and final head",
    )
    latest = api(f"actions/runs/{run['id']}")
    require(
        latest["run_attempt"] == run["run_attempt"] and latest["status"] == "completed"
        and latest["conclusion"] == "success",
        "PR workflow was rerun during selection",
    )
    return {"mainSha": sha, "tree": tree, "base": base, "pullRequest": pr["number"], **report}


def select():
    repository = os.environ["GITHUB_REPOSITORY"]

    def api(path):
        return json.loads(command("gh", "api", f"repos/{repository}/{path}"))

    def download(run_id):
        with tempfile.TemporaryDirectory() as scratch:
            command("gh", "run", "download", str(run_id), "--repo", repository, "--name", "contract-verdict", "--dir", scratch)
            return json.loads((Path(scratch) / "contract-verdict.json").read_text())

    from verdict import SHARD_COUNT

    with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a") as summary:
        try:
            source = find_source(
                api, download, int(os.environ["GITHUB_REPOSITORY_ID"]), os.environ["GITHUB_SHA"],
                command("git", "rev-parse", "HEAD^{tree}"), command("git", "rev-parse", "HEAD^1"),
                browser_environment(), SHARD_COUNT,
            )
        except (KeyError, OSError, TypeError, ValueError, subprocess.SubprocessError) as error:
            print(f"Full Pages browser suite: {error}", file=summary)
            return
        with Path(os.environ["GITHUB_OUTPUT"]).open("a") as outputs:
            print(f"source={json.dumps(source, separators=(',', ':'))}", file=outputs)
        print(f"Reuse {source['tests']} browser results from PR #{source['pullRequest']}, run {source['runId']}.", file=summary)


def run_release(source, output):
    from ci_profiles import RELEASE_WITNESSES, run_browser

    require(source["mainSha"] == os.environ["GITHUB_SHA"], "reuse decision belongs to another main SHA")
    require(source["environment"] == browser_environment(), "runner changed since selection; use a full run")
    specs = sorted(RELEASE_WITNESSES)
    run_browser(source["mainSha"], specs, output, RELEASE_WITNESSES, (
        "--grep", r"fight-versus-acceptance\.spec\.ts|fight-replay\.spec\.ts|replay-import-race\.spec\.ts"
        "|replay host reproduces a recorded Grandma fight",
    ))


if __name__ == "__main__":
    operation = sys.argv[1]
    if operation == "select":
        select()
    elif operation == "release":
        run_release(json.loads(os.environ["CI_RELEASE_SOURCE"]), Path(sys.argv[2]))
    elif operation == "environment":
        try:
            fingerprint = browser_environment()
        except (KeyError, OSError, subprocess.SubprocessError):
            fingerprint = None
        Path(sys.argv[2]).write_text(json.dumps(fingerprint))
    else:
        raise SystemExit(f"Unknown operation: {operation}")

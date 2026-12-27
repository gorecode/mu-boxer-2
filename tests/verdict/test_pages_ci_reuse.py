import json
from pathlib import Path
import tempfile
import unittest

from test_release_reuse import BASE, CANDIDATE, MAIN, HEAD, REPOSITORY_ID, RUN_ID, SHARDS, TREE, make_evidence, valid_case
import pages_ci_reuse
import verdict


ENVIRONMENT = ["ubuntu24", "20261214", "X64", "v24.22.2", "Google Chrome 148.0.0.0"]


class ReleaseBrowserReuseTests(unittest.TestCase):
    def setUp(self):
        case = valid_case()
        self.api = {
            f"commits/{MAIN}/pulls?per_page=5": [case["pr"]],
            f"actions/workflows/pages.yml/runs?event=pull_request&head_sha={HEAD}&per_page=5": {
                "workflow_runs": [case["candidate"]["run"]],
            },
            f"actions/runs/{RUN_ID}": case["candidate"]["run"].copy(),
            f"git/commits/{CANDIDATE}": {
                "sha": CANDIDATE, "tree": {"sha": TREE}, "parents": [{"sha": BASE}, {"sha": HEAD}],
            },
        }
        self.verdict = {
            "verdict": "pass", "mode": "pull_request", "classification": "full", "sha": CANDIDATE,
            "tree": TREE, "base": BASE, "fullBrowserEvidence": {
                "sha": CANDIDATE, "runId": RUN_ID, "runAttempt": 1, "shards": SHARDS,
                "workers": 2, "tests": SHARDS, "environment": ENVIRONMENT,
            },
        }

    def source(self, *, tree=TREE, environment=ENVIRONMENT):
        return pages_ci_reuse.find_source(
            self.api.__getitem__, {RUN_ID: self.verdict}.__getitem__,
            REPOSITORY_ID, MAIN, tree, BASE, environment, SHARDS,
        )

    def test_exact_tree_reuses_full_evidence_and_binds_the_actual_release(self):
        source = self.source()
        self.assertEqual(source["mainSha"], MAIN)
        self.assertEqual(source["sha"], CANDIDATE)
        self.assertEqual(source["tests"], SHARDS)

    def test_an_identical_test_selection_with_a_different_tree_or_environment_is_ineligible(self):
        with self.assertRaisesRegex(ValueError, "tree and base"):
            self.source(tree="0" * 40)
        with self.assertRaisesRegex(ValueError, "runner environment"):
            self.source(environment=[*ENVIRONMENT[:-1], "Chrome changed"])

    def test_a_partial_pr_or_wrong_attempt_cannot_become_a_release_source(self):
        self.verdict["classification"] = "targeted"
        with self.assertRaisesRegex(ValueError, "full suite"):
            self.source()
        self.verdict["classification"] = "full"
        self.verdict["fullBrowserEvidence"]["runAttempt"] = 2
        with self.assertRaisesRegex(ValueError, "match the run"):
            self.source()

    def test_wrong_parents_or_a_concurrent_rerun_are_rejected(self):
        commit = self.api[f"git/commits/{CANDIDATE}"]
        commit["parents"].reverse()
        with self.assertRaisesRegex(ValueError, "merge commit"):
            self.source()
        commit["parents"].reverse()
        self.api[f"actions/runs/{RUN_ID}"]["run_attempt"] = 2
        with self.assertRaisesRegex(ValueError, "rerun"):
            self.source()

    def test_direct_push_and_fork_are_ineligible(self):
        pulls = self.api[f"commits/{MAIN}/pulls?per_page=5"]
        pulls[0]["head"]["repo"]["id"] = 42
        with self.assertRaisesRegex(ValueError, "no unique same-repository"):
            self.source()
        pulls.clear()
        with self.assertRaisesRegex(ValueError, "no unique same-repository"):
            self.source()

    def test_no_attestation_when_environment_or_shard_evidence_is_incomplete(self):
        with tempfile.TemporaryDirectory() as scratch:
            root = make_evidence(Path(scratch), CANDIDATE, RUN_ID)
            attest = lambda: pages_ci_reuse.full_browser_evidence(root, CANDIDATE, RUN_ID, 1, SHARDS)
            self.assertIsNone(attest())
            for index in range(1, SHARDS + 1):
                environment = root / f"browser-shard-report-{index}" / "browser-environment.json"
                environment.write_text(json.dumps(ENVIRONMENT))
            self.assertEqual(attest()["tests"], SHARDS)
            environment.write_text(json.dumps([*ENVIRONMENT[:-1], "Chrome changed"]))
            self.assertIsNone(attest())
            environment.write_text(json.dumps(ENVIRONMENT))
            (environment.parent / "browser-test-results.json").unlink()
            self.assertIsNone(attest())

    def test_release_verdict_checks_current_sha_and_fresh_release_job(self):
        source = self.source()
        check = {"name": verdict.RELEASE_JOB_NAME, "head_sha": MAIN,
                 "status": "completed", "conclusion": "success", "app": {"slug": "github-actions"}}
        with tempfile.TemporaryDirectory() as scratch:
            def evaluate(sha=MAIN, suite=(check,)):
                return verdict.evaluate(
                    "push", sha, TREE, BASE, False, scratch, {"check_runs": list(suite)}, release_source=source,
                )

            self.assertEqual(evaluate()["verdict"], "pass")
            self.assertEqual(evaluate(sha=HEAD)["verdict"], "fail")
            self.assertEqual(evaluate(suite=())["verdict"], "fail")
            self.assertEqual(evaluate(suite=({**check, "conclusion": "failure"},))["verdict"], "fail")

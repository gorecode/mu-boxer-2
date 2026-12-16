"""Offline evidence-reuse rehearsal and fail-closed fallback tests."""

import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verdict"))
import release_reuse as engine

HEAD = "1" * 40
CANDIDATE = "2" * 40
MAIN = "3" * 40
BASE = "4" * 40
TREE = "a" * 40
OTHER = "b" * 40
RUN_ID = 101
MAIN_RUN_ID = 202
REPOSITORY_ID = 1466043290
SHARDS = 2


def summary(passed=1, flaky=0, skipped=0):
    return {
        "status": 0,
        "wallMs": 1000,
        "testMs": 900,
        "passed": passed,
        "flaky": flaky,
        "failed": 0,
        "skipped": skipped,
        "retries": flaky,
        "missing": 0,
        "extra": 0,
        "top": [],
    }


def make_evidence(root, sha, run_id, *, workers=2, other_id=False):
    root = Path(root)
    root.mkdir(parents=True, exist_ok=True)
    for index in range(1, SHARDS + 1):
        test_id = engine.VERSUS_TEST_ID if index == 1 else "[desktop] other.spec.ts › stable test"
        if other_id and index == 2:
            test_id += " changed"
        test = {
            "id": test_id,
            "status": "expected",
            "expectedStatus": "expected",
            "retries": 0,
            "durationMs": 100,
            "attempts": [{"retry": 0, "status": "expected", "durationMs": 100}],
        }
        run = {"sha": sha, "runId": str(run_id), "runAttempt": "1", "job": "check", "shard": index, "shards": SHARDS, "workers": workers}
        report = {
            "version": 2,
            "sha": sha,
            "runId": run_id,
            "runAttempt": 1,
            "job": "check",
            "shard": index,
            "shards": SHARDS,
            "workers": workers,
            "tests": 1,
            "planTests": SHARDS,
            "status": 0,
            "resultsError": None,
            "summary": summary(),
        }
        results = {
            "version": 2,
            "kind": "browser-test-results",
            "run": run,
            "plan": {"expectedTests": 1, "expectedTestIds": [test_id]},
            "summary": summary(),
            "tests": [test],
            "missingTestIds": [],
            "extraTestIds": [],
        }
        directory = root / f"browser-shard-report-{index}"
        directory.mkdir()
        (directory / "browser-shard-report.json").write_text(json.dumps(report))
        (directory / "browser-test-results.json").write_text(json.dumps(results))
    return root


def job(name, run_id=RUN_ID, head_sha=HEAD, conclusion="success", status="completed"):
    return {
        "name": name,
        "run_id": run_id,
        "run_attempt": 1,
        "head_sha": head_sha,
        "status": status,
        "conclusion": conclusion,
        "started_at": "2026-12-16T10:00:00Z",
        "completed_at": "2026-12-16T10:01:00Z",
    }


def repository():
    return {"id": REPOSITORY_ID, "full_name": "gorecode/mu-boxer-2"}


def run(run_id, event, sha, branch, conclusion="success", status="completed"):
    return {
        "id": run_id,
        "event": event,
        "status": status,
        "conclusion": conclusion,
        "head_branch": branch,
        "head_sha": sha,
        "head_commit": {"tree_id": TREE},
        "run_attempt": 1,
        "path": engine.WORKFLOW_PATH,
        "workflow_id": 425605940,
        "repository": repository(),
        "head_repository": repository(),
        "created_at": "2026-12-16T10:00:00Z" if event == "pull_request" else "2026-12-16T10:03:00Z",
        "updated_at": "2026-12-16T10:02:00Z" if event == "pull_request" else "2026-12-16T10:04:00Z",
    }


def commit(sha, parents):
    return {"sha": sha, "commit": {"tree": {"sha": TREE}}, "parents": [{"sha": parent} for parent in parents]}


def artifact(name, run_id=RUN_ID, head_sha=HEAD):
    return {
        "id": len(name) + run_id,
        "name": name,
        "expired": False,
        "size_in_bytes": 100,
        "workflow_run": {"id": run_id, "head_sha": head_sha, "repository_id": REPOSITORY_ID},
    }


def valid_case():
    return {
        "version": 1,
        "kind": "release-evidence-rehearsal",
        "pr": {
            "number": 793,
            "merged": True,
            "merge_commit_sha": MAIN,
            "merged_at": "2026-12-16T10:02:30Z",
            "head": {"ref": "feature/test", "sha": HEAD, "repo": repository()},
            "base": {"ref": "main", "sha": BASE, "repo": repository()},
        },
        "candidate": {
            "run": run(RUN_ID, "pull_request", HEAD, "feature/test"),
            "commit": commit(CANDIDATE, [BASE, HEAD]),
            "jobs": [job("Candidate classification"), job("Contract verdict"), job("check (1)"), job("check (2)")],
            "artifacts": [artifact("verdict-classification"), artifact("browser-shard-report-1"), artifact("browser-shard-report-2")],
            "checkRuns": [{
                "name": engine.LFS_JOB_NAME,
                "head_sha": HEAD,
                "status": "completed",
                "conclusion": "success",
                "app": {"slug": "github-actions"},
            }],
        },
        "release": {
            "run": run(MAIN_RUN_ID, "push", MAIN, "main"),
            "commit": commit(MAIN, [BASE]),
        },
    }


class EvidenceReuseTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        root = Path(self.temporary.name)
        self.candidate_evidence = make_evidence(root / "candidate", CANDIDATE, RUN_ID)
        self.release_evidence = make_evidence(root / "release", MAIN, MAIN_RUN_ID)
        self.case = valid_case()

    def tearDown(self):
        self.temporary.cleanup()

    def evaluate(self, case=None, candidate_evidence=None, release_evidence=None):
        return engine.evaluate_case(
            case or self.case,
            candidate_evidence or self.candidate_evidence,
            self.release_evidence if release_evidence is None else release_evidence,
        )

    def assertFallback(self, result, text):
        self.assertEqual(result["decision"], "full")
        self.assertTrue(any(text in reason for reason in result["reasons"]), result["reasons"])

    def test_positive_recorded_pair_reuses_only_with_distinct_shas_and_equal_trees(self):
        result = self.evaluate()
        self.assertEqual(result["decision"], "reuse", result["reasons"])
        self.assertEqual(result["candidateSha"], CANDIDATE)
        self.assertEqual(result["mainSha"], MAIN)
        self.assertNotEqual(CANDIDATE, MAIN)
        self.assertEqual(result["tree"], TREE)
        self.assertEqual(result["candidate"]["tests"], 2)
        self.assertEqual(result["candidate"]["inventorySha256"], result["recordedRelease"]["inventorySha256"])
        self.assertEqual(result["candidate"]["versus"], {"shard": 1, "status": "expected"})
        self.assertTrue(any("actual main SHA" in step for step in result["requiredMainWork"]))
        self.assertTrue(any("release:smoke" in step for step in result["requiredMainWork"]))

    def test_changed_tree_falls_back_even_with_identical_test_ids(self):
        self.case["release"]["commit"]["commit"]["tree"]["sha"] = OTHER
        result = self.evaluate()
        self.assertFallback(result, "do not equal release tree")
        candidate = engine.inspect_evidence(self.candidate_evidence, CANDIDATE, RUN_ID, 1)[1]
        release = engine.inspect_evidence(self.release_evidence, MAIN, MAIN_RUN_ID, 1)[1]
        self.assertEqual(candidate["inventorySha256"], release["inventorySha256"])

    def test_incomplete_detailed_artifact_falls_back_despite_green_jobs(self):
        (self.candidate_evidence / "browser-shard-report-2" / "browser-test-results.json").unlink()
        self.assertFallback(self.evaluate(), "browser-test-results.json does not exist")

    def test_failed_candidate_falls_back(self):
        self.case["candidate"]["run"]["conclusion"] = "failure"
        self.assertFallback(self.evaluate(), "not a successful pull_request run")

    def test_cancelled_candidate_falls_back(self):
        self.case["candidate"]["run"]["conclusion"] = "cancelled"
        self.assertFallback(self.evaluate(), "not a successful pull_request run")

    def test_superseded_candidate_head_falls_back(self):
        self.case["candidate"]["run"]["head_sha"] = OTHER
        self.assertFallback(self.evaluate(), "superseded")

    def test_artifact_from_another_run_falls_back(self):
        self.case["candidate"]["artifacts"][1]["workflow_run"]["id"] = 999
        self.assertFallback(self.evaluate(), "wrong run, head SHA or repository provenance")

    def test_artifact_from_another_sha_falls_back(self):
        path = self.candidate_evidence / "browser-shard-report-1" / "browser-shard-report.json"
        report = json.loads(path.read_text())
        report["sha"] = OTHER
        path.write_text(json.dumps(report))
        self.assertFallback(self.evaluate(), "report sha")

    def test_artifact_from_another_attempt_falls_back(self):
        path = self.candidate_evidence / "browser-shard-report-1" / "browser-test-results.json"
        results = json.loads(path.read_text())
        results["run"]["runAttempt"] = "2"
        path.write_text(json.dumps(results))
        self.assertFallback(self.evaluate(), "results run identity")

    def test_direct_main_push_without_pr_falls_back(self):
        self.case["pr"] = None
        self.assertFallback(self.evaluate(), "direct main push")

    def test_different_workflow_recipe_falls_back(self):
        self.case["candidate"]["run"]["workflow_id"] = 999
        self.assertFallback(self.evaluate(), "same trusted Pages workflow recipe")

    def test_different_worker_recipe_falls_back(self):
        other = Path(self.temporary.name) / "release-other-workers"
        make_evidence(other, MAIN, MAIN_RUN_ID, workers=1)
        self.assertFallback(self.evaluate(release_evidence=other), "candidate/release workers differ")

    def test_changed_inventory_falls_back(self):
        other = Path(self.temporary.name) / "release-other-inventory"
        make_evidence(other, MAIN, MAIN_RUN_ID, other_id=True)
        self.assertFallback(self.evaluate(release_evidence=other), "candidate/release inventorySha256 differ")

    def test_missing_or_failed_lfs_check_falls_back(self):
        self.case["candidate"]["checkRuns"] = []
        self.assertFallback(self.evaluate(), "expected one GitHub Actions")
        self.case = valid_case()
        self.case["candidate"]["checkRuns"][0]["conclusion"] = "failure"
        self.assertFallback(self.evaluate(), "candidate LFS check")

    def test_incomplete_contract_verdict_falls_back(self):
        verdict = next(job for job in self.case["candidate"]["jobs"] if job["name"] == "Contract verdict")
        verdict["status"] = "in_progress"
        verdict["conclusion"] = None
        self.assertFallback(self.evaluate(), "candidate job 'Contract verdict'")

    def test_missing_versus_result_falls_back(self):
        path = self.candidate_evidence / "browser-shard-report-1" / "browser-test-results.json"
        results = json.loads(path.read_text())
        replacement = "[desktop] replacement.spec.ts › not the mandatory route"
        results["tests"][0]["id"] = replacement
        results["plan"]["expectedTestIds"] = [replacement]
        path.write_text(json.dumps(results))
        self.assertFallback(self.evaluate(), "expected exactly one real Versus result")

    def test_malformed_case_fails_closed(self):
        result = engine.evaluate_case({"version": 1}, self.candidate_evidence)
        self.assertEqual(result["decision"], "full")
        self.assertIn("invalid", result["reasons"][0])


class SampleSummaryTest(unittest.TestCase):
    def test_sample_reports_eligibility_and_explicit_estimate(self):
        sample = {
            "version": 1,
            "kind": "release-evidence-sample",
            "cases": [
                {"sameTree": True, "mainSeconds": 1500, "browserMaxSeconds": 1200, "checkMaxSeconds": 1300},
                {"sameTree": True, "mainSeconds": 1300, "browserMaxSeconds": 1000, "checkMaxSeconds": 1100},
                {"sameTree": False, "mainSeconds": 1400},
            ],
            "excluded": [{"pr": 1, "reason": "deploy skipped"}],
        }
        result = engine.summarize_sample(sample, reserve_seconds=300)
        self.assertEqual(result["matchedReleases"], 3)
        self.assertEqual(result["eligible"], 2)
        self.assertEqual(result["changedTree"], 1)
        self.assertEqual(result["eligiblePercent"], 66.7)
        self.assertEqual(result["estimatedMedianSavedSeconds"], 800)
        self.assertIn("not a measured fast-path", result["estimateOnly"])


if __name__ == "__main__":
    unittest.main()

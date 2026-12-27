"""Unit tests for the fail-closed contract verdict engine."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verdict"))
import verdict as engine
import ci_profiles
import pages_release
from unittest.mock import patch

SHA = "a" * 40
TREE = "b" * 40
BASE = "c" * 40
OTHER = "d" * 40
SHARDS = engine.SHARD_COUNT
ALL_SHARDS = tuple(range(1, SHARDS + 1))
FULL_CHECKS = [*(f"check ({index})" for index in ALL_SHARDS), "Release validation"]
VERSUS_ID = engine.VERSUS_TEST_ID
VERSUS_TITLE = VERSUS_ID.split(" \u203a ", 1)[1]
FIXTURES = Path(__file__).resolve().parent / "fixtures"


def check_run(name, sha=SHA, conclusion="success", status="completed", app="github-actions",
              started="2026-12-14T10:00:00Z", completed="2026-12-14T10:02:00Z"):
    return {"name": name, "head_sha": sha, "status": status, "conclusion": conclusion,
            "app": {"slug": app}, "started_at": started, "completed_at": completed}


def payload(*runs):
    return {"total_count": len(runs), "check_runs": list(runs)}


def shard_summary(**overrides):
    summary = {"status": 0, "wallMs": 90_000, "testMs": 80_000, "passed": 40, "flaky": 0,
               "failed": 0, "skipped": 30, "retries": 0, "missing": 0, "extra": 0, "top": []}
    summary.update(overrides)
    return summary


def shard_report(index, sha, **overrides):
    report = {
        "version": 2, "generatedAt": "2026-12-14T10:00:00Z", "sha": sha, "runId": "123",
        "runAttempt": "1", "job": "check", "shard": index, "shards": SHARDS, "workers": 2,
        "tests": 40, "planTests": 180, "estimatedTestMs": 80_000, "estimatedWallMs": 40_000,
        "filesByProject": {"desktop": ["a.spec.ts"]}, "fallbackTests": 0, "staleTimings": 0,
        "status": 0, "resultsError": None, "summary": shard_summary(), "actual": None,
    }
    report.update(overrides)
    return report


def versus_results(sha, status="expected"):
    return {
        "version": 2, "kind": "browser-test-results", "generatedAt": "2026-12-14T10:05:00Z",
        "run": {"sha": sha, "runId": "123", "runAttempt": "1", "job": "check", "shard": 3,
                "shards": SHARDS, "workers": 2},
        "plan": {"expectedTests": 1, "expectedTestIds": [VERSUS_ID], "fallbackTests": 0,
                 "staleTimings": 0, "staleTimingIds": []},
        "summary": shard_summary(passed=1, skipped=0),
        "tests": [{"id": VERSUS_ID, "project": "desktop", "file": "fight-versus-acceptance.spec.ts",
                   "title": VERSUS_TITLE, "status": status, "expectedStatus": "expected",
                   "attempts": [{"retry": 0, "status": status, "durationMs": 5_000,
                                 "workerIndex": 0, "parallelIndex": 0}],
                   "durationMs": 5_000, "retries": 0, "workerIndex": 0, "parallelIndex": 0}],
        "missingTestIds": [], "extraTestIds": [],
    }


def build_evidence(root, sha, *, shards=ALL_SHARDS, versus_shard=3, versus_status="expected",
                   versus_run_sha=None, reports=True, results=True):
    root = Path(root)
    (root / "classification").mkdir(parents=True, exist_ok=True)
    for index in shards:
        directory = root / "shards" / f"browser-shard-report-{index}"
        directory.mkdir(parents=True, exist_ok=True)
        if reports:
            (directory / "browser-shard-report.json").write_text(json.dumps(shard_report(index, sha)))
        if results and index == versus_shard:
            (directory / "browser-test-results.json").write_text(
                json.dumps(versus_results(versus_run_sha or sha, versus_status)))
    return root


def classification_artifact(mode, files, *, event="pull_request", sha=SHA, tree=TREE, base=BASE):
    return {"version": 1, "kind": "candidate-classification", "mode": mode, "event": event,
            "base": base, "head": sha, "sha": sha, "tree": tree, "files": sorted(files),
            "excluded": {}}


def write_classification(root, artifact):
    path = Path(root) / "classification" / "classification.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(artifact) if not isinstance(artifact, str) else artifact)
    return path


def write_versus_results(evidence, results, versus_shard=3):
    path = Path(evidence) / "shards" / f"browser-shard-report-{versus_shard}" / "browser-test-results.json"
    path.write_text(json.dumps(results))
    return path


def full_mode_check_runs(sha):
    return payload(
        *(check_run(name, sha) for name in FULL_CHECKS),
        check_run(engine.LFS_JOB_NAME, sha),
    )


def fake_lfs(pointers=0):
    return lambda base, head: {"base": base, "head": head, "changedPointers": pointers}


def evaluate_full(evidence, **overrides):
    arguments = {
        "mode": "pull_request", "sha": SHA, "tree": TREE, "base": BASE, "require_lfs": True,
        "evidence_dir": evidence, "check_runs_payload": full_mode_check_runs(SHA),
        "lfs_verify": fake_lfs(),
    }
    arguments.update(overrides)
    return engine.evaluate(**arguments)


class PagesReleaseTest(unittest.TestCase):
    def test_guard_allows_advancing_candidate_and_blocks_stale_diverged_or_unknown_release(self):
        with patch.object(pages_release, "published_revision", return_value=BASE), \
             patch.object(pages_release.subprocess, "run", side_effect=[
                 subprocess.CompletedProcess("git", 0), subprocess.CompletedProcess("git", 1),
                 subprocess.CompletedProcess("git", 128),
             ]) as git_ancestry, patch.object(pages_release, "github_field") as github:
            pages_release.guard("gorecode/mu-boxer-2", BASE, "run")
            git_ancestry.assert_not_called()
            pages_release.guard("gorecode/mu-boxer-2", SHA, "run")
            git_ancestry.assert_called_once_with(["git", "merge-base", "--is-ancestor", BASE, SHA], timeout=20)
            with self.assertRaisesRegex(RuntimeError, "does not advance"):
                pages_release.guard("gorecode/mu-boxer-2", SHA, "run")
            with self.assertRaisesRegex(RuntimeError, "Unable to verify ancestry"):
                pages_release.guard("gorecode/mu-boxer-2", SHA, "run")
            github.assert_not_called()

    def test_unavailable_manifest_only_allows_current_main(self):
        with patch.object(pages_release, "published_revision", side_effect=OSError("unavailable")), \
             patch.object(pages_release, "github_field", side_effect=[SHA, OTHER]):
            pages_release.guard("gorecode/mu-boxer-2", SHA, "run")
            with self.assertRaisesRegex(RuntimeError, "no longer the tip"):
                pages_release.guard("gorecode/mu-boxer-2", SHA, "run")

    def test_public_verification_waits_for_matching_revision_and_index(self):
        with patch.object(pages_release, "published_revision", side_effect=[OTHER, SHA, SHA]), \
             patch.object(pages_release, "get", side_effect=[b"broken", b"<!doctype html><html>"]):
            pages_release.verify(SHA, "run", attempts=3, pause=lambda _: None)
        with patch.object(pages_release, "published_revision", return_value=OTHER):
            with self.assertRaisesRegex(RuntimeError, "did not serve revision"):
                pages_release.verify(SHA, "run", attempts=1)


class ClassificationRulesTest(unittest.TestCase):
    def test_selects_bounded_localization_and_does_not_absorb_fixture_or_code_changes(self):
        resource = "scene-lab/src/i18n/resources.en.ts"
        image = "docs/design/issue-123/reference.jpg"
        self.assertEqual(ci_profiles.select_profile([image]), ("docs-only", []))
        self.assertEqual(ci_profiles.select_profile([resource, image]), ("targeted", sorted(ci_profiles.WITNESSES)))
        for path in ("docs/design/issue-123/fixture.json", "docs/verification/issue-123/screenshot.jpg",
                     "AGENTS.md", "scene-lab/src/fight/model.ts",
                     "docs/AGENT_FACTORY.md", "scene-lab/package-lock.json"):
            with self.subTest(path=path):
                self.assertEqual(ci_profiles.select_profile([resource, path]), ("full", []))
        self.assertEqual(ci_profiles.select_profile([]), ("full", []))

    def test_candidate_profile_keeps_full_on_move_type_change_and_shadow(self):
        source = "scene-lab/src/i18n/resources.en.ts"
        diff = f":100644 100644 a b M\0{source}\0"
        with patch.object(engine, "git", side_effect=[diff, TREE] * 3):
            shadow = engine.candidate_classification(BASE, SHA, "pull_request", False)
            enforced = engine.candidate_classification(BASE, SHA, "pull_request", True)
            group = engine.candidate_classification(BASE, SHA, "merge_group", True)
        self.assertEqual((shadow["mode"], shadow["suggested"]), ("full", "targeted"))
        self.assertEqual(enforced["mode"], "targeted")
        self.assertEqual(group["mode"], "full")
        image = "docs/design/issue-123/reference.jpg"
        for diff in (f":100644 000000 a b D\0scene-lab/src/game/settings.ts\0:000000 100644 a b A\0{image}\0",
                     f":100644 120000 a b T\0{image}\0"):
            with patch.object(engine, "git", side_effect=[diff, TREE]):
                self.assertEqual(engine.candidate_classification(BASE, SHA, "pull_request", True)["mode"], "full")

    def test_targeted_admission_requires_fresh_classification_lfs_validation_and_browser_witnesses(self):
        source = "scene-lab/src/i18n/resources.en.ts"
        with patch.object(engine, "git", side_effect=[f":100644 100644 a b M\0{source}\0", TREE]):
            selected = engine.candidate_classification(BASE, SHA, "pull_request", True)
        witnesses = [{"file": file, "title": title, "tests": [{"projectName": project,
                      "expectedStatus": "passed", "status": "expected"}]}
                     for file, (project, title) in ci_profiles.WITNESSES.items()]
        report = {"sha": SHA, "specs": selected["specs"], "exitCode": 0,
                  "playwright": {"errors": [], "stats": {"unexpected": 0}, "suites": [{"specs": witnesses}]}}
        checks = [check_run(name) for name in (engine.RELEASE_JOB_NAME, engine.TARGETED_JOB_NAME, engine.LFS_JOB_NAME)]
        with tempfile.TemporaryDirectory() as location:
            directory = Path(location)
            write_classification(directory, selected)
            (directory / "targeted").mkdir()
            evidence = directory / "targeted/browser.json"
            evidence.write_text(json.dumps(report))
            arguments = {"git_classification": selected, "check_runs_payload": payload(*checks)}
            self.assertEqual(evaluate_full(directory, **arguments)["verdict"], "pass")
            self.assertEqual(evaluate_full(directory, git_classification=selected,
                                           check_runs_payload=payload(*checks[:2]))["verdict"], "fail")
            evidence.write_text(json.dumps({**report, "sha": OTHER}))
            self.assertEqual(evaluate_full(directory, **arguments)["verdict"], "fail")
            witnesses[-1]["tests"][0]["status"] = "skipped"
            evidence.write_text(json.dumps(report))
            self.assertEqual(evaluate_full(directory, **arguments)["verdict"], "fail")
            write_classification(directory, {**selected, "base": OTHER})
            self.assertIn("mismatched: classification base", "\n".join(evaluate_full(directory, **arguments)["reasons"]))

    def test_a_pure_markdown_diff_is_docs_only(self):
        mode, excluded = engine.classify_paths(["README.md", "docs/AGENT_FACTORY.md", "scene-lab/README.md"])
        self.assertEqual(mode, "docs-only")
        self.assertEqual(excluded, {})

    def test_workflow_changes_block_the_fast_path(self):
        mode, excluded = engine.classify_paths(["README.md", ".github/workflows/pages.yml"])
        self.assertEqual(mode, "full")
        self.assertIn("workflow", excluded[".github/workflows/pages.yml"])

    def test_skill_changes_block_the_fast_path(self):
        for path in (".claude/skills/agent-task/SKILL.md", ".agents/skills/agent-task/SKILL.md"):
            mode, excluded = engine.classify_paths([path])
            self.assertEqual(mode, "full")
            self.assertIn("skill", excluded[path])

    def test_factory_changes_block_the_fast_path_even_as_markdown(self):
        for path in ("scripts/factory/lfs_gate.py", "tests/factory/test_lfs_gate.py",
                     "scripts/factory/NOTES.md", "tests/factory/README.md"):
            mode, excluded = engine.classify_paths([path])
            self.assertEqual(mode, "full")
            self.assertIn("factory", excluded[path])

    def test_build_changes_block_the_fast_path(self):
        for path in ("scene-lab/package.json", "package-lock.json", "pnpm-lock.yaml",
                     "scene-lab/tsconfig.json", "tsconfig.test.json", "vite.config.ts",
                     "scene-lab/vite.config.ts", "poetry.lock"):
            mode, excluded = engine.classify_paths([path])
            self.assertEqual(mode, "full")
            self.assertIn("build", excluded[path])

    def test_non_markdown_documentation_still_blocks_the_fast_path(self):
        mode, excluded = engine.classify_paths(["docs/design/report.json", "notes.txt", "README.md"])
        self.assertEqual(mode, "full")
        self.assertEqual(excluded["docs/design/report.json"], "not a documentation file")

    def test_an_empty_diff_is_never_docs_only(self):
        mode, excluded = engine.classify_paths([])
        self.assertEqual(mode, "full")
        self.assertIn("empty", next(iter(excluded.values())))

    def test_deletions_of_markdown_files_stay_docs_only(self):
        self.assertEqual(engine.classify_paths(["README.md"])[0], "docs-only")


class ManifestTest(unittest.TestCase):
    def test_a_full_pull_request_requires_shards_lfs_classification_and_the_route(self):
        manifest = engine.manifest_for("pull_request", True, "full")
        self.assertEqual(manifest.check_names, FULL_CHECKS + [engine.LFS_JOB_NAME])
        self.assertTrue(manifest.shard_reports and manifest.versus_route and manifest.classification)

    def test_the_docs_only_fast_path_requires_only_lfs_and_the_classification(self):
        manifest = engine.manifest_for("pull_request", True, "docs-only")
        self.assertEqual(manifest.check_names, [engine.LFS_JOB_NAME])
        self.assertFalse(manifest.shard_reports)
        self.assertFalse(manifest.versus_route)
        self.assertTrue(manifest.classification)

    def test_a_missing_classification_never_shrinks_the_set(self):
        for classification in (None, "docs-only"):
            manifest = engine.manifest_for("merge_group", True, classification)
            if classification == "docs-only":
                self.assertEqual(manifest.check_names, [engine.LFS_JOB_NAME])
            else:
                self.assertEqual(manifest.check_names, FULL_CHECKS + [engine.LFS_JOB_NAME])

    def test_push_and_dispatch_runs_require_shards_but_not_lfs_or_classification(self):
        for mode in ("push", "workflow_dispatch"):
            manifest = engine.manifest_for(mode, True, None)
            self.assertEqual(manifest.check_names, FULL_CHECKS)
            self.assertTrue(manifest.shard_reports and manifest.versus_route)
            self.assertFalse(manifest.classification)

    def test_shard_job_names_cover_every_shard(self):
        self.assertEqual(engine.shard_job_names(), [f"check ({index})" for index in ALL_SHARDS])


class CheckRunsTest(unittest.TestCase):
    def evaluate(self, value, sha=SHA):
        return engine.evaluate_check_runs(value, FULL_CHECKS + [engine.LFS_JOB_NAME], sha)

    def test_complete_successful_runs_are_accepted(self):
        reasons, records = self.evaluate(full_mode_check_runs(SHA))
        self.assertEqual(reasons, [])
        self.assertEqual([record["verdict"] for record in records], ["accepted"] * (len(FULL_CHECKS) + 1))
        self.assertTrue(all(record["wallSeconds"] == 120.0 for record in records))

    def test_a_missing_mandatory_check_is_rejected(self):
        runs = [run for run in full_mode_check_runs(SHA)["check_runs"] if run["name"] != "check (2)"]
        reasons, _records = self.evaluate(payload(*runs))
        self.assertEqual(reasons, ["missing: mandatory check 'check (2)' has no completed github-actions run"])

    def test_an_empty_result_set_is_rejected(self):
        reasons, _records = self.evaluate(payload())
        self.assertTrue(reasons[0].startswith("empty:"))
        self.assertEqual(len(reasons), 1 + len(FULL_CHECKS) + 1)

    def test_duplicate_mandatory_runs_are_rejected(self):
        runs = full_mode_check_runs(SHA)["check_runs"] + [check_run("check (2)", SHA)]
        reasons, _records = self.evaluate(payload(*runs))
        self.assertEqual([reason for reason in reasons if reason.startswith("duplicate")],
                         ["duplicate: mandatory check 'check (2)' has 2 github-actions runs on this commit"])

    def test_a_skipped_mandatory_check_is_rejected(self):
        runs = full_mode_check_runs(SHA)["check_runs"]
        runs[1]["conclusion"] = "skipped"
        reasons, _records = self.evaluate(payload(*runs))
        self.assertEqual(reasons, ["skipped: mandatory check 'check (2)' was skipped"])

    def test_a_neutral_mandatory_check_is_rejected(self):
        runs = full_mode_check_runs(SHA)["check_runs"]
        runs[1]["conclusion"] = "neutral"
        reasons, _records = self.evaluate(payload(*runs))
        self.assertEqual(reasons, ["neutral: mandatory check 'check (2)' was neutral"])

    def test_a_failed_mandatory_check_is_rejected_by_conclusion(self):
        for conclusion in ("failure", "cancelled", "timed_out", "action_required", "startup_failure"):
            runs = full_mode_check_runs(SHA)["check_runs"]
            runs[1]["conclusion"] = conclusion
            reasons, _records = self.evaluate(payload(*runs))
            self.assertEqual(reasons, [f"failed: mandatory check 'check (2)' concluded {conclusion!r}"])

    def test_an_incomplete_mandatory_check_is_rejected(self):
        runs = full_mode_check_runs(SHA)["check_runs"]
        runs[1]["status"] = "in_progress"
        runs[1]["conclusion"] = None
        reasons, _records = self.evaluate(payload(*runs))
        self.assertEqual(reasons, ["incomplete: mandatory check 'check (2)' is still 'in_progress'"])

    def test_a_run_on_a_different_commit_is_mismatched(self):
        runs = full_mode_check_runs(SHA)["check_runs"]
        runs[1]["head_sha"] = OTHER
        reasons, _records = self.evaluate(payload(*runs))
        self.assertEqual([reason for reason in reasons if reason.startswith("mismatched")],
                         [f"mismatched: mandatory check 'check (2)' ran on {OTHER!r}, not the candidate {SHA}"])

    def test_a_foreign_source_cannot_satisfy_the_mandatory_check(self):
        runs = full_mode_check_runs(SHA)["check_runs"]
        runs[1]["app"] = {"slug": "third-party"}
        reasons, _records = self.evaluate(payload(*runs))
        self.assertEqual([reason for reason in reasons if reason.startswith("missing")],
                         ["missing: mandatory check 'check (2)' has no completed github-actions run (1 run(s) from other sources)"])

    def test_the_slurped_page_array_is_read(self):
        runs = full_mode_check_runs(SHA)["check_runs"]
        reasons, _records = self.evaluate([{"check_runs": runs[:3]}, {"check_runs": runs[3:]}])
        self.assertEqual(reasons, [])

    def test_an_unreadable_payload_is_invalid(self):
        reasons, _records = self.evaluate("not-a-payload")
        self.assertTrue(reasons[0].startswith("invalid:"))


class ShardEvidenceTest(unittest.TestCase):
    def evaluate(self, evidence):
        return engine.evaluate_shard_evidence(evidence, SHA)

    def test_complete_shard_evidence_is_accepted(self):
        with tempfile.TemporaryDirectory() as location:
            reasons, reports = self.evaluate(build_evidence(location, SHA, versus_shard=None))
            self.assertEqual(reasons, [])
            self.assertEqual([report["shard"] for report in reports], list(ALL_SHARDS))

    def test_a_missing_shard_report_is_rejected(self):
        with tempfile.TemporaryDirectory() as location:
            reasons, _reports = self.evaluate(build_evidence(location, SHA, shards=ALL_SHARDS[:-1], versus_shard=None))
            self.assertEqual(reasons, [f"missing: shard {SHARDS} evidence report"])

    def test_a_missing_report_file_is_rejected(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=None)
            (Path(evidence) / "shards" / "browser-shard-report-2" / "browser-shard-report.json").unlink()
            reasons, _reports = self.evaluate(evidence)
            self.assertEqual(reasons, ["missing: shard 2 evidence has no browser-shard-report.json"])

    def test_a_missing_shard_directory_is_rejected(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, shards=tuple(index for index in ALL_SHARDS if index != 2), versus_shard=None)
            reasons, _reports = self.evaluate(evidence)
            self.assertEqual(reasons, ["missing: shard 2 evidence report"])

    def test_duplicate_shard_evidence_is_rejected(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=None)
            target = Path(evidence) / "shards"
            (target / "browser-shard-report-02").mkdir()
            (target / "browser-shard-report-02" / "browser-shard-report.json").write_text(json.dumps(shard_report(2, SHA)))
            reasons, _reports = self.evaluate(evidence)
            self.assertIn("duplicate: shard 2 evidence appears twice", reasons)

    def test_shard_evidence_on_another_commit_is_mismatched(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, shards=(1,), versus_shard=None)
            report = shard_report(1, OTHER)
            (Path(evidence) / "shards" / "browser-shard-report-1" / "browser-shard-report.json") \
                .write_text(json.dumps(report))
            reasons, _reports = self.evaluate(evidence)
            self.assertIn(f"mismatched: shard 1 evidence ran on {OTHER!r}, not the candidate {SHA}", reasons)

    def test_a_failed_shard_is_rejected(self):
        cases = [
            ({"status": 1}, "failed: shard 1 evidence reports exit status 1"),
            ({"resultsError": "playwright json report was not written"},
             "failed: shard 1 evidence collection failed (playwright json report was not written)"),
            ({"summary": shard_summary(failed=2)}, "failed: shard 1 reports 2 failed browser test(s)"),
        ]
        for overrides, message in cases:
            with tempfile.TemporaryDirectory() as location:
                evidence = build_evidence(location, SHA, shards=(1,), versus_shard=None)
                report = shard_report(1, SHA, **overrides)
                (Path(evidence) / "shards" / "browser-shard-report-1" / "browser-shard-report.json") \
                    .write_text(json.dumps(report))
                reasons, _reports = self.evaluate(evidence)
                self.assertIn(message, reasons)

    def test_incomplete_shard_results_are_mismatched(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, shards=(1,), versus_shard=None)
            report = shard_report(1, SHA, summary=shard_summary(missing=3))
            (Path(evidence) / "shards" / "browser-shard-report-1" / "browser-shard-report.json") \
                .write_text(json.dumps(report))
            reasons, _reports = self.evaluate(evidence)
            self.assertIn("mismatched: shard 1 reports 3 missing browser test(s)", reasons)

    def test_an_unexpected_evidence_directory_is_rejected(self):
        outside = SHARDS + 1
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=None)
            (Path(evidence) / "shards" / f"browser-shard-report-{outside}").mkdir()
            reasons, _reports = self.evaluate(evidence)
            self.assertEqual(reasons, [f"unexpected: shard evidence 'browser-shard-report-{outside}' is outside 1..{SHARDS}"])

    def test_a_report_for_the_wrong_shard_is_rejected(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=None)
            (Path(evidence) / "shards" / "browser-shard-report-2" / "browser-shard-report.json") \
                .write_text(json.dumps(shard_report(1, SHA)))
            reasons, _reports = self.evaluate(evidence)
            self.assertIn("mismatched: shard 2 directory carries a report for 1", reasons)

    def test_a_report_with_the_wrong_shard_count_is_rejected(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=None)
            report = shard_report(1, SHA, shards=SHARDS - 1)
            (Path(evidence) / "shards" / "browser-shard-report-1" / "browser-shard-report.json") \
                .write_text(json.dumps(report))
            reasons, _reports = self.evaluate(evidence)
            self.assertIn(f"mismatched: shard 1 report declares {SHARDS - 1} shards, expected {SHARDS}", reasons)

    def test_unexpected_extra_results_are_rejected(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=None)
            report = shard_report(1, SHA, summary=shard_summary(extra=2))
            (Path(evidence) / "shards" / "browser-shard-report-1" / "browser-shard-report.json") \
                .write_text(json.dumps(report))
            reasons, _reports = self.evaluate(evidence)
            self.assertIn("mismatched: shard 1 reports 2 unexpected extra browser test(s)", reasons)

    def test_an_invalid_report_is_rejected(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, shards=(1,), versus_shard=None)
            (Path(evidence) / "shards" / "browser-shard-report-1" / "browser-shard-report.json") \
                .write_text("{not json")
            reasons, _reports = self.evaluate(evidence)
            self.assertTrue(any(reason.startswith("invalid: shard 1 browser-shard-report.json is unreadable") for reason in reasons), reasons)


class VersusRouteTest(unittest.TestCase):
    def evaluate(self, evidence, sha=SHA):
        return engine.evaluate_versus_route(evidence, sha)

    def test_a_passed_route_is_accepted(self):
        with tempfile.TemporaryDirectory() as location:
            reasons, records = self.evaluate(build_evidence(location, SHA, versus_shard=3))
            self.assertEqual(reasons, [])
            self.assertEqual(records, [{"source": "browser-shard-report-3", "status": "expected", "sha": SHA}])

    def test_a_flaky_route_still_passes_but_is_recorded(self):
        with tempfile.TemporaryDirectory() as location:
            reasons, records = self.evaluate(build_evidence(location, SHA, versus_status="flaky"))
            self.assertEqual(reasons, [])
            self.assertEqual(records[0]["status"], "flaky")

    def test_a_skipped_route_is_rejected(self):
        with tempfile.TemporaryDirectory() as location:
            reasons, _records = self.evaluate(build_evidence(location, SHA, versus_status="skipped"))
            self.assertEqual(reasons, ["skipped: the Versus acceptance route was skipped"])

    def test_a_failed_route_is_rejected(self):
        with tempfile.TemporaryDirectory() as location:
            reasons, _records = self.evaluate(build_evidence(location, SHA, versus_status="unexpected"))
            self.assertEqual(reasons, ["failed: the Versus acceptance route ended 'unexpected'"])

    def test_a_missing_route_is_rejected(self):
        with tempfile.TemporaryDirectory() as location:
            reasons, _records = self.evaluate(build_evidence(location, SHA, versus_shard=None))
            self.assertEqual(len(reasons), 1)
            self.assertTrue(reasons[0].startswith("missing: the Versus acceptance route"))

    def test_a_duplicated_route_is_rejected(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=3)
            (Path(evidence) / "shards" / "browser-shard-report-1" / "browser-test-results.json") \
                .write_text(json.dumps(versus_results(SHA)))
            reasons, _records = self.evaluate(evidence)
            self.assertIn("duplicate: the Versus acceptance route reported 2 results", reasons[0])

    def test_a_route_on_another_commit_is_mismatched(self):
        with tempfile.TemporaryDirectory() as location:
            reasons, _records = self.evaluate(build_evidence(location, SHA, versus_run_sha=OTHER))
            self.assertEqual(reasons,
                             [f"mismatched: the Versus acceptance route ran on {OTHER!r}, not the candidate {SHA}"])

    def test_a_null_run_sha_is_missing_identity(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=3)
            write_versus_results(evidence, versus_results(None))
            reasons, _records = self.evaluate(evidence)
            self.assertEqual(reasons,
                             [f"missing: the Versus acceptance route result does not identify its run SHA (expected the candidate {SHA})"])

    def test_an_omitted_run_sha_is_missing_identity(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=3)
            results = versus_results(SHA)
            results["run"].pop("sha")
            write_versus_results(evidence, results)
            reasons, _records = self.evaluate(evidence)
            self.assertEqual(reasons,
                             [f"missing: the Versus acceptance route result does not identify its run SHA (expected the candidate {SHA})"])

    def test_a_missing_run_object_is_missing_identity(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=3)
            results = versus_results(SHA)
            results.pop("run")
            write_versus_results(evidence, results)
            reasons, _records = self.evaluate(evidence)
            self.assertEqual(reasons,
                             [f"missing: the Versus acceptance route result does not identify its run SHA (expected the candidate {SHA})"])

    def test_a_route_with_the_wrong_shard_count_is_mismatched(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=3)
            results = versus_results(SHA)
            results["run"]["shards"] = SHARDS - 1
            write_versus_results(evidence, results)
            reasons, _records = self.evaluate(evidence)
            self.assertEqual(reasons,
                             [f"mismatched: the Versus acceptance route result declares {SHARDS - 1} shards, expected {SHARDS}"])

    def test_a_route_claiming_the_wrong_shard_is_mismatched(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=3)
            results = versus_results(SHA)
            results["run"]["shard"] = 2
            write_versus_results(evidence, results)
            reasons, _records = self.evaluate(evidence)
            self.assertEqual(reasons,
                             ["mismatched: the Versus acceptance route result reports shard 2 from browser-shard-report-3"])

    def test_an_unreadable_results_file_is_invalid(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=3)
            (Path(evidence) / "shards" / "browser-shard-report-3" / "browser-test-results.json") \
                .write_text("{not json")
            reasons, _records = self.evaluate(evidence)
            self.assertTrue(any(reason.startswith("invalid: browser-shard-report-3/browser-test-results.json is unreadable")
                                for reason in reasons), reasons)


class ClassificationEvidenceTest(unittest.TestCase):
    def evaluate(self, evidence, mode="pull_request", sha=SHA, tree=TREE, base=BASE, bind=True):
        return engine.evaluate_classification(evidence, mode, sha, tree, base, bind=bind)

    def test_a_bound_classification_is_accepted(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=None)
            write_classification(evidence, classification_artifact("full", ["README.md", "scene-lab/src/fight/x.ts"]))
            mode, reasons = self.evaluate(evidence)
            self.assertEqual((mode, reasons), ("full", []))

    def test_missing_classification_evidence_is_missing(self):
        with tempfile.TemporaryDirectory() as location:
            mode, reasons = self.evaluate(location)
            self.assertEqual(mode, None)
            self.assertEqual(len(reasons), 1)
            self.assertTrue(reasons[0].startswith("missing:"))

    def test_invalid_classification_json_is_invalid(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=None)
            write_classification(evidence, "{not json")
            mode, reasons = self.evaluate(evidence)
            self.assertEqual(mode, None)
            self.assertTrue(reasons[0].startswith("invalid:"))

    def test_identity_mismatches_are_rejected(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=None)
            for field, value in (("sha", OTHER), ("tree", OTHER), ("base", OTHER), ("event", "merge_group")):
                artifact = classification_artifact("full", ["README.md"])
                artifact[field] = value
                write_classification(evidence, artifact)
                mode, reasons = self.evaluate(evidence)
                self.assertEqual(mode, None)
                self.assertTrue(reasons[0].startswith("mismatched:"), reasons)

    def test_a_tampered_mode_disagrees_with_its_own_file_list(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=None)
            write_classification(evidence, classification_artifact("docs-only", ["README.md", "scene-lab/src/fight/x.ts"]))
            mode, reasons = self.evaluate(evidence)
            self.assertEqual(mode, None)
            self.assertIn("disagrees with its own file list", reasons[0])

    def test_manifest_resolution_ignores_identity_but_not_structure(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=None)
            write_classification(evidence, classification_artifact("docs-only", ["README.md"]))
            arguments = argparse_namespace(mode="pull_request", evidence_dir=evidence, require_lfs=True)
            self.assertEqual(engine.resolved_manifest(arguments).check_names, [engine.LFS_JOB_NAME])
            tampered = classification_artifact("docs-only", ["README.md", "scene-lab/src/fight/x.ts"])
            write_classification(evidence, tampered)
            self.assertEqual(engine.resolved_manifest(arguments).check_names,
                             FULL_CHECKS + [engine.LFS_JOB_NAME])


class EvaluateTest(unittest.TestCase):
    def test_a_full_pull_request_candidate_passes(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA)
            write_classification(evidence, classification_artifact("full", ["README.md", "scene-lab/src/fight/x.ts"]))
            verdict = evaluate_full(evidence)
            self.assertEqual(verdict["verdict"], "pass", verdict["reasons"])
            self.assertFalse(verdict["fastPath"])
            self.assertEqual(verdict["lfs"], {"base": BASE, "head": SHA, "changedPointers": 0})
            self.assertEqual(verdict["versusRoute"]["status"], "expected")

    def test_the_docs_only_fast_path_passes_without_shard_evidence(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, shards=(), versus_shard=None)
            write_classification(evidence, classification_artifact("docs-only", ["README.md", "docs/AGENT_FACTORY.md"]))
            verdict = evaluate_full(evidence)
            self.assertEqual(verdict["verdict"], "pass", verdict["reasons"])
            self.assertTrue(verdict["fastPath"])
            self.assertEqual(verdict["requiredChecks"], [engine.LFS_JOB_NAME])

    def test_full_candidate_requires_successful_release_validation_on_its_sha(self):
        release = "Release validation"
        checks = [run for run in full_mode_check_runs(SHA)["check_runs"] if run["name"] != release]
        cases = [
            ([], "missing"),
            ([check_run(release, conclusion="cancelled")], "failed"),
            ([check_run(release, conclusion="skipped")], "skipped"),
            ([check_run(release, OTHER)], "mismatched"),
        ]
        for mode in ("pull_request", "merge_group", "push", "workflow_dispatch"):
            with tempfile.TemporaryDirectory() as location:
                evidence = build_evidence(location, SHA)
                if mode in ("pull_request", "merge_group"):
                    write_classification(evidence, classification_artifact(
                        "full", [".github/workflows/pages.yml"], event=mode))
                for release_runs, reason in cases:
                    with self.subTest(mode=mode, reason=reason):
                        verdict = evaluate_full(evidence, mode=mode, check_runs_payload=payload(*checks, *release_runs))
                        self.assertEqual(verdict["verdict"], "fail")
                        self.assertEqual(len(verdict["reasons"]), 1, verdict["reasons"])
                        self.assertTrue(verdict["reasons"][0].startswith(f"{reason}: mandatory check '{release}'"))

    def test_docs_only_evidence_with_a_code_change_fails_closed(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, shards=(), versus_shard=None)
            write_classification(evidence, classification_artifact("docs-only", ["README.md", "fight.ts"]))
            verdict = evaluate_full(evidence)
            self.assertEqual(verdict["verdict"], "fail")
            self.assertIn("mismatched: classification mode 'docs-only' disagrees with its own file list ('full')",
                          verdict["reasons"])

    def test_a_skipped_shard_fails_a_full_candidate(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, shards=ALL_SHARDS[:-1], versus_shard=None)
            write_classification(evidence, classification_artifact("full", ["README.md"]))
            verdict = evaluate_full(evidence)
            self.assertEqual(verdict["verdict"], "fail")
            self.assertIn(f"missing: shard {SHARDS} evidence report", verdict["reasons"])

    def test_an_lfs_verification_failure_fails_the_verdict(self):
        def broken(base, head):
            raise RuntimeError("Git LFS download unavailable")

        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA)
            write_classification(evidence, classification_artifact("full", ["README.md"]))
            verdict = evaluate_full(evidence, lfs_verify=broken)
            self.assertEqual(verdict["verdict"], "fail")
            self.assertTrue(verdict["reasons"][-1].startswith("failed: LFS pointer verification"))

    def test_an_unknown_event_mode_fails_closed(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA)
            verdict = evaluate_full(evidence, mode="release_party")
            self.assertEqual(verdict["verdict"], "fail")
            self.assertIn("mismatched: unknown event mode 'release_party'", verdict["reasons"])

    def test_a_merge_group_candidate_passes_without_classification_identity_change(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA)
            write_classification(evidence, classification_artifact("full", ["scene-lab/src/fight/x.ts"], event="merge_group"))
            verdict = evaluate_full(evidence, mode="merge_group")
            self.assertEqual(verdict["verdict"], "pass", verdict["reasons"])

    def test_the_mandatory_route_identity_matrix_fails_closed_in_both_candidate_modes(self):
        variants = (
            ("matching", lambda results: None, "pass"),
            ("omitted-sha", lambda results: results["run"].pop("sha"), "missing"),
            ("null-sha", lambda results: results["run"].update(sha=None), "missing"),
            ("no-run-object", lambda results: results.pop("run"), "missing"),
            ("wrong-sha", lambda results: results["run"].update(sha=OTHER), "mismatched"),
        )
        for mode in ("pull_request", "merge_group"):
            for label, mutate, expectation in variants:
                with tempfile.TemporaryDirectory() as location:
                    evidence = build_evidence(location, SHA)
                    write_classification(evidence, classification_artifact("full", ["README.md", "scene-lab/src/fight/x.ts"], event=mode))
                    results = versus_results(SHA)
                    mutate(results)
                    write_versus_results(evidence, results)
                    verdict = evaluate_full(evidence, mode=mode)
                    if expectation == "pass":
                        self.assertEqual(verdict["verdict"], "pass", (mode, label, verdict["reasons"]))
                    else:
                        self.assertEqual(verdict["verdict"], "fail", (mode, label, verdict["reasons"]))
                        self.assertEqual(len(verdict["reasons"]), 1, (mode, label, verdict["reasons"]))
                        self.assertTrue(verdict["reasons"][0].startswith(expectation), (mode, label, verdict["reasons"]))

    def test_a_push_candidate_needs_no_classification_or_lfs(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=3)
            verdict = evaluate_full(evidence, mode="push", require_lfs=False)
            self.assertEqual(verdict["verdict"], "pass", verdict["reasons"])
            self.assertEqual(verdict["requiredChecks"], FULL_CHECKS)
            self.assertIsNone(verdict["lfs"])

    def test_a_workflow_dispatch_candidate_requires_every_shard_and_the_route(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA, versus_shard=3)
            verdict = evaluate_full(evidence, mode="workflow_dispatch", require_lfs=False)
            self.assertEqual(verdict["verdict"], "pass", verdict["reasons"])
            self.assertEqual(verdict["requiredChecks"], FULL_CHECKS)
            self.assertIsNone(verdict["lfs"])
            self.assertEqual(verdict["versusRoute"]["status"], "expected")

    def test_the_lfs_verification_head_can_differ_from_the_candidate_sha(self):
        seen = {}

        def spy(base, head):
            seen["args"] = (base, head)
            return {"base": base, "head": head, "changedPointers": 0}

        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA)
            write_classification(evidence, classification_artifact("full", ["README.md", "scene-lab/src/fight/x.ts"]))
            verdict = evaluate_full(evidence, lfs_verify=spy, lfs_head=OTHER)
            self.assertEqual(verdict["verdict"], "pass", verdict["reasons"])
            self.assertEqual(seen["args"], (BASE, OTHER))
            self.assertEqual(verdict["lfs"], {"base": BASE, "head": OTHER, "changedPointers": 0})

    def test_check_runs_attach_to_the_pr_head_while_evidence_binds_the_merge_commit(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = build_evidence(location, SHA)
            write_classification(evidence, classification_artifact("full", ["README.md", "scene-lab/src/fight/x.ts"]))
            runs = full_mode_check_runs(OTHER)
            verdict = evaluate_full(evidence, check_sha=OTHER, check_runs_payload=runs)
            self.assertEqual(verdict["verdict"], "pass", verdict["reasons"])
            self.assertTrue(all(record["headSha"] == OTHER for record in verdict["checks"]))
            # Without the check-run domain override the same check runs fail closed.
            verdict = evaluate_full(evidence, check_runs_payload=runs)
            self.assertEqual(verdict["verdict"], "fail")
            self.assertTrue(all(reason.startswith("mismatched: mandatory check") for reason in verdict["reasons"]), verdict["reasons"])


class WallSecondsTest(unittest.TestCase):
    def test_wall_seconds_between_two_iso_timestamps(self):
        self.assertEqual(engine.wall_seconds("2026-12-14T10:00:00Z", "2026-12-14T10:03:30Z"), 210.0)

    def test_missing_timestamps_yield_none(self):
        self.assertIsNone(engine.wall_seconds(None, "2026-12-14T10:00:00Z"))
        self.assertIsNone(engine.wall_seconds("nonsense", "2026-12-14T10:00:00Z"))


def argparse_namespace(**kwargs):
    from types import SimpleNamespace

    return SimpleNamespace(**kwargs)


class ShardCountContractTest(unittest.TestCase):
    def test_workflow_planner_and_verdict_share_the_same_shard_count(self):
        workflow = (ROOT / ".github/workflows/pages.yml").read_text()
        planner = (ROOT / "scene-lab/scripts/ci/browser-shards.ts").read_text()
        shard_list = ",".join(str(index) for index in (0, *ALL_SHARDS))
        self.assertIn(f"'[{shard_list}]'", workflow)
        self.assertIn("needs.classify.outputs.mode == 'targeted' && '[-1,0]'", workflow)
        self.assertIn(f"--shards {SHARDS} --workers 2", workflow)
        self.assertIn(f"export const CI_SHARDS = {SHARDS};", planner)
        self.assertEqual(engine.shard_job_names(), [f"check ({index})" for index in ALL_SHARDS])


class CommandLineTest(unittest.TestCase):
    def run_verdict(self, *arguments):
        result = subprocess.run([sys.executable, str(ROOT / "scripts/verdict/verdict.py"), *arguments],
                                capture_output=True, text=True)
        return result

    def git(self, *arguments, cwd):
        return subprocess.check_output(["git", *arguments], cwd=cwd, stderr=subprocess.PIPE, text=True).strip()

    def test_classify_writes_a_bound_artifact_and_prints_the_mode(self):
        with tempfile.TemporaryDirectory() as location:
            repo = Path(location)
            self.git("init", "--quiet", cwd=repo)
            self.git("config", "user.name", "Factory Test", cwd=repo)
            self.git("config", "user.email", "factory@example.test", cwd=repo)
            (repo / "README.md").write_text("docs\n")
            self.git("add", ".", cwd=repo)
            self.git("commit", "--quiet", "-m", "base", cwd=repo)
            base = self.git("rev-parse", "HEAD", cwd=repo)
            (repo / "README.md").write_text("docs v2\n")
            (repo / "scene-lab" / "src").mkdir(parents=True)
            (repo / "scene-lab" / "src" / "x.ts").write_text("export {}\n")
            self.git("add", ".", cwd=repo)
            self.git("commit", "--quiet", "-m", "change", cwd=repo)
            head = self.git("rev-parse", "HEAD", cwd=repo)
            out = repo / "classification.json"
            original = os.getcwd()
            try:
                os.chdir(repo)
                result = self.run_verdict("classify", "--base", base, "--head", "HEAD",
                                          "--event", "pull_request", "--sha", head, "--out", str(out))
            finally:
                os.chdir(original)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout.strip(), "full")
            artifact = json.loads(out.read_text())
            self.assertEqual(artifact["mode"], "full")
            self.assertEqual(artifact["files"], ["README.md", "scene-lab/src/x.ts"])
            self.assertEqual(artifact["sha"], head)
            self.assertEqual(artifact["base"], base)
            self.assertEqual(artifact["event"], "pull_request")
            self.assertIn("not a documentation file", artifact["excluded"]["scene-lab/src/x.ts"])

    def test_sparse_classification_includes_both_paths_of_a_move(self):
        with tempfile.TemporaryDirectory() as location:
            repo = Path(location)
            self.git("init", "--quiet", cwd=repo)
            self.git("config", "user.name", "Factory Test", cwd=repo)
            self.git("config", "user.email", "factory@example.test", cwd=repo)
            (repo / "src").mkdir()
            (repo / "src/example.js").write_text("export const answer = 42;\n")
            self.git("add", ".", cwd=repo)
            self.git("commit", "--quiet", "-m", "base", cwd=repo)
            (repo / "docs").mkdir()
            self.git("mv", "src/example.js", "docs/example.md", cwd=repo)
            self.git("commit", "--quiet", "-m", "move", cwd=repo)
            self.git("sparse-checkout", "set", "scripts/verdict", cwd=repo)
            self.assertFalse((repo / "docs/example.md").exists())
            result = subprocess.run(
                [sys.executable, str(ROOT / "scripts/verdict/verdict.py"), "classify",
                 "--base", "HEAD^1", "--head", "HEAD", "--out", "classification.json"],
                cwd=repo, capture_output=True, text=True,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            artifact = json.loads((repo / "classification.json").read_text())
            self.assertEqual(artifact["mode"], "full")
            self.assertEqual(artifact["files"], ["docs/example.md", "src/example.js"])

    def test_the_merge_group_two_pr_fixture_passes_the_rehearsal_command(self):
        classification = json.loads(
            (FIXTURES / "merge-group-two-pr/evidence/classification/classification.json").read_text())
        result = self.run_verdict(
            "evaluate", "--mode", "merge_group", "--sha", classification["sha"],
            "--tree", classification["tree"], "--base", classification["base"],
            "--require-lfs", "true", "--no-lfs-verify",
            "--shard-count", "7",
            "--evidence-dir", str(FIXTURES / "merge-group-two-pr/evidence"),
            "--check-runs", str(FIXTURES / "merge-group-two-pr/check-runs.json"),
            "--summary", "-",
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        verdict = json.loads(result.stdout[result.stdout.index("{"):])
        self.assertEqual(verdict["verdict"], "pass", verdict["reasons"])
        self.assertEqual(verdict["mode"], "merge_group")
        self.assertEqual(verdict["requiredChecks"], engine.shard_job_names(7) + [engine.RELEASE_JOB_NAME, engine.LFS_JOB_NAME])

    def test_a_missing_shard_fails_the_rehearsal_command(self):
        with tempfile.TemporaryDirectory() as location:
            source = FIXTURES / "merge-group-two-pr/evidence"
            target = Path(location) / "evidence"
            shutil.copytree(source, target)
            shutil.rmtree(target / "shards" / "browser-shard-report-2")
            classification = json.loads((source / "classification/classification.json").read_text())
            result = self.run_verdict(
                "evaluate", "--mode", "merge_group", "--sha", classification["sha"],
                "--tree", classification["tree"], "--base", classification["base"],
                "--require-lfs", "true", "--no-lfs-verify",
                "--evidence-dir", str(target),
                "--check-runs", str(FIXTURES / "merge-group-two-pr/check-runs.json"),
                "--summary", "-",
            )
            self.assertEqual(result.returncode, 1)
            self.assertIn("missing: shard 2 evidence report", result.stdout)

    def test_pending_names_reports_uncompleted_mandatory_runs(self):
        with tempfile.TemporaryDirectory() as location:
            evidence = Path(location) / "evidence"
            build_evidence(evidence, SHA, versus_shard=None)
            write_classification(evidence, classification_artifact("full", ["README.md"]))
            runs = [check_run(name) for name in FULL_CHECKS]
            (Path(location) / "check-runs.json").write_text(json.dumps(payload(*runs)))
            result = self.run_verdict("pending-names", "--mode", "pull_request",
                                      "--evidence-dir", str(evidence),
                                      "--check-runs", str(Path(location) / "check-runs.json"),
                                      "--require-lfs", "true")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout.strip(), engine.LFS_JOB_NAME)

    def test_required_names_fall_back_to_the_full_set_without_classification(self):
        result = self.run_verdict("required-names", "--mode", "pull_request",
                                  "--evidence-dir", str(FIXTURES / "nowhere"), "--require-lfs", "true")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip().splitlines(), FULL_CHECKS + [engine.LFS_JOB_NAME])


if __name__ == "__main__":
    unittest.main()

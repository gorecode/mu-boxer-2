import contextlib
import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts/factory"))
import lfs_gate as gate


OLD = "a" * 64
NEW = "b" * 64
ISSUE_BRANCH = "feature/agent-issue-38"


def pointer(oid, size):
    return f"version https://git-lfs.github.com/spec/v1\noid sha256:{oid}\nsize {size}\n"


class ChangedPointersTest(unittest.TestCase):
    def test_scans_added_and_replaced_pointers_without_reading_worktree(self):
        with tempfile.TemporaryDirectory() as location:
            repo = Path(location)

            def git(*args):
                return subprocess.check_output(["git", *args], cwd=repo, stderr=subprocess.PIPE, text=True)

            git("init", "--quiet")
            git("config", "user.name", "Factory Test")
            git("config", "user.email", "factory@example.test")
            (repo / "unchanged").write_text(pointer(OLD, 5))
            (repo / "replaced").write_text(pointer(OLD, 5))
            (repo / "deleted").write_text(pointer(OLD, 5))
            git("add", ".")
            git("commit", "--quiet", "-m", "base")
            base = git("rev-parse", "HEAD").strip()
            (repo / "replaced").write_text(pointer(NEW, 8))
            (repo / "one space").write_text(pointer(NEW, 8))
            (repo / "another").write_text(pointer("c" * 64, 42))
            (repo / "source.py").write_text("print(42)\n")
            (repo / "deleted").unlink()
            git("add", "-A")
            git("commit", "--quiet", "-m", "update")
            head = git("rev-parse", "HEAD").strip()
            (repo / "replaced").write_text(pointer("d" * 64, 100))
            original_dir = Path.cwd()
            try:
                os.chdir(repo)
                result = gate.changed_pointers(base, head)
            finally:
                os.chdir(original_dir)
            self.assertEqual({(item.oid, item.size) for item in result}, {(NEW, 8), ("c" * 64, 42)})
            shared = next(item for item in result if item.oid == NEW)
            self.assertEqual(set(shared.path.split(", ")), {"replaced", "one space"})

    def test_rejects_malformed_pointer(self):
        with self.assertRaisesRegex(gate.GateError, "Invalid Git LFS pointer"):
            gate.pointer_from_blob(gate.POINTER_VERSION + b"\nsize 10\n", "bad.webp")

    def test_scans_promised_blobs_outside_sparse_checkout_and_fails_if_unavailable(self):
        with tempfile.TemporaryDirectory() as location:
            source = Path(location) / "source"
            checkout = Path(location) / "checkout"
            source.mkdir()

            def git(repo, *args):
                return subprocess.check_output(
                    ["git", *args], cwd=repo, stderr=subprocess.PIPE, text=True,
                ).strip()

            git(source, "init", "--quiet")
            git(source, "config", "user.name", "Factory Test")
            git(source, "config", "user.email", "factory@example.test")
            git(source, "config", "uploadpack.allowFilter", "true")
            (source / "scripts").mkdir()
            (source / "scripts" / "gate.py").write_text("pass\n")
            git(source, "add", ".")
            git(source, "commit", "--quiet", "-m", "base")
            (source / "assets").mkdir()
            asset = "assets/image.webp"
            (source / asset).write_text(pointer(NEW, 8))
            git(source, "add", asset)
            git(source, "commit", "--quiet", "-m", "candidate")
            oid = git(source, "rev-parse", f"HEAD:{asset}")
            git(source, "clone", "--quiet", "--depth=2", "--filter=blob:none", "--no-checkout",
                source.as_uri(), str(checkout))
            git(checkout, "sparse-checkout", "set", "scripts")
            git(checkout, "checkout", "--quiet", "HEAD")
            self.assertFalse((checkout / asset).exists())
            self.assertIn(f"?{oid}", git(checkout, "rev-list", "--objects", "--missing=print", "HEAD").splitlines())

            original_dir = Path.cwd()
            try:
                os.chdir(checkout)
                git(checkout, "remote", "set-url", "origin", (Path(location) / "unavailable").as_uri())
                with self.assertRaisesRegex(gate.GateError, "Git failed \\(cat-file"):
                    gate.changed_pointers("HEAD^1", "HEAD")
                git(checkout, "remote", "set-url", "origin", source.as_uri())
                self.assertEqual(gate.changed_pointers("HEAD^1", "HEAD"), [gate.Pointer(NEW, 8, asset)])
                self.assertFalse((checkout / asset).exists())
            finally:
                os.chdir(original_dir)


class AvailabilityTest(unittest.TestCase):
    def setUp(self):
        self.item = gate.Pointer(NEW, 8, "worker.webp")

    def test_http_success_without_an_upload_action_fails_preflight(self):
        with patch.object(gate, "credentials", return_value="example"), patch.object(gate, "batch") as batch:
            batch.side_effect = lambda operation, items, _: [{"oid": items[0].oid, "size": items[0].size}]
            with self.assertRaisesRegex(gate.GateError, "upload unavailable"):
                gate.preflight()
            self.assertEqual(batch.call_args.args[0], "upload")

    def test_an_authorized_probe_requests_only_an_upload_action(self):
        with patch.object(gate, "credentials", return_value="example"), patch.object(gate, "batch") as batch:
            batch.side_effect = lambda operation, items, _: [
                {"oid": items[0].oid, "size": items[0].size, "actions": {operation: {"href": "example"}}}
            ]
            with contextlib.redirect_stdout(io.StringIO()):
                gate.preflight()
            batch.assert_called_once()

    def test_missing_object_reports_exact_asset_even_when_batch_http_succeeds(self):
        response = [{"oid": NEW, "size": 8, "error": {"code": 404, "message": "object not found"}}]
        with patch.object(gate, "batch", return_value=response):
            with self.assertRaisesRegex(gate.GateError, "download unavailable.*worker.webp"):
                gate.check_actions("download", [self.item], "example")

    def test_401_does_not_expose_the_response_or_credentials(self):
        with patch.object(gate.http.client, "HTTPSConnection") as connector:
            response = connector.return_value.getresponse.return_value
            response.status = 401
            with self.assertRaisesRegex(gate.GateError, "^Git LFS upload batch returned HTTP 401$"):
                gate.batch("upload", [self.item], "example")
            response.read.assert_not_called()
            connector.return_value.close.assert_called_once()

    def test_docs_only_diff_needs_no_lfs_credentials(self):
        with patch.object(gate, "commit", side_effect=lambda ref: ref), \
                patch.object(gate, "changed_pointers", return_value=[]), \
                patch.object(gate, "credentials") as credentials, contextlib.redirect_stdout(io.StringIO()):
            gate.verify("base", "head", ci=True)
            credentials.assert_not_called()


class PublishTest(unittest.TestCase):
    def test_upload_and_verify_before_updating_the_github_ref(self):
        self.assertEqual(self.publish_events(), ["lfs", "download", "push"])

    def test_failed_download_check_never_updates_the_github_ref(self):
        self.assertEqual(self.publish_events(fail=True), ["lfs", "download"])

    def publish_events(self, fail=False):
        events = []

        def verify(operation, _, __):
            events.append(operation)
            if fail:
                raise gate.GateError("download unavailable")

        with patch.object(gate, "commit", side_effect=lambda ref: ref), \
                patch.object(gate, "changed_pointers", return_value=[gate.Pointer(NEW, 8, "a.webp")]), \
                patch.object(gate, "credentials", return_value="example"), \
                patch.object(gate, "check_actions", side_effect=verify), \
                patch.object(gate, "git", side_effect=lambda *args, **kwargs: events.append(args[0])), \
                contextlib.redirect_stdout(io.StringIO()):
            if fail:
                with self.assertRaisesRegex(gate.GateError, "download unavailable"):
                    gate.publish("base", ISSUE_BRANCH)
            else:
                gate.publish("base", ISSUE_BRANCH)
        return events


class MergeGroupRangeTest(unittest.TestCase):
    """A merge group verifies pointers across the complete group, not per PR."""

    def test_group_range_catches_an_asset_introduced_by_the_earlier_pr(self):
        with tempfile.TemporaryDirectory() as location:
            repo = Path(location)

            def git(*args):
                return subprocess.check_output(["git", *args], cwd=repo, stderr=subprocess.PIPE, text=True)

            git("init", "--quiet")
            git("config", "user.name", "Factory Test")
            git("config", "user.email", "factory@example.test")
            (repo / "rounds.ts").write_text("export const rounds = 3;\n")
            git("add", ".")
            git("commit", "--quiet", "-m", "verified target base")
            base = git("rev-parse", "HEAD").strip()
            # PR 1 of the group: introduces a new pointer asset.
            (repo / "worker-dirt.webp").write_text(pointer(NEW, 8))
            git("add", ".")
            git("commit", "--quiet", "-m", "PR 1 adds the asset")
            # PR 2 of the group: code only, stacked on PR 1; it never touches the asset.
            (repo / "rounds.ts").write_text("export const rounds = 5;\n")
            git("add", ".")
            git("commit", "--quiet", "-m", "PR 2 changes code")
            head = git("rev-parse", "HEAD").strip()
            original_dir = Path.cwd()
            try:
                os.chdir(repo)
                result = gate.changed_pointers(base, head)
            finally:
                os.chdir(original_dir)
            self.assertEqual([(item.oid, item.size) for item in result], [(NEW, 8)])
            self.assertEqual(result[0].path, "worker-dirt.webp")


if __name__ == "__main__":
    unittest.main()

import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


GATE = Path(__file__).resolve().parents[2] / 'scripts/factory/artifact_gate.py'


class ArtifactGateTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.repo = Path(scratch.name)
        self.env = {**os.environ, 'GIT_CONFIG_GLOBAL': os.devnull, 'GIT_CONFIG_NOSYSTEM': '1',
                    'GIT_AUTHOR_NAME': 'Test', 'GIT_AUTHOR_EMAIL': 'test@example.invalid',
                    'GIT_COMMITTER_NAME': 'Test', 'GIT_COMMITTER_EMAIL': 'test@example.invalid'}
        self.git('init', '-q')
        self.write('.gitignore', 'docs/verification/*\n!docs/verification/README.md\n')
        self.write('docs/verification/old.png', 'old capture')
        self.write('assets/approved.webp', 'approved art')
        self.base = self.commit()

    def git(self, *args):
        return subprocess.check_output(['git', *args], cwd=self.repo, env=self.env, text=True).strip()

    def write(self, name, content):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)

    def commit(self):
        self.git('add', '-f', '--all')
        self.git('commit', '-qm', 'test: prepare candidate')
        return self.git('rev-parse', 'HEAD')

    def check_candidate(self, expected):
        self.commit()
        result = subprocess.run([sys.executable, str(GATE), '--base', self.base],
                                cwd=self.repo, env=self.env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 1 if expected else 0, result.stderr)
        for path in expected:
            self.assertIn(repr(path), result.stderr)

    def test_force_added_and_updated_evidence_are_rejected(self):
        self.write('docs/verification/forced capture.png', 'new capture')
        self.write('docs/verification/old.png', 'changed capture')
        self.check_candidate(['docs/verification/forced capture.png', 'docs/verification/old.png'])

    def test_archive_index_source_assets_fixtures_and_cleanup_are_allowed(self):
        (self.repo / 'docs/verification/old.png').unlink()
        self.write('docs/verification/README.md', 'archive link')
        self.write('assets/approved.webp', 'changed approved art')
        self.write('scene-lab/tests/fixtures/reference.png', 'test input')
        self.write('handoff/fighters/example/source.png', 'approved fighter art')
        self.check_candidate([])

    def test_move_into_generated_directory_and_tracked_dependencies_are_rejected(self):
        self.git('mv', 'assets/approved.webp', 'docs/verification/renamed.webp')
        (self.repo / 'scene-lab').mkdir()
        (self.repo / 'scene-lab/node_modules').symlink_to('somewhere-else')
        self.write('scene-lab/test-results/trace.zip', 'trace')
        self.check_candidate(['docs/verification/renamed.webp', 'scene-lab/node_modules', 'scene-lab/test-results/trace.zip'])

    def test_archive_index_cannot_be_a_symlink(self):
        (self.repo / 'docs/verification/README.md').symlink_to('old.png')
        self.check_candidate(['docs/verification/README.md'])

    def test_archive_directory_cannot_be_replaced_with_a_symlink(self):
        archive = self.repo / 'docs/verification'
        (archive / 'old.png').unlink()
        archive.rmdir()
        archive.symlink_to('../scene-lab/test-results', target_is_directory=True)
        self.check_candidate(['docs/verification'])

    def test_invalid_base_fails_closed(self):
        result = subprocess.run([sys.executable, str(GATE), '--base', 'missing-revision'],
                                cwd=self.repo, env=self.env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 2, result.stderr)


if __name__ == '__main__':
    unittest.main()

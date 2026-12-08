import fcntl
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/factory'))
import swarm_audit as audit

BASE, HEAD = 'a' * 40, 'b' * 40


class AuditTest(unittest.TestCase):
    def setUp(self):
        storage = tempfile.TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        self.state = Path(storage.name)
        audit.run(self.state, initialize=BASE)
        self.report = {'revision': HEAD, 'complete': True, 'browser': 'Verified in Chrome',
                       'technical': 'Verified with tests',
                       'findings': [dict(key='one', title='Bug', observation='Reproduced',
                                         fix='Correct it', acceptance='Regression test')]}
        self.published = patch.object(audit, 'published_base', return_value=HEAD).start()
        self.collect = patch.object(audit, 'collect_range', return_value=[{'sha': HEAD}]).start()
        self.review = patch.object(audit, 'review', side_effect=self.write_report).start()
        self.deliver = patch.object(audit, 'deliver', return_value=['issue']).start()
        self.addCleanup(patch.stopall)

    def write_report(self, batch, directory, lock):
        (directory / 'candidate.json').write_text(json.dumps(self.report))

    def test_completed_range_is_never_reviewed_twice(self):
        audit.run(self.state)
        audit.run(self.state)
        self.review.assert_called_once()
        self.deliver.assert_called_once()
        self.assertTrue((self.state / 'runs' / HEAD / 'complete.json').exists())

    def test_competing_session_does_not_start_review(self):
        with (self.state / 'audit.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            audit.run(self.state)
        self.review.assert_not_called()
        self.published.assert_not_called()

    def test_retries_delivery_without_reviewing_after_failure(self):
        self.deliver.side_effect = [RuntimeError('interrupted'), ['issue']]
        with self.assertRaises(RuntimeError):
            audit.run(self.state)
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], BASE)
        audit.run(self.state)
        self.review.assert_called_once()
        self.assertEqual(self.deliver.call_count, 2)

    def test_incomplete_review_does_not_advance(self):
        self.report['complete'] = False
        with self.assertRaises(ValueError):
            audit.run(self.state)
        self.deliver.assert_not_called()
        self.report['complete'] = True
        audit.run(self.state)
        self.assertEqual(self.review.call_count, 2)

    def test_published_issue_marker_prevents_duplicate_after_interruption(self):
        issue = {'user': {'login': audit.OWNER}, 'body': f'<!-- swarm-audit:{HEAD}:one -->',
                 'html_url': f'https://github.com/{audit.REPO}/issues/1'}
        with patch.object(audit, 'command', return_value=audit.OWNER) as cli, \
             patch.object(audit, 'gh_json', return_value=[[issue]]):
            batch = {'head': HEAD, 'started': '2026-12-08T00:00:00+00:00'}
            self.assertEqual(REAL_DELIVER(self.report, batch, self.state), [issue['html_url']])
            cli.assert_called_once_with(['gh', 'api', 'user', '--jq', '.login'])


REAL_DELIVER = audit.deliver

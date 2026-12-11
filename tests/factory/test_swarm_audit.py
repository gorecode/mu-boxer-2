import fcntl
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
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
        self.receipts = patch.object(audit, 'receipts', return_value=set()).start()
        self.swarm_pr = patch.object(audit, 'swarm_pr', return_value=None).start()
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

    def test_review_requests_english_task_titles_and_bodies(self):
        batch = {'base': BASE, 'head': HEAD, 'review_commits': []}
        with patch.object(audit.subprocess, 'Popen') as start:
            process = start.return_value
            process.returncode = 0
            REAL_REVIEW(batch, self.state, 3)
            self.assertEqual(start.call_args.kwargs['env']['GIT_LFS_SKIP_SMUDGE'], '1')
            prompt = ' '.join(process.communicate.call_args.args[0].split())
            self.assertIn('Use English for all report text and follow-up tasks, including titles and bodies', prompt)

    def test_new_issue_uses_english_headings_and_keeps_delivery_marker(self):
        url = f'https://github.com/{audit.REPO}/issues/1'
        batch = {'head': HEAD, 'started': '2026-12-08T00:00:00+00:00'}
        with patch.object(audit, 'command', side_effect=[audit.OWNER, url]) as cli, \
             patch.object(audit, 'gh_json', return_value=[[]]):
            self.assertEqual(REAL_DELIVER(self.report, batch, self.state), [url])
        args = cli.call_args.args[0]
        self.assertEqual(args[args.index('--title') + 1], 'Bug')
        body = Path(args[args.index('--body-file') + 1]).read_text()
        self.assertEqual([line for line in body.splitlines() if line.startswith('## ')],
                         ['## Observed behavior', '## Fix', '## Acceptance'])
        self.assertIn(f'<!-- swarm-audit:{HEAD}:one -->', body)


REAL_DELIVER = audit.deliver
REAL_REVIEW = audit.review


class SwarmAuditTest(unittest.TestCase):
    def setUp(self):
        storage = tempfile.TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        self.state = Path(storage.name)
        self.batch = {'pr': 99, 'issue': 98, 'head': HEAD, 'main': HEAD}
        self.report = {'revision': HEAD, 'complete': True, 'technical': 'Verified transitions',
                       'browser': 'Completed the player route', 'findings': []}

    def test_selects_merged_swarm_work_from_main_and_respects_both_audit_records(self):
        legacy, reviewed, direct = 'c' * 40, 'd' * 40, 'e' * 40
        old_run = self.state / 'runs' / legacy
        old_run.mkdir(parents=True)
        audit.write_json(old_run / 'complete.json', {'range': {'commits': [{'sha': legacy}]}})
        ancestry = '\n'.join([HEAD, direct, reviewed, legacy, audit.LEGACY_BASELINE, BASE])
        associations = {HEAD: self.batch, reviewed: {'pr': 97, 'head': reviewed}, direct: None}
        with patch.object(audit, 'gh_json', return_value={'commit': {'sha': HEAD}}), \
             patch.object(audit, 'command', side_effect=['', ancestry]), \
             patch.object(audit, 'receipts', return_value={(97, reviewed), (96, HEAD)}), \
             patch.object(audit, 'swarm_pr', side_effect=associations.__getitem__) as lookup:
            self.assertEqual(audit.swarm_candidates(self.state), [self.batch])
            self.assertEqual([call.args[0] for call in lookup.call_args_list], [reviewed, direct, HEAD])

    def test_ignores_non_swarm_and_nonmatching_associated_prs(self):
        good = {'number': 99, 'merged_at': '2026-12-10', 'merge_commit_sha': HEAD,
                'base': {'ref': 'main'}, 'head': {'ref': 'feature/agent-issue-98',
                                                'repo': {'full_name': audit.REPO}}}
        others = [dict(good, merged_at=None), dict(good, merge_commit_sha=BASE),
                  dict(good, base={'ref': 'other'}),
                  dict(good, head=dict(good['head'], ref='feature/manual')),
                  dict(good, head=dict(good['head'], repo={'full_name': 'someone/fork'}))]
        with patch.object(audit, 'gh_json', side_effect=[[others], [others, [good]]]):
            self.assertIsNone(audit.swarm_pr(HEAD))
            self.assertEqual(audit.swarm_pr(HEAD), {'pr': 99, 'issue': 98, 'head': HEAD})

    def test_only_accepts_owner_receipts_on_the_pr_number_in_the_marker(self):
        comment = {'user': {'login': audit.OWNER}, 'issue_url': f'https://api.github.com/repos/{audit.REPO}/issues/99',
                   'body': f'<!-- swarm-audit-pr:v1:99:{HEAD} -->\n## Swarm audit complete\n'}
        others = [dict(comment, user={'login': 'other'}),
                  dict(comment, issue_url=comment['issue_url'].replace('/99', '/100')),
                  dict(comment, body='quoted\n' + comment['body'])]
        with patch.object(audit, 'gh_json', return_value=[others, [comment]]):
            self.assertEqual(audit.receipts(), {(99, HEAD)})

    def test_delivery_recovers_from_failed_receipt_without_reviewing_again(self):
        self.report['findings'] = [dict(key='one', title='Bug', observation='Reproduced',
                                        fix='Correct it', acceptance='Regression test')]

        def write_report(batch, directory, lock):
            audit.write_json(directory / 'candidate.json', self.report)

        with patch.object(audit, 'swarm_candidates', return_value=[dict(self.batch)]), \
             patch.object(audit, 'command', return_value=audit.OWNER), \
             patch.object(audit, 'review', side_effect=write_report) as review, \
             patch.object(audit, 'deliver', return_value=['issue']) as deliver, \
             patch.object(audit, 'publish_receipt', side_effect=[RuntimeError('interrupted'), 'receipt']) as publish:
            with self.assertRaises(RuntimeError):
                audit.run(self.state, swarm=True)
            audit.run(self.state, swarm=True)
            review.assert_called_once()
            self.assertEqual(deliver.call_count, 2)
            self.assertEqual(publish.call_args.args[2], ['issue'])

    def test_incomplete_review_writes_no_github_result_and_other_prs_can_finish(self):
        other = dict(self.batch, pr=100, head=BASE)
        report = dict(self.report, revision=BASE)
        with patch.object(audit, 'swarm_candidates', return_value=[dict(self.batch), other]), \
             patch.object(audit, 'command', return_value=audit.OWNER), \
             patch.object(audit, 'save_report', side_effect=[ValueError('No browser'), report]), \
             patch.object(audit, 'deliver') as deliver, \
             patch.object(audit, 'publish_receipt', return_value='receipt') as publish:
            with self.assertRaisesRegex(RuntimeError, r'PRs: 99$'):
                audit.run(self.state, swarm=True)
            deliver.assert_not_called()
            self.assertEqual(publish.call_args.args[0]['pr'], 100)

    def test_periodic_mode_advances_without_rechecking_pr_with_receipt(self):
        audit.run(self.state, initialize=BASE)
        pr = self.batch
        with patch.object(audit, 'published_base', return_value=HEAD), \
             patch.object(audit, 'collect_range', return_value=[{'sha': HEAD}]), \
             patch.object(audit, 'swarm_pr', return_value=pr), \
             patch.object(audit, 'receipts', return_value={(99, HEAD)}), \
             patch.object(audit, 'save_report') as review, \
             patch.object(audit, 'publish_receipt') as publish:
            audit.run(self.state)
        review.assert_not_called()
        publish.assert_not_called()
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], HEAD)

    def test_periodic_mode_records_pr_receipt_after_review(self):
        audit.run(self.state, initialize=BASE)
        with patch.object(audit, 'published_base', return_value=HEAD), \
             patch.object(audit, 'collect_range', return_value=[{'sha': HEAD}]), \
             patch.object(audit, 'swarm_pr', return_value=self.batch), \
             patch.object(audit, 'receipts', return_value=set()), \
             patch.object(audit, 'save_report', return_value=self.report), \
             patch.object(audit, 'publish_receipt', return_value='receipt') as publish:
            audit.run(self.state)
        self.assertEqual(publish.call_args.args[0], dict(self.batch, published=HEAD))

    def test_periodic_mode_delivers_saved_manual_report_without_another_review(self):
        audit.run(self.state, initialize=BASE)
        directory = audit.pr_directory(self.state, self.batch)
        directory.mkdir(parents=True)
        audit.write_json(directory / 'batch.json', self.batch)
        audit.write_json(directory / 'result.json', self.report)
        with patch.object(audit, 'published_base', return_value=HEAD), \
             patch.object(audit, 'collect_range', return_value=[{'sha': HEAD}]), \
             patch.object(audit, 'swarm_pr', return_value=self.batch), \
             patch.object(audit, 'receipts', return_value=set()), \
             patch.object(audit, 'review') as review, \
             patch.object(audit, 'publish_receipt', return_value='receipt') as publish:
            audit.run(self.state)
        review.assert_not_called()
        publish.assert_called_once_with(self.batch, self.report, [], directory)

    def block_publication_batch(self):
        audit.run(self.state, initialize=BASE)
        with patch.object(audit, 'published_base', return_value=HEAD), \
             patch.object(audit, 'collect_range', return_value=[{'sha': HEAD}]), \
             patch.object(audit, 'swarm_pr', return_value=dict(self.batch)), \
             patch.object(audit, 'receipts', return_value=set()), \
             patch.object(audit, 'save_report', side_effect=RuntimeError('missing artifact')):
            with self.assertRaises(RuntimeError):
                audit.run(self.state)
        self.assertTrue((self.state / 'pending.json').exists())
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], BASE)

    def test_blocked_publication_batch_does_not_stop_manual_pr_audits(self):
        self.block_publication_batch()
        manual = dict(self.batch, pr=100, issue=101, head=BASE)
        with patch.object(audit, 'command', return_value=audit.OWNER), \
             patch.object(audit, 'receipts', return_value=set()), \
             patch.object(audit, 'swarm_candidates', return_value=[dict(self.batch), manual]), \
             patch.object(audit, 'save_report', side_effect=[RuntimeError('missing artifact'), self.report]), \
             patch.object(audit, 'publish_receipt', return_value='receipt') as publish:
            with self.assertRaisesRegex(RuntimeError, 'publication'):
                audit.run(self.state, swarm=True)
        self.assertTrue((self.state / 'pending.json').exists())
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], BASE)
        self.assertEqual([call.args[0]['pr'] for call in publish.call_args_list], [100])

    def test_recovered_publication_batch_delivers_once_without_duplicate_receipts(self):
        self.block_publication_batch()
        manual = dict(self.batch, pr=100, issue=101, head=BASE)
        with patch.object(audit, 'command', return_value=audit.OWNER), \
             patch.object(audit, 'receipts', return_value=set()), \
             patch.object(audit, 'swarm_candidates', return_value=[dict(self.batch), manual]), \
             patch.object(audit, 'save_report', side_effect=[RuntimeError('missing artifact'), self.report]), \
             patch.object(audit, 'publish_receipt', return_value='receipt'):
            with self.assertRaises(RuntimeError):
                audit.run(self.state, swarm=True)
        finding = dict(key='one', title='Bug', observation='Reproduced',
                       fix='Correct it', acceptance='Regression test')
        report = dict(self.report, findings=[finding])
        with patch.object(audit, 'command', return_value=audit.OWNER), \
             patch.object(audit, 'receipts', return_value={(100, BASE)}), \
             patch.object(audit, 'swarm_candidates', return_value=[]), \
             patch.object(audit, 'save_report', return_value=report) as review, \
             patch.object(audit, 'deliver', return_value=['issue']) as deliver, \
             patch.object(audit, 'publish_receipt', return_value='receipt') as publish:
            audit.run(self.state, swarm=True)
        review.assert_called_once()
        deliver.assert_called_once()
        self.assertFalse((self.state / 'pending.json').exists())
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], HEAD)
        self.assertEqual(publish.call_args.args[0], dict(self.batch, published=HEAD))
        self.assertEqual(publish.call_args.args[2], ['issue'])

    def test_status_reports_prs_held_by_the_pending_publication_batch(self):
        self.block_publication_batch()
        manual = dict(self.batch, pr=100, issue=101, head=BASE)
        stream = io.StringIO()
        with patch.object(audit, 'swarm_candidates', return_value=[dict(self.batch), manual]), \
             redirect_stdout(stream):
            audit.run(self.state, status=True, swarm=True)
        text = stream.getvalue()
        self.assertIn(f'PR #99 at {HEAD} waits for the pending publication batch', text)
        self.assertIn(f'Pending PR #100 at {BASE}', text)

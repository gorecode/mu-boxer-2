import fcntl
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/factory'))
import swarm_audit as audit

BASE, HEAD, SECOND, DIRECT = 'a' * 40, 'b' * 40, 'c' * 40, 'd' * 40
PR_A = {'pr': 99, 'issue': 98, 'head': HEAD}
PR_B = {'pr': 100, 'issue': 97, 'head': SECOND}
FINDING = dict(key='one', title='Bug', observation='Reproduced', fix='Correct it',
               acceptance='Regression test')
SYSTEMIC = dict(key='systemic', queue='swarm-lead', title='Audit safeguard gap',
                observation='The audit assigns work without operator direction.',
                fix='Retain systemic findings for the operator.',
                acceptance='Replay a saved audit report.')
FIXTURES = Path(__file__).resolve().parent / 'fixtures'


def load_fixture(name):
    return json.loads((FIXTURES / name).read_text())


def pr_entry(head, pr, *, complete=True, browser='Played the route in Chrome',
             technical='Targeted tests pass', findings=None, blocked=None):
    entry = {'kind': 'pr', 'pr': pr, 'revision': head, 'complete': complete,
             'browser': browser, 'technical': technical, 'findings': findings or []}
    if blocked is not None:
        entry['blocked'] = blocked
    return entry


def direct_entry(head, *, complete=True, browser='Played the nearest route in Chrome',
                 technical='Targeted tests pass', findings=None, blocked=None):
    entry = {'kind': 'direct', 'revision': head, 'complete': complete,
             'browser': browser, 'technical': technical, 'findings': findings or []}
    if blocked is not None:
        entry['blocked'] = blocked
    return entry


class RangeTest(unittest.TestCase):
    def setUp(self):
        storage = tempfile.TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        self.state = Path(storage.name)
        audit.run(self.state, initialize=BASE)
        self.recorded = set()
        self.reviewed = []
        self.entries = []
        self.published = DIRECT
        self.commits = [{'sha': HEAD, 'message': 'feat: a'},
                        {'sha': SECOND, 'message': 'feat: b'},
                        {'sha': DIRECT, 'message': 'docs: direct'}]
        self.associations = {HEAD: dict(PR_A), SECOND: dict(PR_B), DIRECT: None}
        self.published_base = patch.object(
            audit, 'published_base', side_effect=lambda: self.published).start()
        self.collect = patch.object(
            audit, 'collect_range', side_effect=lambda base, head: self.commits).start()
        self.lookup = patch.object(
            audit, 'published_pr', side_effect=lambda sha: self.associations.get(sha)).start()
        patch.object(audit, 'receipts', side_effect=lambda: self.recorded).start()
        self.review = patch.object(audit, 'review_range', side_effect=self.review_entries).start()
        self.deliver_control = patch.object(audit, 'deliver', return_value=[])
        self.deliver = self.deliver_control.start()

        def record_receipt(batch, report, issues, directory):
            self.recorded.add((batch['pr'], batch['head']))
            return 'receipt'

        self.publish = patch.object(
            audit, 'publish_receipt', side_effect=record_receipt).start()
        self.addCleanup(patch.stopall)

    def review_entries(self, batch, items, directory, lock):
        self.reviewed.append(items)
        return {'entries': [dict(entry) for entry in self.entries]}

    def use_range(self, commits, associations):
        self.commits = commits
        self.associations = associations
        self.published = commits[-1]['sha']
        self.entries = []

    def item(self, kind, number=None):
        return next(item for item in audit.batch_items(json.loads(
            (self.state / 'pending.json').read_text()))
            if item['kind'] == kind and (number is None or item['pr'] == number))


class PublishedAuditTest(RangeTest):
    def test_mixed_range_keeps_each_pr_receipt_and_direct_completion_separate(self):
        fixture = load_fixture('audit_range/mixed-range.json')
        self.use_range(fixture['commits'], fixture['pull_requests'])
        self.entries = fixture['entries']
        audit.run(self.state)
        self.assertEqual([call.args[0]['pr'] for call in self.publish.call_args_list], [99, 100])
        self.assertEqual([call.args[0]['head'] for call in self.publish.call_args_list],
                         [HEAD, SECOND])
        self.assertEqual([call.args[0]['issue'] for call in self.publish.call_args_list],
                         [98, None])
        self.assertEqual([call.args[1]['browser'] for call in self.publish.call_args_list],
                         [fixture['entries'][0]['browser'], fixture['entries'][1]['browser']])
        self.assertEqual([call.args[3].name for call in self.publish.call_args_list],
                         [f'99-{HEAD}', f'100-{SECOND}'])
        for number, head in ((99, HEAD), (100, SECOND)):
            directory = self.state / 'prs' / f'{number}-{head}'
            self.assertTrue((directory / 'result.json').exists())
            self.assertFalse((directory / 'complete.json').exists())
        direct = self.state / 'direct' / DIRECT
        self.assertTrue((direct / 'result.json').exists())
        self.assertTrue((direct / 'complete.json').exists())
        record = json.loads((self.state / 'runs' / DIRECT / 'complete.json').read_text())
        self.assertEqual(record['items'], [f'PR #99 at {HEAD}', f'PR #100 at {SECOND}',
                                           f'direct {DIRECT}'])
        self.assertFalse((self.state / 'pending.json').exists())
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], DIRECT)

    def test_blocked_unlinked_pr_gets_no_receipt_and_keeps_siblings_independent(self):
        self.associations = {HEAD: dict(PR_A), SECOND: {**PR_B, 'issue': None}, DIRECT: None}
        self.entries = [pr_entry(HEAD, 99),
                        pr_entry(SECOND, 100, complete=False, browser='',
                                 blocked='No player run'),
                        direct_entry(DIRECT)]
        with self.assertRaisesRegex(RuntimeError, r'PR #100'):
            audit.run(self.state)
        self.assertEqual([call.args[0]['pr'] for call in self.publish.call_args_list], [99])
        directory = self.state / 'prs' / f'100-{SECOND}'
        self.assertFalse((directory / 'result.json').exists())
        error = json.loads((directory / 'last-incomplete.json').read_text())
        self.assertEqual(error['blocked'], 'No player run')
        self.assertFalse(error['complete'])
        self.assertTrue((self.state / 'direct' / DIRECT / 'complete.json').exists())
        self.assertTrue((self.state / 'pending.json').exists())
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], BASE)

    def test_completes_each_item_independently_and_keeps_direct_evidence(self):
        self.entries = [pr_entry(HEAD, 99, findings=[FINDING]),
                        pr_entry(SECOND, 100, complete=False, browser='',
                                 blocked='Browser check could not run'),
                        direct_entry(DIRECT, findings=[])]
        with self.assertRaisesRegex(RuntimeError, r'PR #100'):
            audit.run(self.state)
        self.assertEqual([call.args[0]['pr'] for call in self.publish.call_args_list], [99])
        direct = self.state / 'direct' / DIRECT
        self.assertTrue((direct / 'result.json').exists())
        self.assertTrue((direct / 'complete.json').exists())
        self.assertTrue((self.state / 'pending.json').exists())
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], BASE)
        self.assertEqual(self.reviewed[0], [self.item('pr', 99), self.item('pr', 100),
                                            self.item('direct')])

        self.entries = [pr_entry(SECOND, 100, complete=False, browser='',
                                 blocked='Browser check could not run')]
        with self.assertRaisesRegex(RuntimeError, r'PR #100'):
            audit.run(self.state)
        self.assertEqual([item['pr'] for item in self.reviewed[1]], [100])
        self.assertEqual(len(self.publish.call_args_list), 1)

    def test_completed_range_is_never_reviewed_twice(self):
        self.entries = [pr_entry(HEAD, 99), pr_entry(SECOND, 100), direct_entry(DIRECT)]
        audit.run(self.state)
        audit.run(self.state)
        self.assertEqual(self.review.call_count, 1)
        self.assertEqual(self.publish.call_count, 2)
        self.assertTrue((self.state / 'runs' / DIRECT / 'complete.json').exists())
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], DIRECT)

    def test_competing_session_reports_busy_without_reviewing(self):
        with (self.state / 'audit.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.assertEqual(audit.run(self.state), 'busy')
        self.review.assert_not_called()
        self.published_base.assert_not_called()

    def test_retries_delivery_without_reviewing_after_failure(self):
        self.entries = [pr_entry(HEAD, 99, findings=[FINDING]),
                        pr_entry(SECOND, 100, findings=[FINDING]),
                        direct_entry(DIRECT, findings=[FINDING])]
        self.deliver.side_effect = [RuntimeError('interrupted'), [], [], []]
        with self.assertRaises(RuntimeError):
            audit.run(self.state)
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], BASE)
        audit.run(self.state)
        self.assertEqual(self.review.call_count, 1)
        self.assertEqual(self.deliver.call_count, 4)
        self.assertEqual(self.publish.call_count, 2)
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], DIRECT)

    def test_incomplete_report_does_not_advance_and_stays_eligible(self):
        self.use_range([{'sha': HEAD, 'message': 'feat: a'}], {HEAD: dict(PR_A)})
        self.entries = [pr_entry(HEAD, 99, complete=False, browser='', blocked='No browser run')]
        with self.assertRaises(RuntimeError):
            audit.run(self.state)
        self.deliver.assert_not_called()
        self.publish.assert_not_called()
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], BASE)
        self.entries = [pr_entry(HEAD, 99)]
        audit.run(self.state)
        self.assertEqual(self.review.call_count, 2)
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], HEAD)

    def test_verified_receipt_avoids_a_new_review(self):
        self.use_range([{'sha': HEAD, 'message': 'feat: a'},
                        {'sha': SECOND, 'message': 'feat: b'}],
                       {HEAD: dict(PR_A), SECOND: dict(PR_B)})
        self.recorded.update({(99, HEAD), (100, SECOND)})
        audit.run(self.state)
        self.review.assert_not_called()
        self.publish.assert_not_called()
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], SECOND)

    def test_wrong_revision_cannot_complete_and_sibling_still_finishes(self):
        self.use_range([{'sha': HEAD, 'message': 'feat: a'},
                        {'sha': SECOND, 'message': 'feat: b'}],
                       {HEAD: dict(PR_A), SECOND: dict(PR_B)})
        self.entries = [pr_entry(SECOND, 99), pr_entry(SECOND, 100)]
        with self.assertRaisesRegex(RuntimeError, r'PR #99'):
            audit.run(self.state)
        self.assertEqual([call.args[0]['pr'] for call in self.publish.call_args_list], [100])
        error = json.loads((self.state / 'prs' / f'99-{HEAD}' / 'last-incomplete.json').read_text())
        self.assertIn('does not match', error['error'])
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], BASE)

    def test_entry_reusing_a_sibling_revision_cannot_complete(self):
        self.use_range([{'sha': HEAD, 'message': 'feat: a'},
                        {'sha': SECOND, 'message': 'feat: b'}],
                       {HEAD: dict(PR_A), SECOND: dict(PR_B)})
        self.entries = [pr_entry(HEAD, 100)]
        with self.assertRaisesRegex(RuntimeError, r'PR #99 at .*PR #100 at'):
            audit.run(self.state)
        self.publish.assert_not_called()
        error = json.loads((self.state / 'prs' / f'100-{SECOND}' / 'last-incomplete.json').read_text())
        self.assertIn('does not match', error['error'])

    def test_direct_entry_for_a_pr_revision_is_unmatched(self):
        self.use_range([{'sha': HEAD, 'message': 'feat: a'},
                        {'sha': DIRECT, 'message': 'docs: direct'}],
                       {HEAD: dict(PR_A), DIRECT: None})
        self.entries = [direct_entry(HEAD)]
        with self.assertRaisesRegex(RuntimeError, r'PR #99'):
            audit.run(self.state)
        errors = json.loads((self.state / 'runs' / DIRECT / 'errors.json').read_text())
        self.assertEqual(len(errors['unmatched']), 1)
        self.publish.assert_not_called()
        self.assertFalse((self.state / 'direct' / DIRECT / 'complete.json').exists())

    def test_missing_browser_disposition_cannot_complete(self):
        self.use_range([{'sha': HEAD, 'message': 'feat: a'},
                        {'sha': SECOND, 'message': 'feat: b'}],
                       {HEAD: dict(PR_A), SECOND: dict(PR_B)})
        self.entries = [pr_entry(HEAD, 99, browser=''), pr_entry(SECOND, 100)]
        with self.assertRaisesRegex(RuntimeError, r'PR #99'):
            audit.run(self.state)
        self.assertEqual([call.args[0]['pr'] for call in self.publish.call_args_list], [100])
        error = json.loads((self.state / 'prs' / f'99-{HEAD}' / 'last-incomplete.json').read_text())
        self.assertIn('browser', error['error'])

    def test_legacy_manual_pr_report_is_reused_by_scheduled_discovery(self):
        self.use_range([{'sha': HEAD, 'message': 'feat: a'}], {HEAD: dict(PR_A)})
        directory = self.state / 'prs' / f'99-{HEAD}'
        directory.mkdir(parents=True)
        audit.write_json(directory / 'result.json', {
            'revision': HEAD, 'complete': True, 'browser': 'Manual Chrome route',
            'technical': 'Manual tests', 'findings': []})
        audit.run(self.state)
        self.review.assert_not_called()
        self.publish.assert_called_once()
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], HEAD)

    def test_existing_manual_issue_marker_prevents_a_duplicate(self):
        self.use_range([{'sha': HEAD, 'message': 'feat: a'}], {HEAD: dict(PR_A)})
        self.entries = [pr_entry(HEAD, 99, findings=[FINDING])]
        directory = self.state / 'prs' / f'99-{HEAD}'
        directory.mkdir(parents=True)
        audit.write_json(directory / 'item.json', {**PR_A, 'kind': 'pr',
                                                   'started': '2026-12-13T00:00:00+00:00'})
        url = f'https://github.com/{audit.REPO}/issues/1'
        issue = {'user': {'login': audit.OWNER}, 'html_url': url,
                 'body': f'<!-- swarm-audit:{HEAD}:one -->\n## Observed behavior\n'}
        self.deliver_control.stop()
        with patch.object(audit, 'command', return_value=audit.OWNER) as cli, \
             patch.object(audit, 'gh_json', return_value=[[issue]]):
            audit.run(self.state)
        self.assertEqual([call.args[0] for call in cli.call_args_list],
                         [['gh', 'api', 'user', '--jq', '.login']])
        self.assertEqual(self.publish.call_args.args[2], [url])

    def test_interrupted_issue_creation_keeps_one_issue_and_one_retry(self):
        self.use_range([{'sha': HEAD, 'message': 'feat: a'}], {HEAD: dict(PR_A)})
        self.entries = [pr_entry(HEAD, 99, findings=[FINDING])]
        self.deliver_control.stop()
        url = f'https://github.com/{audit.REPO}/issues/1'
        created, issues = [], []

        def cli(args, cwd=audit.ROOT, timeout=45):
            if args[:3] == ['gh', 'api', 'user']:
                return audit.OWNER
            if args[:3] == ['gh', 'issue', 'create']:
                body = Path(args[args.index('--body-file') + 1]).read_text()
                created.append(list(args))
                issues.append({'user': {'login': audit.OWNER}, 'body': body, 'html_url': url})
                raise RuntimeError('interrupted after creation')
            raise AssertionError(args)

        with patch.object(audit, 'command', side_effect=cli), \
             patch.object(audit, 'gh_json', side_effect=lambda *args: [list(issues)]):
            with self.assertRaises(RuntimeError):
                audit.run(self.state)
            self.assertEqual(len(created), 1)
            self.publish.assert_not_called()
            audit.run(self.state)
        self.assertEqual(len(created), 1)
        self.publish.assert_called_once()
        self.assertEqual(self.publish.call_args.args[2], [url])
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], HEAD)

    def test_interrupted_receipt_comment_leaves_one_matching_receipt(self):
        self.use_range([{'sha': HEAD, 'message': 'feat: a'}], {HEAD: dict(PR_A)})
        self.entries = [pr_entry(HEAD, 99)]
        self.publish.side_effect = RuntimeError('interrupted after commenting')
        with self.assertRaises(RuntimeError):
            audit.run(self.state)
        self.assertEqual(self.publish.call_count, 1)
        self.recorded.add((99, HEAD))
        audit.run(self.state)
        self.assertEqual(self.review.call_count, 1)
        self.assertEqual(self.publish.call_count, 1)
        self.assertEqual(self.recorded, {(99, HEAD)})
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], HEAD)

    def test_legacy_pending_batch_migrates_and_scopes_direct_changes(self):
        audit.write_json(self.state / 'pending.json', {
            'base': BASE, 'head': DIRECT, 'started': '2026-12-14T00:00:00+00:00',
            'commits': self.commits, 'swarm_prs': [dict(PR_A), dict(PR_B)],
            'review_commits': [self.commits[1], self.commits[2]]})
        self.entries = [pr_entry(SECOND, 100), direct_entry(DIRECT)]
        audit.run(self.state)
        self.assertEqual([call.args[0]['pr'] for call in self.publish.call_args_list], [100])
        self.assertFalse((self.state / 'prs' / f'99-{HEAD}' / 'result.json').exists())
        self.assertTrue((self.state / 'direct' / DIRECT / 'complete.json').exists())
        self.assertEqual(json.loads((self.state / 'checkpoint.json').read_text())['revision'], DIRECT)

    def test_busy_run_is_distinguishable_from_an_empty_queue(self):
        with (self.state / 'audit.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            stream = io.StringIO()
            with redirect_stdout(stream):
                self.assertEqual(audit.run(self.state, status=True, swarm=True), 'busy')
            self.assertIn('Audit busy', stream.getvalue())
            self.assertNotIn('Pending main snapshot', stream.getvalue())

    def test_busy_exit_code_differs_from_success(self):
        with patch.object(audit, 'STATE', self.state), patch.object(sys, 'argv', ['swarm_audit.py']), \
             patch.object(audit, 'run', return_value='busy'):
            self.assertEqual(audit.main(), audit.BUSY_EXIT)
        with patch.object(audit, 'STATE', self.state), patch.object(sys, 'argv', ['swarm_audit.py']), \
             patch.object(audit, 'run', return_value='done'):
            self.assertEqual(audit.main(), 0)


class DeliveryTest(unittest.TestCase):
    def setUp(self):
        storage = tempfile.TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        self.state = Path(storage.name)
        audit.run(self.state, initialize=BASE)
        self.report = {'revision': HEAD, 'complete': True, 'browser': 'Verified in Chrome',
                       'technical': 'Verified with tests', 'findings': [dict(FINDING)]}
        self.receipts = patch.object(audit, 'receipts', return_value=set()).start()
        self.published_pr = patch.object(audit, 'published_pr', return_value=None).start()
        self.published = patch.object(audit, 'published_base', return_value=HEAD).start()
        self.collect = patch.object(audit, 'collect_range', return_value=[{'sha': HEAD}]).start()
        self.review = patch.object(audit, 'review', side_effect=self.write_report).start()
        self.deliver = patch.object(audit, 'deliver', return_value=['issue']).start()
        self.addCleanup(patch.stopall)

    def write_report(self, batch, directory, lock):
        (directory / 'candidate.json').write_text(json.dumps(self.report))

    def test_published_issue_marker_prevents_duplicate_after_interruption(self):
        issue = {'user': {'login': audit.OWNER}, 'body': f'<!-- swarm-audit:{HEAD}:one -->',
                 'html_url': f'https://github.com/{audit.REPO}/issues/1'}
        with patch.object(audit, 'command', return_value=audit.OWNER) as cli, \
             patch.object(audit, 'gh_json', return_value=[[issue]]):
            batch = {'head': HEAD, 'started': '2026-12-08T00:00:00+00:00'}
            self.assertEqual(REAL_DELIVER(self.report, batch, self.state), [issue['html_url']])
            cli.assert_called_once_with(['gh', 'api', 'user', '--jq', '.login'])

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

    def test_delivery_keeps_systemic_evidence_and_deduplicates_worker_issues_on_replay(self):
        url = f'https://github.com/{audit.REPO}/issues/1'
        batch = {'head': HEAD, 'started': '2026-12-08T00:00:00+00:00'}
        self.report['findings'].append(SYSTEMIC)
        item = {'kind': 'direct', 'head': HEAD}
        directory = audit.item_directory(self.state, item)
        audit.write_json(directory / 'result.json', self.report)
        operator_report = directory / 'operator-findings.md'
        created_issue = {'user': {'login': audit.OWNER},
                         'body': f'<!-- swarm-audit:{HEAD}:one -->', 'html_url': url}
        with patch.object(audit, 'command', side_effect=[audit.OWNER, url, audit.OWNER]) as cli, \
             patch.object(audit, 'gh_json', side_effect=[[[]], [[created_issue]]]):
            self.assertEqual(REAL_DELIVER(self.report, batch, directory), [url])
            first_report = operator_report.read_text()
            saved = audit.stored_report(self.state, item)
            self.assertEqual(saved, self.report)
            self.assertEqual(REAL_DELIVER(saved, batch, directory), [url])

        calls = [call.args[0] for call in cli.call_args_list]
        identity_check = ['gh', 'api', 'user', '--jq', '.login']
        self.assertEqual(calls, [
            identity_check,
            ['gh', 'issue', 'create', '-R', audit.REPO, '--title', FINDING['title'],
             '--label', 'task', '--label', 'bug', '--body-file', str(directory / 'issue-one.md')],
            identity_check,
        ])
        self.assertEqual(operator_report.read_text(), first_report)
        for field in ('title', 'observation', 'fix', 'acceptance'):
            self.assertIn(SYSTEMIC[field], first_report)
        self.assertIn(HEAD, first_report)
        self.assertFalse((directory / 'issue-systemic.md').exists())

    def test_systemic_only_delivery_uses_no_github_issue_operations(self):
        self.report['findings'] = [SYSTEMIC]
        batch = {'head': HEAD, 'started': '2026-12-08T00:00:00+00:00'}
        with patch.object(audit, 'command') as cli, patch.object(audit, 'gh_json') as gh_json:
            self.assertEqual(REAL_DELIVER(self.report, batch, self.state), [])
            cli.assert_not_called()
            gh_json.assert_not_called()
        self.assertIn(SYSTEMIC['observation'], (self.state / 'operator-findings.md').read_text())

    def test_delivery_rejects_an_unknown_queue_before_creating_any_issues(self):
        self.report['findings'].append(dict(FINDING, key='invalid', queue='reviewer'))
        batch = {'head': HEAD, 'started': '2026-12-08T00:00:00+00:00'}
        with patch.object(audit, 'command') as cli:
            with self.assertRaisesRegex(ValueError, 'Invalid finding queue: invalid'):
                REAL_DELIVER(self.report, batch, self.state)
            cli.assert_not_called()

    def test_unlinked_published_pr_finding_has_no_task_reference(self):
        url = f'https://github.com/{audit.REPO}/issues/1'
        batch = {'pr': 100, 'issue': None, 'head': HEAD,
                 'started': '2026-12-08T00:00:00+00:00'}
        with patch.object(audit, 'command', side_effect=[audit.OWNER, url]) as cli, \
             patch.object(audit, 'gh_json', return_value=[[]]):
            self.assertEqual(REAL_DELIVER(self.report, batch, self.state), [url])
        args = cli.call_args.args[0]
        body = Path(args[args.index('--body-file') + 1]).read_text()
        self.assertIn('Source: PR #100.\n', body)
        self.assertNotIn('task #', body)

    def test_review_requests_english_task_titles_and_bodies(self):
        batch = {'pr': 99, 'issue': 98, 'head': HEAD, 'main': HEAD}
        with patch.object(audit, 'ensure_revisions', return_value=()), patch.object(audit.subprocess, 'Popen') as start:
            process = start.return_value
            process.returncode = 0
            REAL_REVIEW(batch, self.state, 3)
            self.assertEqual(start.call_args.kwargs['env']['GIT_LFS_SKIP_SMUDGE'], '1')
            prompt = ' '.join(process.communicate.call_args.args[0].split())
            self.assertIn('Use English for all report text and follow-up tasks, including titles and bodies', prompt)
            self.assertIn('Check every staging handoff even if its manifest predates the audit window', prompt)
            self.assertIn('Release pending', prompt)
            self.assertIn('Keep it out of new issue findings', prompt)

    def test_range_review_requires_independent_entries(self):
        items = [{'kind': 'pr', 'pr': 99, 'issue': 98, 'head': HEAD}]

        def finish(prompt, timeout):
            (self.state / 'candidate.json').write_text(json.dumps({'testedRevision': HEAD, 'entries': []}))

        with patch.object(audit, 'ensure_revisions', return_value=()), patch.object(audit.subprocess, 'Popen') as start:
            process = start.return_value
            process.returncode = 0
            process.communicate.side_effect = finish
            REAL_REVIEW_RANGE({'base': BASE, 'head': HEAD}, items, self.state, 3)
            self.assertEqual(start.call_args.kwargs['env']['GIT_LFS_SKIP_SMUDGE'], '1')
            prompt = ' '.join(process.communicate.call_args.args[0].split())
            self.assertIn('on one published build', prompt)
            self.assertIn('A shared scenario does not prove unrelated assertions', prompt)
            self.assertIn('one entry per listed item', prompt)
            self.assertIn('Release pending', prompt)
            self.assertIn('null for a direct item', prompt)


REAL_DELIVER = audit.deliver
REAL_REVIEW = audit.review
REAL_REVIEW_RANGE = audit.review_range


class AuditScratchTest(unittest.TestCase):
    def setUp(self):
        storage = tempfile.TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        self.directory = Path(storage.name)

    def test_completed_and_failed_reviews_remove_build_data_and_keep_bounded_trace(self):
        for failure in (False, True):
            with self.subTest(failure=failure):
                scratch_paths = []

                def reviewer(scratch, schema, output, prompt, lock, revisions):
                    scratch_paths.append(scratch)
                    (scratch / 'dist').mkdir()
                    (scratch / 'dist' / 'app.js').write_text('build')
                    (scratch / 'transcript.log').write_bytes(b'x' * audit.TRANSCRIPT_TAIL + b'end')
                    (directory / 'candidate.json').write_text('report')
                    if failure:
                        raise ValueError('review failed')

                directory = self.directory / f'run-{failure}'
                directory.mkdir()
                with patch.object(audit, 'run_codex', side_effect=reviewer):
                    if failure:
                        with self.assertRaisesRegex(ValueError, 'review failed'):
                            audit.review({'pr': 99, 'issue': 98, 'head': HEAD, 'main': HEAD}, directory, 3)
                    else:
                        audit.review({'pr': 99, 'issue': 98, 'head': HEAD, 'main': HEAD}, directory, 3)
                self.assertEqual(len(scratch_paths), 1)
                self.assertFalse(scratch_paths[0].exists())
                self.assertEqual((directory / 'candidate.json').read_text(), 'report')
                trace = directory / 'transcript-tail.log'
                self.assertEqual(trace.stat().st_size, audit.TRANSCRIPT_TAIL)
                self.assertTrue(trace.read_bytes().endswith(b'end'))

    def test_range_reviews_isolate_scratch_and_keep_the_schema_evidence(self):
        scratch_paths = []

        def reviewer(scratch, schema, output, prompt, lock, revisions):
            self.assertEqual(revisions, (HEAD,))
            self.assertIn('audit_checkout.py <primary-sha> --run', prompt)
            scratch_paths.append(scratch)
            (scratch / 'build').mkdir()
            (scratch / 'build' / 'out.js').write_text('build')
            (scratch / 'transcript.log').write_bytes(b'log')
            (directory / 'candidate.json').write_text(json.dumps({'testedRevision': HEAD, 'entries': []}))

        directory = self.directory / 'range'
        directory.mkdir()
        items = [{'kind': 'pr', 'pr': 99, 'issue': 98, 'head': HEAD}]
        with patch.object(audit, 'run_codex', side_effect=reviewer):
            self.assertEqual(audit.review_range({'base': BASE, 'head': HEAD}, items,
                                                directory, 3), {'testedRevision': HEAD, 'entries': []})
        self.assertEqual(len(scratch_paths), 1)
        self.assertFalse(scratch_paths[0].exists())
        self.assertTrue((directory / 'report-schema.json').exists())
        self.assertTrue((directory / 'transcript-tail.log').exists())

    def test_range_schema_supports_complete_direct_and_blocked_pr_entries(self):
        items = [audit.normalize_item(PR_A), {'kind': 'direct', 'head': DIRECT}]
        entries = [
            pr_entry(HEAD, PR_A['pr'], complete=False, blocked='Build unavailable'),
            dict(direct_entry(DIRECT), pr=None, blocked=None),
        ]

        def reviewer(scratch, schema, output, prompt, lock, revisions):
            self.assertEqual(revisions, (DIRECT, HEAD))

            def check_closed_object(node):
                self.assertIs(node['additionalProperties'], False)
                self.assertCountEqual(node['required'], node['properties'])

            envelope = json.loads(schema.read_text())
            entry = envelope['properties']['entries']['items']
            for node in (envelope, entry, entry['properties']['findings']['items']):
                check_closed_object(node)
            self.assertEqual(entry['properties']['pr']['type'], ['integer', 'null'])
            self.assertEqual(entry['properties']['blocked']['type'], ['string', 'null'])
            self.assertEqual(set(entries[0]), set(entry['required']))
            self.assertEqual(set(entries[1]), set(entry['required']))
            output.write_text(json.dumps({'testedRevision': DIRECT, 'entries': entries}))

        with patch.object(audit, 'run_codex', side_effect=reviewer):
            report = audit.review_range({'base': BASE, 'head': DIRECT}, items, self.directory, 3)
        reports, errors = audit.apply_range(report, items, head=DIRECT)
        self.assertEqual(errors, {})
        self.assertEqual(reports[('pr', PR_A['pr'], HEAD)]['blocked'], 'Build unavailable')
        self.assertTrue(reports[('direct', DIRECT)]['complete'])
        self.assertEqual(reports[('pr', PR_A['pr'], HEAD)]['testedRevision'], DIRECT)
        with self.assertRaisesRegex(ValueError, 'different published revision'):
            audit.apply_range(report, items, head=HEAD)

        entries[0]['blocked'] = None
        entries[1]['pr'] = PR_A['pr']
        reports, errors = audit.apply_range(report | {'entries': entries}, items, head=DIRECT)
        self.assertEqual(reports, {})
        self.assertIn('blocked reason', errors[('pr', PR_A['pr'], HEAD)])
        self.assertIn('cannot name a PR', errors[('direct', DIRECT)])

    def test_unexpected_git_or_object_storage_is_preserved(self):
        for storage_path in ('source/.git/lfs', 'alternate/objects'):
            with self.subTest(storage_path=storage_path):
                isolated = self.directory / storage_path.split('/')[0]
                isolated.mkdir()

                def reviewer(scratch, schema, output, prompt, lock, revisions):
                    storage = scratch / storage_path
                    storage.mkdir(parents=True)
                    (storage / 'sentinel').write_text('preserve')

                with patch.object(audit.tempfile, 'mkdtemp', return_value=str(isolated)), \
                     patch.object(audit, 'run_codex', side_effect=reviewer), \
                     self.assertRaisesRegex(RuntimeError, 'preserved'):
                    audit.review({'pr': 99, 'issue': 98, 'head': HEAD, 'main': HEAD},
                                 self.directory, 3)
                self.assertEqual((isolated / storage_path / 'sentinel').read_text(), 'preserve')

    def test_reviewer_runs_in_isolated_scratch_with_a_bounded_environment(self):
        batch = {'pr': 99, 'issue': 98, 'head': HEAD, 'main': HEAD}
        directory = self.directory / ('a' * 90) / HEAD
        directory.mkdir(parents=True)
        observed = {}

        def record(args, **kwargs):
            scratch = Path(args[args.index('-C') + 1])
            observed['scratch'] = scratch
            observed['env'] = kwargs['env']
            observed['transcript'] = (scratch / 'transcript.log').exists()
            return Mock(returncode=0)

        with patch.object(audit, 'ensure_revisions', return_value=()) as ensure, \
             patch.object(audit.subprocess, 'Popen', side_effect=record):
            audit.review(batch, directory, 3)
        ensure.assert_called_once_with(audit.ROOT, (HEAD,))
        self.assertEqual(json.loads(observed['env'][audit.CONTEXT]), {
            'source': str(audit.ROOT), 'scratch': str(observed['scratch']), 'primary': HEAD, 'revisions': [HEAD],
        })
        self.assertTrue(observed['transcript'])
        socket = observed['scratch'] / 'com.google.Chrome.AAAAAA' / 'SingletonSocket'
        self.assertLess(len(os.fsencode(socket)), 108)
        self.assertTrue((directory / 'report-schema.json').exists())
        self.assertEqual(observed['env']['TMPDIR'], str(observed['scratch']))
        self.assertEqual(observed['env']['npm_config_cache'],
                         str(observed['scratch'] / 'npm-cache'))
        self.assertEqual(observed['env']['GIT_LFS_SKIP_SMUDGE'], '1')
        self.assertFalse(observed['scratch'].exists())


class PublishedAssociationTest(unittest.TestCase):
    def test_only_accepts_owner_receipts_on_the_pr_number_in_the_marker(self):
        comment = {'user': {'login': audit.OWNER}, 'issue_url': f'https://api.github.com/repos/{audit.REPO}/issues/99',
                   'body': f'<!-- swarm-audit-pr:v1:99:{HEAD} -->\n## Swarm audit complete\n'}
        others = [dict(comment, user={'login': 'other'}),
                  dict(comment, issue_url=comment['issue_url'].replace('/99', '/100')),
                  dict(comment, body='quoted\n' + comment['body'])]
        with patch.object(audit, 'gh_json', return_value=[others, [comment]]):
            self.assertEqual(audit.receipts(), {(99, HEAD)})

    def test_published_range_resolves_any_merged_pr_at_the_exact_merge_sha(self):
        worker = {'number': 99, 'merged_at': '2026-12-10', 'merge_commit_sha': HEAD,
                  'base': {'ref': 'main'},
                  'head': {'ref': 'feature/agent-issue-98', 'repo': {'full_name': audit.REPO}}}
        manual = dict(worker, number=100,
                      head={'ref': 'feature/manual-selector',
                            'repo': {'full_name': audit.REPO}})
        fork = dict(worker, number=101,
                    head={'ref': 'feature/agent-issue-98',
                          'repo': {'full_name': 'someone/fork'}})
        unrelated = [dict(manual, merged_at=None), dict(manual, merge_commit_sha=BASE),
                     dict(manual, base={'ref': 'other'})]
        with patch.object(audit, 'gh_json', side_effect=[[[manual]], [unrelated],
                                                        [[worker]], [[fork]]]):
            self.assertEqual(audit.published_pr(HEAD), {'pr': 100, 'issue': None, 'head': HEAD})
            self.assertIsNone(audit.published_pr(HEAD))
            self.assertEqual(audit.published_pr(HEAD), {'pr': 99, 'issue': 98, 'head': HEAD})
            self.assertEqual(audit.published_pr(HEAD), {'pr': 101, 'issue': None, 'head': HEAD})

    def test_range_discovery_reserves_direct_for_commits_without_a_merged_pr(self):
        manual = {'number': 100, 'merged_at': '2026-12-10', 'merge_commit_sha': HEAD,
                  'base': {'ref': 'main'},
                  'head': {'ref': 'feature/manual-selector', 'repo': {'full_name': audit.REPO}}}
        worker = dict(manual, number=99, merge_commit_sha=DIRECT,
                      head={'ref': 'feature/agent-issue-98',
                            'repo': {'full_name': audit.REPO}})
        unmerged = dict(manual, merged_at=None, merge_commit_sha=SECOND)
        with patch.object(audit, 'gh_json', side_effect=[[[manual]], [[unmerged]],
                                                        [[worker]]]):
            self.assertEqual(audit.discover_items([{'sha': HEAD, 'message': 'fix: manual'},
                                                   {'sha': SECOND, 'message': 'docs: direct'},
                                                   {'sha': DIRECT, 'message': 'feat: worker'}]),
                             [{'kind': 'pr', 'pr': 100, 'issue': None, 'head': HEAD},
                              {'kind': 'direct', 'head': SECOND},
                              {'kind': 'pr', 'pr': 99, 'issue': 98, 'head': DIRECT}])


class SnapshotAuditTest(unittest.TestCase):
    def setUp(self):
        storage = tempfile.TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        self.state = Path(storage.name)
        self.head = HEAD
        self.directory = self.state / 'snapshots' / HEAD
        self.report = {
            'revision': HEAD, 'complete': True, 'browser': 'Chrome snapshot checks',
            'technical': 'Targeted tests pass', 'blocked': '', 'findings': [FINDING],
            'scenarios': '# Scenarios\n\nStart and finish a round.',
            'defects': '# Defects\n\nRound restart fails.',
        }

    def run_snapshot(self, *, status=False):
        return audit.run(self.state, status=status, swarm=True)

    def cli(self, args):
        if args == ['gh', 'api', 'user', '--jq', '.login']:
            return audit.OWNER
        if args == ['git', 'fetch', '--no-tags', 'origin', 'refs/heads/main']:
            return ''
        if args == ['git', 'log', '--first-parent', '-n', '20', '--oneline', self.head]:
            return f'{self.head[:7]} Current change\n{BASE[:7]} Historical change'
        raise AssertionError(args)

    def fake_review(self, batch, directory, lock):
        self.assertEqual(batch['head'], self.head)
        self.assertIn('Current change', batch['changes'])
        audit.write_json(directory / 'candidate.json', self.report)

    def test_manual_runs_one_review_and_leaves_scheduled_batch_alone(self):
        pending = self.state / 'pending.json'
        pending.write_text('old pending batch')
        checkpoint = self.state / 'checkpoint.json'
        checkpoint.write_text('existing publication checkpoint')
        old_report = self.state / 'prs' / f'99-{HEAD}' / 'result.json'
        audit.write_json(old_report, {'revision': HEAD, 'complete': True})
        with patch.object(audit, 'gh_json', return_value={'commit': {'sha': self.head}}) as discovery, \
             patch.object(audit, 'command', side_effect=self.cli), \
             patch.object(audit, 'run_published') as scheduled, \
             patch.object(audit, 'review', side_effect=self.fake_review) as review, \
             patch.object(audit, 'deliver', return_value=['task']) as deliver, \
             patch.object(audit, 'publish_snapshot_receipt', return_value='receipt') as receipt:
            self.assertEqual(self.run_snapshot(), 'done')
            self.assertEqual(self.run_snapshot(), 'done')
            self.head = SECOND
            self.report['revision'] = SECOND
            discovery.return_value = {'commit': {'sha': SECOND}}
            self.assertEqual(self.run_snapshot(), 'done')
        self.assertEqual([call.args[0]['head'] for call in review.call_args_list], [HEAD, SECOND])
        self.assertEqual(deliver.call_count, 2)
        self.assertEqual(receipt.call_count, 2)
        self.assertTrue(all(call.args == ('api', f'repos/{audit.REPO}/branches/main')
                            for call in discovery.call_args_list))
        scheduled.assert_not_called()
        self.assertEqual(pending.read_text(), 'old pending batch')
        self.assertEqual(checkpoint.read_text(), 'existing publication checkpoint')
        self.assertTrue(old_report.exists())
        self.assertEqual((self.directory / 'scenarios.md').read_text(), self.report['scenarios'] + '\n')
        self.assertEqual((self.directory / 'defects.md').read_text(), self.report['defects'] + '\n')
        self.assertEqual(json.loads((self.directory / 'complete.json').read_text()),
                         {'revision': HEAD, 'issues': ['task'], 'receipt': 'receipt'})

    def test_preview_reads_only_the_head_and_does_not_start_a_review(self):
        stream = io.StringIO()
        with patch.object(audit, 'gh_json', return_value={'commit': {'sha': HEAD}}) as gh, \
             patch.object(audit, 'command') as cli, patch.object(audit, 'review') as review, \
             redirect_stdout(stream):
            self.assertEqual(self.run_snapshot(status=True), 'done')
        gh.assert_called_once_with('api', f'repos/{audit.REPO}/branches/main')
        cli.assert_not_called()
        review.assert_not_called()
        self.assertFalse(self.directory.exists())
        self.assertIn(f'Pending main snapshot {HEAD}', stream.getvalue())

    def test_failed_delivery_reuses_same_snapshot_evidence(self):
        with patch.object(audit, 'gh_json', return_value={'commit': {'sha': HEAD}}), \
             patch.object(audit, 'command', side_effect=self.cli) as cli, \
             patch.object(audit, 'review', side_effect=self.fake_review) as review, \
             patch.object(audit, 'deliver', return_value=['task']), \
             patch.object(audit, 'publish_snapshot_receipt', side_effect=[RuntimeError('interrupted'), 'receipt']):
            with self.assertRaisesRegex(RuntimeError, 'interrupted'):
                self.run_snapshot()
            self.assertTrue((self.directory / 'result.json').exists())
            self.assertFalse((self.directory / 'complete.json').exists())
            self.assertEqual(self.run_snapshot(), 'done')
        review.assert_called_once()
        self.assertEqual(sum(call.args[0][0:2] == ['git', 'fetch'] for call in cli.call_args_list), 1)
        self.assertTrue((self.directory / 'complete.json').exists())

    def test_incomplete_or_wrong_revision_cannot_publish(self):
        for changes, error in [
            ({'complete': False, 'blocked': 'No matching build'}, 'No matching build'),
            ({'revision': SECOND}, 'does not match'),
            ({'scenarios': ''}, 'needs scenarios and defects'),
        ]:
            with self.subTest(changes=changes):
                original = self.report.copy()
                self.report.update(changes)
                with patch.object(audit, 'gh_json', return_value={'commit': {'sha': HEAD}}), \
                     patch.object(audit, 'command', side_effect=self.cli), \
                     patch.object(audit, 'review', side_effect=self.fake_review), \
                     patch.object(audit, 'deliver') as deliver, \
                     patch.object(audit, 'publish_snapshot_receipt') as publish:
                    with self.assertRaisesRegex(ValueError, error):
                        self.run_snapshot()
                    deliver.assert_not_called()
                    publish.assert_not_called()
                    self.assertFalse((self.directory / 'complete.json').exists())
                self.report = original

    def test_state_for_a_different_revision_cannot_start_or_skip_the_audit(self):
        audit.write_item(self.directory, {'head': SECOND})
        with patch.object(audit, 'gh_json', return_value={'commit': {'sha': HEAD}}), \
             patch.object(audit, 'command', side_effect=self.cli), \
             patch.object(audit, 'review') as review:
            with self.assertRaisesRegex(ValueError, 'Saved review revision'):
                self.run_snapshot()
            audit.write_json(self.directory / 'complete.json', {'revision': SECOND})
            with self.assertRaisesRegex(ValueError, 'Completion revision'):
                self.run_snapshot(status=True)
        review.assert_not_called()

    def test_snapshot_receipt_reuses_owner_comment_at_either_destination(self):
        marker = f'<!-- swarm-audit-snapshot:v1:{HEAD} -->'
        for pr, target, link in [
            ({'pr': 99}, 'issues/99', '/pull/99#issuecomment-1'),
            (None, f'commits/{HEAD}', f'/commit/{HEAD}#commitcomment-1'),
        ]:
            with self.subTest(pr=pr):
                self.directory.mkdir(parents=True, exist_ok=True)
                url = f'https://github.com/{audit.REPO}' + link
                endpoint = f'repos/{audit.REPO}/{target}/comments'
                duplicate = {'user': {'login': audit.OWNER}, 'body': marker, 'html_url': url}
                other = {**duplicate, 'user': {'login': 'someone-else'}}
                with patch.object(audit, 'published_pr', return_value=pr), \
                     patch.object(audit, 'gh_json', side_effect=[[[other]], {'html_url': url}, [[duplicate]]]) as api:
                    first = audit.publish_snapshot_receipt(HEAD, self.report, [], self.directory)
                    retry = audit.publish_snapshot_receipt(HEAD, self.report, [], self.directory)
                self.assertEqual(first, url)
                self.assertEqual(retry, url)
                self.assertEqual(api.call_args_list[1].args[0:4], ('api', '--method', 'POST', endpoint))
                self.assertTrue((self.directory / 'receipt.md').read_text().startswith(marker + '\n'))

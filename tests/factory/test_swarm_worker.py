import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/factory'))
from swarm_queue import GitHub, LookupError, REPO, lock
from swarm_worker import Worker, guidance, utc

NOW = 10_000
SHA = 'a' * 40
OTHER = 'b' * 40


def http(status=200, payload=None, headers=None, exit_code=0):
    fields = ''.join(f'{key}: {value}\r\n' for key, value in (headers or {}).items())
    return subprocess.CompletedProcess([], exit_code,
                                       f'HTTP/2.0 {status} status\r\n{fields}\r\n' + json.dumps(payload), '')


def queue_row(number, labels=('task',), author='enikey87', **extra):
    return {'number': number, 'labels': [{'name': label} for label in labels],
            'body': '', 'updated_at': utc(NOW), 'user': {'login': author}, **extra}


def issue(number=10, state='OPEN', body='', labels=('task', 'agent:one')):
    return {'number': number, 'state': state, 'body': body, 'updatedAt': utc(NOW), 'author': {'login': 'enikey87'},
            'labels': {'nodes': [{'name': n} for n in labels], 'pageInfo': {'hasNextPage': False}}}


def pull(state='OPEN', result='PENDING', tip=SHA):
    return {'number': 11, 'state': state, 'headRefOid': tip, 'headRefName': 'feature/agent-issue-10',
            'mergeStateStatus': 'CLEAN' if result == 'SUCCESS' else 'UNSTABLE',
            'baseRefName': 'main', 'isDraft': False, 'isCrossRepository': False,
            'reviewDecision': None, 'updatedAt': utc(NOW), 'mergeCommit': {'oid': OTHER},
            'closingIssuesReferences': {'nodes': [{'number': 10, 'repository': {'nameWithOwner': REPO}}]},
            'commits': {'nodes': [{'commit': {'oid': tip, 'statusCheckRollup': {'state': result}}}]}}


def details(pr=None, tip=None, row=None):
    return {'issue': row or issue(), 'prs': [pr] if pr else [], 'tip': tip}


class QueueCacheTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.now = NOW
        self.run = Mock()
        self.first = GitHub(self.directory, self.directory, 'enikey87', run=self.run, now=lambda: self.now)
        self.second = GitHub(self.directory, self.directory, 'enikey87', run=self.run, now=lambda: self.now)

    def test_shared_queue_retains_next_page_on_authenticated_304_with_cli_exit_one(self):
        self.run.side_effect = [
            http(payload=[queue_row(1), queue_row(2, author='other'), queue_row(3, ('task', 'swarm-lead')),
                          queue_row(4, ('task', 'blocked')), queue_row(5, pull_request={})],
                 headers={'ETag': '"one"', 'Link': '<https://api.github.com/next>; rel="next"',
                          'X-RateLimit-Remaining': 4922}),
            http(304, headers={'X-RateLimit-Remaining': 4922}, exit_code=1),
            http(payload=[queue_row(6)]),
        ]
        snapshot = self.first.page(1)
        self.assertEqual(self.second.page(1), snapshot)
        self.assertEqual(self.run.call_count, 1)
        self.now += 120
        reused = self.second.page(1)
        self.assertEqual(reused['rows'], snapshot['rows'])
        self.assertEqual([x['number'] for x in reused['rows']], [1])
        self.assertTrue(reused['next'])
        self.assertEqual(self.second.not_modified, 1)
        self.assertEqual(self.second.remaining, '4922')
        self.assertIn('If-None-Match: "one"', self.run.call_args.args[0])
        self.assertEqual(self.first.page(2)['rows'][0]['number'], 6)

    def test_quota_backoff_is_shared_and_old_data_cannot_authorize_work(self):
        self.run.side_effect = [http(payload=[queue_row(1)]),
                                http(403, headers={'X-RateLimit-Remaining': 0,
                                                   'X-RateLimit-Reset': NOW + 900}, exit_code=1),
                                http(payload=[])]
        self.first.page(1)
        self.now += 120
        with self.assertRaisesRegex(LookupError, 'throttled'):
            self.first.page(1)
        with self.assertRaisesRegex(LookupError, 'backoff'):
            self.second.page(1)
        self.assertEqual(self.run.call_count, 2)
        self.now = NOW + 900
        self.assertEqual(self.second.page(1)['rows'], [])

    def test_secondary_limit_honors_retry_after(self):
        self.run.side_effect = [http(429, headers={'Retry-After': 600}, exit_code=1), http(payload=[])]
        with self.assertRaises(LookupError):
            self.first.page(1)
        self.now += 599
        with self.assertRaises(LookupError):
            self.second.page(1)
        self.assertEqual(self.run.call_count, 1)
        self.now += 1
        self.second.page(1)
        self.assertEqual(self.run.call_count, 2)

    def test_first_parent_lookup_resumes_and_caches_exact_immutable_sha(self):
        self.first.graphql = Mock(side_effect=[
            {'object': {'oid': SHA, 'committedDate': utc(NOW), 'messageHeadline': 'task update',
                        'parents': {'nodes': [{'oid': OTHER, 'messageHeadline': 'task update'}]}}},
            {'object': {'oid': OTHER, 'committedDate': utc(NOW - 1), 'messageHeadline': 'task update',
                        'parents': {'nodes': [{'messageHeadline': 'claim: issue-#10 [one-marker]'}]}}},
        ])
        with self.assertRaisesRegex(LookupError, 'continue'):
            self.first.marker(10, SHA)
        self.assertEqual(self.first.marker(10, SHA), ('one-marker', utc(NOW)))
        self.assertEqual(self.second.marker(10, SHA), ('one-marker', utc(NOW)))
        self.assertEqual(self.second.marker(90, SHA), (None, utc(NOW)))
        self.assertEqual(self.first.graphql.call_count, 2)
        self.assertIn(OTHER, self.first.graphql.call_args.args[0])


class WorkerTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.worker = self.new_worker()
        self.api = self.worker.api

    def new_worker(self, name='one'):
        path = self.directory / name
        path.mkdir(exist_ok=True)
        config = {'name': name, 'marker': name + '-marker', 'actor': 'enikey87', 'cacheScope': 'shared',
                  'model': 'provider/model', 'pool': str(self.directory), 'worktrees': str(self.directory),
                  'receiptDir': str(self.directory)}
        w = Worker(config, path, run=Mock(return_value=subprocess.CompletedProcess([], 0, '[]', '')),
                   now=lambda: NOW)
        w.api = Mock(calls=0, not_modified=0, remaining=None)
        w.api.candidate.side_effect = lambda number, _: w.api.tasks([number]).get(number)
        w.invoke = Mock(return_value={})
        return w

    def candidates(self, *rows, next_page=False):
        self.api.page.return_value = {'rows': [{'number': row['number'], 'body': row['body'],
                                                'labels': [n['name'] for n in row['labels']['nodes']]}
                                               for row in rows], 'next': next_page}

    def own(self, pr=None, row=None):
        pr = pr or pull()
        owned = details(pr, pr['headRefOid'], row)
        self.api.tasks.return_value = {10: owned}
        self.worker.state['task'] = {'issue': 10, 'pr': pr['number'], 'ownedTip': SHA}
        return owned

    def test_empty_and_dependency_blocked_queue_start_no_cli_or_mutation(self):
        self.candidates()
        self.assertEqual(self.worker.tick()['outcome'], 'idle')
        self.candidates(issue(body='Зависит от #7: previous task'))
        self.api.dep_states.return_value = {'d7': None}
        self.assertEqual(self.worker.tick()['outcome'], 'idle')
        self.worker.run.assert_not_called()
        self.worker.invoke.assert_not_called()
        self.api.tasks.assert_not_called()
        self.api.mutate.assert_not_called()

    def test_pending_ci_has_no_model_or_git_commands_across_restart(self):
        self.own()
        for _ in range(2):
            self.assertEqual(self.worker.tick()['outcome'], 'ci_pending')
        restored = self.new_worker()
        restored.api.tasks.return_value = self.api.tasks.return_value
        self.assertEqual(restored.tick()['outcome'], 'ci_pending')
        restored.invoke.assert_not_called()
        restored.run.assert_not_called()
        restored.api.marker.assert_not_called()
        restored.api.mutate.assert_not_called()

    def test_foreign_pending_and_failed_candidate_lookup_allow_next_free_task(self):
        self.candidates(issue(9, labels=('task',)), issue(10, labels=('task',)), issue(12, labels=('task',)))
        free = {12: details(row=issue(12, labels=('task',)))}
        self.api.tasks.side_effect = [LookupError('unavailable issue ref'), {10: details(pull(), SHA,
                                                                                          issue(labels=('task',)))},
                                      free, free]
        outcome = self.worker.tick()
        self.assertEqual((outcome['outcome'], outcome['issue']), ('model_returned', 12))
        self.worker.invoke.assert_called_once()
        self.api.marker.assert_not_called()

    def test_foreign_lease_boundary_and_closed_dependencies(self):
        row = issue(labels=('task',))
        self.candidates(row)
        self.api.tasks.return_value = {10: details(tip=SHA, row=row)}
        self.api.marker.side_effect = [('foreign', utc(NOW - 3599)), ('foreign', utc(NOW - 3600))]
        self.assertEqual(self.worker.tick()['outcome'], 'idle')
        self.assertEqual(self.worker.tick()['outcome'], 'model_returned')
        self.worker.invoke.assert_called_once()

    def test_claim_preparation_lock_skips_same_issue_but_allows_parallel_task(self):
        self.candidates(issue(10, labels=('task',)), issue(12, labels=('task',)))
        self.api.tasks.return_value = {12: details(row=issue(12, labels=('task',)))}
        with lock(self.directory / 'issue-10.lock'):
            self.assertEqual(self.worker.tick()['issue'], 12)
        self.assertEqual(self.api.tasks.call_args.args[0], [12])

    def test_changed_marker_releases_owned_state_without_writes_or_cleanup(self):
        self.own(pull(tip=OTHER))
        self.api.marker.return_value = ('different-worker', utc(NOW))
        self.assertEqual(self.worker.tick()['outcome'], 'lease_lost')
        self.assertNotIn('task', self.worker.state)
        self.api.mutate.assert_not_called()
        self.worker.run.assert_not_called()

    def test_green_merge_checks_authorized_exact_head_and_closure_link(self):
        pr = pull(result='SUCCESS')
        owned = self.own(pr)
        self.worker.state['task'].update(readyHead=SHA, guidance=guidance(owned, pr))
        self.worker.contract_verdict = Mock(return_value={'conclusion': 'success'})
        outcome = self.worker.tick()
        self.assertEqual(outcome['outcome'], 'merge_submitted')
        self.assertIn('sha=' + SHA, self.api.mutate.call_args.args[0])
        self.worker.invoke.assert_not_called()
        self.api.mutate.reset_mock()
        pr['closingIssuesReferences']['nodes'] = []
        self.assertEqual(self.worker.tick()['phase'], 'validate')
        self.api.mutate.assert_not_called()

    def test_new_owner_guidance_requires_delivery_review_before_merge(self):
        pr = pull(result='SUCCESS')
        owned = self.own(pr)
        self.worker.state['task'].update(readyHead=SHA, guidance=guidance(owned, pr))
        owned['issue']['comments'] = {'nodes': [{'updatedAt': utc(NOW)}]}
        self.assertEqual(self.worker.tick()['phase'], 'validate')
        self.api.mutate.assert_not_called()

    def test_green_controller_rejects_missing_exact_required_check(self):
        pr = pull(result='SUCCESS')
        owned = self.own(pr)
        self.worker.state['task'].update(readyHead=SHA, guidance=guidance(owned, pr))
        self.api.request.return_value = (200, {}, json.dumps({'check_runs': [
            {'id': 5, 'name': 'Contract verdict', 'head_sha': OTHER, 'conclusion': 'success',
             'app': {'slug': 'github-actions'}},
            {'id': 6, 'name': 'Contract verdict', 'head_sha': SHA, 'conclusion': 'success',
             'app': {'slug': 'different-app'}},
        ]}))
        self.assertEqual(self.worker.tick()['outcome'], 'required_check_unverified')
        self.api.mutate.assert_not_called()

    def test_terminal_failure_starts_one_repair_for_confirmed_attempt(self):
        self.own(pull(result='FAILURE'))
        self.worker.contract_verdict = Mock(side_effect=[None, {'id': 7, 'status': 'completed'},
                                                        {'id': 7, 'status': 'completed'}])
        self.assertEqual(self.worker.tick()['outcome'], 'ci_pending')
        self.assertEqual(self.worker.tick()['phase'], 'repair')
        self.assertEqual(self.worker.tick()['outcome'], 'model_phase_stalled')
        self.worker.invoke.assert_called_once()

    def test_merge_completion_waits_for_closure_and_reconciles_handoff(self):
        merged = pull(state='MERGED', result='SUCCESS')
        owned = self.own(merged)
        self.assertEqual(self.worker.tick()['outcome'], 'awaiting_issue_closure')
        self.api.mutate.assert_not_called()
        owned['issue']['state'] = 'CLOSED'
        owned['tip'] = None
        self.api.request.return_value = (200, {}, json.dumps([{'body': 'factory-publication:v1\nStatus: awaiting'}]))
        with patch.object(self.worker, 'remove_worktree', return_value='removed') as cleanup:
            result = self.worker.tick()
        self.assertEqual((result['outcome'], result['merge'], result['cleanup']), ('merged', OTHER, 'removed'))
        self.assertEqual(result['publication'], 'existing')
        cleanup.assert_called_once()
        self.assertEqual(self.api.mutate.call_args.args[0][1], 'DELETE')

    def test_source_head_changed_after_ping_uses_new_marker_and_review(self):
        owned = self.own(pull(result='SUCCESS'))
        self.worker.state['task'].update(readyHead=SHA, guidance=guidance(owned, owned['prs'][0]))
        changed = copy.deepcopy(owned)
        changed['tip'] = OTHER
        changed['prs'] = [pull(result='SUCCESS', tip=OTHER)]
        self.api.tasks.return_value = {10: changed}
        self.api.marker.return_value = ('one-marker', utc(NOW))
        self.assertEqual(self.worker.tick()['phase'], 'validate')
        self.api.marker.assert_called_once_with(10, OTHER)
        self.api.mutate.assert_not_called()


if __name__ == '__main__':
    unittest.main()

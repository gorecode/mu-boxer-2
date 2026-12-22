import fcntl
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/factory'))
import swarm_dispatch as dispatch


ONE = {'name': 'glm-flash', 'marker': 'glm-flash-abc', 'session': 'ses_abc'}
TWO = {'name': 'glm-flash-2', 'marker': 'glm-flash-2-xyz', 'session': 'ses_xyz'}
NOW = 10_000


def row(number=10, marker=None, expired=False, pending=False, labels=None):
    return {'issue': number, 'labels': labels or {'task'}, 'marker': marker, 'expired': expired,
            'pending': pending, 'tip': 'a' * 40 if marker else None, 'updated': 'current', 'pr': None}


def issue(number, body='', author='enikey87', labels=('task',)):
    return {'number': number, 'body': body, 'author': {'login': author}, 'updatedAt': 'now',
            'labels': {'nodes': [{'name': name} for name in labels], 'pageInfo': {'hasNextPage': False}}}


class GitHubTests(unittest.TestCase):
    def test_paginates_only_open_tasks_and_filters_owners_and_labels(self):
        def query(rows, more):
            return {'viewer': {'login': 'enikey87'}, 'repository': {'issues': {'nodes': rows,
                    'pageInfo': {'hasNextPage': more, 'endCursor': 'next' if more else None}}}}
        with patch.object(dispatch, 'github', side_effect=[
            query([issue(1, 'Depends on #9: requires a merge.\nЗависит от #7: prior work'),
                   issue(2, author='other'), issue(3, labels=('task', 'swarm-lead')),
                   issue(4, labels=('task', 'blocked'))], True),
            query([issue(5)], False),
        ]) as gh:
            rows = list(dispatch.issues())
        self.assertEqual([(r['number'], r['dependencies']) for r in rows], [(1, {7, 9}), (5, set())])
        self.assertEqual(gh.call_args.args[1], 'next')

    def test_exhausted_quota_uses_response_headers(self):
        with patch.object(dispatch, 'run_command') as run:
            run.return_value.returncode = 1
            run.return_value.stdout = ('HTTP/2.0 403 Forbidden\nX-Ratelimit-Remaining: 0\n'
                                       'X-Ratelimit-Reset: 90000\n\n{"message":"limit"}')
            with self.assertRaises(dispatch.LookupFailed) as err:
                dispatch.github('query')
        self.assertEqual(err.exception.retry_at, 90000)

    def test_missing_dependency_is_blocked_then_closure_is_actionable(self):
        task = {'number': 10, 'dependencies': {9}, 'updatedAt': 'now', 'labels': {'task'}}
        with patch.object(dispatch, 'issues', return_value=[task]), patch.object(
            dispatch, 'lookup_details', side_effect=[{'d9': None, 'p10': {'nodes': []}},
                                                      {'d9': {'state': 'CLOSED'}, 'p10': {'nodes': []}}],
        ), patch.object(dispatch, 'remote_heads', return_value={}) as refs:
            self.assertEqual(dispatch.ready_tasks(set(), NOW), [])
            refs.assert_not_called()
            self.assertEqual([x['issue'] for x in dispatch.ready_tasks(set(), NOW)], [10])
            refs.assert_called_once()

    def test_lease_boundary_missing_marker_active_ci_and_merged_pr(self):
        tasks = [{'number': n, 'dependencies': set(), 'updatedAt': 'now', 'labels': {'task'}}
                 for n in range(10, 15)]
        nodes = {f'p{n}': {'nodes': []} for n in range(10, 15)}
        sha = 'a' * 40
        nodes['p13']['nodes'] = [{'state': 'OPEN', 'isDraft': False, 'headRefOid': sha,
                                  'updatedAt': '1970-01-01T02:25:00Z',
                                  'commits': {'nodes': [{'commit': {'statusCheckRollup': {'state': 'PENDING'}}}]}}]
        nodes['p14']['nodes'] = [{'state': 'MERGED', 'headRefOid': sha}]
        with patch.object(dispatch, 'issues', return_value=tasks), patch.object(dispatch, 'lookup_details',
                return_value=nodes), patch.object(dispatch, 'remote_heads', return_value=dict.fromkeys(range(10, 15), sha)), \
                patch.object(dispatch, 'lease', side_effect=[
                    ('other', NOW - 3599), ('other', NOW - 3600), None, (ONE['marker'], NOW - 3700),
                ]):
            result = dispatch.ready_tasks(set(), NOW)
        self.assertEqual([(r['issue'], r['expired'], r['pending']) for r in result],
                         [(10, False, False), (11, True, False), (13, False, True)])
        self.assertIsNone(dispatch.choose(result, ONE, {}, set(), NOW))
        self.assertEqual(dispatch.choose(result, TWO, {}, set(), NOW)['issue'], 11)

    def test_lease_verification_reads_first_parent_of_exact_tip(self):
        sha = 'b' * 40
        with patch.object(dispatch, 'run_command') as run, patch.object(
            dispatch, 'git', side_effect=['', 'claim: issue-#10 [glm-flash-abc]', '123'],
        ) as git:
            run.return_value.returncode = 1
            self.assertEqual(dispatch.lease(10, sha), (ONE['marker'], 123))
            self.assertIn('--first-parent', git.call_args_list[1].args)
            self.assertEqual(git.call_args_list[1].args[-1], sha)
        with patch.object(dispatch, 'run_command') as run, patch.object(
            dispatch, 'git', return_value='adopt: issue-#9 [old-worker]',
        ):
            run.return_value.returncode = 0
            self.assertIsNone(dispatch.lease(10, sha))


class DispatchTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / 'state.json'
        self.config = {'workers': [ONE, TWO]}

    def test_empty_and_failed_checks_never_touch_prompt_and_recover_after_backoff(self):
        with patch.object(dispatch, 'idle_workers', return_value=[ONE]), patch.object(dispatch, 'wake') as wake, \
                patch.object(dispatch, 'ready_tasks', side_effect=[[], dispatch.LookupFailed('GitHub'), []]) as queue:
            self.assertEqual(dispatch.tick(self.config, self.path, NOW)['outcome'], 'idle')
            self.assertEqual(dispatch.tick(self.config, self.path, NOW + 1)['outcome'], 'lookup_failed')
            self.assertEqual(dispatch.tick(self.config, self.path, NOW + 2)['outcome'], 'backoff')
            self.assertEqual(dispatch.tick(self.config, self.path, NOW + 31)['outcome'], 'idle')
            self.assertEqual(queue.call_count, 3)
        wake.assert_not_called()

    def test_one_candidate_wakes_one_worker_and_repeated_ticks_do_not_resend(self):
        with patch.object(dispatch, 'idle_workers', return_value=[ONE, TWO]), patch.object(
                dispatch, 'ready_tasks', return_value=[row()]), patch.object(dispatch, 'wake') as wake:
            r = dispatch.tick(self.config, self.path, NOW)
            self.assertEqual(r['wakeAttempts'], 1)
            self.assertEqual(r['dispatched'][0]['worker'], ONE['name'])
            self.assertEqual(dispatch.tick(self.config, self.path, NOW + 1)['wakeAttempts'], 0)
            wake.assert_called_once()

    def test_owned_resume_precedes_new_work_and_resumes_with_same_marker(self):
        own = row(20, ONE['marker'])
        with patch.object(dispatch, 'idle_workers', return_value=[ONE, TWO]), patch.object(
                dispatch, 'ready_tasks', return_value=[row(10), own]), patch.object(dispatch, 'wake') as wake:
            dispatch.tick(self.config, self.path, NOW)
        self.assertEqual([call.args[:2] for call in wake.call_args_list], [(own, ONE), (row(10), TWO)])
        self.assertIn(ONE['marker'], dispatch.prompt(own, ONE))
        self.assertIn('resume your existing owned worktree', dispatch.prompt(own, ONE))

    def test_busy_or_queued_sessions_never_get_another_turn(self):
        with patch.object(dispatch, 'opencode', side_effect=[{ONE['session']: {'type': 'running'}},
                                                            [{'id': 'msg_queued'}]]) as api:
            self.assertEqual(dispatch.idle_workers([ONE, TWO]), [])
        self.assertEqual(api.call_count, 2)

    def test_observe_mode_and_failed_wake_receipt(self):
        with patch.object(dispatch, 'idle_workers', return_value=[ONE]), patch.object(
                dispatch, 'ready_tasks', return_value=[row()]), patch.object(
                dispatch, 'wake', side_effect=dispatch.LookupFailed('OpenCode dispatch failed')) as wake:
            observed = dispatch.tick(self.config, self.path, NOW, observe=True)
            self.assertEqual(observed['wakeAttempts'], 0)
            self.assertTrue(observed['dispatched'][0]['observed'])
            wake.assert_not_called()
            failure = dispatch.tick(self.config, self.path, NOW)
            self.assertEqual(failure['outcome'], 'wake_failed')
            self.assertEqual(dispatch.tick(self.config, self.path, NOW + 31)['wakeAttempts'], 0)
            wake.assert_called_once()

    def test_lock_overlap_does_not_consult_queue_or_wake(self):
        config = self.path.parent / 'config.json'
        config.write_text(json.dumps(self.config))
        with (self.path.parent / 'dispatch.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with patch.object(sys, 'argv', ['swarm_dispatch', '--config', str(config), '--state-dir',
                                             str(self.path.parent)]), patch.object(dispatch, 'tick') as tick:
                self.assertEqual(dispatch.main(), 0)
                tick.assert_not_called()

    def test_opencode_uses_queue_delivery_with_a_known_message_id(self):
        with patch.object(dispatch, 'opencode', return_value={'id': 'msg_dispatch'}) as api:
            dispatch.wake(row(), ONE, 'msg_dispatch')
        self.assertEqual(api.call_args.args[:2], ('POST', '/api/session/ses_abc/prompt'))
        self.assertEqual(json.loads(api.call_args.args[-1])['delivery'], 'queue')
        self.assertEqual(json.loads(api.call_args.args[-1])['id'], 'msg_dispatch')


if __name__ == '__main__':
    unittest.main()

import io
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/factory'))
import worker_identity as identity

FIXTURES = Path(__file__).resolve().parent / 'fixtures/worker_identity'
SSH_REMOTE = 'git@github.com:gorecode/mu-boxer-2.git'
HTTPS_REMOTE = 'https://github.com/gorecode/mu-boxer-2.git'
TOKEN = 'fixture-token-that-must-not-be-printed'


def fixture(name):
    return json.loads((FIXTURES / name).read_text())


def completed(args, code=0, stdout='', stderr=''):
    return subprocess.CompletedProcess(args, code, stdout, stderr)


class ConfigurationTest(unittest.TestCase):
    def test_legacy_owner_entry_needs_no_configuration(self):
        self.assertEqual(identity.configured('auto', None, {}), ('legacy', identity.OWNER))

    def test_operator_selected_worker_is_read_from_the_environment(self):
        environ = {identity.ENV: 'worker-test'}
        self.assertEqual(identity.configured('auto', None, environ), ('worker', 'worker-test'))

    def test_explicit_expected_login_wins_over_the_environment(self):
        environ = {identity.ENV: 'env-worker'}
        self.assertEqual(identity.configured('auto', 'cli-worker', environ), ('worker', 'cli-worker'))

    def test_worker_mode_without_a_configured_login_stops(self):
        with self.assertRaisesRegex(identity.IdentityError, 'Worker mode requires'):
            identity.configured('worker', None, {})

    def test_worker_mode_refuses_the_owner_login(self):
        with self.assertRaisesRegex(identity.IdentityError, 'non-owner login'):
            identity.configured('worker', identity.OWNER, {})

    def test_legacy_mode_rejects_an_ambient_worker_login(self):
        with self.assertRaisesRegex(identity.IdentityError, 'Legacy mode conflicts'):
            identity.configured('legacy', None, {identity.ENV: 'worker-test'})

    def test_invalid_login_is_rejected_before_any_probe(self):
        with self.assertRaisesRegex(identity.IdentityError, 'Invalid worker login'):
            identity.configured('worker', 'not a login', {})


class BoundaryTest(unittest.TestCase):
    def test_matching_worker_receipt_reports_no_owner_authority(self):
        with patch.object(identity, 'push_url', return_value=SSH_REMOTE), \
                patch.object(identity, 'gh_login', return_value='worker-test'), \
                patch.object(identity, 'git_login', return_value='worker-test'):
            receipt = identity.verify('worker', 'worker-test', environ={})
        self.assertEqual(receipt.mode, 'worker')
        self.assertIn('owner_decisions=false', receipt.summary())

    def test_mismatched_gh_actor_is_an_identity_error(self):
        with patch.object(identity, 'push_url', return_value=SSH_REMOTE), \
                patch.object(identity, 'gh_login', return_value='someone-else'), \
                patch.object(identity, 'git_login', return_value='worker-test'):
            with self.assertRaisesRegex(identity.IdentityError, 'gh actor someone-else'):
                identity.verify('worker', 'worker-test', environ={})

    def test_a_verified_gh_login_does_not_replace_the_git_push_actor(self):
        with patch.object(identity, 'push_url', return_value=SSH_REMOTE), \
                patch.object(identity, 'gh_login', return_value='worker-test'), \
                patch.object(identity, 'git_login', return_value=identity.OWNER):
            with self.assertRaisesRegex(identity.IdentityError, 'git push actor'):
                identity.verify('worker', 'worker-test', environ={})

    def test_push_url_is_verified_instead_of_the_fetch_url(self):
        with patch.object(identity, 'run', return_value=completed([], stdout=SSH_REMOTE + '\n')) as run:
            self.assertEqual(identity.push_url(), SSH_REMOTE)
        run.assert_called_once_with(['git', 'remote', 'get-url', '--push', 'origin'])

    def test_remote_must_be_the_factory_repository(self):
        self.assertEqual(identity.repository(SSH_REMOTE), 'gorecode/mu-boxer-2')
        self.assertEqual(identity.repository(HTTPS_REMOTE), 'gorecode/mu-boxer-2')
        with self.assertRaisesRegex(identity.IdentityError, 'must be gorecode/mu-boxer-2'):
            identity.evaluate('worker-test', 'worker-test', 'worker-test', 'someone/fork')

    def test_unauthenticated_gh_is_an_identity_error(self):
        with patch.object(identity, 'run', return_value=completed(['gh'], code=1)):
            with self.assertRaisesRegex(identity.IdentityError, 'gh is not authenticated'):
                identity.gh_login()


class TransportTest(unittest.TestCase):
    def test_ssh_greeting_identifies_the_push_actor(self):
        greeting = '\nHi worker-test! You\'ve successfully authenticated, but GitHub does not provide shell access.\n'
        with patch.object(identity, 'run', return_value=completed(['ssh'], code=1, stderr=greeting)):
            self.assertEqual(identity.ssh_login(), 'worker-test')

    def test_ssh_without_the_greeting_is_not_an_identity(self):
        with patch.object(identity, 'run', return_value=completed(['ssh'], code=255, stderr='Permission denied')):
            with self.assertRaisesRegex(identity.IdentityError, 'SSH could not authenticate'):
                identity.ssh_login()

    def test_https_credential_is_resolved_to_its_github_login(self):
        credential = f'protocol=https\nhost=github.com\nusername=worker-test\npassword={TOKEN}\n'
        with patch.object(identity, 'run', return_value=completed(['git'], stdout=credential)), \
                patch.object(identity, 'urlopen', return_value=io.BytesIO(b'{"login": "worker-test"}')) as api:
            self.assertEqual(identity.git_login(HTTPS_REMOTE), 'worker-test')
        self.assertEqual(api.call_args.args[0].get_header('Authorization')[:6], 'Basic ')

    def test_rejected_https_credential_does_not_print_the_token(self):
        credential = f'protocol=https\nhost=github.com\nusername=worker-test\npassword={TOKEN}\n'
        with patch.object(identity, 'run', return_value=completed(['git'], stdout=credential)), \
                patch.object(identity, 'urlopen', side_effect=OSError('HTTP 401')):
            with self.assertRaises(identity.IdentityError) as caught:
                identity.git_login(HTTPS_REMOTE)
        self.assertNotIn(TOKEN, str(caught.exception))

    def test_missing_https_credential_is_an_identity_error(self):
        with patch.object(identity, 'run', return_value=completed(['git'], code=1)):
            with self.assertRaisesRegex(identity.IdentityError, 'no github.com credentials'):
                identity.https_login()

    def test_unsupported_push_url_is_refused(self):
        with self.assertRaisesRegex(identity.IdentityError, 'SSH or HTTPS'):
            identity.git_login('file:///tmp/mu-boxer-2')


class WritePathRehearsalTest(unittest.TestCase):
    def writes_for(self, fixture_name):
        plan = fixture(fixture_name)
        writes = []
        try:
            identity.rehearse(plan)
        except identity.IdentityError:
            return writes
        return list(plan['steps'])

    def test_matching_worker_progresses_through_claim_pr_merge_and_handoff(self):
        self.assertEqual(self.writes_for('matching-worker.json'), ['claim', 'pr', 'merge', 'handoff'])

    def test_mismatched_git_actor_stops_before_every_write(self):
        self.assertEqual(self.writes_for('mismatched-git.json'), [])

    def test_missing_worker_identity_stops_before_every_write(self):
        self.assertEqual(self.writes_for('missing-expected.json'), [])

    def test_legacy_owner_rehearsal_keeps_the_existing_entry(self):
        lines = identity.rehearse(fixture('legacy-owner.json'))
        self.assertIn('mode=legacy', lines[0])
        self.assertIn('owner_decisions=true', lines[0])

    def test_rehearsal_is_offline_and_writes_nothing(self):
        with patch.object(identity, 'run') as run, patch.object(identity, 'urlopen') as api:
            lines = identity.rehearse(fixture('matching-worker.json'))
        run.assert_not_called()
        api.assert_not_called()
        self.assertIn('dry-run', lines[0])
        self.assertIn('worker-identity: step=handoff', lines)

    def test_unreadable_fixture_is_an_identity_error(self):
        with self.assertRaisesRegex(identity.IdentityError, 'Cannot read rehearsal fixture'):
            identity.rehearse_file('/nonexistent/fixture.json')


if __name__ == '__main__':
    unittest.main()

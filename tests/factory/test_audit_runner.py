import fcntl
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

REPO_ROOT = Path(__file__).resolve().parents[2]
BASE, HEAD = 'a' * 40, 'b' * 40
sys.path.insert(0, str(REPO_ROOT / 'scripts/factory'))
import audit_runner as runner
import swarm_audit as audit

MANIFEST = {
    'pack': 'mu-boxer-2-audit', 'contract': 1, 'stateFormats': [1],
    'launchers': ['scripts/factory/audit_runner.py', 'scripts/factory/swarm_audit.py'],
    'skills': ['.claude/skills/swarm-audit/SKILL.md'],
}
FAILING_TEST = ('import unittest\n\n\nclass BrokenPackTest(unittest.TestCase):\n'
                '    def test_broken(self):\n        self.fail("broken pack")\n')


def run_git(root, *args, check=True):
    result = subprocess.run(['git', *args], cwd=str(root), text=True, capture_output=True)
    if check and result.returncode:
        raise AssertionError(f"git {' '.join(args)} failed: {result.stderr}")
    return result.stdout.strip()


def events(stream):
    return [json.loads(line) for line in stream.getvalue().splitlines()]


def journal(state):
    path = state / 'updates.jsonl'
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text().splitlines()]


def file_snapshot(root):
    return sorted((path.relative_to(root).as_posix(), path.read_bytes())
                  for path in root.rglob('*') if path.is_file())


class PackFixture(unittest.TestCase):
    """A real git checkout with a minimal valid pack and a bare origin."""

    def setUp(self):
        storage = tempfile.TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        self.base = Path(storage.name)
        self.root = self.base / 'checkout'
        self.root.mkdir()
        run_git(self.root, 'init', '-q', '-b', 'main')
        self.write_pack(self.root)
        self.first = commit_all(self.root, 'pack v1')
        run_git(self.base, 'clone', '-q', '--bare', self.root.name, 'origin.git')
        run_git(self.root, 'remote', 'add', 'origin', str(self.base / 'origin.git'))
        self.state = self.base / 'state'
        self.state.mkdir()

    def write_pack(self, root, version='v1', manifest=None, test_body=None):
        scripts = root / 'scripts/factory'
        scripts.mkdir(parents=True, exist_ok=True)
        (scripts / 'pack.json').write_text(json.dumps(manifest or MANIFEST, indent=2) + '\n')
        (scripts / 'audit_runner.py').write_text('#!/usr/bin/env python3\n"""Entry stub."""\n')
        (scripts / 'swarm_audit.py').write_text(f'AUDIT_STUB = {version!r}\n')
        skill = root / '.claude/skills/swarm-audit'
        skill.mkdir(parents=True, exist_ok=True)
        (skill / 'SKILL.md').write_text('# Swarm audit skill stub\n')
        tests = root / 'tests/factory'
        tests.mkdir(parents=True, exist_ok=True)
        (tests / 'test_pack_stub.py').write_text(test_body or (
            'import unittest\n\n\nclass PackStubTest(unittest.TestCase):\n'
            '    def test_stub_passes(self):\n        self.assertTrue(True)\n'))

    def upgrade_origin(self, message='pack upgrade', **overrides):
        self.write_pack(self.root, **overrides)
        sha = commit_all(self.root, message)
        run_git(self.root, 'push', '-q', 'origin', 'main')
        run_git(self.root, 'checkout', '-q', '--detach', self.first)
        return sha


def commit_all(root, message):
    run_git(root, 'add', '-A')
    run_git(root, '-c', 'user.email=pack@example.com', '-c', 'user.name=pack',
            'commit', '-q', '-m', message)
    return run_git(root, 'rev-parse', 'HEAD')


class InstalledPackTest(PackFixture):
    def setUp(self):
        super().setUp()
        launcher = patch.object(runner, 'ROOT', self.root)
        launcher.start()
        self.addCleanup(launcher.stop)

    def test_both_modes_report_the_same_installed_revision(self):
        seen = []
        for mode in ('scheduled', 'manual'):
            with patch.object(runner, 'audit_run', return_value='done') as run_audit:
                stream = io.StringIO()
                with redirect_stdout(stream):
                    self.assertEqual(runner.run_mode(mode, self.root, self.state), 0)
                self.assertEqual(run_audit.call_args.kwargs['swarm'], mode == 'manual')
            report = next(event for event in events(stream) if event['event'] == 'report')
            self.assertEqual(report['revision'], self.first)
            seen.append(report['revision'])
        self.assertEqual(seen[0], seen[1])
        marker = json.loads((self.state / runner.STATE_MARKER).read_text())
        self.assertEqual(marker, {'format': 1})

    def test_report_covers_revision_state_compatibility_and_real_mode(self):
        with patch.object(runner, 'audit_run', return_value='done'):
            stream = io.StringIO()
            with redirect_stdout(stream):
                runner.run_mode('manual', self.root, self.state)
        report = next(event for event in events(stream) if event['event'] == 'report')
        self.assertEqual(report['mode'], {'requested': 'manual', 'resolved': 'manual'})
        self.assertEqual(report['state']['compatible'], True)
        self.assertEqual(report['modified'], [])
        self.assertEqual(report['manifest']['contract'], 1)
        disposition = events(stream)[-1]
        self.assertEqual(disposition['disposition'], 'completed')

    def test_status_reports_a_read_only_resolved_mode(self):
        with patch.object(runner, 'audit_run', return_value='done') as run_audit:
            stream = io.StringIO()
            with redirect_stdout(stream):
                self.assertEqual(runner.run_mode('scheduled', self.root, self.state,
                                                 status=True), 0)
        run_audit.assert_called_once()
        report = next(event for event in events(stream) if event['event'] == 'report')
        self.assertEqual(report['mode'], {'requested': 'scheduled', 'resolved': 'scheduled-status'})
        self.assertFalse((self.state / runner.STATE_MARKER).exists())

    def test_busy_and_failed_audits_map_to_distinguishable_exits(self):
        with patch.object(runner, 'audit_run', return_value='busy'):
            stream = io.StringIO()
            with redirect_stdout(stream):
                self.assertEqual(runner.run_mode('manual', self.root, self.state),
                                 audit.BUSY_EXIT)
        self.assertEqual(events(stream)[-1]['disposition'], 'busy')
        with patch.object(runner, 'audit_run', side_effect=RuntimeError('review failed')):
            stream = io.StringIO()
            with redirect_stdout(stream):
                self.assertEqual(runner.run_mode('manual', self.root, self.state), 1)
        last = events(stream)[-1]
        self.assertEqual(last['disposition'], 'failed')
        self.assertIn('review failed', last['error'])

    def test_incompatible_state_refuses_the_run_without_writes(self):
        marker = self.state / runner.STATE_MARKER
        marker.write_text('{"format": 2}\n')
        with patch.object(runner, 'audit_run') as run_audit:
            stream = io.StringIO()
            with redirect_stdout(stream):
                self.assertEqual(runner.run_mode('scheduled', self.root, self.state), 2)
            run_audit.assert_not_called()
        self.assertEqual(marker.read_text(), '{"format": 2}\n')
        self.assertEqual(events(stream)[-1]['event'], 'refused')

    def test_invalid_installed_manifest_refuses(self):
        (self.root / 'scripts/factory/pack.json').write_text('{broken')
        with patch.object(runner, 'audit_run') as run_audit:
            self.assertEqual(runner.run_mode('scheduled', self.root, self.state), 2)
            run_audit.assert_not_called()

    def test_manual_mode_delegates_snapshot_while_preserving_publication_state(self):
        audit.write_json(self.state / 'pending.json', {
            'base': 'a' * 40, 'head': 'b' * 40, 'started': '2026-12-14T00:00:00+00:00',
            'commits': [], 'items': []})
        with patch.object(runner, 'audit_run', return_value='done') as run_audit:
            runner.run_mode('manual', self.root, self.state)
        run_audit.assert_called_once_with(self.state, status=False, initialize=None, swarm=True)
        self.assertTrue((self.state / 'pending.json').exists())


class VersionReportTest(PackFixture):
    def test_version_reports_the_installed_pack_without_writes(self):
        stream = io.StringIO()
        with redirect_stdout(stream):
            self.assertEqual(runner.version_report(self.root, self.state), 0)
        report = events(stream)[-1]
        self.assertEqual(report['revision'], self.first)
        self.assertEqual(report['mode'], {'requested': 'version', 'resolved': 'version'})
        self.assertEqual(report['state']['format'], 1)
        self.assertEqual(report['state']['recorded'], False)
        self.assertEqual(list(self.state.iterdir()), [])

    def test_version_refuses_an_invalid_manifest(self):
        (self.root / 'scripts/factory/pack.json').write_text('{"pack": "other"}')
        stream = io.StringIO()
        with redirect_stdout(stream):
            self.assertEqual(runner.version_report(self.root, self.state), 2)
        self.assertIn('Unknown pack', events(stream)[-1]['error'])


class UpdateTest(PackFixture):
    def test_update_switches_the_prepared_pack_as_a_unit(self):
        second = self.upgrade_origin('pack v2', version='v2')
        stream = io.StringIO()
        with redirect_stdout(stream):
            self.assertEqual(runner.update_pack(self.root, self.state, None, False), 0)
        self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), second)
        self.assertIn("'v2'", (self.root / 'scripts/factory/swarm_audit.py').read_text())
        self.assertEqual(run_git(self.root, 'symbolic-ref', '-q', 'HEAD', check=False), '')
        last = events(stream)[-1]
        self.assertEqual(last['disposition'], 'switched')
        self.assertEqual((last['from'], last['to']), (self.first, second))
        self.assertEqual([(line['result'], line['from'], line['to']) for line in journal(self.state)],
                         [('switched', self.first, second)])

    def test_dry_run_rehearses_the_switch_without_switching_or_journaling(self):
        second = self.upgrade_origin('pack v2', version='v2')
        stream = io.StringIO()
        with redirect_stdout(stream):
            self.assertEqual(runner.update_pack(self.root, self.state, None, True), 0)
        self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), self.first)
        self.assertEqual(events(stream)[-1]['disposition'], 'dry-run')
        self.assertEqual(journal(self.state), [])

    def test_already_current_pack_needs_no_switch(self):
        stream = io.StringIO()
        with redirect_stdout(stream):
            self.assertEqual(runner.update_pack(self.root, self.state, None, False), 0)
        self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), self.first)
        self.assertEqual(events(stream)[-1]['disposition'], 'already-current')
        self.assertEqual(journal(self.state), [])

    def plant_audit_records(self):
        pending = self.state / 'pending.json'
        pending.write_text('{"items": []}\n')
        receipt = self.state / 'runs' / self.first / 'receipt.md'
        receipt.parent.mkdir(parents=True)
        receipt.write_text('receipt body\n')
        return pending, receipt

    def test_already_current_compatible_pack_preserves_records_and_checkout(self):
        marker = self.state / runner.STATE_MARKER
        marker.write_text('{"format": 1}\n')
        self.plant_audit_records()
        before_state = file_snapshot(self.state)
        before_checkout = file_snapshot(self.root)
        for dry_run in (True, False):
            with self.subTest(dry_run=dry_run):
                stream = io.StringIO()
                with redirect_stdout(stream):
                    self.assertEqual(runner.update_pack(self.root, self.state, self.first,
                                                       dry_run), 0)
                self.assertEqual(events(stream)[-1]['disposition'], 'already-current')
                self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), self.first)
                self.assertEqual(file_snapshot(self.state), before_state)
                self.assertEqual(file_snapshot(self.root), before_checkout)
                self.assertEqual(journal(self.state), [])

    def test_already_current_refuses_unsupported_state_format(self):
        marker = self.state / runner.STATE_MARKER
        marker.write_text('{"format": 999}\n')
        self.plant_audit_records()
        before_state = file_snapshot(self.state)
        before_checkout = file_snapshot(self.root)
        for dry_run in (True, False):
            with self.subTest(dry_run=dry_run):
                stream = io.StringIO()
                with redirect_stdout(stream):
                    self.assertEqual(runner.update_pack(self.root, self.state, self.first,
                                                       dry_run), 2)
                refused = events(stream)[-1]
                self.assertEqual(refused['event'], 'refused')
                self.assertIn('format 999', refused['reason'])
                self.assertIn('state formats', refused['reason'])
                self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), self.first)
                self.assertEqual(file_snapshot(self.state), before_state)
                self.assertEqual(file_snapshot(self.root), before_checkout)

    def test_already_current_refuses_invalid_installed_manifest(self):
        manifest = self.root / 'scripts/factory/pack.json'
        original = manifest.read_text()
        manifest.write_text('{broken')
        before_state = file_snapshot(self.state)
        for dry_run in (True, False):
            with self.subTest(dry_run=dry_run):
                stream = io.StringIO()
                with redirect_stdout(stream):
                    self.assertEqual(runner.update_pack(self.root, self.state, self.first,
                                                       dry_run), 2)
                refused = events(stream)[-1]
                self.assertEqual(refused['event'], 'refused')
                self.assertIn('Invalid pack manifest', refused['reason'])
                self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), self.first)
                self.assertEqual(manifest.read_text(), '{broken')
                self.assertEqual(file_snapshot(self.state), before_state)
        manifest.write_text(original)

    def test_already_current_refuses_invalid_target_manifest(self):
        manifest = self.root / 'scripts/factory/pack.json'
        manifest.write_text('{broken')
        broken = commit_all(self.root, 'invalid installed manifest')
        manifest.write_text(json.dumps(MANIFEST, indent=2) + '\n')
        before_state = file_snapshot(self.state)
        for dry_run in (True, False):
            with self.subTest(dry_run=dry_run):
                stream = io.StringIO()
                with redirect_stdout(stream):
                    self.assertEqual(runner.update_pack(self.root, self.state, broken,
                                                       dry_run), 2)
                refused = events(stream)[-1]
                self.assertEqual(refused['event'], 'refused')
                self.assertIn('does not parse', refused['reason'])
                self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), broken)
                self.assertEqual(manifest.read_text(), json.dumps(MANIFEST, indent=2) + '\n')
                self.assertEqual(file_snapshot(self.state), before_state)

    def test_invalid_prepared_pack_is_refused_and_preserves_the_installed_version(self):
        cases = ({'manifest': {**MANIFEST, 'contract': 2}},
                 {'manifest': {**MANIFEST, 'skills': ['.claude/skills/other/SKILL.md']}},
                 {'test_body': FAILING_TEST})
        for overrides in cases:
            with self.subTest(overrides=sorted(overrides)):
                self.upgrade_origin('broken pack', **overrides)
                stream = io.StringIO()
                with redirect_stdout(stream):
                    self.assertEqual(runner.update_pack(self.root, self.state, None, False), 2)
                self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), self.first)
                self.assertEqual(events(stream)[-1]['event'], 'refused')
                self.assertEqual(journal(self.state), [])

    def test_incompatible_state_blocks_the_switch(self):
        self.upgrade_origin('pack v2', version='v2')
        marker = self.state / runner.STATE_MARKER
        marker.write_text('{"format": 2}\n')
        stream = io.StringIO()
        with redirect_stdout(stream):
            self.assertEqual(runner.update_pack(self.root, self.state, None, False), 2)
        self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), self.first)
        self.assertEqual(marker.read_text(), '{"format": 2}\n')
        self.assertEqual(journal(self.state), [])

    def test_busy_audit_lock_preserves_the_installed_version_and_journal(self):
        second = self.upgrade_origin('pack v2', version='v2')
        with (self.state / 'audit.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            stream = io.StringIO()
            with redirect_stdout(stream):
                self.assertEqual(runner.update_pack(self.root, self.state, None, False),
                                 audit.BUSY_EXIT)
        self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), self.first)
        self.assertEqual(events(stream)[-1]['disposition'], 'busy')
        self.assertEqual([line['result'] for line in journal(self.state)], ['busy'])

    def test_dry_run_reports_busy_without_journaling(self):
        self.upgrade_origin('pack v2', version='v2')
        with (self.state / 'audit.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.assertEqual(runner.update_pack(self.root, self.state, None, True),
                             audit.BUSY_EXIT)
        self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), self.first)
        self.assertEqual(journal(self.state), [])

    def test_conflicting_working_tree_fails_without_losing_the_installed_version(self):
        second = self.upgrade_origin('pack v2', version='v2')
        (self.root / 'scripts/factory/swarm_audit.py').write_text('LOCAL_EDIT\n')
        stream = io.StringIO()
        with redirect_stdout(stream):
            self.assertEqual(runner.update_pack(self.root, self.state, None, False), 1)
        self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), self.first)
        self.assertEqual(events(stream)[-1]['disposition'], 'failed')
        self.assertEqual([line['result'] for line in journal(self.state)], ['failed'])

    def test_interrupted_verification_rolls_back_to_the_installed_version(self):
        second = self.upgrade_origin('pack v2', version='v2')
        with patch.object(runner, 'read_manifest', side_effect=runner.PackError('boom')):
            stream = io.StringIO()
            with redirect_stdout(stream):
                self.assertEqual(runner.update_pack(self.root, self.state, None, False), 1)
        self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), self.first)
        self.assertIn("'v1'", (self.root / 'scripts/factory/swarm_audit.py').read_text())
        self.assertEqual([line['result'] for line in journal(self.state)], ['rolled-back'])
        self.assertEqual(events(stream)[-1]['disposition'], 'failed')

    def test_prepared_tests_can_read_the_packed_skills(self):
        second = self.upgrade_origin('pack with skill assertion', test_body=(
            'import unittest\nfrom pathlib import Path\n\n\nclass SkillTest(unittest.TestCase):\n'
            '    def test_skill_is_packed(self):\n'
            '        self.assertTrue(Path(".claude/skills/swarm-audit/SKILL.md").exists())\n'))
        self.assertEqual(runner.update_pack(self.root, self.state, None, False), 0)
        self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), second)

    def test_recorded_revision_rolls_back_offline_by_explicit_sha(self):
        self.upgrade_origin('pack v2', version='v2')
        self.assertEqual(runner.update_pack(self.root, self.state, None, False), 0)
        run_git(self.root, 'remote', 'set-url', 'origin', str(self.base / 'missing.git'))
        self.assertEqual(runner.update_pack(self.root, self.state, self.first, False), 0)
        self.assertEqual(run_git(self.root, 'rev-parse', 'HEAD'), self.first)
        self.assertEqual([line['result'] for line in journal(self.state)],
                         ['switched', 'switched'])


class RunnerMainTest(PackFixture):
    def test_argument_guards(self):
        for argv in (['--dry-run'], ['--update', '--status'], ['--update', '--version'],
                     ['--initialize', 'a' * 40, '--mode', 'manual'], ['--status', '--initialize'],
                     ['--version', '--status']):
            with self.subTest(argv=argv):
                with self.assertRaises(SystemExit):
                    runner.main(argv)

    def test_main_runs_the_requested_mode_with_fixture_paths(self):
        with patch.object(runner, 'run_mode', return_value=0) as run_mode:
            self.assertEqual(runner.main(['--root', str(self.root), '--state-dir', str(self.state),
                                         '--mode', 'manual']), 0)
        self.assertEqual(run_mode.call_args.args, ('manual', self.root, self.state))
        self.assertEqual(run_mode.call_args.kwargs, {'status': False, 'initialize': None})

    def test_main_update_passes_the_target_and_dry_run(self):
        with patch.object(runner, 'update_pack', return_value=0) as update:
            self.assertEqual(runner.main(['--root', str(self.root), '--state-dir', str(self.state),
                                         '--update', '--dry-run']), 0)
        self.assertEqual(update.call_args.args, (self.root, self.state, 'main', True))

    def test_main_version_reports_without_running(self):
        with patch.object(runner, 'run_mode') as run_mode, \
             patch.object(runner, 'audit_run') as run_audit:
            stream = io.StringIO()
            with redirect_stdout(stream):
                self.assertEqual(runner.main(['--root', str(self.root), '--state-dir',
                                              str(self.state), '--version']), 0)
        run_mode.assert_not_called()
        run_audit.assert_not_called()
        self.assertEqual(events(stream)[-1]['event'], 'report')


class LauncherRootTest(unittest.TestCase):
    """Two real launcher checkouts with offline git, gh and codex stubs."""

    def setUp(self):
        storage = tempfile.TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        self.base = Path(storage.name)
        self.stub_bin = self.base / 'bin'
        self.stub_bin.mkdir()
        self.write_stubs()
        self.packs = {label: self.make_pack(label) for label in ('a', 'b')}
        self.assertNotEqual(self.packs['a']['head'], self.packs['b']['head'])

    def write_stubs(self):
        binary = sys.executable
        git = f'''#!{binary}
import json, os, subprocess, sys
args = sys.argv[1:]
with open(os.environ['STUB_LOG'], 'a') as out:
    out.write(json.dumps({{'tool': 'git', 'cwd': os.getcwd(), 'args': args}}) + '\\n')
if args[:1] == ['fetch']:
    sys.exit(0)
if args[:1] == ['log']:
    print(os.environ['STUB_HEAD'] + ' current snapshot')
    sys.exit(0)
sys.exit(subprocess.run([os.environ['STUB_REAL_GIT'], *args]).returncode)
'''
        gh = f'''#!{binary}
import json, os, sys
args = sys.argv[1:]
with open(os.environ['STUB_LOG'], 'a') as out:
    out.write(json.dumps({{'tool': 'gh', 'cwd': os.getcwd(), 'args': args}}) + '\\n')
sha = os.environ['STUB_HEAD']
if args[:2] == ['api', 'user']:
    print('enikey87')
elif args[:1] == ['api']:
    endpoint = args[-1]
    if args[1:3] == ['--method', 'POST']:
        print(json.dumps({{'html_url': 'https://github.com/gorecode/mu-boxer-2/pull/99#issuecomment-1'}}))
    elif endpoint.endswith('/branches/main'):
        print(json.dumps({{'commit': {{'sha': sha}}}}))
    elif ('issues/comments' in endpoint or '/issues/99/comments?' in endpoint
          or '/issues?state=all&since=' in endpoint):
        print(json.dumps([[]]))
    elif '/commits/' in endpoint and endpoint.endswith('/pulls?per_page=100'):
        pr = {{'number': 99, 'merged_at': '2026-12-10T00:00:00Z',
               'merge_commit_sha': sha, 'base': {{'ref': 'main'}},
               'head': {{'ref': 'feature/agent-issue-98',
                         'repo': {{'full_name': 'gorecode/mu-boxer-2'}}}}}}
        print(json.dumps([[pr]]))
    else:
        raise SystemExit(f'unsupported gh api {{endpoint}}')
elif args[:2] == ['pr', 'comment']:
    print(f'https://github.com/gorecode/mu-boxer-2/pull/{{args[2]}}#issuecomment-1')
elif args[:2] == ['issue', 'create']:
    print('https://github.com/gorecode/mu-boxer-2/issues/1')
else:
    raise SystemExit(f'unsupported gh {{args}}')
'''
        codex = f'''#!{binary}
import json, os, sys
from pathlib import Path
args = sys.argv[1:]
prompt = sys.stdin.read()
with open(os.environ['STUB_LOG'], 'a') as out:
    out.write(json.dumps({{'tool': 'codex', 'cwd': os.getcwd(), 'args': args}}) + '\\n')
Path(os.environ['STUB_PROMPT']).write_text(prompt)
output = Path(args[args.index('-o') + 1])
output.write_text(Path(os.environ['STUB_REPORT']).read_text())
'''
        for name, body in (('git', git), ('gh', gh), ('codex', codex)):
            path = self.stub_bin / name
            path.write_text(body)
            path.chmod(0o755)

    def make_pack(self, label):
        root = self.base / f'pack-{label}'
        scripts = root / 'scripts/factory'
        scripts.mkdir(parents=True)
        manifest = REPO_ROOT / 'scripts/factory/pack.json'
        shutil.copy2(manifest, scripts / manifest.name)
        for path in json.loads(manifest.read_text())['launchers']:
            shutil.copy2(REPO_ROOT / path, scripts / Path(path).name)
        skill = root / '.claude/skills/swarm-audit'
        skill.mkdir(parents=True)
        marker = f'FIXTURE_SKILL_{label.upper()}'
        (skill / 'SKILL.md').write_text(
            f'# Swarm audit skill\n\nSource: {marker}.\n\n'
            f'## Review checklist\n\n- Use the {marker} checklist.\n')
        catalog = skill / 'references/playtest-scenarios.md'
        catalog.parent.mkdir()
        catalog_marker = f'FIXTURE_PLAYTEST_{label.upper()}'
        catalog.write_text(f'S01 {catalog_marker}\n')
        run_git(root, 'init', '-q', '-b', 'main')
        head = commit_all(root, f'pack {label}')
        return {'root': root, 'head': head, 'label': label, 'marker': marker,
                'catalog': catalog, 'catalog_marker': catalog_marker}

    def output_events(self, result):
        return [json.loads(line) for line in result.stdout.splitlines()
                if line.startswith('{')]

    def invoke(self, pack, *args, root=None, state=None, mode=None, findings=None):
        run_dir = Path(tempfile.mkdtemp(prefix='run-', dir=self.base))
        state = state or run_dir / 'state'
        state.mkdir(parents=True, exist_ok=True)
        log = run_dir / 'stub-log.jsonl'
        prompt = run_dir / 'prompt.txt'
        report = run_dir / 'codex-report.json'
        if mode == 'scheduled':
            report.write_text(json.dumps({'testedRevision': pack['head'], 'entries': [{
                'kind': 'pr', 'pr': 99, 'revision': pack['head'], 'complete': True,
                'browser': 'Fixture browser check', 'technical': 'Fixture technical check',
                'blocked': None, 'findings': []}]}))
            if not (state / 'pending.json').exists() and not (state / 'checkpoint.json').exists():
                audit.write_json(state / 'checkpoint.json', {'revision': BASE})
                audit.write_json(state / 'pending.json', {
                    'base': BASE, 'head': pack['head'],
                    'started': '2026-12-14T00:00:00+00:00',
                    'commits': [{'sha': pack['head'], 'message': 'fixture'}],
                    'items': [{'kind': 'pr', 'pr': 99, 'issue': 98, 'head': pack['head']}]})
        elif mode == 'manual':
            report.write_text(json.dumps({
                'revision': pack['head'], 'complete': True,
                'browser': 'Fixture browser check', 'technical': 'Fixture technical check',
                'blocked': '', 'scenarios': '# Scenarios', 'defects': '# Defects',
                'findings': findings or []}))
        else:
            report.write_text('{}')
        env = {**os.environ,
               'PATH': str(self.stub_bin) + os.pathsep + os.environ.get('PATH', ''),
               'PYTHONDONTWRITEBYTECODE': '1',
               'STUB_LOG': str(log),
               'STUB_REAL_GIT': shutil.which('git'),
               'STUB_HEAD': pack['head'],
               'STUB_PROMPT': str(prompt),
               'STUB_REPORT': str(report)}
        command = [sys.executable,
                   str(pack['root'] / 'scripts/factory/audit_runner.py'),
                   '--root', str(root or pack['root']),
                   '--state-dir', str(state), *args]
        result = subprocess.run(command, cwd=str(self.base), env=env,
                                text=True, capture_output=True, timeout=30)
        entries = []
        if log.exists():
            entries = [json.loads(line) for line in log.read_text().splitlines()]
        return result, entries, prompt, state

    def assert_same_root_agreement(self, mode):
        for label, pack in self.packs.items():
            with self.subTest(mode=mode, pack=label):
                result, entries, prompt_file, state = self.invoke(
                    pack, '--mode', mode, mode=mode)
                self.assertEqual(result.returncode, 0, result.stderr or result.stdout)
                output = self.output_events(result)
                report = next(event for event in output if event['event'] == 'report')
                self.assertEqual(report['root'], str(pack['root']))
                self.assertEqual(report['revision'], pack['head'])
                self.assertEqual(report['mode']['resolved'], mode)
                self.assertEqual(output[-1]['disposition'], 'completed')
                self.assertTrue(entries)
                self.assertEqual(
                    {entry['cwd'] for entry in entries if entry['tool'] in ('git', 'gh')},
                    {str(pack['root'])})
                if mode == 'manual':
                    self.assertTrue(any(entry['tool'] == 'git' and entry['args'][:1] == ['fetch']
                                        for entry in entries))
                    self.assertTrue(any(entry['tool'] == 'git' and entry['args'][:1] == ['log']
                                        for entry in entries))
                prompt = prompt_file.read_text()
                self.assertIn(pack['marker'], prompt)
                self.assertIn(f"Work from {pack['root']}", prompt)
                self.assertEqual(prompt.count(pack['catalog_marker']), 1)
                other = 'b' if label == 'a' else 'a'
                self.assertNotIn(self.packs[other]['marker'], prompt)
                self.assertNotIn(self.packs[other]['catalog_marker'], prompt)
                if mode == 'manual':
                    snapshot = state / 'snapshots' / pack['head']
                    self.assertEqual((snapshot / 'scenarios.md').read_text(), '# Scenarios\n')
                    self.assertEqual((snapshot / 'defects.md').read_text(), '# Defects\n')
                    self.assertTrue((snapshot / 'complete.json').exists())
                    self.assertEqual(sum(entry['tool'] == 'codex' for entry in entries), 1)
                    self.assertFalse((state / 'prs').exists())
                else:
                    self.assertIn('Use --run for browser, server and build commands.', prompt)
                    result_path = state / 'prs' / f"99-{pack['head']}" / 'result.json'
                    self.assertEqual(json.loads(result_path.read_text())['testedRevision'], pack['head'])
                    receipt_path = result_path.with_name('receipt-99.md')
                    self.assertIn('Player and regression build', receipt_path.read_text())
                    self.assertEqual(
                        json.loads((state / 'checkpoint.json').read_text())['revision'],
                        pack['head'])
                    self.assertFalse((state / 'pending.json').exists())

    def test_scheduled_same_root_reports_and_uses_the_launcher_pack(self):
        self.assert_same_root_agreement('scheduled')

    def test_manual_same_root_reports_and_uses_the_launcher_pack(self):
        self.assert_same_root_agreement('manual')

    def test_missing_or_empty_catalog_prevents_review_and_delivery(self):
        pack = self.packs['a']
        for catalog in ('', None):
            with self.subTest(catalog=catalog):
                if catalog is None:
                    pack['catalog'].unlink()
                else:
                    pack['catalog'].write_text(catalog)
                result, entries, prompt, state = self.invoke(pack, '--mode', 'manual', mode='manual')
                self.assertEqual(result.returncode, runner.EXIT_FAILED, result.stdout)
                self.assertFalse(prompt.exists())
                self.assertFalse(any(entry['tool'] == 'codex' for entry in entries))
                self.assertFalse(any(entry['args'][:2] == ['issue', 'create'] for entry in entries))
                self.assertFalse((state / 'snapshots' / pack['head'] / 'complete.json').exists())

    def test_manual_confirmed_playtest_finding_reaches_worker_queue_once(self):
        pack = self.packs['a']
        finding = {'key': 'story-caption-cue', 'queue': 'task',
                   'title': 'Match Story combat hints to the opponent attack',
                   'observation': 'R04 in Chrome: the Animator pounce shows shovel recovery.',
                   'fix': 'Resolve the hint from the opponent and actual attack.',
                   'acceptance': 'Replay the Shopfront pounce with the accepted hint in RU and EN.'}
        result, entries, prompt, state = self.invoke(
            pack, '--mode', 'manual', mode='manual', findings=[finding])
        self.assertEqual(result.returncode, 0, result.stderr or result.stdout)
        self.assertIn(pack['catalog_marker'], prompt.read_text())
        create, = [entry['args'] for entry in entries if entry['args'][:2] == ['issue', 'create']]
        labels = [create[i + 1] for i, arg in enumerate(create) if arg == '--label']
        self.assertEqual(labels, ['task', 'bug'])
        body = Path(create[create.index('--body-file') + 1]).read_text()
        self.assertIn(finding['observation'], body)
        self.assertIn(f"<!-- swarm-audit:{pack['head']}:{finding['key']} -->", body)
        retry, retry_entries, retry_prompt, _ = self.invoke(
            pack, '--mode', 'manual', mode='manual', state=state, findings=[finding])
        self.assertEqual(retry.returncode, 0, retry.stderr or retry.stdout)
        self.assertFalse(retry_prompt.exists())
        self.assertFalse(any(entry['args'][:2] == ['issue', 'create'] for entry in retry_entries))

    def test_mismatched_root_is_refused_before_discovery_and_preserves_state(self):
        pack_a, pack_b = self.packs['a'], self.packs['b']
        state = self.base / 'mismatch-state'
        state.mkdir()
        audit.write_json(state / 'state_format.json', {'format': 1})
        audit.write_json(state / 'checkpoint.json', {'revision': BASE})
        audit.write_json(state / 'pending.json', {
            'base': BASE, 'head': pack_b['head'],
            'started': '2026-12-14T00:00:00+00:00',
            'commits': [{'sha': pack_b['head'], 'message': 'pending'}],
            'items': [{'kind': 'pr', 'pr': 99, 'issue': 98, 'head': pack_b['head']}]})
        audit.write_json(state / 'prs' / f"99-{HEAD}" / 'result.json', {
            'revision': HEAD, 'complete': True, 'browser': 'kept',
            'technical': 'kept', 'findings': []})
        audit.write_json(state / 'runs' / HEAD / 'complete.json', {
            'range': {'commits': [{'sha': HEAD}]}, 'issues': []})
        (state / 'updates.jsonl').write_text('{"result": "kept"}\n')

        def snapshot():
            return {str(path.relative_to(state)): path.read_bytes()
                    for path in sorted(state.rglob('*')) if path.is_file()}

        before = snapshot()
        for mode in ('scheduled', 'manual'):
            for status in ([], ['--status']):
                with self.subTest(mode=mode, status=bool(status)):
                    result, entries, prompt, returned_state = self.invoke(
                        pack_a, '--mode', mode, *status,
                        root=pack_b['root'], state=state, mode=None)
                    self.assertEqual(result.returncode, runner.EXIT_REFUSED,
                                     result.stderr or result.stdout)
                    self.assertEqual(returned_state, state)
                    output = self.output_events(result)
                    self.assertEqual(output[-1]['event'], 'refused')
                    self.assertEqual(output[-1]['mode'], mode)
                    self.assertIn(str(pack_b['root']), output[-1]['reason'])
                    self.assertIn(str(pack_a['root']), output[-1]['reason'])
                    self.assertEqual(entries, [])
                    self.assertFalse(prompt.exists())
                    self.assertEqual(snapshot(), before)

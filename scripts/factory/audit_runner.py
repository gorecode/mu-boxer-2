#!/usr/bin/env python3
"""One versioned entry point for the scheduled and manual swarm audits.

Modes:
  --mode scheduled  run the published-range audit (the cron semantics)
  --mode manual     audit the current main snapshot (also available as swarm_audit.py --swarm)
  --status          preview the resolved mode without GitHub writes
  --version         print the installed pack report and exit

Update contract (--update [BRANCH|SHA], --dry-run): fetch the target revision,
verify the prepared pack as a unit (manifest, launchers, skills, state
compatibility and the prepared pack's factory tests), then switch the
operational checkout under a short exclusive audit lock with LFS smudge
disabled. A target that is already installed still validates the installed
manifest and the selected state's compatibility before reporting
already-current; that compatible no-op does not change the checkout. Failure
rolls back to the previous revision; the old pack, the state journal and every
pending run and receipt stay untouched. The switch never deletes checkouts,
Git LFS storage or untracked files.

Both modes share the existing audit state directory and audit lock. The state
layout version is recorded in ``state_format.json``; a pack refuses to run or
to switch when the state format is outside its declared ``stateFormats``.
Every attempt is appended to ``updates.jsonl`` in the state directory.

Exit codes: 0 completed, 1 failed, 2 refused by contract, 3 busy.
"""
import argparse
import fcntl
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys
import tarfile
import tempfile

from swarm_audit import BUSY_EXIT, SHA, STATE, run as audit_run
from swarm_watch import now

ROOT = Path(__file__).resolve().parents[2]
PACK_CONTRACT = 1
STATE_MARKER = 'state_format.json'
UPDATE_JOURNAL = 'updates.jsonl'
LEGACY_STATE_FORMAT = 1
EXIT_FAILED = 1
EXIT_REFUSED = 2
FETCH_TIMEOUT = 300
ARCHIVE_TIMEOUT = 120
TEST_TIMEOUT = 900
LOG_TAIL = 8 * 1024
ERROR_TAIL = 2000


class PackError(RuntimeError):
    """The installed or prepared pack violates the versioned contract."""


def tail_text(text, limit=ERROR_TAIL):
    return str(text).strip()[-limit:]


def emit(event, **fields):
    print(json.dumps({'event': event, 'at': now(), **fields},
                     ensure_ascii=False, sort_keys=True), flush=True)


def git(root, *args, timeout=45, skip_smudge=False):
    env = dict(os.environ)
    if skip_smudge:
        env['GIT_LFS_SKIP_SMUDGE'] = '1'
    try:
        result = subprocess.run(['git', *args], cwd=str(root), text=True,
                                capture_output=True, timeout=timeout, env=env)
    except (FileNotFoundError, subprocess.TimeoutExpired) as error:
        raise RuntimeError(f'git {args[0]} unavailable: {tail_text(error, 300)}')
    if result.returncode:
        raise RuntimeError(f"git {' '.join(args)} failed (exit {result.returncode}): "
                           f'{tail_text(result.stderr, 500)}')
    return result.stdout.strip()


def commit_exists(root, sha):
    return subprocess.run(['git', '-C', str(root), 'cat-file', '-e', f'{sha}^{{commit}}'],
                          capture_output=True).returncode == 0


def safe_path(value):
    if not isinstance(value, str) or not value or value.startswith('/') or '\\' in value:
        return False
    parts = PurePosixPath(value).parts
    return bool(parts) and all(part not in ('', '.', '..') for part in parts)


def validate_manifest(manifest):
    if not isinstance(manifest, dict):
        raise PackError('Pack manifest is not an object')
    if manifest.get('pack') != 'mu-boxer-2-audit':
        raise PackError(f"Unknown pack: {manifest.get('pack')!r}")
    if manifest.get('contract') != PACK_CONTRACT:
        raise PackError(f"Unsupported pack contract: {manifest.get('contract')!r}")
    formats = manifest.get('stateFormats')
    if (not isinstance(formats, list) or not formats
            or not all(isinstance(value, int) and not isinstance(value, bool) and value > 0
                       for value in formats)):
        raise PackError('Pack stateFormats must be a list of positive integers')
    for key in ('launchers', 'skills'):
        paths = manifest.get(key)
        if not isinstance(paths, list) or not paths or not all(map(safe_path, paths)):
            raise PackError(f'Pack {key} must be a list of safe relative paths')


def read_manifest(root):
    path = root / 'scripts/factory/pack.json'
    try:
        manifest = json.loads(path.read_text())
    except (OSError, ValueError) as error:
        raise PackError(f'Invalid pack manifest at {path}: {tail_text(error, 200)}')
    validate_manifest(manifest)
    return manifest


def state_format(state_dir):
    path = state_dir / STATE_MARKER
    if not path.exists():
        return LEGACY_STATE_FORMAT, False
    try:
        value = json.loads(path.read_text())['format']
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise PackError(f'Invalid state format marker {path}: {tail_text(error, 200)}')
    if not isinstance(value, int) or isinstance(value, bool) or value <= 0:
        raise PackError(f'Invalid state format in {path}: {value!r}')
    return value, True


def ensure_state_marker(state_dir):
    _, recorded = state_format(state_dir)
    if not recorded:
        state_dir.mkdir(parents=True, exist_ok=True)
        (state_dir / STATE_MARKER).write_text(json.dumps({'format': LEGACY_STATE_FORMAT}) + '\n')


def checkpoint_revision(state_dir):
    try:
        value = json.loads((state_dir / 'checkpoint.json').read_text())
        return value['revision'] if SHA.fullmatch(str(value.get('revision'))) else None
    except (OSError, ValueError, AttributeError, KeyError):
        return None


def installed_pack(root, state_dir):
    """Resolve the installed pack: manifest, revision, cleanliness and state."""
    report = {'root': str(root), 'revision': 'unknown', 'modified': [], 'error': None}
    try:
        report['manifest'] = read_manifest(root)
    except PackError as error:
        report['error'] = tail_text(error)
        return report
    try:
        report['revision'] = git(root, 'rev-parse', 'HEAD')
        status = git(root, 'status', '--porcelain', '--',
                     *report['manifest']['launchers'], *report['manifest']['skills'])
        report['modified'] = [line[3:] for line in status.splitlines() if line.strip()]
    except RuntimeError as error:
        report['error'] = tail_text(error)
        return report
    try:
        fmt, recorded = state_format(state_dir)
        report['state'] = {'dir': str(state_dir), 'format': fmt, 'recorded': recorded,
                           'compatible': fmt in report['manifest']['stateFormats'],
                           'checkpoint': checkpoint_revision(state_dir)}
    except PackError as error:
        report['state'] = {'dir': str(state_dir), 'compatible': False,
                           'error': tail_text(error)}
    return report


def root_mismatch(root):
    requested = Path(root).expanduser().resolve()
    launcher = ROOT.resolve()
    if requested != launcher:
        return f'Requested root {requested} differs from the launcher checkout {launcher}'
    return None


def run_mode(mode, root, state_dir, *, status=False, initialize=None):
    root = Path(root).expanduser().resolve()
    mismatch = root_mismatch(root)
    if mismatch is not None:
        emit('refused', mode=mode, reason=mismatch)
        return EXIT_REFUSED
    report = installed_pack(root, state_dir)
    reason = report['error'] or report.get('state', {}).get('error') \
        or (None if report.get('state', {}).get('compatible') else 'incompatible state')
    if reason is not None:
        emit('refused', mode=mode, reason=reason)
        return EXIT_REFUSED
    report['mode'] = {'requested': mode, 'resolved': f'{mode}-status' if status else mode}
    emit('report', **report)
    if not status:
        ensure_state_marker(state_dir)
    try:
        result = audit_run(state_dir, status=status, initialize=initialize,
                           swarm=(mode == 'manual'))
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
        emit('disposition', mode=report['mode']['resolved'], disposition='failed',
             error=tail_text(error))
        return EXIT_FAILED
    disposition = 'busy' if result == 'busy' else 'completed'
    emit('disposition', mode=report['mode']['resolved'], disposition=disposition)
    return BUSY_EXIT if disposition == 'busy' else 0


def version_report(root, state_dir):
    report = installed_pack(root, state_dir)
    emit('report', mode={'requested': 'version', 'resolved': 'version'}, **report)
    return EXIT_REFUSED if report['error'] is not None else 0


def fetch_target(root, target):
    if not target:
        target = 'main'
    if SHA.fullmatch(target):
        if commit_exists(root, target):
            return target
        git(root, 'fetch', '--no-tags', 'origin', target, timeout=FETCH_TIMEOUT)
        if not commit_exists(root, target):
            raise PackError(f'Target revision {target} stayed unavailable after the fetch')
        return target
    git(root, 'fetch', '--no-tags', 'origin', target, timeout=FETCH_TIMEOUT)
    return git(root, 'rev-parse', 'FETCH_HEAD^{commit}')


def prepared_manifest(root, sha):
    def tree_file(path):
        content = git(root, 'show', f'{sha}:{path}')
        if not content.strip():
            raise PackError(f'Prepared pack file {path} is empty at {sha[:8]}')
        return content

    try:
        manifest = json.loads(tree_file('scripts/factory/pack.json'))
    except ValueError as error:
        raise PackError(f'Prepared pack manifest does not parse at {sha[:8]}: '
                        f'{tail_text(error, 200)}')
    validate_manifest(manifest)
    for path in manifest['launchers'] + manifest['skills']:
        tree_file(path)
    return manifest


def run_prepared_tests(root, sha):
    with tempfile.TemporaryDirectory(prefix='pack-verify-') as tmp:
        archive = Path(tmp) / 'pack.tar'
        try:
            git(root, 'archive', '--format=tar', '-o', str(archive), sha, '--',
                'scripts', 'tests', '.claude/skills', timeout=ARCHIVE_TIMEOUT)
        except RuntimeError as error:
            raise PackError(f'Prepared pack archive failed at {sha[:8]}: {tail_text(error, 300)}')
        extract = Path(tmp) / 'pack'
        with tarfile.open(archive) as tar:
            try:
                tar.extractall(extract, filter='data')
            except TypeError:
                tar.extractall(extract)
        if not (extract / 'scripts/factory/pack.json').exists():
            raise PackError(f'Prepared pack archive misses scripts/factory at {sha[:8]}')
        try:
            result = subprocess.run(
                [sys.executable, '-m', 'unittest', 'discover', '-s', 'tests/factory'],
                cwd=str(extract), text=True, capture_output=True, timeout=TEST_TIMEOUT,
                env={**os.environ, 'GIT_LFS_SKIP_SMUDGE': '1'})
        except subprocess.TimeoutExpired as error:
            raise PackError(f'Prepared pack tests timed out: {tail_text(error, 300)}')
        if result.returncode:
            raise PackError('Prepared pack tests failed:\n'
                            + tail_text(result.stderr or result.stdout, LOG_TAIL))


def verify_prepared(root, sha, state_dir):
    manifest = prepared_manifest(root, sha)
    state_compatibility(manifest, state_dir, 'Prepared')
    run_prepared_tests(root, sha)
    return manifest


def journal_append(state_dir, entry):
    path = state_dir / UPDATE_JOURNAL
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('a') as out:
        out.write(json.dumps({'at': now(), **entry}, ensure_ascii=False, sort_keys=True) + '\n')


def state_compatibility(manifest, state_dir, source):
    fmt, _ = state_format(state_dir)
    if fmt not in manifest['stateFormats']:
        raise PackError(f"{source} pack supports state formats {manifest['stateFormats']}, "
                        f'the installed state has format {fmt}')


def assert_current_target(root, sha, state_dir):
    """Refuse an already-current target that cannot run the selected state.

    The installed working tree and the target revision are both validated.
    A compatible result writes nothing and does not switch the checkout.
    """
    installed = read_manifest(root)
    state_compatibility(installed, state_dir, 'Installed')
    prepared = prepared_manifest(root, sha)
    state_compatibility(prepared, state_dir, 'Prepared')


def switch_pack(root, sha, state_dir, *, dry_run=False):
    previous = git(root, 'rev-parse', 'HEAD')
    if previous == sha:
        assert_current_target(root, sha, state_dir)
        return {'disposition': 'already-current', 'from': previous, 'to': sha}
    manifest = verify_prepared(root, sha, state_dir)
    state_dir.mkdir(parents=True, exist_ok=True)
    with (state_dir / 'audit.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            if not dry_run:
                journal_append(state_dir, {'kind': 'update', 'from': previous, 'to': sha,
                                           'result': 'busy'})
            return {'disposition': 'busy', 'from': previous, 'to': sha}
        fmt, _ = state_format(state_dir)
        if fmt not in manifest['stateFormats']:
            raise PackError(f'State format {fmt} became incompatible during the switch')
        if dry_run:
            return {'disposition': 'dry-run', 'from': previous, 'to': sha, 'ready': True}
        try:
            git(root, 'switch', '--detach', sha, skip_smudge=True)
            head = git(root, 'rev-parse', 'HEAD')
            if head != sha:
                raise RuntimeError(f'Switch verification failed: HEAD is {head}')
            installed = read_manifest(root)
            if fmt not in installed['stateFormats']:
                raise RuntimeError('Installed pack state formats changed during the switch')
        except (OSError, RuntimeError, subprocess.TimeoutExpired) as error:
            restored = None
            rollback_error = None
            try:
                if git(root, 'rev-parse', 'HEAD') != previous:
                    git(root, 'switch', '--detach', previous, skip_smudge=True)
                    restored = git(root, 'rev-parse', 'HEAD')
            except (OSError, RuntimeError, subprocess.TimeoutExpired) as rollback:
                rollback_error = rollback
            journal_append(state_dir, {'kind': 'update', 'from': previous, 'to': sha,
                                       'result': 'rolled-back' if restored == previous else 'failed',
                                       'detail': tail_text(error, 500)})
            if rollback_error is not None:
                raise RuntimeError(f'Switch to {sha[:8]} failed and rollback could not '
                                   f'restore {previous[:8]}: {tail_text(rollback_error, 500)}')
            raise RuntimeError(f'Switch to {sha[:8]} failed; installed revision '
                               f'{previous[:8]} preserved: {tail_text(error, 500)}')
        journal_append(state_dir, {'kind': 'update', 'from': previous, 'to': sha,
                                   'result': 'switched'})
        return {'disposition': 'switched', 'from': previous, 'to': sha}


def update_pack(root, state_dir, target, dry_run):
    try:
        sha = fetch_target(root, target)
        result = switch_pack(root, sha, state_dir, dry_run=dry_run)
    except PackError as error:
        emit('refused', target=target, dry_run=dry_run, reason=tail_text(error))
        return EXIT_REFUSED
    except (OSError, RuntimeError, subprocess.TimeoutExpired) as error:
        emit('disposition', target=target, dry_run=dry_run, disposition='failed',
             error=tail_text(error))
        return EXIT_FAILED
    emit('disposition', target=target, dry_run=dry_run, **result)
    return BUSY_EXIT if result['disposition'] == 'busy' else 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--mode', choices=('scheduled', 'manual'), default='scheduled',
                        help='scheduled: published-range audit; manual: current main snapshot')
    parser.add_argument('--status', action='store_true', help='preview without GitHub writes')
    parser.add_argument('--initialize', metavar='AUDITED_SHA',
                        help='one-time scheduled baseline (scheduled mode only)')
    parser.add_argument('--state-dir', type=Path, default=STATE,
                        help='audit state directory (default: %(default)s)')
    parser.add_argument('--root', type=Path, default=ROOT,
                        help='operational checkout providing the pack')
    parser.add_argument('--version', action='store_true', help='print the installed pack report')
    parser.add_argument('--update', nargs='?', const='main', default=None, metavar='BRANCH_OR_SHA',
                        help='verify and switch to a prepared pack (default: origin main)')
    parser.add_argument('--dry-run', action='store_true', help='rehearse --update without switching')
    args = parser.parse_args(argv)
    args.root = args.root.expanduser()
    args.state_dir = args.state_dir.expanduser()

    if args.update is not None:
        if args.status or args.initialize or args.version:
            parser.error('--update combines with neither --status, --initialize nor --version')
        return update_pack(args.root, args.state_dir, args.update, args.dry_run)
    if args.dry_run:
        parser.error('--dry-run applies to --update')
    if args.status and args.initialize:
        parser.error('--status combines with neither --initialize')
    if args.initialize and args.mode != 'scheduled':
        parser.error('--initialize applies to the scheduled mode')
    if args.version:
        if args.status:
            parser.error('--version combines with neither --status')
        return version_report(args.root, args.state_dir)
    return run_mode(args.mode, args.root, args.state_dir, status=args.status,
                    initialize=args.initialize)


if __name__ == '__main__':
    raise SystemExit(main())

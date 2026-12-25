#!/usr/bin/env python3
"""Export a pinned game build into an active swarm audit's scratch directory."""

import argparse
from contextlib import contextmanager, suppress
import ctypes
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile

from checkout_assets import NO_SMUDGE, git_env, hydrate, object_stores, relative_path, runtime_paths

CONTEXT = 'MU_BOXER_AUDIT_CONTEXT'
SHA = re.compile(r'[a-f0-9]{40}')
EXCLUDED = 'scene-lab/public/previews'
MARKER = '.audit-export.json'
CHECK_TIMEOUT = 15 * 60
PR_SET_CHILD_SUBREAPER = 36
PR_GET_CHILD_SUBREAPER = 37


def remove_scratch(path):
    def fail_walk(error):
        raise error

    if path.is_symlink():
        raise RuntimeError(f'Audit scratch is a symlink; preserved {path}')
    for root, dirs, files in os.walk(path, onerror=fail_walk, followlinks=False):
        names = set(dirs) | set(files)
        if names & {'.git', 'lfs', 'objects', 'alternates'}:
            raise RuntimeError(f'Audit scratch contains Git or object storage; preserved {path}')
        if os.path.ismount(root):
            raise RuntimeError(f'Audit scratch contains a mount; preserved {path}')
    shutil.rmtree(path)


def ensure_revisions(source, revisions):
    """Fetch once into the existing authorized repository when a pin is missing."""
    if not revisions or any(not SHA.fullmatch(sha) for sha in revisions):
        raise ValueError('Audit source revisions must be full commit SHAs')

    def has_commit(sha):
        result = subprocess.run(['git', 'cat-file', '-t', sha], cwd=source,
                                env=git_env(), capture_output=True, timeout=30)
        return result.stdout.strip() == b'commit' and result.returncode == 0

    missing = tuple(sha for sha in revisions if not has_commit(sha))
    if missing:
        try:
            subprocess.run(['git', '-c', 'maintenance.auto=false', 'fetch', '--no-tags',
                            'origin', 'refs/heads/main'],
                           cwd=source, env=git_env(), capture_output=True, timeout=120)
        except subprocess.TimeoutExpired:
            pass
    return tuple(sha for sha in missing if not has_commit(sha))


def source_paths(source, revision, includes):
    # Fighter handoffs were added after some ranges that can still be audited.
    handoffs = subprocess.run(['git', '-C', str(source), 'cat-file', '-e',
                               f'{revision}:handoff/fighters'],
                              env=git_env(), capture_output=True, timeout=30)
    return list(dict.fromkeys(['scene-lab'] + (['handoff/fighters'] if not handoffs.returncode else [])
                              + list(includes)))


def extract(source, revision, scratch, includes):
    args = ['git', '-C', str(source), *NO_SMUDGE, '--literal-pathspecs', 'archive', revision,
            '--', *source_paths(source, revision, map(str, includes))]
    with subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          env=git_env()) as archive:
        try:
            with tarfile.open(fileobj=archive.stdout, mode='r|') as stream:
                def entries():
                    for entry in stream:
                        path = relative_path(entry.name)
                        if path.is_relative_to(EXCLUDED) and not any(
                                path.is_relative_to(prefix) or prefix.is_relative_to(path) for prefix in includes):
                            continue
                        yield entry

                stream.extractall(scratch, members=entries(), filter='data')
        except BaseException:
            archive.terminate()
            raise
        if archive.wait(timeout=30):
            raise RuntimeError(f'Cannot export source at {revision}')


def scratch_paths(source, scratch):
    source = source.resolve(strict=True)
    if scratch.resolve(strict=True) != scratch or not scratch.is_dir():
        raise ValueError('Audit scratch must be a real absolute directory')
    stores = object_stores(source)
    if any(scratch.is_relative_to(path) or path.is_relative_to(scratch) for path in (source, *stores)):
        raise ValueError('Audit scratch must be outside source and object storage')
    return source, stores


def export(source, scratch, allowed, revision, includes=(), assets=()):
    if not SHA.fullmatch(revision) or revision not in allowed:
        raise ValueError('Revision is outside this audit run')
    source, stores = scratch_paths(source, scratch)
    includes = tuple(sorted(set(includes) | set(assets)))
    assets = tuple(sorted(set(assets)))
    includes_paths = tuple(relative_path(path) for path in includes)
    build = scratch / f'build-{revision}'
    expected = {'revision': revision, 'includes': list(includes), 'extraAssets': list(assets)}
    if build.is_symlink() or build.exists():
        if build.is_symlink() or (build / MARKER).is_symlink():
            raise ValueError('Unexpected symlink in the audit export')
        receipt = json.loads((build / MARKER).read_text())
        if not all(receipt.get(key) == value for key, value in expected.items()):
            raise ValueError('This revision was already exported with a different input set')
        return receipt

    with tempfile.TemporaryDirectory(prefix='.export-', dir=scratch) as temporary:
        stage = Path(temporary) / 'source'
        stage.mkdir()
        extract(source, revision, stage, includes_paths)
        counts = hydrate(stage, (*runtime_paths(stage), *assets), stores)
        result = {**expected, 'path': str(build), **counts}
        (stage / MARKER).write_text(json.dumps(result) + '\n')
        stage.rename(build)
    return result


@contextmanager
def reap_detached_children():
    if sys.platform != 'linux':
        yield
        return
    # Playwright can start Chrome in a separate process group.
    libc = ctypes.CDLL(None, use_errno=True)
    previous = ctypes.c_int()
    if libc.prctl(PR_GET_CHILD_SUBREAPER, ctypes.byref(previous), 0, 0, 0) != 0:
        raise OSError(ctypes.get_errno(), 'Cannot read audit child reaper status')
    if libc.prctl(PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) != 0:
        raise OSError(ctypes.get_errno(), 'Cannot track detached audit processes')
    try:
        yield
    finally:
        try:
            pid = os.getpid()
            children = Path(f'/proc/{pid}/task/{pid}/children')
            while remaining := [int(child) for child in children.read_text().split()]:
                for child in remaining:
                    with suppress(ProcessLookupError):
                        os.kill(child, signal.SIGKILL)
                for child in remaining:
                    with suppress(ChildProcessError):
                        os.waitpid(child, 0)
        finally:
            libc.prctl(PR_SET_CHILD_SUBREAPER, previous.value, 0, 0, 0)


def run_check(build, scratch, revision, command, *, timeout=CHECK_TIMEOUT):
    # Keep Chrome socket paths short and Playwright's disposable output off the build tree.
    output = Path(tempfile.mkdtemp(prefix='check-', dir=scratch))
    try:
        env = {**os.environ, 'GITHUB_SHA': revision, 'TMPDIR': str(output),
               'MU_BOXER_AUDIT_SCRATCH': str(scratch),
               'PLAYWRIGHT_HTML_OUTPUT_DIR': str(output / 'html'),
               'PLAYWRIGHT_BLOB_OUTPUT_DIR': str(output / 'blob')}
        with reap_detached_children():
            process = subprocess.Popen(command, cwd=build / 'scene-lab', env=env, start_new_session=True)
            try:
                return process.wait(timeout=timeout)
            finally:
                with suppress(ProcessLookupError):
                    os.killpg(process.pid, signal.SIGKILL)
                process.wait()
    finally:
        remove_scratch(output)


@contextmanager
def workspace_lock(scratch):
    if scratch.resolve(strict=True) != scratch or not scratch.is_dir():
        raise ValueError('Audit scratch must be a real absolute directory')
    lock_fd = os.open(scratch / '.workspace.lock', os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(lock_fd, 'w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise RuntimeError('Another audit check is active in this workspace') from error
        yield


def use_workspace(source, scratch, revisions, primary, revision, includes, assets, command):
    if not SHA.fullmatch(revision) or revision not in revisions or primary not in revisions:
        raise ValueError('Revision is outside this audit run')
    comparison = revision != primary
    if comparison and not command:
        raise ValueError('Historical exports require a foreground command after --run')
    source, _ = scratch_paths(source, scratch)
    with workspace_lock(scratch):
        if comparison and any(p.name != f'build-{primary}' for p in scratch.glob('build-*')):
            raise RuntimeError('Previous comparison was preserved; inspect it before starting another')
        receipt = export(source, scratch, revisions, revision, includes, assets)
        if not command:
            print(json.dumps(receipt))
            return 0
        build = Path(receipt['path'])
        try:
            return run_check(build, scratch, revision, command)
        finally:
            if comparison:
                remove_scratch(build)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('revision')
    parser.add_argument('--include', action='append', default=[], help='Additional tracked source path')
    parser.add_argument('--asset', action='append', default=[], help='Additional path to export and hydrate')
    parser.add_argument('--run', nargs=argparse.REMAINDER, help='Run a foreground check inside scene-lab')
    args = parser.parse_args()
    if args.run == []:
        parser.error('--run requires a command')
    try:
        env = os.environ.get(CONTEXT)
        if env is None:
            raise ValueError('The exporter requires an active swarm audit context')
        context = json.loads(env)
        return use_workspace(Path(context['source']), Path(context['scratch']), context['revisions'],
                             context['primary'], args.revision, args.include, args.asset, args.run)
    except KeyboardInterrupt:
        print('audit-checkout: interrupted', file=sys.stderr)
        return 1
    except (KeyError, OSError, RuntimeError, ValueError, tarfile.TarError, subprocess.SubprocessError) as error:
        print(f'audit-checkout: {error}', file=sys.stderr)
        return 1


def interrupt(_signum, _frame):
    raise KeyboardInterrupt


if __name__ == '__main__':
    os.umask(0o077)
    signal.signal(signal.SIGTERM, interrupt)
    raise SystemExit(main())

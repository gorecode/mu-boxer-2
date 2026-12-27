#!/usr/bin/env python3
"""Prepare a fresh swarm task checkout or hydrate specific assets in it."""

import argparse
import hashlib
from datetime import datetime, timezone
import json
import os
from pathlib import Path, PurePosixPath
import re
import shlex
import shutil
import subprocess
import sys
import tempfile

from checkout_assets import (NO_SMUDGE, POINTER, git_env, hydrate, object_stores, relative_path,
                             runtime_paths)
from worker_identity import REPO, IdentityError, repository

PROFILE = (
    '.agents', '.claude', '.github', 'scripts', 'tests', 'assets', 'handoff',
    'docs/research', 'docs/design/issue-481/evidence',
    'scene-lab/docs', 'scene-lab/eslint', 'scene-lab/scripts', 'scene-lab/src',
    'scene-lab/tests', 'scene-lab/public/art', 'scene-lab/public/audio', 'scene-lab/public/fonts',
)
BUDGET = 6 * 1024**3 // 5
SHA = re.compile(r'[a-f0-9]{40}')


def git(repo, *args):
    return subprocess.check_output(
        ['git', '-C', str(repo), *NO_SMUDGE, '-c', 'maintenance.auto=false', *args],
        env=git_env(), text=True, stderr=subprocess.PIPE, timeout=120).strip()


def common_dir(checkout):
    return git(checkout, 'rev-parse', '--path-format=absolute', '--git-common-dir')


def allocated(path):
    return int(subprocess.check_output(['du', '-x', '-B1', '-s', str(path)],
                                       text=True, timeout=30).split()[0])


def estimate_source_bytes(pool, revision):
    profile = tuple(PurePosixPath(path) for path in PROFILE)
    parents = {parent for path in profile for parent in path.parents}
    total = 0
    for entry in git(pool, 'ls-tree', '-r', '-l', '-z', revision).split('\0'):
        metadata, _, name = entry.partition('\t')
        fields = metadata.split()
        if not fields or fields[1] != 'blob':
            continue
        path = PurePosixPath(name)
        if path.parent in parents or any(path.is_relative_to(directory) for directory in profile):
            total += int(fields[3])
    return total


def verified_index_inputs(repo, pointers):
    names = [os.fsencode(name) for name in pointers]
    attrs = subprocess.check_output(['git', 'check-attr', '-z', '--stdin', 'filter'],
                                    cwd=repo, input=b'\0'.join(names) + b'\0',
                                    env=git_env(), timeout=30).split(b'\0')[:-1]
    if attrs[2::3] != [b'lfs'] * len(names):
        raise ValueError('Selected pointer lacks the active Git LFS attribute')
    indexed = subprocess.check_output(['git', 'cat-file', '--batch', '-z'], cwd=repo,
                                      input=b''.join(b':' + name + b'\0' for name in names),
                                      env=git_env(), timeout=30)
    for name in pointers:
        head, _, indexed = indexed.partition(b'\n')
        header = head.split()
        if len(header) != 3 or header[1] != b'blob':
            raise ValueError(f'Selected pointer is absent from the task index: {name}')
        length = int(header[2])
        if indexed[:length] != pointers[name]:
            raise ValueError(f'Selected pointer differs from the task index: {name}')
        indexed = indexed[length + 1:]


def hydrate_tracked(repo, paths, stores):
    # Native Git LFS refreshes the stat cache for hydrated paths. Use a scoped
    # read-only clean filter so the refresh itself never writes LFS objects.
    pointers = {}

    def validate(items):
        verified_index_inputs(repo, items)
        pointers.update(items)

    result = hydrate(repo, paths, stores, validate=validate)
    if not pointers:
        return result
    with tempfile.NamedTemporaryFile(mode='w', prefix='worker-index-') as expected:
        json.dump({name: pointer.decode() for name, pointer in pointers.items()}, expected)
        expected.flush()
        command = shlex.join((sys.executable, str(Path(__file__).resolve()), '--index-filter', expected.name))
        subprocess.run(['git', '-c', f'filter.lfs.process={command}', '-c', 'filter.lfs.required=true',
                        'update-index', '--info-only', '-z', '--stdin'], cwd=repo,
                       input=b''.join(os.fsencode(name) + b'\0' for name in pointers),
                       env=git_env(), capture_output=True, check=True, timeout=60)
    return result


def read_packets(stream):
    while True:
        header = stream.read(4)
        if not header:
            raise EOFError
        size = int(header, 16)
        if size == 0:
            return
        if size < 4:
            raise ValueError('Invalid Git filter packet')
        content = stream.read(size - 4)
        if len(content) != size - 4:
            raise EOFError
        yield content


def write_packets(stream, *contents):
    for content in contents:
        stream.write(f'{len(content) + 4:04x}'.encode() + content)
    stream.write(b'0000')
    stream.flush()


def index_filter(path, src, dst):
    pointers = json.loads(path.read_text())
    if list(read_packets(src)) != [b'git-filter-client\n', b'version=2\n']:
        raise ValueError('Unsupported Git filter handshake')
    write_packets(dst, b'git-filter-server\n', b'version=2\n')
    if b'capability=clean\n' not in list(read_packets(src)):
        raise ValueError('Git filter client did not request clean capability')
    write_packets(dst, b'capability=clean\n')
    while True:
        try:
            request = dict(packet.rstrip(b'\n').split(b'=', 1) for packet in read_packets(src))
        except EOFError:
            return
        pointer = pointers.get(os.fsdecode(request.get(b'pathname', b'')), '').encode()
        digest = hashlib.sha256()
        total = 0
        prefix = b''
        for chunk in read_packets(src):
            digest.update(chunk)
            total += len(chunk)
            if total <= 1024:
                prefix += chunk
        if not pointer:
            # Git can also inspect additional index entries while expanding
            # sparse paths. A read-only clean keeps their status meaningful.
            if len(prefix) == total and POINTER.fullmatch(prefix):
                pointer = prefix
            else:
                pointer = (f'version https://git-lfs.github.com/spec/v1\n'
                           f'oid sha256:{digest.hexdigest()}\nsize {total}\n').encode()
        else:
            match = POINTER.fullmatch(pointer)
            if (not match or int(match[2]) != total or match[1].decode() != digest.hexdigest()):
                write_packets(dst, b'status=error\n')
                continue
        if request.get(b'command') != b'clean':
            write_packets(dst, b'status=error\n')
            continue
        write_packets(dst, b'status=success\n')
        write_packets(dst, pointer)
        write_packets(dst)


def prepare(pool, path, revision, assets=()):
    pool = pool.resolve(strict=True)
    if not SHA.fullmatch(revision):
        raise ValueError('Supply the full verified starting commit SHA')
    if repository(git(pool, 'remote', 'get-url', '--push', 'origin')) != REPO:
        raise ValueError(f'Task pool must belong to {REPO}')
    if git(pool, 'cat-file', '-t', revision) != 'commit':
        raise ValueError('Task start must be a commit')
    for asset in assets:
        relative_path(asset)
    if (not path.is_absolute() or path.resolve() != path or path.exists() or path.is_symlink()
            or set(path.parts) & {'.git', 'lfs', 'objects'}):
        raise ValueError('Supply a fresh absolute task path with no symlink components')
    if path.is_relative_to(pool) or pool.is_relative_to(path):
        raise ValueError('Task path and pool checkout must be distinct')
    if not path.parent.is_dir():
        raise ValueError('The task workspace parent must already exist')

    pool_git = common_dir(pool)
    stores = object_stores(pool)
    if any(path.is_relative_to(store) or store.is_relative_to(path) for store in stores):
        raise ValueError('Task checkout and LFS stores must be disjoint')
    source_estimate = estimate_source_bytes(pool, revision)
    if source_estimate > min(BUDGET, shutil.disk_usage(path.parent).free):
        raise ValueError(f'Checkout source estimate {source_estimate} bytes exceeds the budget or free space')
    git(pool, 'worktree', 'add', '--detach', '--no-checkout', str(path), revision)
    git(path, 'sparse-checkout', 'set', '--cone', *PROFILE)
    git(path, 'checkout', '--detach', revision)
    if (git(path, 'rev-parse', 'HEAD') != revision or common_dir(path) != pool_git
            or git(path, 'rev-parse', '--path-format=absolute', '--git-dir') == pool_git
            or not all((path / name).is_file()
                       for name in ('.git', 'AGENTS.md', 'scene-lab/package.json'))):
        raise RuntimeError(f'Invalid task worktree after preparation: {path}')
    if any((path / 'scene-lab' / sub).exists() for sub in ('node_modules', 'dist', 'test-results')):
        raise RuntimeError('Cannot record a before-install budget with generated output present')
    source_bytes = allocated(path)
    counts = hydrate_tracked(path, (*runtime_paths(path), *assets), stores)
    total_bytes = allocated(path)
    return {
        'worktree': str(path), 'revision': revision, 'gitCommonDir': pool_git,
        'recordedAt': datetime.now(timezone.utc).isoformat(),
        'sourceBytes': source_bytes, 'allocatedBytes': total_bytes,
        'budgetBytes': BUDGET, 'withinBudget': total_bytes <= BUDGET,
        'extraAssets': list(assets), **counts,
    }


def hydrate_checkout(checkout, assets):
    checkout = checkout.resolve(strict=True)
    if not (checkout / '.git').is_file() or git(checkout, 'rev-parse', '--show-toplevel') != str(checkout):
        raise ValueError('Select the root of your existing linked task worktree')
    if repository(git(checkout, 'remote', 'get-url', '--push', 'origin')) != REPO:
        raise ValueError(f'Task worktree must belong to {REPO}')
    if not assets:
        raise ValueError('Name at least one scoped input with --asset')
    before = allocated(checkout)
    counts = hydrate_tracked(checkout, assets, object_stores(checkout))
    return {'worktree': str(checkout), 'assets': list(assets),
            'allocatedDeltaBytes': allocated(checkout) - before, **counts}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest='mode', required=True)
    new = modes.add_parser('prepare', help='Create and measure one fresh sparse task worktree')
    new.add_argument('--pool', type=Path, required=True, help='Identity-checked common pool checkout')
    new.add_argument('--worktree', type=Path, required=True)
    new.add_argument('--revision', required=True)
    new.add_argument('--asset', action='append', default=[])
    new.add_argument('--receipt-dir', type=Path, help='Private directory for before-install receipts')
    extra = modes.add_parser('hydrate', help='Hydrate only the listed paths in an existing task')
    extra.add_argument('--worktree', type=Path, required=True)
    extra.add_argument('--asset', action='append', default=[])
    args = parser.parse_args()
    try:
        if args.mode == 'hydrate':
            print(json.dumps(hydrate_checkout(args.worktree, args.asset)))
            return 0
        if args.receipt_dir is not None:
            receipt_dir = args.receipt_dir.resolve()
            if receipt_dir.is_relative_to(args.worktree.resolve()) or set(receipt_dir.parts) & {'.git', 'lfs', 'objects'}:
                raise ValueError('Receipt directory must be outside task worktrees and object stores')
            receipt = receipt_dir / f'{args.worktree.name}.json'
            if receipt.exists() or receipt.is_symlink():
                raise ValueError('A worktree receipt already exists for that path')
        result = prepare(args.pool, args.worktree, args.revision, args.asset)
        if args.receipt_dir is not None:
            receipt_dir.mkdir(parents=True, mode=0o700, exist_ok=True)
            with receipt.open('x') as out:
                out.write(json.dumps(result) + '\n')
        print(json.dumps(result))
        return 0 if result['withinBudget'] else 1
    except subprocess.CalledProcessError as error:
        print(f'worker-checkout: Git or measurement failed (exit {error.returncode}). '
              f'Inspect {args.worktree} if it was created.', file=sys.stderr)
        return 1
    except (IdentityError, OSError, RuntimeError, ValueError, subprocess.TimeoutExpired) as error:
        print(f'worker-checkout: {error}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    os.umask(0o077)
    if len(sys.argv) == 3 and sys.argv[1] == '--index-filter':
        index_filter(Path(sys.argv[2]), sys.stdin.buffer, sys.stdout.buffer)
    else:
        raise SystemExit(main())

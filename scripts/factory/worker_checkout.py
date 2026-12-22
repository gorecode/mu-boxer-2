#!/usr/bin/env python3
"""Prepare a fresh swarm task checkout or hydrate specific assets in it."""

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import sys

from checkout_assets import NO_SMUDGE, git_env, hydrate, object_stores, relative_path, runtime_paths
from worker_identity import REPO, IdentityError, repository

PROFILE = (
    '.agents', '.claude', '.github', 'scripts', 'tests', 'assets', 'handoff',
    'docs/research', 'docs/verification', 'docs/design/issue-481/evidence',
    'scene-lab/docs', 'scene-lab/eslint', 'scene-lab/scripts', 'scene-lab/src',
    'scene-lab/tests', 'scene-lab/public/art', 'scene-lab/public/fonts',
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
    counts = hydrate(path, (*runtime_paths(path), *assets), stores)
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
    counts = hydrate(checkout, assets, object_stores(checkout))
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
    raise SystemExit(main())

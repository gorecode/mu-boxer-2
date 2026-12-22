#!/usr/bin/env python3
"""Export a pinned game build into an active swarm audit's scratch directory."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile

from checkout_assets import NO_SMUDGE, git_env, hydrate, object_stores, relative_path, runtime_paths

CONTEXT = 'MU_BOXER_AUDIT_CONTEXT'
SHA = re.compile(r'[a-f0-9]{40}')
EXCLUDED = 'scene-lab/public/previews'
MARKER = '.audit-export.json'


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


def export(source, scratch, allowed, revision, includes=(), assets=()):
    if not SHA.fullmatch(revision) or revision not in allowed:
        raise ValueError('Revision is outside this audit run')
    source = source.resolve(strict=True)
    scratch = scratch.resolve(strict=True)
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

    stores = object_stores(source)
    if scratch.is_relative_to(source) or source.is_relative_to(scratch) or any(
            scratch.is_relative_to(store) or store.is_relative_to(scratch) for store in stores):
        raise ValueError('Audit scratch must be outside source and object storage')
    with tempfile.TemporaryDirectory(prefix='.export-', dir=scratch) as temporary:
        stage = Path(temporary) / 'source'
        stage.mkdir()
        extract(source, revision, stage, includes_paths)
        counts = hydrate(stage, (*runtime_paths(stage), *assets), stores)
        result = {**expected, 'path': str(build), **counts}
        (stage / MARKER).write_text(json.dumps(result) + '\n')
        stage.rename(build)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('revision')
    parser.add_argument('--include', action='append', default=[], help='Additional tracked source path')
    parser.add_argument('--asset', action='append', default=[], help='Additional path to export and hydrate')
    args = parser.parse_args()
    try:
        env = os.environ.get(CONTEXT)
        if env is None:
            raise ValueError('The exporter requires an active swarm audit context')
        context = json.loads(env)
        result = export(Path(context['source']), Path(context['scratch']), context['revisions'],
                        args.revision, args.include, args.asset)
    except (KeyError, OSError, RuntimeError, ValueError, tarfile.TarError, subprocess.SubprocessError) as error:
        print(f'audit-checkout: {error}', file=sys.stderr)
        return 1
    print(json.dumps(result))
    return 0


if __name__ == '__main__':
    os.umask(0o077)
    raise SystemExit(main())

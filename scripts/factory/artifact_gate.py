#!/usr/bin/env python3

import argparse
import os
from pathlib import PurePosixPath
import subprocess
import sys


GENERATED_DIRS = {'node_modules', 'dist', 'playwright-report', 'test-results'}
GENERATED_ROOTS = ('scene-lab/release', 'scene-lab/artifacts')
VERIFICATION_ARCHIVE = 'docs/verification'
ARCHIVE_INDEX = f'{VERIFICATION_ARCHIVE}/README.md'


def forbidden(path, mode):
    if path == ARCHIVE_INDEX:
        return mode != '100644'
    if path == VERIFICATION_ARCHIVE or path.startswith(VERIFICATION_ARCHIVE + '/'):
        return True
    if any(part in GENERATED_DIRS for part in PurePosixPath(path).parts):
        return True
    return any(path == root or path.startswith(root + '/') for root in GENERATED_ROOTS)


def violations(base, head):
    changes = subprocess.check_output([
        'git', 'diff', '--raw', '--no-renames', '--diff-filter=AMT', '-z', base, head, '--',
    ]).rstrip(b'\0')
    if not changes:
        return []
    records = changes.split(b'\0')
    rejected = []
    for metadata, raw_path in zip(records[::2], records[1::2], strict=True):
        mode = metadata.split()[1].decode('ascii')
        path = os.fsdecode(raw_path)
        if forbidden(path, mode):
            rejected.append(path)
    return rejected


def main():
    parser = argparse.ArgumentParser(description='Reject generated artifacts in a candidate Git tree.')
    parser.add_argument('--base', required=True)
    parser.add_argument('--head', default='HEAD')
    args = parser.parse_args()
    try:
        rejected = violations(args.base, args.head)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f'Could not verify generated artifacts: {error}', file=sys.stderr)
        return 2
    if rejected:
        print('Keep generated verification files in workflow artifacts. Remove these paths from the candidate:', file=sys.stderr)
        for path in rejected:
            print(f'  {path!r}', file=sys.stderr)
        return 1
    print('No generated artifacts in the candidate diff.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

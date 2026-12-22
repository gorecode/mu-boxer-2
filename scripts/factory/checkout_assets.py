"""Hydrate selected LFS pointers as ordinary files from read-only object stores."""

import hashlib
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import tempfile

RUNTIME = ('scene-lab/public/art', 'scene-lab/public/fonts')
SHARED_OBJECTS = Path('/var/lib/lfs/objects/gorecode/mu-boxer-2')
POINTER_HEADER = b'version https://git-lfs.github.com/spec/v1\n'
POINTER = re.compile(POINTER_HEADER + rb'oid sha256:([a-f0-9]{64})\nsize ([0-9]+)\n\Z')
NO_SMUDGE = [
    '-c', 'filter.lfs.process=', '-c', 'filter.lfs.smudge=',
    '-c', 'filter.lfs.required=false',
]


def git_env():
    return {**os.environ, 'GIT_LFS_SKIP_SMUDGE': '1', 'GIT_NO_LAZY_FETCH': '1',
            'GIT_TERMINAL_PROMPT': '0'}


def relative_path(value):
    path = PurePosixPath(value)
    if (path.is_absolute() or path.as_posix() != value or not path.parts
            or set(path.parts) & {'..', '.git', 'lfs', 'objects', 'node_modules', 'dist', 'test-results'}
            or path.parts[0].startswith('-')):
        raise ValueError(f'Unsafe source path: {value!r}')
    return path


def object_stores(repo):
    output = subprocess.run(['git', '-C', str(repo), 'lfs', 'env'],
                            capture_output=True, text=True, env=git_env(), timeout=20)
    if output.returncode:
        raise RuntimeError('Cannot resolve local Git LFS object storage')
    stores = [SHARED_OBJECTS]
    for line in output.stdout.splitlines():
        key, _, value = line.partition('=')
        if key == 'LocalMediaDir' and value:
            stores.append(Path(value))
    stores.extend(Path(path) for path in os.environ.get('MU_BOXER_LFS_OBJECTS', '').split(os.pathsep) if path)
    return tuple(dict.fromkeys(store.resolve() for store in stores))


def selected_files(root, paths):
    for name in paths:
        path = root / relative_path(name)
        if path.resolve() != path or not path.exists():
            raise ValueError(f'Asset path is absent or not a regular checkout path: {name}')
        if path.is_file():
            yield path
        elif path.is_dir():
            for child in path.rglob('*'):
                if not child.is_symlink() and child.is_file() and child.resolve() == child:
                    yield child


def hydrate(root, paths, stores, *, validate=None):
    """Check all requested objects before copying any. Never write into a store."""
    root = root.resolve()
    stores = tuple(store.resolve() for store in stores)
    if any(root.is_relative_to(store) or store.is_relative_to(root) for store in stores):
        raise ValueError('Asset targets and LFS stores must be disjoint')

    pending = []
    missing = []
    verified = {}
    files = sorted(set(selected_files(root, paths)))
    for path in files:
        mode = path.stat()
        if not stat.S_ISREG(mode.st_mode) or mode.st_size > 1024:
            continue
        data = path.read_bytes()
        if not data.startswith(POINTER_HEADER):
            continue
        match = POINTER.fullmatch(data)
        if match is None:
            raise ValueError(f'Invalid LFS pointer: {path.relative_to(root)}')
        oid = match[1].decode()
        size = int(match[2])
        if (oid, size) not in verified:
            for store in stores:
                source = store / oid[:2] / oid[2:4] / oid
                if not source.is_file() or source.stat().st_size != size:
                    continue
                with source.open('rb') as stream:
                    if hashlib.file_digest(stream, 'sha256').hexdigest() == oid:
                        verified[oid, size] = source
                        break
        source = verified.get((oid, size))
        if source is None:
            missing.append(str(path.relative_to(root)))
        else:
            pending.append((path, data, source, oid, size, mode.st_mode))

    if missing:
        detail = ', '.join(missing[:5])
        raise RuntimeError(f'{len(missing)} selected LFS object(s) missing or invalid: {detail}')
    if validate is not None and pending:
        validate({path.relative_to(root).as_posix(): data for path, data, *_ in pending})
    copied = 0
    for path, pointer, source, oid, size, mode in pending:
        fd, temp = tempfile.mkstemp(prefix='.hydrate-', dir=path.parent)
        try:
            with os.fdopen(fd, 'wb') as out, source.open('rb') as stream:
                shutil.copyfileobj(stream, out)
                os.fchmod(out.fileno(), stat.S_IMODE(mode))
            with open(temp, 'rb') as stream:
                if os.fstat(stream.fileno()).st_size != size or hashlib.file_digest(stream, 'sha256').hexdigest() != oid:
                    raise RuntimeError(f'LFS object changed during hydration: {path.relative_to(root)}')
            if path.resolve() != path or path.read_bytes() != pointer:
                raise RuntimeError(f'Asset changed during hydration: {path.relative_to(root)}')
            os.replace(temp, path)
        finally:
            Path(temp).unlink(missing_ok=True)
        copied += size
    return {'hydratedFiles': len(pending), 'hydratedBytes': copied}


def runtime_paths(root):
    # Older pinned revisions can lack optional font or art directories.
    return tuple(path for path in RUNTIME if (root / path).exists())

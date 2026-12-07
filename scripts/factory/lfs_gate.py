"""Verify Git LFS access and availability for mu-boxer-2 changes."""

import argparse
import base64
import hashlib
import http.client
import json
import os
import re
import secrets
import subprocess
import sys
from dataclasses import dataclass


HOST = "lfs.77-42-113-122.nip.io"
REPO_PATH = "api/gorecode/mu-boxer-2"
POINTER_VERSION = b"version https://git-lfs.github.com/spec/v1"
MAX_POINTER_BYTES = 1024
BATCH_SIZE = 100


class GateError(Exception):
    pass


@dataclass(frozen=True)
class Pointer:
    oid: str
    size: int
    path: str


def git(*args, input_data=None):
    result = subprocess.run(
        ["git", *args], input=input_data, capture_output=True,
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
    )
    if result.returncode:
        raise GateError(f"Git failed ({args[0]}, exit {result.returncode})")
    return result.stdout


def commit(ref):
    return git("rev-parse", "--verify", "--end-of-options", f"{ref}^{{commit}}").decode().strip()


def pointer_from_blob(blob, path):
    if not blob.startswith(POINTER_VERSION + b"\n"):
        return None
    oids = re.findall(rb"^oid sha256:([a-f0-9]{64})$", blob, re.MULTILINE)
    sizes = re.findall(rb"^size ([0-9]+)$", blob, re.MULTILINE)
    if len(oids) != 1 or len(sizes) != 1:
        raise GateError(f"Invalid Git LFS pointer at {path!r}")
    return Pointer(oids[0].decode(), int(sizes[0]), path)


def changed_pointers(base, head):
    chunks = git("diff", "--raw", "--no-abbrev", "--no-renames", "-z", "--diff-filter=AMT",
                 base, head, "--").rstrip(b"\0").split(b"\0")
    if chunks == [b""]:
        return []
    paths = {}
    for metadata, path in zip(chunks[::2], chunks[1::2], strict=True):
        _, mode, _, oid, _ = metadata.split()
        if mode in (b"100644", b"100755"):
            paths[oid] = (*paths.get(oid, ()), os.fsdecode(path))
    if not paths:
        return []
    pointers = []
    objects = git("cat-file", "--batch-check", input_data=b"\n".join(paths) + b"\n")
    for entry in objects.splitlines():
        oid, kind, size = entry.split()
        if kind == b"blob" and int(size) <= MAX_POINTER_BYTES:
            path = ", ".join(paths[oid])
            pointer = pointer_from_blob(git("cat-file", "blob", oid.decode()), path)
            if pointer:
                pointers.append(pointer)
    return pointers


def credentials(ci=False):
    if ci:
        username, password = os.environ.get("LFS_USERNAME"), os.environ.get("LFS_PASSWORD")
    else:
        query = f"protocol=https\nhost={HOST}\npath={REPO_PATH}\n\n"
        try:
            response = git("credential", "fill", input_data=query.encode()).decode()
        except GateError as error:
            raise GateError("Git credential helper could not authenticate to mu-boxer-2 LFS") from error
        fields = dict(line.split("=", 1) for line in response.splitlines() if "=" in line)
        username, password = fields.get("username"), fields.get("password")
    if not username or not password:
        raise GateError("Missing mu-boxer-2 LFS credentials")
    return base64.b64encode(f"{username}:{password}".encode()).decode()


def batch(operation, pointers, authorization):
    request = {
        "operation": operation,
        "transfers": ["basic"],
        "objects": [{"oid": pointer.oid, "size": pointer.size} for pointer in pointers],
    }
    connection = http.client.HTTPSConnection(HOST, timeout=20)
    try:
        connection.request("POST", f"/{REPO_PATH}/objects/batch", json.dumps(request), {
            "Authorization": f"Basic {authorization}",
            "Accept": "application/vnd.git-lfs+json",
            "Content-Type": "application/vnd.git-lfs+json",
        })
        response = connection.getresponse()
        if response.status != 200:
            raise GateError(f"Git LFS {operation} batch returned HTTP {response.status}")
        payload = json.loads(response.read(1_000_000))
    except (OSError, http.client.HTTPException, ValueError) as error:
        raise GateError(f"Git LFS {operation} batch unavailable or malformed") from error
    finally:
        connection.close()
    objects = payload.get("objects") if isinstance(payload, dict) else None
    if not isinstance(objects, list):
        raise GateError(f"Git LFS {operation} response has no object list")
    return objects


def check_actions(operation, pointers, authorization):
    unique = {pointer.oid: pointer for pointer in pointers}
    pending = list(unique.values())
    failures = []
    for start in range(0, len(pending), BATCH_SIZE):
        group = pending[start:start + BATCH_SIZE]
        objects = batch(operation, group, authorization)
        by_oid = {obj.get("oid"): obj for obj in objects if isinstance(obj, dict)}
        for pointer in group:
            obj = by_oid.get(pointer.oid, {})
            actions = obj.get("actions")
            action = actions.get(operation) if isinstance(actions, dict) else None
            href = action.get("href") if isinstance(action, dict) else None
            if obj.get("error") or obj.get("size") != pointer.size or not isinstance(href, str) or not href:
                paths = ", ".join(item.path for item in pointers if item.oid == pointer.oid)
                failures.append(f"{paths!r} ({pointer.oid})")
    if failures:
        raise GateError(f"Git LFS {operation} unavailable for " + "; ".join(failures))


def preflight():
    sample = secrets.token_bytes(32)
    probe = Pointer(hashlib.sha256(sample).hexdigest(), len(sample), "temporary upload authorization probe")
    check_actions("upload", [probe], credentials())
    print("Git LFS upload authorization verified")


def verify(base, head, ci=False):
    pointers = changed_pointers(commit(base), commit(head))
    if pointers:
        check_actions("download", pointers, credentials(ci))
    print(f"Git LFS: verified {len(pointers)} changed pointer(s)")


def publish(base, branch):
    if not re.fullmatch(r"feature/agent-issue-[1-9][0-9]*", branch):
        raise GateError("Publish target must be a feature/agent-issue-N branch")
    head = commit("HEAD")
    pointers = changed_pointers(commit(base), head)
    if pointers:
        authorization = credentials()
        oids = "\n".join(dict.fromkeys(pointer.oid for pointer in pointers))
        git("lfs", "push", "--object-id", "origin", "--stdin", input_data=(oids + "\n").encode())
        check_actions("download", pointers, authorization)
    git("push", "origin", f"{head}:refs/heads/{branch}")
    print(f"Published {head} to {branch} with {len(pointers)} verified LFS pointer(s)")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("preflight")
    check = commands.add_parser("verify")
    check.add_argument("--base", required=True)
    check.add_argument("--head", default="HEAD")
    check.add_argument("--ci", action="store_true")
    send = commands.add_parser("publish")
    send.add_argument("--base", required=True)
    send.add_argument("--branch", required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "preflight":
            preflight()
        elif args.command == "verify":
            verify(args.base, args.head, args.ci)
        else:
            publish(args.base, args.branch)
    except GateError as error:
        print(f"LFS gate: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Verify the configured worker before factory Git and GitHub writes.

The legacy entry keeps the owner actor and needs no configuration. Worker mode
uses an operator-selected login and checks the gh actor and the Git push actor
separately, because a verified gh login says nothing about who pushes.
"""

import argparse
import base64
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
from dataclasses import dataclass
from urllib.request import Request, urlopen

from swarm_watch import OWNER, REPO

ENV = 'MU_BOXER_WORKER_LOGIN'
API_USER = 'https://api.github.com/user'
STEPS = ('claim', 'pr', 'merge', 'handoff')
LOGIN = re.compile(r'[A-Za-z0-9][A-Za-z0-9-]{0,38}')
SSH_GREETING = re.compile(r'^Hi ([A-Za-z0-9][A-Za-z0-9-]*)!', re.MULTILINE)
SSH_REMOTE = re.compile(r'^(?:ssh://)?git@github\.com(?::22)?[:/]([^/]+)/([^/]+?)(?:\.git)?$')
HTTPS_REMOTE = re.compile(r'^https://(?:[^@/]+@)?github\.com/([^/]+)/([^/]+?)(?:\.git)?$')


class IdentityError(Exception):
    pass


@dataclass(frozen=True)
class Receipt:
    mode: str
    expected: str
    owner: str
    gh: str
    git: str
    repository: str

    def summary(self, status='ok'):
        owner_decisions = 'true' if self.expected == self.owner else 'false'
        return (f'worker-identity: {status} mode={self.mode} expected={self.expected} '
                f'gh={self.gh} git={self.git} repo={self.repository} '
                f'owner_decisions={owner_decisions}')


def run(args, timeout=20, env=None, input_data=None):
    try:
        return subprocess.run(args, input=input_data, capture_output=True, text=True,
                              timeout=timeout, env={**os.environ, **(env or {})})
    except (OSError, subprocess.TimeoutExpired) as error:
        raise IdentityError(f'{args[0]} is unavailable or timed out') from error


def configured(mode='auto', expected=None, environ=None):
    environ = os.environ if environ is None else environ
    explicit = expected or environ.get(ENV)
    if mode == 'worker':
        if not explicit:
            raise IdentityError(f'Worker mode requires {ENV} or --expected')
        if explicit == OWNER:
            raise IdentityError('Worker mode requires a non-owner login')
    elif mode == 'legacy':
        if explicit and explicit != OWNER:
            raise IdentityError(f'Legacy mode conflicts with configured worker {explicit}')
    selected = explicit or OWNER
    if not LOGIN.fullmatch(selected):
        raise IdentityError(f'Invalid worker login: {selected!r}')
    return ('legacy' if selected == OWNER else 'worker'), selected


def push_url(remote='origin'):
    result = run(['git', 'remote', 'get-url', '--push', remote])
    if result.returncode or not result.stdout.strip():
        raise IdentityError(f'Cannot read the push URL of remote {remote!r}')
    return result.stdout.strip()


def repository(url):
    for pattern in (SSH_REMOTE, HTTPS_REMOTE):
        match = pattern.fullmatch(url)
        if match:
            return f'{match.group(1)}/{match.group(2)}'
    raise IdentityError('Git push URL must use github.com SSH or HTTPS')


def gh_login():
    result = run(['gh', 'api', 'user', '--jq', '.login'])
    if result.returncode:
        raise IdentityError('gh is not authenticated; cannot verify the GitHub actor')
    login = result.stdout.strip()
    if not LOGIN.fullmatch(login):
        raise IdentityError('gh returned no usable login')
    return login


@dataclass(frozen=True)
class SshTransport:
    source: str
    command: str
    shell: bool


SSH_OPTIONS = ('-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', 'git@github.com')


def git_config(key):
    result = run(['git', 'config', '--get', key])
    if result.returncode == 1:
        return None
    if result.returncode:
        raise IdentityError(f'Cannot read Git configuration {key}')
    return result.stdout.rstrip('\n')


def ssh_transport(environ=None):
    environ = os.environ if environ is None else environ
    command = environ.get('GIT_SSH_COMMAND')
    if command is not None:
        if not command.strip():
            raise IdentityError('GIT_SSH_COMMAND is empty; cannot verify the SSH transport')
        return SshTransport('GIT_SSH_COMMAND', command, True)
    command = git_config('core.sshCommand')
    if command is not None:
        if not command.strip():
            raise IdentityError('core.sshCommand is empty; cannot verify the SSH transport')
        return SshTransport('core.sshCommand', command, True)
    command = environ.get('GIT_SSH')
    if command is not None:
        if not command.strip():
            raise IdentityError('GIT_SSH is empty; cannot verify the SSH transport')
        return SshTransport('GIT_SSH', command, False)
    return SshTransport('default', 'ssh', False)


def checked_ssh_variant(transport, environ=None):
    environ = os.environ if environ is None else environ
    variant = environ.get('GIT_SSH_VARIANT')
    if variant is None:
        variant = git_config('ssh.variant')
    if variant is not None:
        variant = variant.lower()
    if variant in (None, 'auto', 'ssh'):
        return
    raise IdentityError(f'{transport.source} uses ssh.variant={variant}; '
                        'the push actor cannot be verified')


def ssh_login(environ=None):
    transport = ssh_transport(environ)
    checked_ssh_variant(transport, environ)
    try:
        if transport.shell:
            result = run(['/bin/sh', '-c', ' '.join((transport.command, *SSH_OPTIONS))])
        else:
            program = shlex.split(transport.command)
            if not program:
                raise IdentityError('transport has no command')
            result = run([*program, *SSH_OPTIONS])
    except IdentityError as error:
        raise IdentityError(f'{transport.source} transport could not be verified: {error}') from error
    match = SSH_GREETING.search(result.stdout + result.stderr)
    if not match:
        if transport.source == 'default':
            raise IdentityError('SSH could not authenticate to github.com')
        raise IdentityError(f'{transport.source} transport could not be verified against github.com')
    return match.group(1)


def https_login():
    request = 'protocol=https\nhost=github.com\n\n'
    result = run(['git', 'credential', 'fill'], input_data=request,
                 env={'GIT_TERMINAL_PROMPT': '0'})
    fields = {}
    for line in result.stdout.splitlines():
        key, separator, value = line.partition('=')
        if separator:
            fields[key] = value
    username, password = fields.get('username'), fields.get('password')
    if result.returncode or not username or not password:
        raise IdentityError('Git credential helper has no github.com credentials')
    authorization = base64.b64encode(f'{username}:{password}'.encode()).decode()
    query = Request(API_USER, headers={
        'Authorization': f'Basic {authorization}',
        'Accept': 'application/vnd.github+json',
    })
    try:
        with urlopen(query, timeout=20) as response:
            payload = json.load(response)
    except (OSError, ValueError) as error:
        raise IdentityError('GitHub API rejected the github.com credential') from error
    login = payload.get('login') if isinstance(payload, dict) else None
    if not isinstance(login, str) or not LOGIN.fullmatch(login):
        raise IdentityError('github.com credential did not resolve to a login')
    return login


def git_login(url, environ=None):
    if SSH_REMOTE.fullmatch(url):
        return ssh_login(environ)
    if HTTPS_REMOTE.fullmatch(url):
        return https_login()
    raise IdentityError('Git push URL must use github.com SSH or HTTPS')


def evaluate(expected, gh, git, repository_name, owner=OWNER):
    if not LOGIN.fullmatch(expected):
        raise IdentityError(f'Invalid worker login: {expected!r}')
    if repository_name != REPO:
        raise IdentityError(f'Git push remote must be {REPO}')
    if gh != expected:
        raise IdentityError(f'gh actor {gh} does not match expected worker {expected}')
    if git != expected:
        raise IdentityError(f'git push actor {git} does not match expected worker {expected}')
    return Receipt('legacy' if expected == owner else 'worker',
                   expected, owner, gh, git, repository_name)


def verify(mode='auto', expected=None, remote='origin', environ=None):
    environ = os.environ if environ is None else environ
    _, expected = configured(mode, expected, environ)
    url = push_url(remote)
    return evaluate(expected, gh_login(), git_login(url, environ), repository(url))


def rehearse(fixture):
    if not isinstance(fixture, dict):
        raise IdentityError('Rehearsal fixture must be an object')
    expected = fixture.get('expected')
    gh, git = fixture.get('gh'), fixture.get('git')
    repository_name = fixture.get('repository', REPO)
    steps = fixture.get('steps', list(STEPS))
    if not isinstance(expected, str) or not expected:
        raise IdentityError('Rehearsal fixture has no expected login')
    if not isinstance(gh, str) or not isinstance(git, str):
        raise IdentityError('Rehearsal fixture needs gh and git probe results')
    if not isinstance(repository_name, str):
        raise IdentityError('Rehearsal fixture repository must be a string')
    if not isinstance(steps, list) or not steps or not all(step in STEPS for step in steps):
        raise IdentityError(f'Rehearsal steps must be drawn from {", ".join(STEPS)}')
    receipt = evaluate(expected, gh, git, repository_name)
    return [receipt.summary('dry-run'), *[f'worker-identity: step={step}' for step in steps]]


def rehearse_file(path):
    try:
        fixture = json.loads(Path(path).read_text())
    except (OSError, ValueError) as error:
        raise IdentityError(f'Cannot read rehearsal fixture {path}') from error
    return rehearse(fixture)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    check = commands.add_parser('check', help='verify the configured gh and git push actor')
    check.add_argument('--mode', choices=('auto', 'worker', 'legacy'), default='auto')
    check.add_argument('--expected')
    check.add_argument('--remote', default='origin')
    dry = commands.add_parser('rehearse', help='dry-run the write-path gate from a fixture')
    dry.add_argument('--fixture', required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == 'rehearse':
            lines = rehearse_file(args.fixture)
        else:
            lines = [verify(args.mode, args.expected, args.remote).summary()]
    except IdentityError as error:
        print(f'worker-identity: {error}', file=sys.stderr)
        return 2
    print('\n'.join(lines))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

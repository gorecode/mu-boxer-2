#!/usr/bin/env python3
"""Read the swarm queue and wake an idle OpenCode worker for one task."""
import argparse
from datetime import datetime
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import time
from uuid import uuid4

from swarm_watch import OWNER, REPO, ROOT

REMOTE = f'git@github.com:{REPO}.git'
BRANCH = 'feature/agent-issue-'
DEPENDENCY = re.compile(r'^(?:Depends on|Зависит от) #(\d+):', re.MULTILINE)
LEASE = re.compile(r'(?:claim|adopt): issue-#(\d+) \[([A-Za-z0-9-]+)\]')
NAME = re.compile(r'[A-Za-z0-9-]+')
SESSION = re.compile(r'ses_[A-Za-z0-9]+')
EXCLUDED = {'swarm-lead', 'blocked', 'idea', 'design'}
LEASE_SECONDS = 3600
RETRY_SECONDS = 900
QUEUE_QUERY = '''
query($cursor:String) {
  viewer { login }
  repository(owner:"gorecode",name:"mu-boxer-2") {
    issues(states:OPEN,labels:["task"],first:50,after:$cursor) {
      nodes {
        number body updatedAt author { login }
        labels(first:25) { nodes { name } pageInfo { hasNextPage } }
      }
      pageInfo { endCursor hasNextPage }
    }
  }
}
'''


class LookupFailed(RuntimeError):
    def __init__(self, message, retry_at=0):
        super().__init__(message)
        self.retry_at = retry_at


def run_command(args, cwd=ROOT, timeout=25):
    return subprocess.run(args, cwd=cwd, timeout=timeout, text=True, capture_output=True,
                          env={**os.environ, 'GIT_LFS_SKIP_SMUDGE': '1',
                               'GIT_TERMINAL_PROMPT': '0'})


def git(*args):
    result = run_command(['git', '-c', 'maintenance.auto=false', *args])
    if result.returncode:
        raise LookupFailed(f'Git {args[0]} failed (exit {result.returncode})')
    return result.stdout.strip()


def github(query, cursor=None):
    args = ['gh', 'api', '--include', 'graphql', '-f', f'query={query}']
    if cursor:
        args += ['-f', f'cursor={cursor}']
    result = run_command(args)
    head, _, body = result.stdout.partition('\n\n')
    try:
        payload = json.loads(body)
    except ValueError:
        payload = {}
    if result.returncode or payload.get('errors') or 'data' not in payload:
        headers = dict(re.findall(r'^x-ratelimit-(remaining|reset):\s*(\d+)$', head.lower(), re.M))
        retry = re.search(r'^retry-after:\s*(\d+)$', head.lower(), re.M)
        retry_at = int(headers.get('reset', 0)) if headers.get('remaining') == '0' else 0
        if retry:
            retry_at = max(retry_at, time.time() + int(retry[1]))
        raise LookupFailed('GitHub queue lookup failed', retry_at)
    return payload['data']


def issues():
    cursor = None
    while True:
        response = github(QUEUE_QUERY, cursor)
        if response['viewer']['login'] != OWNER:
            raise LookupFailed('Unexpected GitHub account')
        page = response['repository']['issues']
        for row in page['nodes']:
            if (row['author'] or {}).get('login') != OWNER:
                continue
            if row['labels']['pageInfo']['hasNextPage']:
                raise LookupFailed(f'Labels truncated for #{row["number"]}')
            row['labels'] = {label['name'] for label in row['labels']['nodes']}
            if not row['labels'] & EXCLUDED:
                row['dependencies'] = {int(n) for n in DEPENDENCY.findall(row['body'])}
                yield row
        if not page['pageInfo']['hasNextPage']:
            return
        cursor = page['pageInfo']['endCursor']


def lookup_details(numbers, dependencies):
    fields = [f'd{n}:issue(number:{n}){{state}}' for n in sorted(dependencies)]
    fields += [
        f'p{n}:pullRequests(headRefName:"{BRANCH}{n}",states:[OPEN,MERGED],last:3)'
        '{nodes{state updatedAt mergedAt headRefOid isDraft '
        'commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}'
        for n in numbers
    ]
    data = {}
    for start in range(0, len(fields), 20):
        batch = ' '.join(fields[start:start + 20])
        data.update(github(f'query{{repository(owner:"gorecode",name:"mu-boxer-2"){{{batch}}}}}')['repository'])
    return data


def remote_heads():
    result = {}
    for line in git('ls-remote', '--heads', REMOTE, 'refs/heads/' + BRANCH + '*').splitlines():
        oid, ref = line.split()
        match = re.fullmatch(rf'refs/heads/{BRANCH}(\d+)', ref)
        if match and re.fullmatch(r'[0-9a-f]{40}', oid):
            result[int(match[1])] = oid
    return result


def lease(number, tip):
    present = run_command(['git', 'cat-file', '-e', f'{tip}^{{commit}}'])
    if present.returncode:
        git('fetch', '--no-tags', '--no-write-fetch-head', REMOTE, tip)
    last = git('log', '-1', '--first-parent', '--format=%s',
               '--grep=^claim: ', '--grep=^adopt: ', tip)
    match = LEASE.fullmatch(last)
    if not match or int(match[1]) != number:
        return None
    return match[2], int(git('show', '-s', '--format=%ct', tip))


def timestamp(value):
    return datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp()


def pull_status(nodes):
    matching = [node for node in nodes if node['state'] == 'OPEN']
    if len(matching) > 1:
        raise LookupFailed('More than one open PR on a shared task branch')
    if not matching:
        return None
    pr = matching[0]
    commits = pr['commits']['nodes']
    rollup = (commits[0]['commit']['statusCheckRollup'] if commits else None) or {}
    return pr, rollup.get('state')


def ready_tasks(only, now):
    rows = [row for row in issues() if not only or row['number'] in only]
    if not rows:
        return []
    info = lookup_details([row['number'] for row in rows], set().union(*(row['dependencies'] for row in rows)))
    ready = [row for row in rows if all((info.get(f'd{n}') or {}).get('state') == 'CLOSED'
                                       for n in row['dependencies'])]
    if not ready:
        return []
    heads = remote_heads()
    result = []
    for row in ready:
        number = row['number']
        tip = heads.get(number)
        nodes = info[f'p{number}']['nodes']
        pr = pull_status(nodes)
        if any(node['state'] == 'MERGED' and (not tip or node['headRefOid'] == tip)
               for node in nodes):
            continue
        if not tip and (pr or any(label.startswith('agent:') for label in row['labels'])):
            continue
        if pr and pr[0]['headRefOid'] != tip:
            continue
        marker = None
        expired = False
        if tip:
            current = lease(number, tip)
            if not current:
                continue
            marker, committed = current
            last = max(committed, timestamp(pr[0]['updatedAt'])) if pr else committed
            expired = now - last >= LEASE_SECONDS
        pending = bool(pr and not pr[0]['isDraft'] and pr[1] in {'PENDING', 'EXPECTED'})
        result.append({'issue': number, 'labels': row['labels'], 'marker': marker, 'pending': pending,
                       'expired': expired, 'tip': tip, 'updated': row['updatedAt'],
                       'pr': (pr[0]['updatedAt'], pr[1]) if pr else None})
    return result


def opencode(*args):
    result = run_command(['opencode', 'api', *args])
    if result.returncode:
        raise LookupFailed(f'OpenCode {args[0]} failed (exit {result.returncode})')
    try:
        return json.loads(result.stdout)['data']
    except (ValueError, KeyError) as error:
        raise LookupFailed('Unexpected OpenCode response') from error


def idle_workers(workers):
    if not workers:
        return []
    active = opencode('GET', '/api/session/active')
    if not isinstance(active, dict):
        raise LookupFailed('Unexpected OpenCode active-session response')
    return [worker for worker in workers if worker['session'] not in active
            and opencode('GET', f'/api/session/{worker["session"]}/inbox') == []]


def priority(task, worker):
    if task['marker'] == worker['marker']:
        return (0, task['issue'])
    preferred = {label[4:] for label in task['labels'] if label.startswith('for:')}
    return (1 if worker['name'] in preferred else 3 if preferred else 2, task['issue'])


def signal_key(task):
    return json.dumps([task['updated'], task['tip'], task['pr']], separators=(',', ':'))


def choose(tasks, worker, sent, reserved, now):
    owned = [task for task in tasks if task['marker'] == worker['marker']]
    ordered = sorted(owned or tasks, key=lambda task: priority(task, worker))
    for task in ordered:
        if task['pending'] or task['issue'] in reserved:
            continue
        if task['marker'] not in (None, worker['marker']) and not task['expired']:
            continue
        previous = sent.get(str(task['issue']))
        if previous and previous['key'] == signal_key(task) and now - previous['at'] < RETRY_SECONDS:
            continue
        return task
    return None


def prompt(task, worker):
    number = task['issue']
    return (
        f'Run exactly one agent-task iteration for gorecode/mu-boxer-2 issue #{number} '
        f'as {worker["name"]} with marker {worker["marker"]}. This is a dispatch hint. '
        'Read the current agent-task skill, instructions and worktree guidance from verified origin/main. '
        'Check the requested issue, author, role restrictions, dependencies, exact remote lease and PR. '
        'Use the normal atomic claim or adopt protocol, or resume your existing owned worktree. '
        'For new work run scripts/factory/worker_checkout.py prepare from verified current main '
        'using the approved common pool. Require a successful before-install receipt before claiming. '
        'Use the same helper with explicit --asset paths for additional LFS inputs. '
        'Follow the normal policy for CI, merge, '
        'publication handoff, remote branch removal and safe retirement of your task worktree. '
        'Preserve all Git LFS stores. Return as soon as this iteration ends or the issue is unavailable. '
        'The external scheduler handles queue discovery and the next dispatch. '
        'Do not poll the rest of the queue, launch a loop, or start a subagent.'
    )


def wake(task, worker, message_id):
    body = json.dumps({'id': message_id, 'text': prompt(task, worker), 'delivery': 'queue',
                       'metadata': {'swarmIssue': task['issue'], 'swarmWorker': worker['name']}})
    receipt = opencode('POST', f'/api/session/{worker["session"]}/prompt', '--data', body)
    if receipt['id'] != message_id:
        raise LookupFailed('OpenCode returned a different dispatch ID')


def config_workers(config):
    workers = config['workers']
    if not workers or any(not NAME.fullmatch(w['name']) or not NAME.fullmatch(w['marker'])
                          or not SESSION.fullmatch(w['session']) for w in workers):
        raise ValueError('Workers require a valid name, marker and OpenCode session')
    for key in ('name', 'marker', 'session'):
        if len({w[key] for w in workers}) != len(workers):
            raise ValueError(f'Worker {key} must be unique')
    return workers


def save(path, state):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(state) + '\n')
    temporary.replace(path)


def tick(config, path, now, observe=False):
    state = json.loads(path.read_text()) if path.exists() else {}
    sent = state.setdefault('sent', {})
    result = {'outcome': 'idle', 'wakeAttempts': 0, 'dispatched': []}
    if now < state.get('retryAt', 0):
        return {**result, 'outcome': 'backoff', 'retryAt': state['retryAt']}
    try:
        workers = idle_workers(config_workers(config))
        if not workers:
            return {**result, 'outcome': 'workers_busy'}
        tasks = ready_tasks(set(config.get('onlyIssues', [])), now)
        reserved = set()
        for worker in workers:
            task = choose(tasks, worker, sent, reserved, now)
            if not task:
                continue
            number = task['issue']
            reserved.add(number)
            result['outcome'] = 'actionable'
            if observe:
                result['dispatched'].append({'worker': worker['name'], 'issue': number, 'observed': True})
                continue
            result['wakeAttempts'] += 1
            id_ = 'msg_' + uuid4().hex
            sent[str(number)] = {'at': now, 'key': signal_key(task), 'id': id_}
            save(path, state)
            wake(task, worker, id_)
            result['dispatched'].append({'worker': worker['name'], 'issue': number, 'message': id_})
        state.pop('retryAt', None)
        state.pop('failures', None)
        state['sent'] = {n: v for n, v in sent.items() if now - v['at'] < RETRY_SECONDS}
        save(path, state)
        return result
    except (LookupFailed, OSError, subprocess.TimeoutExpired, ValueError, KeyError, TypeError) as error:
        state['failures'] = count = min(state.get('failures', 0) + 1, 5)
        state['retryAt'] = max(now + 30 * 2 ** (count - 1), getattr(error, 'retry_at', 0))
        save(path, state)
        return {**result, 'outcome': 'wake_failed' if result['wakeAttempts'] else 'lookup_failed',
                'retryAt': state['retryAt'], 'failure': type(error).__name__,
                'detail': str(error) if isinstance(error, LookupFailed) else 'Invalid response or local I/O error'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', type=Path, required=True)
    parser.add_argument('--state-dir', type=Path, required=True)
    parser.add_argument('--observe', action='store_true', help='Report candidates without waking a model')
    args = parser.parse_args()
    os.umask(0o077)
    config = json.loads(args.config.read_text())
    config_workers(config)
    args.state_dir.mkdir(parents=True, exist_ok=True)
    with (args.state_dir / 'dispatch.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print(json.dumps({'outcome': 'busy', 'wakeAttempts': 0, 'dispatched': []}))
            return 0
        result = tick(config, args.state_dir / ('observe.json' if args.observe else 'state.json'),
                      time.time(), observe=args.observe)
        print(json.dumps(result))
        return 1 if result['outcome'] in {'lookup_failed', 'wake_failed'} else 0


if __name__ == '__main__':
    raise SystemExit(main())

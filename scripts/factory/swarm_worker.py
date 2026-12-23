#!/usr/bin/env python3
"""Run one worker's own queue, implementation turns and CI wait."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import random
import re
import signal
import subprocess
import time

from checkout_assets import object_stores
from swarm_queue import (BRANCH, REPO, SHA, GitHub, LookupError, command,
                         dependencies, eligible, lock, read, save)

TOOLS = Path(__file__).resolve().parent
SESSION = re.compile(r'ses_[A-Za-z0-9]+')
NAME = re.compile(r'[A-Za-z0-9-]+')
LEASE_SECONDS = 3600
PENDING = {None, 'EXPECTED', 'PENDING'}
FAILED = {'FAILURE', 'ERROR'}
SHORTLIST = 12


def utc(now):
    return datetime.fromtimestamp(now, timezone.utc).isoformat()


def age(value, now):
    return now - datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp()


def guidance(details, pr):
    issue = details['issue']
    rows = [issue['body'], issue.get('comments'),
            pr.get('comments'), pr.get('reviews'), pr.get('reviewThreads')]
    return hashlib.sha256(json.dumps(rows, sort_keys=True).encode()).hexdigest()


def rollup(pr):
    nodes = pr['commits']['nodes']
    if nodes and nodes[0]['commit']['oid'] == pr['headRefOid']:
        return (nodes[0]['commit']['statusCheckRollup'] or {}).get('state')
    return None


def select_pr(details, preferred=None):
    if preferred:
        return next((pr for pr in details['prs'] if pr['number'] == preferred), None)
    return next((pr for pr in details['prs'] if pr['state'] == 'OPEN'),
                next(iter(details['prs']), None))


def safe_pr(pr):
    return (pr['baseRefName'] == 'main' and not pr['isCrossRepository']
            and not pr['isDraft'] and SHA.fullmatch(pr['headRefOid']))


def opencode_json(run, cwd, *args):
    result = run(['opencode', 'api', *args], cwd)
    if result.returncode:
        raise LookupError('OpenCode session lookup failed')
    return json.loads(result.stdout)['data']


def model_prompt(config, task, phase, pr):
    n = task['issue']
    where = task.get('worktree') or '(discover a registered owned worktree and preserve it)'
    sha = pr['headRefOid'] if pr else '(resolve the exact remote ref)'
    pr_number = pr['number'] if pr else '(none yet)'
    return f'''Perform one bounded agent-task phase in {REPO}, issue #{n}.
Worker: {config["name"]}. Stable lease marker: {config["marker"]}.
Phase: {phase}. Existing worktree: {where}. PR: {pr_number}. Head: {sha}.
Tools checkout: {TOOLS.parent.parent}.
Read its AGENTS.md, current agent-task skill and worktree guidance first.
Verify the exact issue, role restriction, author, dependencies, actor and lease.
The runtime owns all queue and CI waiting. Do not start a child agent, a queue
scan, a CI wait, a model loop, or a merge. Return promptly after your phase.
Reuse existing GitHub results and query known issue, PR and run IDs directly.
For implementation or resumption use the canonical non-force claim/adopt
protocol. Prepare fresh work only with worker_checkout.py prepare from a
verified main or the exact adopt tip and record the scoped byte receipt before
installing. The checkout pool is {config["pool"]} and receipts go in
{config["receiptDir"]}. Fetch only during actual work and update named refs.
Use this exact worktree path for fresh work: {config["worktrees"]}/issue-{n}-{config["marker"]}.
Before preparing, fetch a verified ref only if needed; preserve every LFS store.
For repair inspect this exact failing head and CI attempt or resolve the base
conflict, then run relevant tests and push. For validate read the owner guidance,
all applicable PR reviews, issue acceptance and existing evidence. Update the
PR or underlying code if needed. A ready head must satisfy the independence
requirements for visual work. Use an existing independent pass for its exact
SHA or return visual_required; never substitute self-review. If a concrete
blocker is confirmed follow agent-task's disposition and preserve work.
For public-facing changes specify exact URLs and expected results.
On return include a single final line, keeping its single JSON object:
SWARM_RESULT {{"status":"ready|blocked|visual_required|unavailable","pr":123,"head":"full SHA","worktree":"/absolute/path","verify":"URL and expected results"}}
Use ready only when the exact head is fully ready for CI and automated merge
after green and all review obligations. Use null for fields that do not apply.
'''


class Worker:
    def __init__(self, config, directory, observe=False, run=command, now=time.time):
        self.config = config
        self.directory = directory
        self.path = directory / ('observe.json' if observe else 'worker.json')
        self.state = read(self.path)
        self.pool = Path(config['pool'])
        self.cwd = Path(config.get('cwd', config['pool']))
        self.observe = observe
        self.run = run
        self.now = now
        shared = directory.parent / ('github-' + config['cacheScope'])
        self.api = GitHub(shared, self.pool, config['actor'], run=run, now=now)
        self.turns = 0

    def persist(self):
        save(self.path, self.state)

    def complete(self, outcome, cooldown=0, **extra):
        task = self.state.pop('task')
        n = task['issue']
        report = {'issue': n, 'pr': task.get('pr'), 'session': task.get('session'),
                  'worktree': task.get('worktree'), 'outcome': outcome, **extra}
        self.state['lastTask'] = report
        if task.get('session') or task.get('worktree'):
            resumes = self.state.setdefault('resumable', {})
            if outcome != 'merged':
                resumes[str(n)] = {k: task[k] for k in ('session', 'worktree') if k in task}
                self.state['resumable'] = dict(list(resumes.items())[-64:])
            else:
                resumes.pop(str(n), None)
        if cooldown:
            self.state.setdefault('defer', {})[str(n)] = self.now() + cooldown
        self.persist()
        return report

    def discover(self):
        page, cursor = self.state.get('cursor', [1, 0])
        snapshot = self.api.page(page)
        ordered = sorted(snapshot['rows'], key=self.preference)
        rows = ordered[cursor:cursor + SHORTLIST]
        self.state['cursor'] = ([page, cursor + SHORTLIST] if cursor + SHORTLIST < len(ordered)
                                else [page + 1 if snapshot['next'] else 1, 0])
        candidates = [r for r in rows if str(r['number']) not in self.state.get('defer', {})
                      and (not self.config.get('onlyIssues') or r['number'] in self.config['onlyIssues'])]
        if not candidates:
            return {'outcome': 'idle'}
        for row in candidates:
            n = row['number']
            try:
                # A shared claim preparation lock stays held through the model's
                # claim/implementation phase. Distinct issues remain parallel.
                with lock(self.directory.parent / f'issue-{n % 256}.lock', nonblocking=True):
                    result = self.consider(row)
                    if result:
                        return result
            except BlockingIOError:
                continue
            except LookupError as error:
                if 'throttled' in str(error) or 'rate-limit backoff' in str(error):
                    raise
                self.state['candidateLookupFailure'] = {'issue': n, 'detail': str(error)}
        return {'outcome': 'lookup_failed' if self.state.get('candidateLookupFailure') else 'idle'}

    def preference(self, row):
        preferred = {label[4:] for label in row['labels'] if label.startswith('for:')}
        name = self.config['name']
        return (0 if 'agent:' + name in row['labels'] else 1 if name in preferred
                else 3 if preferred else 2, row['number'])

    def deps_closed(self, issue):
        numbers = dependencies(issue)
        if len(numbers) > 40:
            raise LookupError('Too many direct task dependencies')
        states = self.api.dep_states(numbers)
        return all((states.get(f'd{n}') or {}).get('state') == 'CLOSED' for n in numbers)

    def consider(self, row):
        n = row['number']
        # A dependency-only block cannot involve any source or model work.
        if not self.deps_closed(row):
            return None
        details = self.api.candidate(n, row.get('updatedAt'))
        if not details or not details['issue'] or not eligible(details['issue']):
            return None
        if dependencies(details['issue']) != dependencies(row) and not self.deps_closed(details['issue']):
            return None
        pr = select_pr(details)
        tip = details['tip']
        annotation = {node['name'] for node in details['issue']['labels']['nodes']
                      if node['name'].startswith('agent:')}
        if pr and pr['state'] == 'MERGED':
            return None
        if not tip and (pr or annotation):
            return None
        # Pending foreign PRs never need a lease/history lookup. A known owned
        # PR is recovered from the saved receipt or its worker annotation.
        if pr and not pr['isDraft'] and rollup(pr) in PENDING:
            if 'agent:' + self.config['name'] not in annotation:
                return None
        previous = None
        if tip:
            previous, committed = self.api.marker(n, tip)
            if not previous or (pr and pr['headRefOid'] != tip):
                return None
            if previous != self.config['marker']:
                if (age(committed, self.now()) < LEASE_SECONDS or
                        (pr and (rollup(pr) in PENDING or age(pr['updatedAt'], self.now()) < LEASE_SECONDS))):
                    return None
        if self.observe:
            return {'outcome': 'actionable', 'issue': n}
        fresh = self.api.tasks([n], include_guidance=True).get(n)
        current_pr = select_pr(fresh) if fresh else None
        pr_identity = ('number', 'state', 'updatedAt', 'headRefOid')
        if (not fresh or not fresh['issue'] or not eligible(fresh['issue'])
                or fresh['tip'] != tip or fresh['issue']['updatedAt'] != details['issue']['updatedAt']
                or [(current_pr or {}).get(k) for k in pr_identity] != [(pr or {}).get(k) for k in pr_identity]
                or not self.deps_closed(fresh['issue'])):
            return None
        pr = current_pr
        if pr and previous != self.config['marker'] and rollup(pr) in PENDING:
            return None
        self.state['task'] = {'issue': n, 'pr': pr['number'] if pr else None}
        last = self.state.get('resumable', {}).get(str(n), {})
        self.state['task'].update({k: last[k] for k in ('session', 'worktree') if k in last})
        self.persist()
        if pr and previous == self.config['marker']:
            return self.advance(fresh)
        return self.turn('implement', fresh, pr)

    def advance(self, details=None):
        task = self.state['task']
        n = task['issue']
        if task.get('childRunning'):
            session = self.session(task)
            if session and session in opencode_json(self.run, self.cwd, 'GET', '/api/session/active'):
                return {'outcome': 'model_active', 'issue': n}
            task['childRunning'] = False
        details = details if details is not None else self.api.tasks([n], include_guidance=True).get(n)
        if not details or not details['issue']:
            raise LookupError('Owned task could not be resolved')
        issue, tip = details['issue'], details['tip']
        pr = select_pr(details, task.get('pr'))
        if task.get('pr') and not pr:
            raise LookupError('Saved PR is missing from the task ref history')
        if pr:
            task['pr'] = pr['number']
            if pr['state'] == 'MERGED':
                return self.finish(details, pr)
        if not eligible(issue):
            return self.complete('ineligible', cooldown=900)
        if not tip:
            return self.complete('no_claim', cooldown=900)
        if task.get('ownedTip') != tip:
            marker, _ = self.api.marker(n, tip)
            if marker != self.config['marker']:
                return self.complete('lease_lost', cooldown=900)
            task['ownedTip'] = tip
        if not pr:
            return self.turn('resume', details, None)
        if pr['headRefOid'] != tip:
            raise LookupError('Owned PR and task ref are inconsistent')
        status = rollup(pr)
        if not pr['isDraft'] and status in PENDING:
            return {'outcome': 'ci_pending', 'issue': n, 'pr': pr['number'], 'head': tip}
        if pr['isDraft']:
            return self.turn('validate', details, pr)
        if not safe_pr(pr):
            return self.complete('unsafe_pr', cooldown=3600)
        if status in FAILED:
            verdict = self.contract_verdict(tip)
            if not verdict or verdict['status'] != 'completed':
                return {'outcome': 'ci_pending', 'issue': n, 'pr': pr['number'], 'head': tip}
            return self.turn('repair', details, pr, attempt=verdict['id'])
        if pr['mergeStateStatus'] in {'BEHIND', 'DIRTY'}:
            return self.turn('repair', details, pr, attempt=pr['mergeStateStatus'])
        if status != 'SUCCESS' or pr['mergeStateStatus'] in {'UNKNOWN', 'UNSTABLE'}:
            return {'outcome': 'ci_unverified', 'issue': n, 'pr': pr['number'], 'head': tip}
        stamp = guidance(details, pr)
        if (task.get('readyHead') != tip or task.get('guidance') != stamp
                or pr['reviewDecision'] in {'CHANGES_REQUESTED', 'REVIEW_REQUIRED'}
                or not any(ref['number'] == n and ref['repository']['nameWithOwner'] == REPO
                           for ref in pr['closingIssuesReferences']['nodes'])
                or 'agent:' + self.config['name'] not in {node['name'] for node in issue['labels']['nodes']}):
            return self.turn('validate', details, pr)
        if pr['mergeStateStatus'] != 'CLEAN':
            return self.complete('merge_blocked', cooldown=3600)
        if not self.deps_closed(issue):
            return self.complete('dependencies_reopened', cooldown=900)
        verdict = self.contract_verdict(tip)
        if not verdict or verdict['conclusion'] != 'success':
            return {'outcome': 'required_check_unverified', 'issue': n, 'pr': pr['number'], 'head': tip}
        if self.observe:
            return {'outcome': 'merge_ready', 'issue': n, 'pr': pr['number'], 'head': tip}
        self.api.mutate(['-X', 'PUT', f'repos/{REPO}/pulls/{pr["number"]}/merge',
                         '-f', 'merge_method=squash', '-f', f'sha={tip}'])
        return {'outcome': 'merge_submitted', 'issue': n, 'pr': pr['number'], 'head': tip}

    def contract_verdict(self, sha):
        check = f'repos/{REPO}/commits/{sha}/check-runs?check_name=Contract%20verdict&filter=latest&per_page=5'
        _, _, body = self.api.request([check])
        runs = [r for r in json.loads(body)['check_runs']
                if r['name'] == 'Contract verdict' and r['head_sha'] == sha and r['app']['slug'] == 'github-actions']
        return max(runs, key=lambda r: r['id'], default=None)

    def turn(self, phase, details, pr, attempt=None):
        task = self.state['task']
        n = task['issue']
        stamp = guidance(details, pr or {})
        key = [phase, details['tip'], attempt if attempt is not None else stamp]
        # Retain exactly one invocation per observed phase. A crash or quota
        # exit cannot burn another full context on each timer tick.
        if self.observe:
            return {'outcome': phase, 'issue': n}
        history = self.state.setdefault('attempts', {})
        if key in history.get(str(n), []):
            return self.complete('model_phase_stalled', cooldown=3600, phase=phase)
        if phase != 'implement' and not self.deps_closed(details['issue']):
            return self.complete('dependencies_reopened', cooldown=900)
        session = self.session(task)
        if session:
            if not SESSION.fullmatch(session):
                return self.complete('invalid_session', cooldown=3600)
            entry = opencode_json(self.run, self.cwd, 'GET', f'/api/session/{session}')
            location = (entry.get('location') or {}).get('directory')
            active = opencode_json(self.run, self.cwd, 'GET', '/api/session/active')
            if session in active:
                return {'outcome': 'model_active', 'issue': n}
            if entry['id'] != session or location != str(self.cwd) or entry['title'] != self.title(n):
                return self.complete('session_mismatch', cooldown=3600)
        history[str(n)] = (history.pop(str(n), []) + [key])[-8:]
        self.state['attempts'] = dict(list(history.items())[-64:])
        task['childRunning'] = True
        self.persist()
        result = self.invoke(task, phase, pr)
        task['childRunning'] = False
        if isinstance(result.get('worktree'), str):
            task['worktree'] = result['worktree']
        if type(result.get('pr')) is int and result['pr'] > 0:
            task['pr'] = result['pr']
        if result.get('status') == 'ready' and SHA.fullmatch(result.get('head') or ''):
            task['readyHead'] = result['head']
            task['guidance'] = stamp
            verify = result.get('verify')
            task['verify'] = verify[:2000] if isinstance(verify, str) else ''
            if not pr and task.get('pr'):
                fresh = self.api.tasks([n], include_guidance=True).get(n)
                fresh_pr = select_pr(fresh, task['pr']) if fresh else None
                if (fresh_pr and fresh['issue'] and fresh_pr['headRefOid'] == task['readyHead']
                        and guidance(fresh, {}) == stamp
                        and all(not (fresh_pr.get(field) or {}).get('totalCount')
                                for field in ('comments', 'reviews', 'reviewThreads'))):
                    task['guidance'] = guidance(fresh, fresh_pr)
        elif result.get('status') in {'blocked', 'visual_required', 'unavailable'}:
            return self.complete(result['status'], cooldown=3600)
        self.persist()
        return {'outcome': 'model_returned', 'issue': n, 'phase': phase, 'pr': task.get('pr'),
                'session': task.get('session')}

    def title(self, n):
        return f'mu-boxer-2 #{n} [{self.config["marker"]}]'

    def session(self, task):
        if not task.get('session'):
            args = ['opencode', 'session', 'list', '--format', 'json', '--max-count', '40']
            desc = self.run(args, self.cwd)
            if desc.returncode:
                raise LookupError('OpenCode session list failed')
            matching = [row['id'] for row in json.loads(desc.stdout)
                        if row['title'] == self.title(task['issue']) and row.get('directory') == str(self.cwd)]
            if len(matching) > 1:
                raise LookupError('Ambiguous native task sessions')
            if matching:
                task['session'] = matching[0]
        return task.get('session')

    def invoke(self, task, phase, pr):
        args = ['opencode', 'run', '--format', 'json', '--auto', '--model', self.config['model'],
                '--title', self.title(task['issue'])]
        if task.get('session'):
            args += ['--session', task['session']]
        args += [model_prompt(self.config, task, phase, pr)]
        self.turns += 1
        duration = self.now()
        result = {}
        # The OpenCode session database keeps the transcript; the host retains
        # only IDs, one final receipt and current status.
        with subprocess.Popen(args, cwd=self.cwd, text=True, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL) as process:
            for line in process.stdout:
                try:
                    event = json.loads(line)
                    session = event.get('sessionID')
                    if session and SESSION.fullmatch(session) and not task.get('session'):
                        task['session'] = session
                        self.persist()
                    if event.get('type') == 'text':
                        message = event.get('part', {}).get('text', '')
                        for row in message.splitlines():
                            if row.startswith('SWARM_RESULT '):
                                candidate = json.loads(row.removeprefix('SWARM_RESULT '))
                                if isinstance(candidate, dict):
                                    result = candidate
                except (ValueError, TypeError):
                    continue
            code = process.wait()
        task['child'] = {'exit': code, 'seconds': round(self.now() - duration)}
        return result if code == 0 else {}

    def finish(self, details, pr):
        task = self.state['task']
        n, tip = task['issue'], pr['headRefOid']
        if not safe_pr(pr) or not pr['mergeCommit']:
            return self.complete('unverified_merge', cooldown=3600)
        # Reconcile a lost merge response by checking GitHub before any retry.
        # A merged PR discovered without our saved authority is left untouched.
        if task.get('ownedTip') != tip:
            marker, _ = self.api.marker(n, tip)
            if marker != self.config['marker']:
                return self.complete('foreign_merge', cooldown=900)
        if details['issue']['state'] != 'CLOSED':
            return {'outcome': 'awaiting_issue_closure', 'issue': n, 'pr': pr['number']}
        if self.observe:
            return {'outcome': 'merged', 'issue': n, 'pr': pr['number']}
        merge = pr['mergeCommit']['oid']
        handoff = self.publication(task, pr, merge)
        branch = 'preserved: remote cleanup failed'
        try:
            branch = self.remove_branch(details, tip)
        except (LookupError, OSError, subprocess.SubprocessError):
            pass
        label = 'agent:' + self.config['name']
        if label in {node['name'] for node in details['issue']['labels']['nodes']}:
            try:
                number = task['issue']
                self.api.mutate(['-X', 'DELETE', f'repos/{REPO}/issues/{number}/labels/{label.replace(":", "%3A")}'])
            except LookupError:
                branch += '; issue annotation retained'
        cleanup = self.remove_worktree(task, tip)
        return self.complete('merged', merge=merge, publication=handoff, branch=branch, cleanup=cleanup)

    def publication(self, task, pr, merge):
        number, n = pr['number'], task['issue']
        endpoint = f'repos/{REPO}/issues/{number}/comments'
        _, headers, body = self.api.request([endpoint + '?per_page=100'])
        if any(c['body'].startswith('factory-publication:v1\n') for c in json.loads(body)):
            return 'existing'
        if 'rel="next"' in headers.get('link', ''):
            raise LookupError('Publication comments exceed the bounded handoff lookup')
        verify = task.get('verify') or 'Verify the main build and public route affected by this PR.'
        receipt = (f'factory-publication:v1\nStatus: awaiting\n'
                   f'Implementation: issue #{n}, PR #{number}, merge SHA {merge}\n'
                   f'Verify: {verify}\nWorkflow/run: pending discovery\nOwner: swarm-watch\n'
                   f'Updated: {utc(self.now())}\nNext action: Find the main run and verify publication.')
        self.api.mutate(['-X', 'POST', endpoint, '-f', 'body=' + receipt])
        return 'posted'

    def remove_branch(self, details, tip):
        if not details['tip']:
            return 'absent'
        if details['tip'] != tip or any(pr['state'] == 'OPEN' for pr in details['prs']):
            return 'preserved: live or changed'
        number = details['issue']['number']
        name = BRANCH + str(number)
        # GitHub can have a PR using the task branch as a base.
        _, _, body = self.api.request([f'repos/{REPO}/pulls?state=open&base={name.replace("/", "%2F")}&per_page=1'])
        if json.loads(body):
            return 'preserved: open PR base'
        ref = 'refs/heads/' + name
        reply = self.run(['git', 'push', f'--force-with-lease={ref}:{tip}', 'origin', ':' + ref], self.pool)
        remote = self.run(['git', 'ls-remote', '--exit-code', '--heads', 'origin', ref], self.pool)
        if remote.returncode == 2:
            return 'removed'
        return f'preserved: deletion {reply.returncode}, verification {remote.returncode}'

    def remove_worktree(self, task, tip):
        n = task['issue']
        expected = Path(self.config['worktrees']) / f'issue-{n}-{self.config["marker"]}'
        path = Path(task.get('worktree') or expected)
        if not path.exists():
            return 'absent'
        if not path.is_absolute() or path.resolve() != path or path != expected or not (path / '.git').is_file():
            return 'preserved: unverified worktree path'
        try:
            def git(*args):
                result = self.run(['git', *args], path)
                if result.returncode:
                    raise LookupError('Worktree safety check failed')
                return result.stdout.strip()

            gitdir = Path(git('rev-parse', '--absolute-git-dir')).resolve()
            common = Path(git('rev-parse', '--path-format=absolute', '--git-common-dir')).resolve()
            registry = self.run(['git', 'worktree', 'list', '--porcelain'], self.pool)
            if (registry.returncode or f'worktree {path}' not in registry.stdout.splitlines()
                    or gitdir == common or not gitdir.is_relative_to(common / 'worktrees')
                    or common.is_relative_to(path) or git('rev-parse', 'HEAD') != tip
                    or git('status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none')):
                return 'preserved: divergent, dirty or unregistered'
            generated = {'scene-lab/node_modules/', 'scene-lab/dist/', 'scene-lab/test-results/',
                         'scene-lab/playwright-report/', 'scene-lab/artifacts/browser-chunks/',
                         'scene-lab/node_modules'}
            ignored = git('status', '--porcelain', '--ignored=matching', '--untracked-files=normal')
            if any(line.startswith('!! ') and line[3:] not in generated for line in ignored.splitlines()):
                return 'preserved: unknown ignored files'
            lfs = git('lfs', 'env')
            stores = set(object_stores(path))
            for line in lfs.splitlines():
                key, _, value = line.partition('=')
                if key in {'LocalMediaDir', 'LocalReferenceDirs', 'TempDir', 'LfsStorageDir'}:
                    stores.update(Path(p).resolve() for p in value.split(',') if p)
            mounts = {Path(line.split()[4].replace('\\040', ' ')) for line in
                      Path('/proc/self/mountinfo').read_text().splitlines()}
            if any(store.is_relative_to(root) for store in stores | mounts for root in (path, gitdir)):
                return 'preserved: nested storage or mount'
            for root in (path, gitdir):
                for folder, dirs, names in os.walk(root, followlinks=False):
                    if folder != str(path) and '.git' in dirs + names:
                        return 'preserved: nested Git checkout'
                    if 'lfs' in dirs and (Path(folder) / 'lfs' / 'objects').exists():
                        return 'preserved: nested LFS store'
            removed = self.run(['git', 'worktree', 'remove', str(path)], self.pool)
            return 'removed' if not removed.returncode and not path.exists() else 'preserved: Git refused removal'
        except (OSError, RuntimeError, ValueError, subprocess.SubprocessError):
            return 'preserved: storage or worktree verification failed'

    def tick(self):
        self.state.pop('candidateLookupFailure', None)
        self.state['defer'] = {n: t for n, t in self.state.get('defer', {}).items() if t > self.now()}
        try:
            answer = self.advance() if 'task' in self.state else self.discover()
        except (LookupError, ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError) as error:
            answer = {'outcome': 'lookup_failed', 'detail': str(error) if isinstance(error, LookupError)
                      else type(error).__name__}
        answer.update(at=utc(self.now()), apiCalls=self.api.calls, http304=self.api.not_modified,
                      modelTurns=self.turns, quotaRemaining=self.api.remaining)
        self.state['last'] = answer
        self.persist()
        return answer


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', required=True, type=Path)
    parser.add_argument('--state-dir', required=True, type=Path)
    parser.add_argument('--once', action='store_true')
    parser.add_argument('--observe', action='store_true')
    args = parser.parse_args()
    os.umask(0o077)
    config = json.loads(args.config.read_text())
    for key in ('name', 'marker', 'actor', 'cacheScope'):
        if not NAME.fullmatch(config[key]):
            parser.error(f'Invalid {key}')
    for key in ('pool', 'worktrees', 'receiptDir'):
        if not Path(config[key]).is_absolute() or not Path(config[key]).is_dir():
            parser.error(f'{key} must be an existing absolute directory')
    directory = args.state_dir / config['name']
    directory.mkdir(parents=True, exist_ok=True)
    stopping = False

    def stop(signum, frame):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    with lock(directory / ('observe.lock' if args.observe else 'worker.lock'), nonblocking=True):
        worker = Worker(config, directory, args.observe)
        delay = 45
        previous = None
        while not stopping:
            outcome = worker.tick()
            signature = [outcome.get(k) for k in ('outcome', 'issue', 'pr', 'head', 'detail', 'phase')]
            if signature != previous or args.once:
                print(json.dumps(outcome), flush=True)
                previous = signature
            if args.once:
                return int(outcome['outcome'] == 'lookup_failed')
            if outcome['outcome'] in {'merge_submitted', 'merged', 'model_returned'}:
                delay = 10
            elif outcome['outcome'] in {'idle', 'lookup_failed'}:
                delay = min(max(delay * 2, 60), 300)
            else:
                delay = 90
            deadline = time.monotonic() + delay + random.randrange(0, 16)
            while not stopping and time.monotonic() < deadline:
                time.sleep(min(2, max(0, deadline - time.monotonic())))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

"""Authenticated, bounded GitHub queue reads shared by independent workers."""
from contextlib import contextmanager
import fcntl
import json
import os
import re
import subprocess
import time

REPO = 'gorecode/mu-boxer-2'
OWNER = 'enikey87'
BRANCH = 'feature/agent-issue-'
SHA = re.compile(r'[a-f0-9]{40}')
DEPENDENCY = re.compile(r'^(?:Depends on|Зависит от) #(\d+):', re.MULTILINE)
LEASE = re.compile(r'(?:claim|adopt): issue-#(\d+) \[([A-Za-z0-9-]+)\]')
EXCLUDED = {'swarm-lead', 'blocked', 'idea', 'design'}
QUEUE = f'repos/{REPO}/issues?state=open&labels=task&sort=created&direction=asc&per_page=100&page='
ISSUE_FIELDS = 'number state body updatedAt author{login} labels(first:50){nodes{name} pageInfo{hasNextPage}}'
PR_FIELDS = '''
number state headRefOid headRefName baseRefName isCrossRepository isDraft updatedAt
mergeStateStatus mergeCommit{oid} reviewDecision
closingIssuesReferences(first:10){nodes{number repository{nameWithOwner}}}
commits(last:1){nodes{commit{oid statusCheckRollup{state}}}}
'''


class LookupError(RuntimeError):
    """External state is unknown. A failed read cannot authorize a write."""


def command(args, cwd, timeout=30):
    return subprocess.run(args, cwd=cwd, timeout=timeout, text=True, capture_output=True,
                          env={**os.environ, 'GIT_LFS_SKIP_SMUDGE': '1',
                               'GIT_TERMINAL_PROMPT': '0', 'GH_PROMPT_DISABLED': '1'})


def read(path):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return {}


def save(path, data):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(data, separators=(',', ':')) + '\n')
    temporary.replace(path)


@contextmanager
def lock(path, nonblocking=False):
    with path.open('a') as file:
        mode = fcntl.LOCK_EX | (fcntl.LOCK_NB if nonblocking else 0)
        fcntl.flock(file, mode)
        yield


def parse_http(output):
    headers, _, body = output.replace('\r\n', '\n').partition('\n\n')
    first, _, fields = headers.partition('\n')
    status = re.match(r'^HTTP/\S+ (\d{3})\b', first)
    return (int(status[1]) if status else 0,
            {key.lower(): value.strip()
             for line in fields.splitlines() if ':' in line
             for key, value in [line.split(':', 1)]}, body)


def eligible(issue):
    labels = issue.get('labels') or {}
    names = {node['name'] for node in labels.get('nodes', [])}
    return bool(issue.get('state') == 'OPEN' and (issue.get('author') or {}).get('login') == OWNER
                and labels.get('pageInfo', {}).get('hasNextPage') is False
                and 'task' in names and not names & EXCLUDED)


def dependencies(issue):
    return sorted({int(n) for n in DEPENDENCY.findall(issue.get('body') or '')})


class GitHub:
    def __init__(self, directory, cwd, actor, run=command, now=time.time):
        self.directory = directory
        self.cwd = cwd
        self.actor = actor
        self.run = run
        self.now = now
        self.calls = 0
        self.not_modified = 0
        self.remaining = None
        directory.mkdir(parents=True, exist_ok=True)

    def request(self, args):
        # Serialize requests for the same credential view so a throttled response
        # can apply to every local worker before the next request.
        with lock(self.directory / 'http.lock'):
            budget = self.directory / 'budget.json'
            if self.now() < read(budget).get('until', 0):
                raise LookupError('GitHub rate-limit backoff')
            self.calls += 1
            reply = self.run(['gh', 'api', '--include', *args], self.cwd)
            status, headers, body = parse_http(reply.stdout)
            self.remaining = headers.get('x-ratelimit-remaining')
            throttled = (status == 429 or status == 403 and ('retry-after' in headers
                         or self.remaining == '0' or 'rate limit' in body.lower())
                         or status == 200 and reply.returncode and '"RATE_LIMITED"' in body)
            if throttled:
                try:
                    retry = int(headers.get('retry-after', '0'))
                    reset = int(headers.get('x-ratelimit-reset', '0')) if self.remaining == '0' else 0
                except ValueError:
                    retry, reset = 0, 0
                save(budget, {'until': max(self.now() + (retry or 60), reset)})
                raise LookupError('GitHub throttled the worker')
            if status == 304:
                self.not_modified += 1
            elif reply.returncode or not 200 <= status < 300:
                raise LookupError(f'GitHub request failed (HTTP {status or "unknown"})')
            return status, headers, body

    def page(self, number, ttl=120):
        # A rotating cursor bounds each pass. Cache only the first ten pages to
        # cap persistent disk use while still reading subsequent pages.
        file = self.directory / f'page-{number}.json'
        with lock(self.directory / 'queue.lock'):
            old = read(file) if number <= 10 else {}
            if self.now() < old.get('until', 0):
                return old
            args = ['-H', 'Accept: application/vnd.github+json', QUEUE + str(number)]
            if old.get('etag'):
                args += ['-H', 'If-None-Match: ' + old['etag']]
            status, headers, body = self.request(args)
            if status == 304:
                if 'rows' not in old:
                    raise LookupError('Missing data for a conditional response')
                snapshot = old
            else:
                rows = json.loads(body)
                if not isinstance(rows, list) or len(rows) > 100:
                    raise LookupError('Invalid GitHub queue page')
                snapshot = {'etag': headers.get('etag'), 'rows': [
                    {'number': row['number'], 'updatedAt': row['updated_at'],
                     'body': row.get('body') or '',
                     'labels': sorted(label['name'] for label in row['labels'])}
                    for row in rows if 'pull_request' not in row
                    and (row.get('user') or {}).get('login') == OWNER
                    and not {label['name'] for label in row['labels']} & EXCLUDED],
                    'next': bool(re.search(r'rel="next"', headers.get('link', '')))}
            snapshot['until'] = self.now() + ttl
            if number <= 10:
                save(file, snapshot)
            return snapshot

    def graphql(self, fields):
        owner, repo = REPO.split('/')
        query = ('query{viewer{login} repository(owner:' + json.dumps(owner) + ',name:'
                 + json.dumps(repo) + '){' + fields + '}}')
        _, _, body = self.request(['graphql', '-f', 'query=' + query])
        result = json.loads(body)
        if result.get('errors') or not result.get('data'):
            raise LookupError('GitHub GraphQL lookup failed')
        if result['data']['viewer']['login'] != self.actor:
            raise LookupError('Unexpected authenticated worker identity')
        return result['data']['repository']

    def dep_states(self, numbers):
        # Closed dependencies stay subject to fresh checks before any write.
        return self.graphql(' '.join(f'd{n}:issue(number:{n}){{state}}' for n in numbers)) if numbers else {}

    def candidate(self, number, updated_at):
        # Share only discovery reads. A selected task rechecks its full
        # authorization and current refs before touching external state.
        path = self.directory / 'candidates.json'
        with lock(self.directory / 'candidates.lock'):
            entries = read(path)
            key = str(number)
            cached = entries.get(key, {})
            if cached.get('updatedAt') == updated_at and self.now() < cached.get('until', 0):
                return cached['details']
            details = self.tasks([number]).get(number)
            entries.pop(key, None)
            entries[key] = {'updatedAt': updated_at, 'until': self.now() + 120, 'details': details}
            save(path, dict(list(entries.items())[-64:]))
            return details

    def tasks(self, numbers, include_guidance=False):
        result = {}
        for n in numbers:
            branch = BRANCH + str(n)
            issue_comments = (' comments(last:10){totalCount nodes{id updatedAt}}' if include_guidance else '')
            pr_comments = (' comments(last:10){totalCount nodes{id updatedAt}}'
                           ' reviews(last:10){totalCount nodes{id updatedAt}}'
                           ' reviewThreads(last:10){totalCount nodes{isResolved'
                           ' comments(last:3){totalCount nodes{id updatedAt}}}}'
                           if include_guidance else '')
            result[n] = (f'i{n}:issue(number:{n}){{{ISSUE_FIELDS}{issue_comments}}}'
                         f'r{n}:ref(qualifiedName:"refs/heads/{branch}"){{target{{oid}}}}'
                         f'p{n}:pullRequests(headRefName:"{branch}",states:[OPEN,MERGED],last:5)'
                         f'{{nodes{{{PR_FIELDS}{pr_comments}}} pageInfo{{hasPreviousPage}}}}')
        data = self.graphql(' '.join(result.values()))
        details = {}
        for n in numbers:
            prs = data[f'p{n}']
            if prs['pageInfo']['hasPreviousPage'] or sum(p['state'] == 'OPEN' for p in prs['nodes']) > 1:
                continue
            details[n] = {'issue': data[f'i{n}'], 'tip': ((data[f'r{n}'] or {}).get('target') or {}).get('oid'),
                          'prs': [p for p in prs['nodes'] if p['headRefName'] == BRANCH + str(n)]}
        return details

    def marker(self, issue, sha):
        if not SHA.fullmatch(sha):
            raise LookupError('Invalid task ref')
        file = self.directory / 'commits.json'
        with lock(self.directory / 'commits.lock'):
            saved = read(file)
            row = saved.get(sha, {})
            if not row.get('done'):
                # Walk a bounded first-parent chain without fetching Git data.
                fields = 'oid messageHeadline committedDate'
                nested = fields
                for _ in range(7):
                    nested = fields + ' parents(first:1){nodes{' + nested + '}}'
                cursor = row.get('cursor', sha)
                if not SHA.fullmatch(cursor):
                    raise LookupError('Invalid commit cursor')
                node = self.graphql(f'object(oid:"{cursor}"){{... on Commit{{{nested}}}}}')['object']
                if not node or node.get('oid') != cursor:
                    raise LookupError('Cannot resolve task ref as a commit')
                committed = row.get('committed', node['committedDate'])
                match = None
                cursor = None
                while node:
                    headline = node['messageHeadline']
                    if headline.startswith(('claim: ', 'adopt: ')):
                        match = LEASE.fullmatch(headline)
                        break
                    parents = node.get('parents')
                    if parents is None:
                        cursor = node['oid']
                        break
                    node = next(iter(parents['nodes']), None)
                saved.pop(sha, None)
                saved[sha] = {'issue': int(match[1]) if match else None, 'done': cursor is None,
                              'marker': match[2] if match else None, 'committed': committed,
                              'cursor': cursor}
                saved = dict(list(saved.items())[-256:])
                save(file, saved)
            row = saved[sha]
            if not row['done']:
                raise LookupError('Task ancestry lookup will continue on the next pass')
            return (row['marker'] if row['issue'] == issue else None), row['committed']

    def mutate(self, args):
        self.request(args)

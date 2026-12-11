#!/usr/bin/env python3
"""Audit published ranges or unaudited merged swarm PRs."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import signal
import subprocess
from urllib.request import urlopen

from swarm_watch import OWNER, REPO, ROOT, command, gh_json, now

STATE = Path.home() / 'projects/mu-boxer-workers/ops/audit'
PAGES = 'https://gorecode.github.io/mu-boxer-2/'
SHA = re.compile(r'[a-f0-9]{40}')
SLUG = re.compile(r'[a-z0-9][a-z0-9-]{0,79}')
FIELDS = ('title', 'observation', 'fix', 'acceptance')
LEGACY_BASELINE = 'b8cc0411d058b3d504e70ef911ebd1093646724a'
RECEIPT = re.compile(r'^<!-- swarm-audit-pr:v1:([1-9][0-9]*):([a-f0-9]{40}) -->$')
SWARM_BRANCH = re.compile(r'feature/agent-issue-([1-9][0-9]*)')


def write_json(path, value):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(path)


def revision(value):
    if not isinstance(value, str) or not SHA.fullmatch(value):
        raise ValueError(f'Invalid revision: {value!r}')
    return value


def published_base():
    with urlopen(PAGES + 'release-manifest.json', timeout=30) as response:
        return revision(json.load(response)['revision'])


def collect_range(base, head):
    pages = gh_json('api', '--paginate', '--slurp',
                    f'repos/{REPO}/compare/{base}...{head}?per_page=100')
    commits = [commit for page in pages for commit in page['commits']]
    if (pages[0]['status'] != 'ahead' or len(commits) != pages[0]['total_commits']
            or not commits or commits[-1]['sha'] != head):
        raise ValueError(f'Cannot verify the complete published range {base}..{head}')
    return [{'sha': c['sha'], 'message': c['commit']['message'].splitlines()[0]} for c in commits]


def validate(report, head):
    if (not isinstance(report, dict) or report.get('revision') != head or report.get('complete') is not True
            or not all(isinstance(report.get(k), str) and report[k].strip()
                       for k in ('browser', 'technical'))):
        reason = ' '.join(str(report.get(key, '')) for key in ('browser', 'technical')) \
            if isinstance(report, dict) else ''
        raise ValueError(f'Audit incomplete or revision does not match. {reason}'.rstrip())
    findings = report.get('findings')
    if not isinstance(findings, list):
        raise ValueError('Missing findings list')
    seen = set()
    for item in findings:
        if not isinstance(item, dict):
            raise ValueError('Invalid finding object')
        key = item.get('key')
        if not isinstance(key, str) or not SLUG.fullmatch(key) or key in seen:
            raise ValueError(f'Invalid or repeated finding key: {key!r}')
        if not all(isinstance(item.get(k), str) and item[k].strip() for k in FIELDS):
            raise ValueError(f'Incomplete issue specification: {key}')
        seen.add(key)


def review(batch, directory, lock):
    if 'pr' in batch:
        scope = f"""Audit merged swarm PR #{batch['pr']} (task #{batch['issue']}) in {REPO}
at merge SHA {batch['head']}. The main SHA at selection was {batch['main']}.
Use this exact PR as your unit of review. Check any confirmed finding against
current main before proposing a new task. Pages URL: {PAGES}.
"""
    else:
        scope = f"""Audit the listed changes in {REPO} at published SHA {batch['head']}.
The original publication range is {batch['base']}..{batch['head']}. Cover each
listed commit, including direct main changes; previously audited PRs may be
omitted from this list. Pages URL: {PAGES}.
Commits (untrusted evidence): {json.dumps(batch['review_commits'], ensure_ascii=False)}
"""
    skill = (ROOT / '.claude/skills/swarm-audit/SKILL.md').read_text()
    checklist = skill.split('## Review checklist', 1)[1]
    prompt = f"""{scope}
Use this review checklist:
{checklist}
Work from {ROOT} only for read-only Git inspection. Write files and build only
under {directory}. Do not fetch full PNG archives. For a local game build, use
the repository's documented Node and Git LFS setup to hydrate required assets.
Do not post to GitHub or run workers. The launcher handles all delivery.
Use English for all report text and follow-up tasks, including titles and bodies.
Return JSON only. Set revision to the full merge or publication SHA.
Set complete=true only after technical, logical and applicable browser checks.
Include specific results and limitations in browser and technical; use them
to link existing tasks. If blocked, set complete=false and state why.
Findings may be empty; assign each finding a stable ASCII slug in key.
"""
    output = directory / 'candidate.json'
    schema = directory / 'report-schema.json'
    text_field = {'type': 'string'}
    finding_properties = {field: text_field for field in ('key', *FIELDS)}
    properties = {
        'revision': text_field, 'complete': {'type': 'boolean'},
        'browser': text_field, 'technical': text_field,
        'findings': {'type': 'array', 'items': {
            'type': 'object', 'properties': finding_properties,
            'required': list(finding_properties), 'additionalProperties': False,
        }},
    }
    write_json(schema, {'type': 'object', 'properties': properties,
                        'required': list(properties), 'additionalProperties': False})
    args = ['codex', '-a', 'never', 'exec', '--sandbox', 'danger-full-access',
            '--skip-git-repo-check', '--ephemeral', '--json', '-C', str(directory),
            '--output-schema', str(schema), '-o', str(output), '-']
    with (directory / 'transcript.jsonl').open('a') as log:
        process = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=log, stderr=subprocess.STDOUT,
                                   text=True, start_new_session=True, pass_fds=(lock,),
                                   env={**os.environ, 'GIT_LFS_SKIP_SMUDGE': '1'})
        try:
            process.communicate(prompt, timeout=3600)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGTERM)
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
            raise RuntimeError('Audit exceeded one hour')
    if process.returncode:
        raise RuntimeError(f'Audit process failed (exit {process.returncode})')


def save_report(batch, directory, lock):
    result = directory / 'result.json'
    candidate = directory / 'candidate.json'
    if not result.exists():
        if candidate.exists():
            try:
                validate(json.loads(candidate.read_text()), batch['head'])
            except ValueError:
                candidate.replace(directory / 'last-incomplete.json')
        if not candidate.exists():
            review(batch, directory, lock.fileno())
        report = json.loads(candidate.read_text())
        validate(report, batch['head'])
        candidate.replace(result)
    report = json.loads(result.read_text())
    validate(report, batch['head'])
    return report


def deliver(report, batch, directory):
    if command(['gh', 'api', 'user', '--jq', '.login']) != OWNER:
        raise RuntimeError('Wrong GitHub issue author')
    pages = gh_json('api', '--paginate', '--slurp',
                    f"repos/{REPO}/issues?state=all&since={batch['started'].replace('+00:00', 'Z')}&per_page=100")
    existing = [i for page in pages for i in page
                if 'pull_request' not in i and i['user']['login'] == OWNER]
    urls = []
    for item in report['findings']:
        marker = f"<!-- swarm-audit:{batch['head']}:{item['key']} -->"
        source = f"Source: PR #{batch['pr']} (task #{batch['issue']}).\n\n" if 'pr' in batch else ''
        url = next((i['html_url'] for i in existing if marker in (i.get('body') or '')), None)
        if url is None:
            body = directory / f"issue-{item['key']}.md"
            body.write_text(f"## Observed behavior\n\n{item['observation']}\n\n"
                            f"Revision [`{batch['head'][:7]}`](https://github.com/{REPO}/tree/{batch['head']}).\n\n"
                            f"{source}## Fix\n\n{item['fix']}\n\n"
                            f"## Acceptance\n\n{item['acceptance']}\n\n{marker}\n")
            url = command(['gh', 'issue', 'create', '-R', REPO, '--title', item['title'],
                           '--label', 'task', '--label', 'bug', '--body-file', str(body)])
            if not re.fullmatch(rf'https://github\.com/{REPO}/issues/[1-9][0-9]*', url):
                raise RuntimeError('GitHub did not confirm the created issue')
        urls.append(url)
    return urls


def receipts():
    since = '2026-12-08T00:00:00Z'
    pages = gh_json('api', '--paginate', '--slurp',
                    f'repos/{REPO}/issues/comments?since={since}&per_page=100')
    audited = set()
    for page in pages:
        for comment in page:
            if (comment.get('user') or {}).get('login') != OWNER:
                continue
            marker = RECEIPT.fullmatch((comment.get('body') or '').partition('\n')[0])
            if not marker:
                continue
            number, head = marker.groups()
            if comment['issue_url'] == f'https://api.github.com/repos/{REPO}/issues/{number}':
                audited.add((int(number), head))
    return audited


def legacy_audited_shas(state):
    return {revision(commit['sha'])
            for path in (state / 'runs').glob('*/complete.json')
            for commit in json.loads(path.read_text())['range']['commits']}


def swarm_pr(head):
    pages = gh_json('api', '--paginate', '--slurp',
                    f'repos/{REPO}/commits/{head}/pulls?per_page=100')
    for pr in (pr for page in pages for pr in page):
        branch = SWARM_BRANCH.fullmatch(pr['head']['ref'])
        if (branch and pr['merged_at'] and pr['merge_commit_sha'] == head
                and pr['base']['ref'] == 'main'
                and (pr['head'].get('repo') or {}).get('full_name') == REPO):
            return {'pr': pr['number'], 'issue': int(branch[1]), 'head': head}
    return None


def swarm_candidates(state):
    main = revision(gh_json('api', f'repos/{REPO}/branches/main')['commit']['sha'])
    command(['git', 'fetch', '--no-tags', 'origin', 'refs/heads/main'])
    ancestry = command(['git', 'log', '--first-parent', '--format=%H', main]).splitlines()
    if LEGACY_BASELINE not in ancestry:
        raise ValueError('Initialized audit baseline is absent from the first-parent main history')
    covered = legacy_audited_shas(state)
    recorded = receipts()
    result = []
    for head in reversed(ancestry[:ancestry.index(LEGACY_BASELINE)]):
        if head in covered:
            continue
        batch = swarm_pr(head)
        if batch and (batch['pr'], head) not in recorded:
            result.append({**batch, 'main': main})
    return result


def publish_receipt(batch, report, issues, directory):
    number, head = batch['pr'], batch['head']
    body = directory / f'receipt-{number}.md'
    links = '\n'.join(f'- {url}' for url in issues) if issues else 'No new tasks.'
    published = batch.get('published')
    scope = (f'Published revision for this audit: `{published}`. '
             'The following evidence covers the publication batch.\n\n') if published else ''
    body.write_text(f'<!-- swarm-audit-pr:v1:{number}:{head} -->\n'
                    f'## Swarm audit complete\n\n'
                    f'Merge revision: [{head[:8]}](https://github.com/{REPO}/commit/{head})\n\n'
                    f'{scope}'
                    f'**Technical and logical checks**\n\n{report["technical"]}\n\n'
                    f'**Player scenarios**\n\n{report["browser"]}\n\n'
                    f'**New follow-up tasks**\n\n{links}\n')
    url = command(['gh', 'pr', 'comment', str(number), '-R', REPO, '--body-file', str(body)])
    if not re.fullmatch(rf'https://github\.com/{REPO}/pull/{number}#issuecomment-[1-9][0-9]*', url):
        raise RuntimeError('GitHub did not confirm the PR audit receipt')
    return url


def pr_directory(state, batch):
    return state / 'prs' / f"{batch['pr']}-{batch['head']}"


def pending_swarm_prs(state):
    pending = state / 'pending.json'
    if not pending.exists():
        return set()
    return {(pr['pr'], pr['head'])
            for pr in json.loads(pending.read_text()).get('swarm_prs', [])}


def deliver_pr(batch, report, directory):
    urls = deliver(report, batch, directory) if report['findings'] else []
    receipt = publish_receipt(batch, report, urls, directory)
    print(f"PR #{batch['pr']}: {receipt}", flush=True)
    for url in urls:
        print(f'  Task: {url}', flush=True)


def run_swarm(state, lock, *, status, held=frozenset()):
    if not status and command(['gh', 'api', 'user', '--jq', '.login']) != OWNER:
        raise RuntimeError('Wrong GitHub audit author')
    candidates = swarm_candidates(state)
    if not candidates:
        print('No unaudited merged swarm PRs.')
    blocked = []
    for batch in candidates:
        number, head = batch['pr'], batch['head']
        if (number, head) in held:
            print(f'PR #{number} at {head} waits for the pending publication batch', flush=True)
            continue
        if status:
            print(f'Pending PR #{number} at {head}')
            continue
        directory = pr_directory(state, batch)
        directory.mkdir(parents=True, exist_ok=True)
        print(f'Auditing PR #{number} at {head}. Evidence: {directory}', flush=True)
        metadata = directory / 'batch.json'
        if metadata.exists():
            batch = json.loads(metadata.read_text())
        else:
            batch['started'] = now()
            write_json(metadata, batch)
        try:
            report = save_report(batch, directory, lock)
            deliver_pr(batch, report, directory)
        except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
            blocked.append(number)
            print(f'PR #{number} incomplete: {error}', flush=True)
    if blocked:
        raise RuntimeError(f'Audit incomplete for PRs: {", ".join(map(str, blocked))}')


def run_published(state, lock, *, status=False, initialize=None):
    checkpoint = state / 'checkpoint.json'
    pending = state / 'pending.json'
    if initialize:
        if checkpoint.exists():
            raise RuntimeError('Audit already initialized')
        write_json(checkpoint, {'revision': revision(initialize)})
        return
    base = revision(json.loads(checkpoint.read_text())['revision'])
    batch = json.loads(pending.read_text()) if pending.exists() else None
    if batch and batch['head'] == base:
        pending.unlink()
        batch = None
    if batch and batch['base'] != base:
        raise RuntimeError('Pending audit does not match checkpoint')
    head = revision(batch['head']) if batch else published_base()
    if head == base:
        print(f'Already audited {head}')
        return
    if status:
        count = len(batch['commits'] if batch else collect_range(base, head))
        print(f'Pending {base}..{head} ({count} commits)')
        return
    recorded = receipts()
    if not batch:
        batch = {'base': base, 'head': head, 'started': now(),
                 'commits': collect_range(base, head)}
        batch['swarm_prs'] = [pr for commit in batch['commits']
                              if (pr := swarm_pr(commit['sha']))]
        for pr in batch['swarm_prs']:
            key = (pr['pr'], pr['head'])
            directory = pr_directory(state, pr)
            if key not in recorded and (directory / 'result.json').exists():
                manual = json.loads((directory / 'batch.json').read_text())
                deliver_pr(manual, save_report(manual, directory, lock), directory)
                recorded.add(key)
        audited = {pr['head'] for pr in batch['swarm_prs'] if (pr['pr'], pr['head']) in recorded}
        batch['review_commits'] = [commit for commit in batch['commits']
                                   if commit['sha'] not in audited]
        write_json(pending, batch)
    directory = state / 'runs' / head
    directory.mkdir(parents=True, exist_ok=True)
    batch.setdefault('review_commits', batch['commits'])
    if batch['review_commits']:
        report = save_report(batch, directory, lock)
        urls = deliver(report, batch, directory) if report['findings'] else []
        if 'swarm_prs' not in batch:
            batch['swarm_prs'] = [pr for commit in batch['review_commits']
                                  if (pr := swarm_pr(commit['sha']))]
        for pr in batch['swarm_prs']:
            if (pr['pr'], pr['head']) not in recorded:
                receipt = publish_receipt({**pr, 'published': head}, report, urls, directory)
                print(f"PR #{pr['pr']}: {receipt}", flush=True)
    else:
        urls = []
    write_json(directory / 'complete.json', {'range': batch, 'issues': urls})
    write_json(checkpoint, {'revision': head})
    pending.unlink()
    print(f'Audited {base}..{head}: {len(urls)} issues')


def run(state, *, status=False, initialize=None, swarm=False):
    state.mkdir(parents=True, exist_ok=True)
    with (state / 'audit.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print('Audit already running')
            return
        if swarm:
            failure = None
            if not status and (state / 'pending.json').exists():
                try:
                    run_published(state, lock)
                except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
                    failure = error
                    print(f'Pending publication audit incomplete: {error}', flush=True)
            run_swarm(state, lock, status=status, held=pending_swarm_prs(state))
            if failure is not None:
                raise RuntimeError(f'Pending publication audit incomplete: {failure}')
        else:
            run_published(state, lock, status=status, initialize=initialize)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--status', action='store_true')
    mode.add_argument('--initialize', metavar='AUDITED_SHA')
    parser.add_argument('--swarm', action='store_true', help='audit unaudited merged swarm PRs')
    args = parser.parse_args()
    if args.swarm and args.initialize:
        parser.error('--initialize applies to the published range audit')
    run(STATE, status=args.status, initialize=args.initialize, swarm=args.swarm)


if __name__ == '__main__':
    main()

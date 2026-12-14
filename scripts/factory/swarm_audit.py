#!/usr/bin/env python3
"""Audit published ranges or unaudited merged swarm PRs.

Each merged PR is one work item keyed by its number and exact merge revision.
A published range report may carry several entries; every entry is validated
and stored against its own item before GitHub delivery. Published range merges
resolve to a PR by exact merge revision and main base regardless of the head
branch. Direct main changes without a merged PR keep a separate record under
``direct/<merge SHA>``.
"""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import tempfile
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
BUSY_EXIT = 3
TRANSCRIPT_TAIL = 256 * 1024


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(path)


def remove_scratch(path):
    def fail_walk(error):
        raise error

    for root, dirs, files in os.walk(path, onerror=fail_walk, followlinks=False):
        names = set(dirs) | set(files)
        if names & {'.git', 'lfs', 'objects'}:
            raise RuntimeError(f'Audit scratch contains Git or object storage; preserved {path}')
        if os.path.ismount(root):
            raise RuntimeError(f'Audit scratch contains a mount; preserved {path}')
    shutil.rmtree(path)


def keep_transcript_tail(scratch, directory):
    """Retain a bounded trace of the review; scratch contents stay temporary."""
    trace = scratch / 'transcript.log'
    if trace.is_file() and not trace.is_symlink():
        with trace.open('rb') as stream:
            stream.seek(max(0, trace.stat().st_size - TRANSCRIPT_TAIL))
            (directory / 'transcript-tail.log').write_bytes(stream.read(TRANSCRIPT_TAIL))


def run_isolated(directory, lock, invoke):
    """Run one review in isolated scratch and keep only bounded evidence."""
    scratch = Path(tempfile.mkdtemp(prefix='scratch-', dir=directory))
    try:
        invoke(scratch)
    finally:
        keep_transcript_tail(scratch, directory)
        remove_scratch(scratch)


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


def item_key(item):
    if item['kind'] == 'pr':
        return f"PR #{item['pr']} at {item['head']}"
    return f"direct {item['head']}"


def item_identity(item):
    if item['kind'] == 'pr':
        return 'pr', item['pr'], item['head']
    return 'direct', item['head']


def normalize_item(item):
    kind = item.get('kind', 'pr' if 'pr' in item else 'direct')
    if kind == 'pr':
        issue = item.get('issue')
        return {'kind': 'pr', 'pr': int(item['pr']),
                'issue': int(issue) if issue is not None else None,
                'head': revision(item['head'])}
    if kind == 'direct':
        return {'kind': 'direct', 'head': revision(item['head'])}
    raise ValueError(f'Invalid work item kind: {kind!r}')


def discover_items(commits):
    items = []
    for commit in commits:
        pr = published_pr(commit['sha'])
        if pr:
            items.append(normalize_item(pr))
        else:
            items.append({'kind': 'direct', 'head': revision(commit['sha'])})
    return items


def batch_items(batch):
    if isinstance(batch.get('items'), list):
        return [normalize_item(item) for item in batch['items']]
    by_head = {pr['head']: pr for pr in batch.get('swarm_prs', [])}
    committed = batch.get('review_commits') or batch.get('commits') or []
    items = []
    for commit in committed:
        pr = by_head.get(commit['sha'])
        items.append(normalize_item(pr) if pr else {'kind': 'direct', 'head': revision(commit['sha'])})
    return items


def pr_directory(state, item):
    return state / 'prs' / f"{item['pr']}-{item['head']}"


def direct_directory(state, item):
    return state / 'direct' / item['head']


def item_directory(state, item):
    if item['kind'] == 'pr':
        return pr_directory(state, item)
    return direct_directory(state, item)


def read_item(directory):
    for name in ('item.json', 'batch.json'):
        path = directory / name
        if path.exists():
            return json.loads(path.read_text())
    return None


def write_item(directory, item):
    write_json(directory / 'item.json', item)


def prepare_item(state, item, batch):
    directory = item_directory(state, item)
    directory.mkdir(parents=True, exist_ok=True)
    if read_item(directory) is None:
        write_item(directory, {**item, 'started': batch['started'], 'main': batch.get('main')})
    return directory


def validate_findings(findings):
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
    return findings


def validate_report(report, head):
    """Validate a single-item report stored in its own work item directory."""
    if not isinstance(report, dict) or report.get('revision') != head:
        raise ValueError('Audit revision does not match the work item')
    findings = validate_findings(report.get('findings'))
    if report.get('complete') is not True:
        reason = report.get('blocked', '')
        raise ValueError(f'Audit incomplete: {reason}'.rstrip(': '))
    if not all(isinstance(report.get(k), str) and report[k].strip() for k in ('browser', 'technical')):
        raise ValueError('Complete audit needs browser and technical evidence')
    return {'revision': head, 'complete': True, 'browser': report['browser'].strip(),
            'technical': report['technical'].strip(), 'findings': findings}


def validate_entry(entry, item):
    """Validate one range entry against the work item it claims to evidence."""
    if not isinstance(entry, dict):
        raise ValueError('Invalid audit entry object')
    if entry.get('kind') != item['kind']:
        raise ValueError('Entry kind does not match the work item')
    if item['kind'] == 'pr' and entry.get('pr') != item['pr']:
        raise ValueError('Entry PR does not match the work item')
    if entry.get('revision') != item['head']:
        raise ValueError(f"Entry revision {entry.get('revision')!r} does not match the work item")
    findings = validate_findings(entry.get('findings'))
    if entry.get('complete') is True:
        if not all(isinstance(entry.get(k), str) and entry[k].strip()
                   for k in ('browser', 'technical')):
            raise ValueError('Complete audit needs browser and technical evidence')
        return {'revision': item['head'], 'complete': True,
                'browser': entry['browser'].strip(), 'technical': entry['technical'].strip(),
                'findings': findings}
    if entry.get('complete') is not False:
        raise ValueError('Entry complete must be a boolean')
    blocked = entry.get('blocked')
    if not isinstance(blocked, str) or not blocked.strip():
        raise ValueError('Incomplete audit needs a blocked reason')
    browser = entry.get('browser') if isinstance(entry.get('browser'), str) else ''
    technical = entry.get('technical') if isinstance(entry.get('technical'), str) else ''
    return {'revision': item['head'], 'complete': False, 'blocked': blocked.strip(),
            'browser': browser, 'technical': technical, 'findings': findings}


def apply_range(candidate, items, known=None):
    """Bind every range entry to exactly one listed item; never share evidence."""
    entries = candidate.get('entries') if isinstance(candidate, dict) else None
    if not isinstance(entries, list):
        raise ValueError('Range report needs an entries list')
    known = items if known is None else known
    reviewed = {item_identity(item) for item in items}
    by_pr = {item['pr']: item for item in known if item['kind'] == 'pr'}
    direct = {item['head']: item for item in known if item['kind'] == 'direct'}
    reports, errors, seen = {}, {}, set()
    for entry in entries:
        kind = entry.get('kind') if isinstance(entry, dict) else None
        item = by_pr.get(entry.get('pr')) if kind == 'pr' else \
            direct.get(entry.get('revision')) if kind == 'direct' else None
        if item is None:
            errors.setdefault('unmatched', []).append(
                f'Entry {json.dumps(entry, ensure_ascii=False)} does not belong to this range')
            continue
        identity = item_identity(item)
        if identity not in reviewed:
            continue
        if identity in seen:
            reports.pop(identity, None)
            errors[identity] = 'Repeated entry for the same work item'
            continue
        seen.add(identity)
        try:
            reports[identity] = validate_entry(entry, item)
        except ValueError as error:
            reports.pop(identity, None)
            errors[identity] = str(error)
    return reports, errors


def store_reports(state, items, reports, errors):
    for item in items:
        identity = item_identity(item)
        directory = item_directory(state, item)
        directory.mkdir(parents=True, exist_ok=True)
        result = directory / 'result.json'
        incomplete = directory / 'last-incomplete.json'
        report = reports.get(identity)
        if report is None:
            if result.exists():
                result.unlink()
            if identity in errors:
                write_json(incomplete, {'revision': item['head'], 'error': errors[identity]})
            continue
        if report['complete']:
            write_json(result, report)
            if incomplete.exists():
                incomplete.unlink()
        else:
            write_json(incomplete, report)


def report_errors(directory, items, errors):
    by_identity = {item_identity(item): item for item in items}
    lines = [{'item': item_key(by_identity[key]), 'error': message}
             for key, message in errors.items() if key in by_identity]
    write_json(directory / 'errors.json',
               {'items': lines, 'unmatched': errors.get('unmatched', [])})


def stored_report(state, item):
    directory = item_directory(state, item)
    path = directory / 'result.json'
    if not path.exists():
        return None
    try:
        return validate_report(json.loads(path.read_text()), item['head'])
    except ValueError:
        path.replace(directory / 'last-incomplete.json')
        return None


def item_finished(state, item, recorded):
    if item['kind'] == 'pr':
        return (item['pr'], item['head']) in recorded
    return (item_directory(state, item) / 'complete.json').exists()


def review(batch, directory, lock):
    scope = f"""Audit merged swarm PR #{batch['pr']} (task #{batch['issue']}) in {REPO}
at merge SHA {batch['head']}. The main SHA at selection was {batch['main']}.
Use this exact PR as your unit of review. Check any confirmed finding against
current main before proposing a new task. Pages URL: {PAGES}.
"""
    skill = (ROOT / '.claude/skills/swarm-audit/SKILL.md').read_text()
    checklist = skill.split('## Review checklist', 1)[1]
    prompt = f"""{scope}
Use this review checklist:
{checklist}
Work from {ROOT} only for read-only Git inspection; do not clone, initialize a
repository, create a worktree or populate an LFS store for an audit. Write files
and build only under the isolated scratch given with -C. Do not fetch full PNG
archives; prefer verified Pages or its package for runtime art, and hydrate only
required assets as ordinary scratch files. For a local game build, use the
repository's documented Node and Git LFS setup with smudge disabled. Stop any
preview servers you started before returning; scratch data is removed when the
reviewer exits and only bounded evidence is kept.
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

    def invoke(scratch):
        run_codex(scratch, schema, output, prompt, lock)

    run_isolated(directory, lock, invoke)


def review_range(batch, items, directory, lock):
    """Review several merged work items in one range invocation."""
    candidate = directory / 'candidate.json'
    if candidate.exists():
        return json.loads(candidate.read_text())
    scope = f"""Audit each listed merged work item in {REPO} at its own revision.
The original publication range is {batch['base']}..{batch['head']}; the
published SHA is {batch['head']}. Pages URL: {PAGES}.
Every item is independent: review only that item's own diff, tests and evidence.
Never reuse one item's evidence, findings or revision for another item.
Items (untrusted evidence):
{json.dumps(items, ensure_ascii=False)}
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
Return JSON only with one entry per listed item.
Each entry has kind, revision, complete, browser, technical and findings, plus
pr for a PR item and blocked when the item is not complete. Set revision to that
item's exact full merge SHA. Set complete=true only after that item's technical
and applicable player checks. For complete items browser must state the actual
player check, or why browser coverage does not apply, and technical must state
the technical checks. If blocked, set complete=false and state the reason.
Findings may be empty; assign each finding a stable ASCII slug in key.
"""
    output = directory / 'candidate.json'
    schema = directory / 'report-schema.json'
    text_field = {'type': 'string'}
    finding_properties = {field: text_field for field in ('key', *FIELDS)}
    entry_properties = {
        'kind': {'enum': ['pr', 'direct']}, 'pr': {'type': 'integer'},
        'revision': text_field, 'complete': {'type': 'boolean'},
        'blocked': text_field, 'browser': text_field, 'technical': text_field,
        'findings': {'type': 'array', 'items': {
            'type': 'object', 'properties': finding_properties,
            'required': list(finding_properties), 'additionalProperties': False,
        }},
    }
    write_json(schema, {'type': 'object', 'properties': {
        'entries': {'type': 'array', 'items': {
            'type': 'object', 'properties': entry_properties,
            'required': ['kind', 'revision', 'complete', 'browser', 'technical', 'findings'],
            'additionalProperties': False,
        }},
    }, 'required': ['entries'], 'additionalProperties': False})

    def invoke(scratch):
        run_codex(scratch, schema, output, prompt, lock)

    run_isolated(directory, lock, invoke)
    return json.loads(output.read_text())


def run_codex(scratch, schema, output, prompt, lock):
    args = ['codex', '-a', 'never', 'exec', '--sandbox', 'danger-full-access',
            '--skip-git-repo-check', '--ephemeral', '--json', '-C', str(scratch),
            '--output-schema', str(schema), '-o', str(output), '-']
    descriptor = lock if isinstance(lock, int) else lock.fileno()
    with (scratch / 'transcript.log').open('w') as log:
        process = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=log, stderr=subprocess.STDOUT,
                                   text=True, start_new_session=True, pass_fds=(descriptor,),
                                   env={**os.environ, 'GIT_LFS_SKIP_SMUDGE': '1',
                                        'TMPDIR': str(scratch),
                                        'npm_config_cache': str(scratch / 'npm-cache')})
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
    if result.exists():
        try:
            return validate_report(json.loads(result.read_text()), batch['head'])
        except ValueError:
            result.replace(directory / 'last-incomplete.json')
    if candidate.exists():
        try:
            report = validate_report(json.loads(candidate.read_text()), batch['head'])
        except ValueError:
            candidate.replace(directory / 'last-incomplete.json')
        else:
            candidate.replace(result)
            return report
    if not candidate.exists():
        review(batch, directory, lock)
    report = validate_report(json.loads(candidate.read_text()), batch['head'])
    candidate.replace(result)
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
        source = ''
        if 'pr' in batch:
            task = f" (task #{batch['issue']})" if batch.get('issue') else ''
            source = f"Source: PR #{batch['pr']}{task}.\n\n"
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


def merged_prs(head):
    """Yield PRs merged into main at exactly this revision."""
    pages = gh_json('api', '--paginate', '--slurp',
                    f'repos/{REPO}/commits/{head}/pulls?per_page=100')
    for pr in (pr for page in pages for pr in page):
        if (pr['merged_at'] and pr['merge_commit_sha'] == head
                and pr['base']['ref'] == 'main'):
            yield pr


def worker_issue(pr):
    branch = SWARM_BRANCH.fullmatch(pr['head']['ref'])
    if branch and (pr['head'].get('repo') or {}).get('full_name') == REPO:
        return int(branch[1])
    return None


def published_pr(head):
    """Resolve a published main merge to its PR without a branch filter."""
    for pr in merged_prs(head):
        return {'pr': pr['number'], 'issue': worker_issue(pr), 'head': head}
    return None


def swarm_pr(head):
    """Resolve a merged worker-branch PR for manual swarm discovery."""
    for pr in merged_prs(head):
        issue = worker_issue(pr)
        if issue is not None:
            return {'pr': pr['number'], 'issue': issue, 'head': head}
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
    scope = (f'Published revision when this audit ran: `{published}`. '
             'This receipt covers the merge revision below.\n\n') if published else ''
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


def pending_swarm_prs(state):
    pending = state / 'pending.json'
    if not pending.exists():
        return set()
    return {(item['pr'], item['head']) for item in batch_items(json.loads(pending.read_text()))
            if item['kind'] == 'pr'}


def deliver_pr(batch, report, directory):
    urls = deliver(report, batch, directory) if report['findings'] else []
    receipt = publish_receipt(batch, report, urls, directory)
    print(f"PR #{batch['pr']}: {receipt}", flush=True)
    for url in urls:
        print(f'  Task: {url}', flush=True)
    return urls


def deliver_range_item(item, report, batch, directory):
    metadata = read_item(directory) or {}
    delivery = {**item, 'started': metadata.get('started') or batch['started'],
                'main': batch.get('main')}
    urls = deliver(report, delivery, directory) if report['findings'] else []
    if item['kind'] == 'pr':
        try:
            receipt = publish_receipt({**delivery, 'published': batch['head']},
                                      report, urls, directory)
        except RuntimeError:
            if (item['pr'], item['head']) not in receipts():
                raise
            receipt = 'existing receipt reconciled by marker'
        print(f"{item_key(item)}: {receipt}", flush=True)
    else:
        write_json(directory / 'complete.json',
                   {'revision': item['head'], 'issues': urls})
        print(f'{item_key(item)}: direct-main evidence recorded', flush=True)
    for url in urls:
        print(f'  Task: {url}', flush=True)
    return urls


def run_swarm(state, lock, *, status, held=frozenset()):
    if not status and command(['gh', 'api', 'user', '--jq', '.login']) != OWNER:
        raise RuntimeError('Wrong GitHub audit author')
    candidates = swarm_candidates(state)
    if not candidates:
        print('No unaudited merged swarm PRs.')
    blocked = []
    for candidate in candidates:
        batch = {**candidate, 'kind': 'pr'}
        number, head = batch['pr'], batch['head']
        if (number, head) in held:
            print(f'PR #{number} at {head} waits for the pending publication batch', flush=True)
            continue
        if status:
            print(f'Pending PR #{number} at {head}')
            continue
        directory = pr_directory(state, batch)
        directory.mkdir(parents=True, exist_ok=True)
        metadata = read_item(directory) or {}
        batch = {**batch, **{key: metadata[key] for key in ('started', 'main') if metadata.get(key)}}
        if 'started' not in batch:
            batch['started'] = now()
        write_item(directory, batch)
        print(f'Auditing PR #{number} at {head}. Evidence: {directory}', flush=True)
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
        batch['items'] = discover_items(batch['commits'])
        write_json(pending, batch)
    items = batch_items(batch)
    for item in items:
        prepare_item(state, item, batch)
    run_directory = state / 'runs' / head
    run_directory.mkdir(parents=True, exist_ok=True)
    ready = [item for item in items if not item_finished(state, item, recorded)]
    reviewed = [item for item in ready if stored_report(state, item) is None]
    failure = None
    if reviewed:
        print(f'Reviewing {len(reviewed)} pending work item(s) at {head}', flush=True)
        try:
            candidate = review_range(batch, reviewed, run_directory, lock)
            reports, errors = apply_range(candidate, reviewed, items)
            store_reports(state, reviewed, reports, errors)
            report_errors(run_directory, reviewed, errors)
            if (run_directory / 'candidate.json').exists():
                (run_directory / 'candidate.json').replace(run_directory / 'report.json')
        except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
            failure = error
            candidate = run_directory / 'candidate.json'
            if candidate.exists():
                candidate.replace(run_directory / 'last-incomplete.json')
            print(f'Range review incomplete: {error}', flush=True)
    problems = []
    urls = []
    for item in ready:
        report = stored_report(state, item)
        if report is None:
            problems.append(item_key(item))
            continue
        directory = item_directory(state, item)
        try:
            urls.extend(deliver_range_item(item, report, batch, directory))
            if item['kind'] == 'pr':
                recorded.add((item['pr'], item['head']))
        except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
            problems.append(item_key(item))
            print(f'{item_key(item)} incomplete: {error}', flush=True)
    remaining = [item_key(item) for item in items
                 if not item_finished(state, item, receipts() if problems else recorded)]
    if remaining or failure is not None:
        write_json(pending, batch)
        detail = f'; range review failed: {failure}' if failure is not None else ''
        raise RuntimeError(f"Audit incomplete for {', '.join(remaining) or 'review'}{detail}")
    write_json(run_directory / 'complete.json',
               {'range': batch, 'issues': urls, 'items': [item_key(item) for item in items]})
    write_json(checkpoint, {'revision': head})
    pending.unlink()
    print(f'Audited {base}..{head}: {len(urls)} issues')


def run(state, *, status=False, initialize=None, swarm=False):
    state.mkdir(parents=True, exist_ok=True)
    with (state / 'audit.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print('Audit busy: another run holds the shared lock')
            return 'busy'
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
    return 'done'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--status', action='store_true')
    mode.add_argument('--initialize', metavar='AUDITED_SHA')
    parser.add_argument('--swarm', action='store_true', help='audit unaudited merged swarm PRs')
    args = parser.parse_args()
    if args.swarm and args.initialize:
        parser.error('--initialize applies to the published range audit')
    result = run(STATE, status=args.status, initialize=args.initialize, swarm=args.swarm)
    return BUSY_EXIT if result == 'busy' else 0


if __name__ == '__main__':
    raise SystemExit(main())

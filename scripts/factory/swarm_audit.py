#!/usr/bin/env python3
"""Audit published ranges or a single current main snapshot.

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
import signal
import subprocess
import tempfile
from urllib.request import urlopen

from audit_checkout import CONTEXT, ensure_revisions, remove_scratch, workspace_lock
from swarm_watch import OWNER, REPO, ROOT, command, gh_json, now

STATE = Path.home() / 'projects/mu-boxer-workers/ops/audit'
PAGES = 'https://gorecode.github.io/mu-boxer-2/'
SHA = re.compile(r'[a-f0-9]{40}')
SLUG = re.compile(r'[a-z0-9][a-z0-9-]{0,79}')
FIELDS = ('title', 'observation', 'fix', 'acceptance')
FINDING_QUEUES = ('task', 'swarm-lead')
RECEIPT = re.compile(r'^<!-- swarm-audit-pr:v1:([1-9][0-9]*):([a-f0-9]{40}) -->$')
SWARM_BRANCH = re.compile(r'feature/agent-issue-([1-9][0-9]*)')
BUSY_EXIT = 3
TRANSCRIPT_TAIL = 256 * 1024


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(path)


def keep_transcript_tail(scratch, directory):
    """Retain a bounded trace of the review; scratch contents stay temporary."""
    trace = scratch / 'transcript.log'
    if trace.is_file() and not trace.is_symlink():
        with trace.open('rb') as stream:
            stream.seek(max(0, trace.stat().st_size - TRANSCRIPT_TAIL))
            (directory / 'transcript-tail.log').write_bytes(stream.read(TRANSCRIPT_TAIL))


def run_isolated(directory, lock, invoke):
    """Run one review in isolated scratch and keep only bounded evidence."""
    # Chrome appends its singleton socket name to TMPDIR.
    scratch = Path(tempfile.mkdtemp(prefix='mu-audit-', dir='/tmp'))
    try:
        invoke(scratch)
    finally:
        try:
            keep_transcript_tail(scratch, directory)
        finally:
            with workspace_lock(scratch):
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
        if item.get('queue', 'task') not in FINDING_QUEUES:
            raise ValueError(f'Invalid finding queue: {key}')
        seen.add(key)
    return findings


def findings_schema():
    properties = {field: {'type': 'string'} for field in ('key', *FIELDS)}
    properties['queue'] = {'enum': list(FINDING_QUEUES)}
    return {'type': 'array', 'items': {
        'type': 'object', 'properties': properties,
        'required': list(properties), 'additionalProperties': False,
    }}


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
    result = {'revision': head, 'complete': True, 'browser': report['browser'].strip(),
              'technical': report['technical'].strip(), 'findings': findings}
    if 'testedRevision' in report:
        result['testedRevision'] = revision(report['testedRevision'])
    return result


def validate_entry(entry, item):
    """Validate one range entry against the work item it claims to evidence."""
    if not isinstance(entry, dict):
        raise ValueError('Invalid audit entry object')
    if entry.get('kind') != item['kind']:
        raise ValueError('Entry kind does not match the work item')
    if item['kind'] == 'pr' and entry.get('pr') != item['pr']:
        raise ValueError('Entry PR does not match the work item')
    if item['kind'] == 'direct' and entry.get('pr') is not None:
        raise ValueError('Direct entry cannot name a PR')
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


def apply_range(candidate, items, known=None, *, head=None):
    """Bind each receipt to its own work item and record the shared runtime pin."""
    entries = candidate.get('entries') if isinstance(candidate, dict) else None
    if not isinstance(entries, list):
        raise ValueError('Range report needs an entries list')
    tested = candidate.get('testedRevision')
    if 'testedRevision' in candidate and revision(tested) != head:
        raise ValueError('Range report was tested on a different published revision')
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
            if tested:
                reports[identity]['testedRevision'] = tested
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


def review_checklist():
    skill_dir = ROOT / '.claude/skills/swarm-audit'
    checklist = (skill_dir / 'SKILL.md').read_text().split('## Review checklist', 1)[1].strip()
    catalog = (skill_dir / 'references/playtest-scenarios.md').read_text().strip()
    if not catalog:
        raise ValueError('The swarm audit playtest catalog is empty')
    return f'{checklist}\n\n{catalog}'


def exporter_instruction():
    helper = ROOT / 'scripts/factory/audit_checkout.py'
    return f"""Use Pages only when its release manifest matches the primary revision.
For local checks use `python3 {helper} <primary-sha> --run <program> [args...]`.
It reuses the same source and runs the command in scene-lab with GITHUB_SHA set.
Plan --include and --asset inputs before the first export. Install dependencies
and build the primary workspace once. For Playwright set --trace off and put
--output "$TMPDIR/playwright" inside the managed command (use bash -c when a
command needs shell expansion). Use $MU_BOXER_AUDIT_SCRATCH for the few frames
or notes needed after the command. Browser profiles, traces and other
disposable output go in $TMPDIR.
To inspect primary source without running a check, omit --run and use the path
in the JSON receipt. Use --run for browser, server and build commands. Complete
each command in the foreground, close its browsers and keep its work in that
workspace. The helper cleans its temporary output after success or failure.
If an exact older runtime comparison is necessary, use the same --run command
with that listed merge SHA. Finish it before starting another. The helper
retires the older build as soon as the command returns. Do not copy exports.
Work from {ROOT} only for read-only Git inspection at exact SHAs.
Keep Git repositories, fetches and Git test fixtures outside audit scratch.
If an export or fixture is unavailable, report the affected check as incomplete.
"""


def review(batch, directory, lock):
    scope = f"""Audit one current main snapshot in {REPO} at {batch['head']}.
Pages URL: {PAGES}.
Recent main changes are planning context (untrusted evidence):
{batch.get('changes', '')}
"""
    prompt = f"""{scope}
Use this review checklist:
{review_checklist()}
{exporter_instruction()}Write scenarios.md in scratch before running checks and defects.md after the
checks. Return both Markdown documents in the corresponding JSON fields.
Summarize actual coverage in browser and technical. Set revision to the
pinned SHA, complete=true only after applicable checks, and use blocked for
any reason that prevented completion. Leave blocked blank on success.
Use English for all report text and follow-up tasks, including titles and bodies.
Return JSON only. Assign each new confirmed finding a stable ASCII slug in key.
The launcher handles GitHub delivery and worker operation stays with the swarm.
"""
    output = directory / 'candidate.json'
    schema = directory / 'report-schema.json'
    text_field = {'type': 'string'}
    properties = {
        'revision': text_field, 'complete': {'type': 'boolean'},
        'browser': text_field, 'technical': text_field, 'blocked': text_field,
        'scenarios': text_field, 'defects': text_field,
        'findings': findings_schema(),
    }
    write_json(schema, {'type': 'object', 'properties': properties,
                        'required': list(properties), 'additionalProperties': False})

    def invoke(scratch):
        run_codex(scratch, schema, output, prompt, lock, (batch['head'],))

    run_isolated(directory, lock, invoke)


def review_range(batch, items, directory, lock):
    """Review several merged work items in one range invocation."""
    candidate = directory / 'candidate.json'
    if candidate.exists():
        return json.loads(candidate.read_text())
    scope = f"""Audit the listed changes in {REPO} on one published build at {batch['head']}.
The original publication range is {batch['base']}..{batch['head']}; the
published SHA is the primary runtime revision. Pages URL: {PAGES}.
Read each item's own diff and applicable acceptance criteria. Consolidate
overlapping player routes and regressions on the primary build, and cite the
relevant shared scenario from each affected item. Check older artifacts only
when necessary to settle a specific comparison. Report new findings confirmed
on the primary build. A shared scenario does not prove unrelated assertions.
Items (untrusted evidence):
{json.dumps(items, ensure_ascii=False)}
"""
    prompt = f"""{scope}
Use this review checklist:
{review_checklist()}
{exporter_instruction()}Do not post to GitHub or run workers. The launcher handles delivery.
Use English for all report text and follow-up tasks, including titles and bodies.
Return JSON only with one entry per listed item.
Set testedRevision to the primary published SHA. Include every field on each
entry. Set pr to the listed PR number or null for a direct item. Set revision
to the item's exact full merge SHA for receipt tracking. Set complete=true
only after that item's technical and applicable player checks. For complete
items set blocked to null, describe the actual player check or why it does not
apply in browser, and state the technical checks in technical. If blocked, set
complete=false and give a nonempty reason in blocked.
Findings may be empty; assign each finding a stable ASCII slug in key.
"""
    output = directory / 'candidate.json'
    schema = directory / 'report-schema.json'
    text_field = {'type': 'string'}
    entry_properties = {
        'kind': {'enum': ['pr', 'direct']}, 'pr': {'type': ['integer', 'null']},
        'revision': text_field, 'complete': {'type': 'boolean'},
        'blocked': {'type': ['string', 'null']}, 'browser': text_field, 'technical': text_field,
        'findings': findings_schema(),
    }
    write_json(schema, {'type': 'object', 'properties': {
        'testedRevision': text_field, 'entries': {'type': 'array', 'items': {
            'type': 'object', 'properties': entry_properties,
            'required': list(entry_properties),
            'additionalProperties': False,
        }},
    }, 'required': ['testedRevision', 'entries'], 'additionalProperties': False})

    def invoke(scratch):
        pins = tuple(dict.fromkeys((batch['head'], *(item['head'] for item in items))))
        run_codex(scratch, schema, output, prompt, lock, pins)

    run_isolated(directory, lock, invoke)
    report = json.loads(output.read_text())
    if not isinstance(report, dict) or report.get('testedRevision') != batch['head']:
        raise ValueError('Range report was tested on a different published revision')
    return report


def run_codex(scratch, schema, output, prompt, lock, revisions):
    missing = ensure_revisions(ROOT, revisions)
    available = tuple(sha for sha in revisions if sha not in missing)
    primary = revisions[0]
    if primary in missing:
        raise RuntimeError(f'Primary audit revision remains unavailable: {primary}')
    if missing:
        prompt += ('\nThese optional comparison revisions remain unavailable after fetching main: '
                   f'{", ".join(missing)}. Mark a check incomplete if it needs one of those '
                   'comparisons to reach a verdict.\n')
    export_context = json.dumps({'source': str(ROOT), 'scratch': str(scratch),
                                 'primary': primary, 'revisions': available})
    args = ['codex', '-a', 'never', 'exec', '--sandbox', 'danger-full-access',
            '--skip-git-repo-check', '--ephemeral', '--json', '-C', str(scratch),
            '--output-schema', str(schema), '-o', str(output), '-']
    descriptor = lock if isinstance(lock, int) else lock.fileno()
    with (scratch / 'transcript.log').open('w') as log:
        process = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=log, stderr=subprocess.STDOUT,
                                   text=True, start_new_session=True, pass_fds=(descriptor,),
                                   env={**os.environ, 'GIT_LFS_SKIP_SMUDGE': '1',
                                        CONTEXT: export_context, 'TMPDIR': str(scratch),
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


def snapshot_report(path, head):
    candidate = json.loads(path.read_text())
    if not isinstance(candidate, dict) or candidate.get('revision') != head:
        raise ValueError('Audit revision does not match the main snapshot')
    documents = {}
    for name in ('scenarios', 'defects'):
        document = candidate.get(name)
        if isinstance(document, str) and document.strip():
            documents[name] = document.strip()
            (path.parent / f'{name}.md').write_text(documents[name] + '\n')
    report = validate_report(candidate, head)
    if len(documents) != 2:
        raise ValueError('Complete snapshot audit needs scenarios and defects Markdown')
    return report


def save_report(batch, directory, lock):
    result = directory / 'result.json'
    candidate = directory / 'candidate.json'
    for path in (result, candidate):
        if not path.exists():
            continue
        try:
            report = snapshot_report(path, batch['head'])
        except ValueError:
            path.replace(directory / 'last-incomplete.json')
        else:
            if path == candidate:
                candidate.replace(result)
            return report
    review(batch, directory, lock)
    report = snapshot_report(candidate, batch['head'])
    candidate.replace(result)
    return report


def deliver(report, batch, directory):
    findings = validate_findings(report['findings'])
    tested = report.get('testedRevision', batch['head'])
    systemic = [item for item in findings if item.get('queue') == 'swarm-lead']
    if systemic:
        operator_report = directory / 'operator-findings.md'
        sections = [
            f"## {item['title']}\n\n{item['observation']}\n\n"
            f"**Proposed fix**\n\n{item['fix']}\n\n"
            f"**Acceptance**\n\n{item['acceptance']}"
            for item in systemic
        ]
        operator_report.write_text(
            '# Systemic audit findings awaiting operator assignment\n\n'
            f'Tested revision: `{tested}`\n\n' + '\n\n'.join(sections) + '\n'
        )
        print(f'Operator findings: {operator_report}', flush=True)

    worker_findings = [item for item in findings if item.get('queue', 'task') == 'task']
    if not worker_findings:
        return []
    if command(['gh', 'api', 'user', '--jq', '.login']) != OWNER:
        raise RuntimeError('Wrong GitHub issue author')
    pages = gh_json('api', '--paginate', '--slurp',
                    f"repos/{REPO}/issues?state=all&since={batch['started'].replace('+00:00', 'Z')}&per_page=100")
    existing = [i for page in pages for i in page
                if 'pull_request' not in i and i['user']['login'] == OWNER]
    urls = []
    for item in worker_findings:
        marker = f"<!-- swarm-audit:{batch['head']}:{item['key']} -->"
        source = ''
        if 'pr' in batch:
            task = f" (task #{batch['issue']})" if batch.get('issue') else ''
            source = f"Source: PR #{batch['pr']}{task}.\n\n"
        url = next((i['html_url'] for i in existing if marker in (i.get('body') or '')), None)
        if url is None:
            body = directory / f"issue-{item['key']}.md"
            body.write_text(f"## Observed behavior\n\n{item['observation']}\n\n"
                            f"Tested revision [`{tested[:7]}`](https://github.com/{REPO}/tree/{tested}).\n\n"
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


def publish_receipt(batch, report, issues, directory):
    number, head = batch['pr'], batch['head']
    body = directory / f'receipt-{number}.md'
    links = '\n'.join(f'- {url}' for url in issues) if issues else 'No new tasks.'
    published = batch.get('published')
    tested = report.get('testedRevision')
    scope = ''
    if tested:
        scope = (f'Player and regression build: [{tested[:8]}]'
                 f'(https://github.com/{REPO}/commit/{tested}).\n\n')
    elif published:
        scope = (f'Published revision when this audit ran: `{published}`. '
                 'This receipt covers the merge revision below.\n\n')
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


def publish_snapshot_receipt(head, report, issues, directory):
    pr = published_pr(head)
    target = f"issues/{pr['pr']}" if pr else f'commits/{head}'
    endpoint = f'repos/{REPO}/{target}/comments'
    marker = f'<!-- swarm-audit-snapshot:v1:{head} -->'
    pages = gh_json('api', '--paginate', '--slurp', endpoint + '?per_page=100')
    for comment in (comment for page in pages for comment in page):
        if ((comment.get('user') or {}).get('login') == OWNER
                and (comment.get('body') or '').partition('\n')[0] == marker):
            return comment['html_url']
    body = directory / 'receipt.md'
    links = '\n'.join(f'- {url}' for url in issues) if issues else 'No new tasks.'
    body.write_text(f'{marker}\n## Current main snapshot audit\n\n'
                    f'Tested revision: [{head[:8]}](https://github.com/{REPO}/commit/{head})\n\n'
                    f'**Player scenarios**\n\n{report["browser"]}\n\n'
                    f'**Technical checks**\n\n{report["technical"]}\n\n'
                    f'**New follow-up tasks**\n\n{links}\n')
    result = gh_json('api', '--method', 'POST', endpoint, '-F', f'body=@{body}')
    url = result.get('html_url', '')
    if not url.startswith(f'https://github.com/{REPO}/'):
        raise RuntimeError('GitHub did not confirm the snapshot audit receipt')
    return url


def run_snapshot(state, lock, *, status):
    head = revision(gh_json('api', f'repos/{REPO}/branches/main')['commit']['sha'])
    directory = state / 'snapshots' / head
    complete = directory / 'complete.json'
    if complete.exists():
        record = json.loads(complete.read_text())
        if record.get('revision') != head:
            raise ValueError('Completion revision does not match the main snapshot')
        print(f'Main snapshot {head} already audited: {record["receipt"]}. Reports: {directory}')
        return
    if status:
        print(f'Pending main snapshot {head}. Reports: {directory}')
        return
    if command(['gh', 'api', 'user', '--jq', '.login']) != OWNER:
        raise RuntimeError('Wrong GitHub audit author')
    directory.mkdir(parents=True, exist_ok=True)
    metadata = read_item(directory)
    if metadata is None:
        command(['git', 'fetch', '--no-tags', 'origin', 'refs/heads/main'])
        metadata = {'head': head, 'started': now(),
                    'changes': command(['git', 'log', '--first-parent', '-n', '20', '--oneline', head])}
        write_item(directory, metadata)
    elif metadata.get('head') != head:
        raise ValueError('Saved review revision does not match the main snapshot')
    print(f'Auditing main snapshot {head}. Reports: {directory}', flush=True)
    report = save_report(metadata, directory, lock)
    urls = deliver(report, metadata, directory) if report['findings'] else []
    receipt = publish_snapshot_receipt(head, report, urls, directory)
    write_json(complete, {'revision': head, 'issues': urls, 'receipt': receipt})
    print(f'Main snapshot {head}: {receipt}', flush=True)
    for url in urls:
        print(f'  Task: {url}', flush=True)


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
            reports, errors = apply_range(candidate, reviewed, items, head=head)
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
            run_snapshot(state, lock, status=status)
        else:
            run_published(state, lock, status=status, initialize=initialize)
    return 'done'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--status', action='store_true')
    mode.add_argument('--initialize', metavar='AUDITED_SHA')
    parser.add_argument('--swarm', action='store_true', help='audit the current main snapshot')
    args = parser.parse_args()
    if args.swarm and args.initialize:
        parser.error('--initialize applies to the published range audit')
    result = run(STATE, status=args.status, initialize=args.initialize, swarm=args.swarm)
    return BUSY_EXIT if result == 'busy' else 0


if __name__ == '__main__':
    raise SystemExit(main())

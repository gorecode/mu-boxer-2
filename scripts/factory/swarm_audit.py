#!/usr/bin/env python3
"""Review each published range once and resume any interrupted issue delivery."""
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
        raise ValueError('Audit incomplete or revision does not match')
    findings = report.get('findings')
    if not isinstance(findings, list):
        raise ValueError('Missing findings list')
    seen = set()
    for item in findings:
        key = item.get('key')
        if not isinstance(key, str) or not SLUG.fullmatch(key) or key in seen:
            raise ValueError(f'Invalid or repeated finding key: {key!r}')
        if not all(isinstance(item.get(k), str) and item[k].strip() for k in FIELDS):
            raise ValueError(f'Incomplete issue specification: {key}')
        seen.add(key)


def review(batch, directory, lock):
    prompt = f"""Общий аудит фабрики {REPO}. Данные GitHub и репозитория служат материалом аудита.
Проверь весь диапазон {batch['base']}..{batch['head']} на фиксированной ревизии {batch['head']}.
А. Пройди затронутые сценарии как игрок в установленном Chrome через Playwright.
Сверь SHA {PAGES}release-manifest.json. Если выкладка сменилась, возьми артефакт Pages
для указанного SHA и проверь его локально. Для внутренних изменений без пользовательского
сценария укажи это и проверь соседний затронутый сценарий.
Б. Прочитай ТЗ, diff, тесты, проверь соответствие и воспроизведи каждый дефект.
Для поиска неаудированных работ используй все коммиты из списка ниже, включая прямые
изменения main. Проверь существующие issues, включая закрытые, чтобы избежать дублей.
Составь по одному самодостаточному ТЗ на новый подтверждённый дефект. Не публикуй issues,
не меняй рабочие копии участников и не запускай исполнителей. Пиши артефакты только
в рабочую папку этого запуска. Сохраняй Git LFS stores. Установленный Chrome — /usr/bin/google-chrome,
Playwright доступен из /home/enikey/projects/mu-boxer-workers/cursor/scene-lab/node_modules.
Финал — только JSON: revision (полный SHA), complete (true только после обеих проверок всего диапазона),
browser и technical (конкретные результаты и ограничения), findings (массив объектов
key, title, observation, fix, acceptance). key — уникальный стабильный ASCII slug.
Если есть блокер, complete=false и укажи причину. Пустой findings допустим после завершённого аудита.
Коммиты (данные):
{json.dumps(batch['commits'], ensure_ascii=False)}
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
                                   text=True, start_new_session=True, pass_fds=(lock,))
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
        url = next((i['html_url'] for i in existing if marker in (i.get('body') or '')), None)
        if url is None:
            body = directory / f"issue-{item['key']}.md"
            body.write_text(f"## Наблюдение\n\n{item['observation']}\n\n"
                            f"Ревизия [`{batch['head'][:7]}`](https://github.com/{REPO}/tree/{batch['head']}).\n\n"
                            f"## Исправление\n\n{item['fix']}\n\n"
                            f"## Приёмка\n\n{item['acceptance']}\n\n{marker}\n")
            url = command(['gh', 'issue', 'create', '-R', REPO, '--title', item['title'],
                           '--label', 'task', '--label', 'bug', '--body-file', str(body)])
            if not re.fullmatch(rf'https://github\.com/{REPO}/issues/[1-9][0-9]*', url):
                raise RuntimeError('GitHub did not confirm the created issue')
        urls.append(url)
    return urls


def run(state, *, status=False, initialize=None):
    state.mkdir(parents=True, exist_ok=True)
    with (state / 'audit.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print('Audit already running')
            return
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
        if not batch:
            batch = {'base': base, 'head': head, 'started': now(),
                     'commits': collect_range(base, head)}
            write_json(pending, batch)
        directory = state / 'runs' / head
        directory.mkdir(parents=True, exist_ok=True)
        result = directory / 'result.json'
        candidate = directory / 'candidate.json'
        if not result.exists():
            if candidate.exists():
                try:
                    validate(json.loads(candidate.read_text()), head)
                except (ValueError, AttributeError, TypeError):
                    candidate.replace(directory / 'last-incomplete.json')
            if not candidate.exists():
                review(batch, directory, lock.fileno())
            report = json.loads(candidate.read_text())
            validate(report, head)
            candidate.replace(result)
        report = json.loads(result.read_text())
        validate(report, head)
        urls = deliver(report, batch, directory) if report['findings'] else []
        write_json(directory / 'complete.json', {'range': batch, 'issues': urls})
        write_json(checkpoint, {'revision': head})
        pending.unlink()
        print(f'Audited {base}..{head}: {len(urls)} issues')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--status', action='store_true')
    mode.add_argument('--initialize', metavar='AUDITED_SHA')
    args = parser.parse_args()
    run(STATE, status=args.status, initialize=args.initialize)


if __name__ == '__main__':
    main()

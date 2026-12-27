import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CI_SHARDS, CI_WORKERS } from '../scripts/ci/browser-shards.ts';

type Step = {
  index: number;
  props: Map<string, string>;
  raw: string;
};

const workflow = readFileSync(new URL('../../.github/workflows/pages.yml', import.meta.url), 'utf8');
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  scripts?: Record<string, string>;
};

function jobBlock(name: string): string {
  const lines = workflow.split('\n');
  const start = lines.findIndex(line => line === `  ${name}:`);
  assert.ok(start >= 0, `job "${name}" is missing`);
  const end = lines.findIndex((line, index) => index > start && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(line));
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

function jobProps(block: string): Map<string, string> {
  const props = new Map<string, string>();
  const stepsIndex = block.indexOf('\n    steps:');
  for (const line of (stepsIndex === -1 ? block : block.slice(0, stepsIndex)).split('\n')) {
    const match = /^ {4}([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (match?.[1]) props.set(match[1], (match[2] ?? '').trim());
  }
  return props;
}

function jobSteps(block: string): Step[] {
  const lines = block.split('\n');
  const start = lines.findIndex(line => line === '    steps:');
  assert.ok(start >= 0, 'steps list is missing');
  const steps: Array<{ lines: string[]; props: Map<string, string> }> = [];
  let current: { lines: string[]; props: Map<string, string> } | undefined;
  for (const line of lines.slice(start + 1)) {
    const item = /^ {6}- (.*)$/.exec(line);
    if (item) {
      if (current) steps.push(current);
      current = { lines: [line], props: new Map() };
      const property = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(item[1] ?? '');
      if (property?.[1]) current.props.set(property[1], (property[2] ?? '').trim());
      continue;
    }
    if (!current) continue;
    current.lines.push(line);
    const property = /^ {8}([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (property?.[1]) current.props.set(property[1], (property[2] ?? '').trim());
  }
  if (current) steps.push(current);
  return steps.map((step, index) => ({ index, props: step.props, raw: step.lines.join('\n') }));
}

function stepByRun(steps: Step[], command: string): Step[] {
  return steps.filter(step => (step.props.get('run') ?? '').trim() === command);
}

function singleStepByRun(steps: Step[], command: string): Step {
  const matches = stepByRun(steps, command);
  assert.equal(matches.length, 1, `expected exactly one step running "${command}"`);
  const step = matches[0];
  assert.ok(step, `expected exactly one step running "${command}"`);
  return step;
}

function singleStepByName(steps: Step[], name: string): Step {
  const matches = steps.filter(step => step.props.get('name') === name);
  assert.equal(matches.length, 1, `expected exactly one "${name}" step`);
  const step = matches[0];
  assert.ok(step, `expected exactly one "${name}" step`);
  return step;
}

type JobResult = 'success' | 'failure' | 'cancelled' | 'skipped';

type ConditionContext = {
  eventName: string;
  ref: string;
  sha: string;
  matrixShard?: number;
  draft?: boolean;
  runAttempt?: string;
  releaseReuse?: string;
  results: Record<string, JobResult>;
  outputs: Record<string, string | undefined>;
  cancelled: boolean;
};

type Token = { kind: 'ident' | 'string' | 'number' | 'op' | 'lparen' | 'rparen'; value: string };

function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < expression.length) {
    const char = expression[index];
    if (char === undefined) break;
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === '(') {
      tokens.push({ kind: 'lparen', value: char });
      index += 1;
      continue;
    }
    if (char === ')') {
      tokens.push({ kind: 'rparen', value: char });
      index += 1;
      continue;
    }
    const two = expression.slice(index, index + 2);
    if (two === '&&' || two === '||' || two === '==' || two === '!=') {
      tokens.push({ kind: 'op', value: two });
      index += 2;
      continue;
    }
    if (char === '!') {
      tokens.push({ kind: 'op', value: char });
      index += 1;
      continue;
    }
    if (char === "'" || char === '"') {
      const end = expression.indexOf(char, index + 1);
      assert.ok(end > index, `unterminated string in condition: ${expression}`);
      tokens.push({ kind: 'string', value: expression.slice(index + 1, end) });
      index = end + 1;
      continue;
    }
    if (/[0-9]/.test(char)) {
      const match = /^[0-9]+/.exec(expression.slice(index));
      assert.ok(match, `bad number in condition: ${expression}`);
      tokens.push({ kind: 'number', value: match[0] });
      index += match[0].length;
      continue;
    }
    const identifier = /^[A-Za-z_][A-Za-z0-9_.-]*/.exec(expression.slice(index));
    if (identifier) {
      tokens.push({ kind: 'ident', value: identifier[0] });
      index += identifier[0].length;
      continue;
    }
    assert.fail(`unexpected token in condition at ${index}: ${expression}`);
  }
  return tokens;
}

function conditionExpression(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  const wrapped = /^\$\{\{\s*([\s\S]*?)\s*\}\}$/.exec(trimmed);
  return (wrapped?.[1] ?? trimmed).trim();
}

function truthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'string') return value.length > 0;
  if (typeof value === 'number') return value !== 0;
  return Boolean(value);
}

function evaluateExpression(expression: string, context: ConditionContext): unknown {
  const tokens = tokenize(expression);
  let position = 0;
  const peek = (): Token | undefined => tokens[position];
  const next = (): Token => {
    const token = tokens[position];
    assert.ok(token, `unexpected end of condition: ${expression}`);
    position += 1;
    return token;
  };
  const expect = (kind: Token['kind'], value?: string): Token => {
    const token = next();
    assert.equal(token.kind, kind, `expected ${kind} in condition: ${expression}`);
    if (value !== undefined) assert.equal(token.value, value);
    return token;
  };
  const resolveIdentifier = (name: string): unknown => {
    const parts = name.split('.');
    if (parts[0] === 'github' && parts[1] === 'event_name') return context.eventName;
    if (parts[0] === 'github' && parts[1] === 'ref') return context.ref;
    if (parts[0] === 'github' && parts[1] === 'sha') return context.sha;
    if (name === 'github.event.pull_request.draft') return context.draft ?? false;
    if (name === 'github.run_attempt') return context.runAttempt ?? '1';
    if (name === 'vars.CI_RELEASE_REUSE') return context.releaseReuse ?? '';
    if (parts[0] === 'matrix' && parts[1] === 'shard') return context.matrixShard;
    if (parts[0] === 'needs' && parts[2] === 'result' && parts[1]) {
      return context.results[parts[1]] ?? 'skipped';
    }
    if (parts[0] === 'needs' && parts[2] === 'outputs' && parts[3] === 'mode' && parts[1]) {
      return context.outputs[parts[1]] ?? '';
    }
    if (name === 'env.CI_RELEASE_SOURCE') {
      return context.results.classify === 'success' ? context.outputs.reuse ?? '' : '';
    }
    return '';
  };
  function parseOr(): unknown {
    let left = parseAnd();
    while (peek()?.kind === 'op' && peek()?.value === '||') {
      next();
      const right = parseAnd();
      left = truthy(left) || truthy(right);
    }
    return left;
  }
  function parseAnd(): unknown {
    let left = parseComparison();
    while (peek()?.kind === 'op' && peek()?.value === '&&') {
      next();
      const right = parseComparison();
      left = truthy(left) && truthy(right);
    }
    return left;
  }
  function parseComparison(): unknown {
    const left = parseUnary();
    const token = peek();
    if (token?.kind === 'op' && (token.value === '==' || token.value === '!=')) {
      next();
      const right = parseUnary();
      const equal = left === right;
      return token.value === '==' ? equal : !equal;
    }
    return left;
  }
  function parseUnary(): unknown {
    const token = peek();
    if (token?.kind === 'op' && token.value === '!') {
      next();
      return !truthy(parseUnary());
    }
    return parsePrimary();
  }
  function parsePrimary(): unknown {
    const token = next();
    if (token.kind === 'lparen') {
      const value = parseOr();
      expect('rparen');
      return value;
    }
    if (token.kind === 'string') return token.value;
    if (token.kind === 'number') return Number(token.value);
    if (token.kind === 'ident') {
      if (token.value === 'true') return true;
      if (token.value === 'false') return false;
      if (token.value === 'null') return null;
      if (peek()?.kind === 'lparen') {
        next();
        expect('rparen');
        if (token.value === 'cancelled') return context.cancelled;
        if (token.value === 'always') return true;
        if (token.value === 'success') {
          return Object.values(context.results).every(result => result === 'success');
        }
        if (token.value === 'failure') {
          return Object.values(context.results).some(result => result === 'failure');
        }
        assert.fail(`unsupported status function ${token.value}`);
      }
      return resolveIdentifier(token.value);
    }
    assert.fail(`unexpected token ${token.value} in condition: ${expression}`);
  }
  const result = parseOr();
  assert.equal(position, tokens.length, `unexpected trailing tokens in condition: ${expression}`);
  return result;
}

function transitiveNeeds(name: string): string[] {
  const ancestors = new Set<string>();
  const walk = (job: string): void => {
    for (const need of parseNeeds(jobBlock(job))) {
      if (ancestors.has(need)) continue;
      ancestors.add(need);
      walk(need);
    }
  };
  walk(name);
  return [...ancestors];
}

function workflowJobScheduled(rawIf: string | undefined, ancestors: string[], context: ConditionContext): boolean {
  // GitHub starts a job by default only when every job in its needs graph
  // succeeded, and a skipped ancestor propagates through the whole graph.
  // An explicit status check function allows continuation, after which the
  // expression itself verifies the needed job outcomes.
  const needsSucceeded = ancestors.every(name => (context.results[name] ?? 'skipped') === 'success');
  const expression = conditionExpression(rawIf);
  if (expression === undefined) return needsSucceeded;
  const explicitStatus = /\b(?:always|success|failure|cancelled)\s*\(/.test(expression);
  return (explicitStatus || needsSucceeded) && truthy(evaluateExpression(expression, context));
}

function stepConditionRuns(rawIf: string | undefined, context: ConditionContext): boolean {
  const expression = conditionExpression(rawIf);
  if (expression === undefined) return true;
  return truthy(evaluateExpression(expression, context));
}

function jobNames(): string[] {
  const lines = workflow.split('\n');
  const jobsIndex = lines.findIndex(line => line === 'jobs:');
  assert.ok(jobsIndex >= 0, 'jobs section is missing');
  return lines
    .slice(jobsIndex + 1)
    .map(line => /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line)?.[1])
    .filter((name): name is string => Boolean(name));
}

function parseNeeds(block: string): string[] {
  const raw = (jobProps(block).get('needs') ?? '').trim();
  if (!raw) return [];
  const inner = raw.startsWith('[') ? raw.slice(1, -1) : raw;
  return inner
    .split(',')
    .map(name => name.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
}

type WorkflowEvent = {
  eventName: string;
  ref: string;
  sha: string;
  classificationMode?: string;
  draft?: boolean;
  runAttempt?: string;
  releaseReuse?: string;
  outcomes?: Partial<Record<string, JobResult>>;
};

type SimulatedJob = { scheduled: boolean; result: JobResult };

function simulateWorkflow(event: WorkflowEvent): Map<string, SimulatedJob> {
  const names = jobNames();
  const results: Record<string, JobResult> = {};
  const outputs: Record<string, string | undefined> = {};
  const simulated = new Map<string, SimulatedJob>();
  const visiting = new Set<string>();
  const visit = (name: string): void => {
    if (name in results) return;
    assert.ok(!visiting.has(name), `cycle at job ${name}`);
    visiting.add(name);
    const block = jobBlock(name);
    const needs = parseNeeds(block);
    for (const need of needs) visit(need);
    const context: ConditionContext = {
      eventName: event.eventName,
      ref: event.ref,
      sha: event.sha,
      draft: event.draft,
      runAttempt: event.runAttempt,
      releaseReuse: event.releaseReuse,
      results,
      outputs,
      cancelled: false,
    };
    const scheduled = workflowJobScheduled(jobProps(block).get('if'), transitiveNeeds(name), context);
    if (!scheduled) {
      results[name] = 'skipped';
      simulated.set(name, { scheduled: false, result: 'skipped' });
      visiting.delete(name);
      return;
    }
    const result = event.outcomes?.[name] ?? 'success';
    results[name] = result;
    if (name === 'classify' && result === 'success') {
      outputs[name] = event.classificationMode ?? 'full';
    }
    simulated.set(name, { scheduled: true, result });
    visiting.delete(name);
  };
  for (const name of names) visit(name);
  return simulated;
}

test('release validation runs once in parallel with all browser shards', () => {
  assert.match(workflow, /^on:$/m);
  assert.match(workflow, /^ {2}push:\n {4}branches: \[main\]$/m);
  assert.match(workflow, /^ {2}pull_request:$/m);
  assert.match(workflow, /^ {2}merge_group:\n {4}types: \[checks_requested\]$/m);
  assert.match(workflow, /^ {2}workflow_dispatch:$/m);

  const check = jobBlock('check');
  assert.match(check, /^ {6}fail-fast: false$/m);
  const shardList = Array.from({ length: CI_SHARDS + 1 }, (_, index) => index).join(',');
  assert.ok(check.includes(`'[${shardList}]'`), `matrix lists validation and shards 1..${CI_SHARDS}`);
  assert.match(check, /needs\.classify\.outputs\.mode == 'targeted' && '\[-1,0\]'/);
  assert.match(jobProps(check).get('name') ?? '', /'Release validation'.*'Targeted browser'.*'check \(/);
  assert.match(workflow, /^concurrency:\n {2}group: scene-lab-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: \$\{\{ github\.ref != 'refs\/heads\/main' \}\}$/m);
  assert.match(check, /^ {10}node-version: 24$/m);

  const steps = jobSteps(check);
  const install = singleStepByRun(steps, 'npm ci');
  const verify = singleStepByRun(steps, 'npm run check');
  const build = singleStepByRun(steps, 'npm run build');
  const browser = singleStepByName(steps, 'Browser shard');
  assert.equal(verify.props.get('if'), "matrix.shard == 0 && env.CI_RELEASE_SOURCE == ''");
  assert.equal(build.props.get('if'), "matrix.shard != 0 || env.CI_RELEASE_SOURCE != ''");
  assert.equal(browser.props.get('if'), 'matrix.shard > 0');
  assert.ok(install.index < verify.index && verify.index < browser.index);
  assert.ok(build.index < browser.index);

  const checkParts = (packageJson.scripts?.check ?? '').split(' && ');
  for (const gate of ['npm run typecheck', 'npm run lint', 'npm test', 'npm run build']) {
    assert.ok(checkParts.includes(gate), `npm run check keeps "${gate}"`);
  }
  assert.doesNotMatch(workflow, /\bnpm run typecheck\b|\bnpm run lint\b|\bnpm test\b/);
});

test('every shard runs the same browser gate on the configured worker count', () => {
  const steps = jobSteps(jobBlock('check'));
  const browser = singleStepByName(steps, 'Browser shard');
  assert.equal(
    browser.props.get('run'),
    `node scripts/ci/browser-shards.ts run --shard \${{ matrix.shard }} --shards ${CI_SHARDS} --workers ${CI_WORKERS}`,
  );
  assert.doesNotMatch(browser.props.get('run') ?? '', /--last-failed|--grep|--project/);
  assert.equal(steps.filter(step => step.props.get('run')?.includes('browser-shards.ts')).length, 1);
});

test('the workflow matrix, planner and verdict require the same shard count', () => {
  const verdictSource = readFileSync(new URL('../../scripts/verdict/verdict.py', import.meta.url), 'utf8');
  assert.match(verdictSource, new RegExp(`^SHARD_COUNT = ${CI_SHARDS}$`, 'm'));
  const shardList = Array.from({ length: CI_SHARDS + 1 }, (_, index) => index).join(',');
  assert.ok(jobBlock('check').includes(`'[${shardList}]'`));
  assert.match(jobBlock('check'), new RegExp(`--shards ${CI_SHARDS} --workers ${CI_WORKERS}`));
});

test('LFS hydration, failure traces and shard reports are preserved', () => {
  const steps = jobSteps(jobBlock('check'));
  const lfs = steps.find(step => step.props.get('name')?.startsWith('Download runtime assets'));
  assert.ok(lfs);
  assert.match(lfs.raw, /git lfs pull --include="scene-lab\/public\/\*\*\/\*\.webp,assets\/prototypes\/gameplay\/walk-keypose-preview\/frames\/\*\.png,assets\/prototypes\/gameplay\/worker-move-previews\/frames\/shove-contact\.png,assets\/prototypes\/gameplay\/worker-dirt-projectile-previews\/frames\/\*\.png" --exclude=""/);
  assert.match(lfs.raw, /LFS asset not hydrated/);
  assert.match(lfs.raw, /LFS reference not hydrated/);
  const checkout = steps.find(step => step.props.get('uses') === 'actions/checkout@v4');
  assert.ok(checkout);
  assert.match(checkout.raw, /!\/docs\/verification\/\*\*\/\*\.png/);
  assert.doesNotMatch(checkout.raw, /!\/docs\/[^\n]*\.webp/);

  const traces = steps.find(step => step.props.get('if') === 'failure() && matrix.shard != 0');
  assert.ok(traces, 'failing shards still upload their traces');
  assert.equal(traces.props.get('uses'), 'actions/upload-artifact@v4');
  assert.match(traces.raw, /name: browser-test-results-\$\{\{ matrix\.shard \}\}/);
  const visual = steps.find(step => step.raw.includes('name: verification-evidence-'));
  assert.ok(visual, 'visual evidence must be uploaded for acceptance');
  assert.equal(visual.props.get('if'), '${{ !cancelled() && matrix.shard != 0 }}');
  assert.match(visual.raw, /github\.sha.*github\.run_attempt.*matrix\.shard/);
  assert.match(visual.raw, /path: scene-lab\/test-results\/\*\*\/verification-evidence\/\*\*/);
  assert.match(visual.raw, /^\s+retention-days: 5$/m);
  assert.match(traces.raw, /^\s+scene-lab\/test-results$/m);
  assert.match(traces.raw, /^\s+!scene-lab\/test-results\/\*\*\/verification-evidence\/\*\*$/m);

  const report = steps.find(step => step.props.get('if') === 'always() && matrix.shard > 0');
  assert.ok(report, 'every shard still uploads its report');
  assert.match(report.raw, /name: browser-shard-report-\$\{\{ matrix\.shard \}\}/);
  assert.match(report.raw, /browser-shard-report\.json/);
  assert.match(report.raw, /browser-test-results\.json/);
});

test('Pages accepts a packaged release only from the release validation job on main', () => {
  const steps = jobSteps(jobBlock('check'));
  const pages = steps.filter(step => step.props.get('uses') === 'actions/upload-pages-artifact@v4');
  assert.equal(pages.length, 1);
  const upload = pages[0];
  assert.ok(upload);
  assert.equal(
    upload.props.get('if'),
    "github.ref == 'refs/heads/main' && github.event_name != 'pull_request' && github.event_name != 'merge_group' && matrix.shard == 0",
  );
  assert.match(upload.raw, /path: scene-lab\/release\/pages/);
});

test('release validation stages and smokes the package after the static checks', () => {
  const steps = jobSteps(jobBlock('check'));
  const verify = singleStepByRun(steps, 'npm run check');
  const pack = singleStepByName(steps, 'Package release Pages bundle');
  const smoke = singleStepByName(steps, 'Release staging browser smoke');
  const upload = steps.find(step => step.props.get('uses') === 'actions/upload-pages-artifact@v4');
  assert.ok(upload, 'the pages upload exists');

  assert.equal(pack.props.get('if'), 'matrix.shard == 0');
  assert.equal(pack.props.get('run'), 'npm run package:pages -- --revision "${{ github.sha }}"');
  assert.equal(smoke.props.get('if'), 'matrix.shard == 0');
  assert.equal(smoke.props.get('run'), 'npm run release:smoke');
  assert.ok(verify.index < pack.index, 'the static checks are complete before staging');
  assert.ok(pack.index < smoke.index, 'the smoke runs on the staged package');
  assert.ok(smoke.index < upload.index, 'only the smoked package is uploaded');
});

test('main push stages, smokes and deploys the push revision', () => {
  const sha = '379732e6fa4d683545229585d1bdc79b6593ade3';
  const simulated = simulateWorkflow({ eventName: 'push', ref: 'refs/heads/main', sha });

  assert.deepEqual(simulated.get('classify'), { scheduled: true, result: 'success' });
  assert.deepEqual(simulated.get('check'), { scheduled: true, result: 'success' });
  assert.deepEqual(simulated.get('deploy'), { scheduled: true, result: 'success' });
  assert.equal(jobProps(jobBlock('deploy')).get('needs'), '[check, verdict]', 'deploy waits for the contract verdict as well');

  const steps = jobSteps(jobBlock('check'));
  const pack = singleStepByName(steps, 'Package release Pages bundle');
  const smoke = singleStepByName(steps, 'Release staging browser smoke');
  const upload = steps.find(step => step.props.get('uses') === 'actions/upload-pages-artifact@v4');
  assert.ok(upload, 'the Pages artifact upload exists');

  assert.match(pack.props.get('run') ?? '', /\$\{\{\s*github\.sha\s*\}\}/, 'the package uses the actual main push SHA');
  assert.equal(smoke.props.get('run'), 'npm run release:smoke');
  assert.ok(pack.index < smoke.index, 'main push packages before the staging smoke');
  assert.ok(smoke.index < upload.index, 'main push smokes before uploading the Pages artifact');

  const context: ConditionContext = {
    eventName: 'push',
    ref: 'refs/heads/main',
    sha,
    matrixShard: 0,
    results: { classify: 'skipped', check: 'success' },
    outputs: {},
    cancelled: false,
  };
  assert.equal(stepConditionRuns(upload.props.get('if'), context), true, 'main push release validation uploads Pages');
  assert.equal(stepConditionRuns(upload.props.get('if'), { ...context, matrixShard: 1 }), false);
  assert.equal(simulated.get('verdict')?.scheduled, true, 'the contract verdict still verifies the main push evidence');
});

test('only a verified release reuse decision shrinks the matrix and runs fresh browser routes', () => {
  const check = jobBlock('check');
  assert.match(check, /needs\.classify\.result == 'success' && needs\.classify\.outputs\.reuse != '' && '\[0\]'/);
  const steps = jobSteps(check);
  const release = singleStepByName(steps, 'Verify the actual release in the browser');
  assert.ok(singleStepByRun(steps, 'npm run check').index < release.index);
  assert.ok(release.index < singleStepByName(steps, 'Package release Pages bundle').index);
  const event = { eventName: 'push', ref: 'refs/heads/main', sha: 'a'.repeat(40) };
  const context = {
    ...event, cancelled: false, matrixShard: 0, results: { classify: 'success' as const }, outputs: { reuse: '{}' },
  };
  const full = singleStepByRun(steps, 'npm run check');
  const build = singleStepByRun(steps, 'npm run build');
  assert.equal(stepConditionRuns(full.props.get('if'), context), false);
  assert.equal(stepConditionRuns(build.props.get('if'), context), true);
  assert.equal(stepConditionRuns(full.props.get('if'), { ...context, outputs: {} }), true);
  assert.equal(stepConditionRuns(build.props.get('if'), { ...context, outputs: {} }), false);
  assert.ok(build.index < release.index);
  assert.equal(stepConditionRuns(release.props.get('if'), context), true);
  assert.equal(stepConditionRuns(release.props.get('if'), { ...context, outputs: {} }), false);
  assert.equal(stepConditionRuns(release.props.get('if'), { ...context, matrixShard: 1 }), false);
  assert.equal(stepConditionRuns(release.props.get('if'), { ...context, results: { classify: 'failure' } }), false);

  for (const fullRun of [
    { ...event, releaseReuse: 'off' },
    { ...event, runAttempt: '2' },
    { ...event, eventName: 'workflow_dispatch' },
  ]) {
    const simulated = simulateWorkflow(fullRun);
    assert.deepEqual(simulated.get('classify'), { scheduled: false, result: 'skipped' });
    assert.deepEqual(simulated.get('check'), { scheduled: true, result: 'success' });
    assert.deepEqual(simulated.get('verdict'), { scheduled: true, result: 'success' });
  }
});

test('a failed or cancelled main push release check or verdict keeps deployment blocked', () => {
  const sha = '379732e6fa4d683545229585d1bdc79b6593ade3';
  const blockedOutcomes: Array<Partial<Record<string, JobResult>>> = [
    { check: 'failure' },
    { check: 'cancelled' },
    { verdict: 'failure' },
    { verdict: 'cancelled' },
  ];
  for (const outcomes of blockedOutcomes) {
    const simulated = simulateWorkflow({
      eventName: 'push',
      ref: 'refs/heads/main',
      sha,
      outcomes,
    });
    for (const [job, result] of Object.entries(outcomes)) {
      assert.equal(simulated.get(job)?.result, result);
    }
    assert.deepEqual(
      simulated.get('deploy'),
      { scheduled: false, result: 'skipped' },
      `deploy stays skipped for ${JSON.stringify(outcomes)}`,
    );
  }
});

test('candidate events fail closed on classification and never publish Pages', () => {
  const sha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const events = [
    { eventName: 'pull_request', ref: 'refs/pull/768/merge' },
    { eventName: 'merge_group', ref: 'refs/heads/gh-readonly-queue/main/pr-768-abc' },
  ];
  const upload = jobSteps(jobBlock('check')).find(
    step => step.props.get('uses') === 'actions/upload-pages-artifact@v4',
  );
  assert.ok(upload, 'the Pages artifact upload exists');
  const classificationDownload = singleStepByName(
    jobSteps(jobBlock('verdict')),
    'Download the classification evidence',
  );
  const check = jobBlock('check');
  const browser = singleStepByName(jobSteps(check), 'Run targeted browser selection');
  assert.equal(browser.props.get('continue-on-error'), '${{ matrix.shard == 0 }}');
  assert.match(singleStepByName(jobSteps(check), 'Download the targeted browser selection').props.get('if') ?? '',
    /matrix\.shard == -1 \|\| \(matrix\.shard == 0 .*needs\.classify\.outputs\.suggested == 'targeted' .*needs\.classify\.outputs\.mode == 'full'\)/);
  assert.equal(jobProps(check).get('continue-on-error'), undefined);
  const draft = simulateWorkflow({ ...events[0]!, sha, draft: true });
  assert.deepEqual(draft.get('check'), { scheduled: false, result: 'skipped' });
  assert.deepEqual(draft.get('verdict'), { scheduled: false, result: 'skipped' });
  assert.match(workflow, /^ {2}pull_request:\n {4}types: \[opened, reopened, synchronize, ready_for_review\]$/m);

  for (const { eventName, ref } of events) {
    const full = simulateWorkflow({ eventName, ref, sha, classificationMode: 'full' });
    assert.deepEqual(full.get('classify'), { scheduled: true, result: 'success' });
    assert.deepEqual(full.get('check'), { scheduled: true, result: 'success' });
    assert.deepEqual(full.get('verdict'), { scheduled: true, result: 'success' });
    assert.deepEqual(full.get('deploy'), { scheduled: false, result: 'skipped' });

    const docsOnly = simulateWorkflow({ eventName, ref, sha, classificationMode: 'docs-only' });
    assert.deepEqual(docsOnly.get('classify'), { scheduled: true, result: 'success' });
    assert.deepEqual(docsOnly.get('check'), { scheduled: false, result: 'skipped' });
    assert.deepEqual(docsOnly.get('verdict'), { scheduled: true, result: 'success' });
    assert.deepEqual(docsOnly.get('deploy'), { scheduled: false, result: 'skipped' });

    const failed = simulateWorkflow({
      eventName,
      ref,
      sha,
      classificationMode: 'full',
      outcomes: { classify: 'failure', verdict: 'failure' },
    });
    assert.deepEqual(failed.get('classify'), { scheduled: true, result: 'failure' });
    assert.deepEqual(failed.get('check'), { scheduled: false, result: 'skipped' });
    assert.deepEqual(failed.get('verdict'), { scheduled: true, result: 'failure' });
    assert.deepEqual(failed.get('deploy'), { scheduled: false, result: 'skipped' });
    const failureContext: ConditionContext = {
      eventName,
      ref,
      sha,
      results: { classify: 'failure' },
      outputs: {},
      cancelled: false,
    };
    assert.equal(
      stepConditionRuns(classificationDownload.props.get('if'), failureContext),
      true,
      `${eventName} still downloads classification evidence after a classification failure`,
    );

    const context: ConditionContext = {
      eventName,
      ref: 'refs/heads/main',
      sha,
      matrixShard: 0,
      results: { classify: 'success', check: 'success' },
      outputs: { classify: 'full' },
      cancelled: false,
    };
    assert.equal(stepConditionRuns(upload.props.get('if'), context), false, `${eventName} never uploads Pages`);
  }
});

test('classification checks out the verdict script with the history needed for the candidate diff', () => {
  const steps = jobSteps(jobBlock('classify'));
  const checkout = steps.find(step => step.props.get('uses') === 'actions/checkout@v4');
  assert.ok(checkout);
  assert.match(checkout.raw, /sparse-checkout: scripts\/verdict/);
  assert.match(checkout.raw, /fetch-depth: \$\{\{ github\.event_name == 'merge_group' && '0' \|\| '2' \}\}/);
  assert.match(checkout.raw, /persist-credentials: false/);
});

test('checkout can retry a stalled Git HTTP transfer without consuming a browser job', () => {
  assert.match(workflow, /^env:\n {2}GIT_LFS_SKIP_SMUDGE: '1'\n {2}GIT_HTTP_LOW_SPEED_LIMIT: '1024'\n {2}GIT_HTTP_LOW_SPEED_TIME: '45'$/m);
  const checkout = jobSteps(jobBlock('check')).find(step => step.props.get('uses') === 'actions/checkout@v4');
  assert.ok(checkout);
  assert.equal(checkout.props.get('timeout-minutes'), '6');
  assert.equal(jobProps(jobBlock('check')).get('timeout-minutes'), '35');
  for (const filename of ['lfs-connectivity.yml', 'lfs-objects.yml']) {
    const lfsWorkflow = readFileSync(new URL(`../../.github/workflows/${filename}`, import.meta.url), 'utf8');
    assert.match(lfsWorkflow, /^( +)GIT_HTTP_LOW_SPEED_LIMIT: '1024'\n\1GIT_HTTP_LOW_SPEED_TIME: '30'$/m);
  }
});

test('browser and release checkouts keep test inputs and omit archived design media', t => {
  const checkout = jobSteps(jobBlock('check')).find(step => step.props.get('uses') === 'actions/checkout@v4');
  assert.ok(checkout);
  assert.match(checkout.raw, /sparse-checkout-cone-mode: false/);
  const patterns = checkout.raw.match(/^ {10}sparse-checkout: \|\n((?: {12}[^\n]+\n?)+)/m)?.[1];
  assert.ok(patterns);

  const directory = mkdtempSync(join(tmpdir(), 'boxer-checkout-rules-'));
  const rules = join(directory, 'sparse-checkout');
  t.after(() => {
    rmSync(rules, { force: true });
    rmdirSync(directory);
  });
  writeFileSync(rules, patterns.replace(/^ {12}/gm, ''));
  const kept = [
    '.lfsconfig',
    'assets/prototypes/gameplay/walk-keypose-preview/frames/0.png',
    'docs/design/issue-830/palette-samples.json',
    'docs/verification/README.md',
    'handoff/fighters/angelika/base-v1/poses/idle-a.png',
    'scene-lab/public/art/fight/bandit-proportions/run-hit.webp',
    'scene-lab/public/previews/boxer-walk/comparison.gif',
    'scene-lab/tests/fixtures/angelika-cutscene-proportions/preflight.txt',
  ];
  const archived = [
    'docs/design/issue-830/board.png',
    'docs/design/issue-830/nested/clip.mp4',
    'docs/design/issue-830/frame.jpg',
    'docs/design/issue-830/alternate.jpeg',
    'docs/design/issue-830/replay.gif',
    'docs/design/issue-830/replay.webm',
  ];
  const matches = spawnSync('git', ['sparse-checkout', 'check-rules', '--no-cone', '--rules-file', rules], {
    input: `${[...kept, ...archived].join('\n')}\n`, encoding: 'utf8',
  });
  assert.equal(matches.status, 0, matches.error?.message ?? matches.stderr);
  assert.deepEqual(matches.stdout.trim().split('\n'), kept);
});

test('LFS and verdict jobs fetch only their working files while retaining the candidate history', () => {
  const connectivity = readFileSync(new URL('../../.github/workflows/lfs-connectivity.yml', import.meta.url), 'utf8');
  assert.match(connectivity, /sparse-checkout-cone-mode: false/);
  assert.match(connectivity, /sparse-checkout: \|\n +\/\.gitattributes\n +\/\.lfsconfig\n +\/assets\/prototypes\/gameplay\/fight-ending-result-mobile\.png\n {6}- /);
  assert.match(connectivity, /GIT_LFS_SKIP_SMUDGE: '1'\n {8}with:/);
  assert.match(connectivity, /git show "HEAD:\$asset" \| git lfs smudge "\$asset" > "\$RUNNER_TEMP\/lfs-probe\.png"/);
  assert.match(connectivity, /"\$RUNNER_TEMP\/lfs-probe\.png" \| sha256sum --check/);

  const objects = readFileSync(new URL('../../.github/workflows/lfs-objects.yml', import.meta.url), 'utf8');
  const verdictCheckout = jobSteps(jobBlock('verdict')).find(step => step.props.get('uses') === 'actions/checkout@v4');
  assert.ok(verdictCheckout);
  for (const checkout of [objects, verdictCheckout.raw]) {
    assert.match(checkout, /fetch-depth: \$\{\{ github\.event_name == 'merge_group' && '0' \|\| '2' \}\}/);
    assert.match(checkout, /persist-credentials: false/);
  }
  assert.match(objects, /sparse-checkout: \|\n +scripts\/factory\n +tests\/factory\n {6}- /);
  assert.match(verdictCheckout.raw, /sparse-checkout: \|\n +\.github\/workflows\n +scripts\/factory\n +scripts\/verdict\n +tests\/factory\n +tests\/verdict\n +scene-lab\/scripts\/ci/);
  assert.equal(verdictCheckout.props.get('timeout-minutes'), '6');
});

test('deploy continues past the skipped classification only through explicit outcome checks', () => {
  const check = jobBlock('check');
  const deploy = jobBlock('deploy');
  const deployProps = jobProps(deploy);

  assert.equal(
    jobProps(check).get('if'),
    "${{ !cancelled() && (github.event_name == 'push' || github.event_name == 'workflow_dispatch' || (needs.classify.result == 'success' && needs.classify.outputs.mode != 'docs-only')) }}",
  );

  // GitHub propagates a skipped dependency (for example during manual runs)
  // through the whole needs graph unless the dependent condition carries an
  // explicit status check function. Deploy states its continuation explicitly
  // and verifies every outcome itself: a failed or cancelled release check or
  // verdict never deploys, and candidate events never reach it.
  assert.equal(deployProps.get('needs'), '[check, verdict]');
  const deployIf = deployProps.get('if');
  assert.ok(deployIf, 'deploy declares an explicit scheduling condition');
  assert.match(deployIf, /!\s*cancelled\(\)/, 'deploy continues past the transitively skipped classification');
  assert.match(deployIf, /needs\.check\.result == 'success'/, 'a failed or cancelled release check never deploys');
  assert.match(deployIf, /needs\.verdict\.result == 'success'/, 'a failed or cancelled contract verdict never deploys');
  assert.match(deployIf, /github\.ref == 'refs\/heads\/main'/);
  assert.match(deployIf, /github\.event_name != 'pull_request'/);
  assert.match(deployIf, /github\.event_name != 'merge_group'/);
  assert.doesNotMatch(deploy, /continue-on-error/);
  assert.match(deploy, /uses: actions\/deploy-pages@v4/);

  // The aggregate verdict joins the same run, consumes the shard evidence and
  // still runs on failure paths.
  assert.equal(jobProps(jobBlock('verdict')).get('needs'), '[classify, check]');
  assert.equal(jobProps(jobBlock('verdict')).get('if'), "${{ !cancelled() && (github.event_name != 'pull_request' || !github.event.pull_request.draft) }}");
  const steps = jobSteps(deploy);
  const checkout = steps.find(step => step.props.get('uses') === 'actions/checkout@v4');
  assert.ok(checkout);
  assert.match(checkout.raw, /fetch-depth: 0\n\s+sparse-checkout: scripts\/verdict/);
  assert.ok(singleStepByName(steps, 'Guard against publishing an older revision').index < singleStepByName(steps, 'Verify the public revision').index);
});

test('permissions stay minimal', () => {
  const check = jobBlock('check');
  const deploy = jobBlock('deploy');
  assert.match(workflow, /^permissions:\n {2}contents: read$/m);
  assert.doesNotMatch(check, /^ {4}permissions:/m);
  assert.match(deploy, /^ {6}pages: write$/m);
  assert.match(deploy, /^ {6}id-token: write$/m);
  assert.doesNotMatch(workflow, /self-hosted|secrets\.[A-Z_]+.*token/i);
});

function resolveChecksEndpoint(eventName: string, runId: string, suiteId: string) {
  const step = singleStepByName(jobSteps(jobBlock('verdict')), "Resolve this workflow's check suite");
  const script = step.raw.split('\n        run: |\n')[1];
  assert.ok(script);
  const directory = mkdtempSync(join(tmpdir(), 'boxer-check-endpoint-'));
  const output = join(directory, 'output');
  try {
    const result = spawnSync('bash', ['-e', '-s'], {
      encoding: 'utf8',
      input: `
gh() {
  [[ "$*" == "api repos/test/boxer/actions/runs/$EXPECTED_RUN_ID --jq .check_suite_id" ]] || return 42
  printf '%s\\n' "$MOCK_SUITE_ID"
}
${script}`,
      env: {
        EVENT_NAME: eventName,
        CHECK_SHA: 'same-sha',
        GITHUB_REPOSITORY: 'test/boxer',
        GITHUB_RUN_ID: runId,
        GITHUB_OUTPUT: output,
        EXPECTED_RUN_ID: runId,
        MOCK_SUITE_ID: suiteId,
      },
    });
    return { ...result, endpoint: existsSync(output) ? readFileSync(output, 'utf8').trim() : '' };
  } finally {
    rmSync(output, { force: true });
    rmdirSync(directory);
  }
}

test('release runs for the same SHA select their own GitHub check suites', () => {
  for (const [event, runId, suiteId] of [['push', '400', '501'], ['workflow_dispatch', '401', '502']] as const) {
    const result = resolveChecksEndpoint(event, runId, suiteId);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.endpoint, `endpoint=repos/test/boxer/check-suites/${suiteId}/check-runs`);
  }
  const wait = singleStepByName(jobSteps(jobBlock('verdict')), 'Wait for the mandatory check runs to complete');
  assert.match(wait.raw, /CHECKS_ENDPOINT: \$\{\{ steps\.checks\.outputs\.endpoint \}\}/);
  assert.match(wait.raw, /gh api "\$CHECKS_ENDPOINT\?per_page=50"/);
  assert.match(wait.raw, /commits\/\$CHECK_SHA\/check-runs\?check_name=LFS%20objects%20available/);
});

test('release and candidate verification both require their own check suite', () => {
  const release = resolveChecksEndpoint('workflow_dispatch', '401', 'null');
  assert.equal(release.status, 1, release.stderr);
  assert.equal(release.endpoint, '');

  for (const event of ['pull_request', 'merge_group']) {
    const candidate = resolveChecksEndpoint(event, '402', '503');
    assert.equal(candidate.status, 0, candidate.stderr);
    assert.equal(candidate.endpoint, 'endpoint=repos/test/boxer/check-suites/503/check-runs');
    assert.equal(resolveChecksEndpoint(event, '402', '').status, 1);
  }
});

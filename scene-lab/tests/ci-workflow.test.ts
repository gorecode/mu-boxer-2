import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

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

test('one shard owns typecheck, lint and unit tests while every shard builds the head', () => {
  assert.match(workflow, /^on:$/m);
  assert.match(workflow, /^ {2}push:\n {4}branches: \[main\]$/m);
  assert.match(workflow, /^ {2}pull_request:$/m);
  assert.match(workflow, /^ {2}merge_group:\n {4}types: \[checks_requested\]$/m);
  assert.match(workflow, /^ {2}workflow_dispatch:$/m);

  const check = jobBlock('check');
  assert.match(check, /^ {6}fail-fast: false$/m);
  assert.match(check, /^ {8}shard: \[1, 2, 3, 4\]$/m);
  assert.match(check, /^ {6}group: scene-check-\$\{\{ github\.ref \}\}-\$\{\{ matrix\.shard \}\}$/m);
  assert.match(check, /^ {6}cancel-in-progress: true$/m);
  assert.match(check, /^ {10}node-version: 24$/m);

  const steps = jobSteps(check);
  const install = singleStepByRun(steps, 'npm ci');
  const verify = singleStepByRun(steps, 'npm run check');
  const build = singleStepByRun(steps, 'npm run build');
  const browser = singleStepByName(steps, 'Browser shard');

  assert.equal(verify.props.get('if'), 'matrix.shard == 1');
  assert.equal(build.props.get('if'), 'matrix.shard != 1');
  assert.equal(browser.props.get('if'), undefined);
  assert.ok(install.index < verify.index && verify.index < browser.index);
  assert.ok(build.index < browser.index);

  const checkParts = (packageJson.scripts?.check ?? '').split(' && ');
  for (const gate of ['npm run typecheck', 'npm run lint', 'npm test', 'npm run build']) {
    assert.ok(checkParts.includes(gate), `npm run check keeps "${gate}"`);
  }
  assert.doesNotMatch(workflow, /\bnpm run typecheck\b|\bnpm run lint\b|\bnpm test\b/);
});

test('all four shards run the same browser gate on two workers', () => {
  const browser = singleStepByName(jobSteps(jobBlock('check')), 'Browser shard');
  assert.equal(
    browser.props.get('run'),
    'node scripts/ci/browser-shards.ts run --shard ${{ matrix.shard }} --shards 4 --workers 2',
  );
  assert.doesNotMatch(browser.props.get('run') ?? '', /--last-failed|--grep|--project/);
});

test('LFS hydration, failure traces and shard reports are preserved', () => {
  const steps = jobSteps(jobBlock('check'));
  const lfs = steps.find(step => step.props.get('name')?.startsWith('Download runtime assets'));
  assert.ok(lfs);
  assert.match(lfs.raw, /git lfs pull --include="\*\.webp,assets\/prototypes\/gameplay\/walk-keypose-preview\/frames\/\*\.png,assets\/prototypes\/gameplay\/worker-move-previews\/frames\/shove-contact\.png,assets\/prototypes\/gameplay\/worker-dirt-projectile-previews\/frames\/\*\.png" --exclude=""/);
  assert.match(lfs.raw, /LFS asset not hydrated/);
  assert.match(lfs.raw, /LFS reference not hydrated/);

  const traces = steps.find(step => step.props.get('if') === 'failure()');
  assert.ok(traces, 'failing shards still upload their traces');
  assert.equal(traces.props.get('uses'), 'actions/upload-artifact@v4');
  assert.match(traces.raw, /name: browser-test-results-\$\{\{ matrix\.shard \}\}/);
  assert.match(traces.raw, /path: scene-lab\/test-results/);

  const report = steps.find(step => step.props.get('if') === 'always()');
  assert.ok(report, 'every shard still uploads its report');
  assert.match(report.raw, /name: browser-shard-report-\$\{\{ matrix\.shard \}\}/);
  assert.match(report.raw, /browser-shard-report\.json/);
  assert.match(report.raw, /browser-test-results\.json/);
});

test('Pages publishes the packaged release bundle of the same head from shard 1 only', () => {
  const steps = jobSteps(jobBlock('check'));
  const pages = steps.filter(step => step.props.get('uses') === 'actions/upload-pages-artifact@v4');
  assert.equal(pages.length, 1);
  const upload = pages[0];
  assert.ok(upload);
  assert.equal(
    upload.props.get('if'),
    "github.ref == 'refs/heads/main' && github.event_name != 'pull_request' && matrix.shard == 1",
  );
  assert.match(upload.raw, /path: scene-lab\/release\/pages/);
});

test('shard 1 stages the release package and smokes it after the browser gate', () => {
  const steps = jobSteps(jobBlock('check'));
  const browser = singleStepByName(steps, 'Browser shard');
  const pack = singleStepByName(steps, 'Package release Pages bundle');
  const smoke = singleStepByName(steps, 'Release staging browser smoke');
  const upload = steps.find(step => step.props.get('uses') === 'actions/upload-pages-artifact@v4');
  assert.ok(upload, 'the pages upload exists');

  assert.equal(pack.props.get('if'), 'matrix.shard == 1');
  assert.equal(pack.props.get('run'), 'npm run package:pages');
  assert.equal(smoke.props.get('if'), 'matrix.shard == 1');
  assert.equal(smoke.props.get('run'), 'npm run release:smoke');
  assert.ok(browser.index < pack.index, 'the full browser gate runs before staging');
  assert.ok(pack.index < smoke.index, 'the smoke runs on the staged package');
  assert.ok(smoke.index < upload.index, 'only the smoked package is uploaded');
});

test('a failed, cancelled or skipped check keeps deploy closed', () => {
  const check = jobBlock('check');
  const deploy = jobBlock('deploy');
  const deployProps = jobProps(deploy);

  // The shard matrix is skipped only by the docs-only fast path. The
  // classification job never runs on `push`, so the main deployment path
  // always builds every shard.
  assert.equal(jobProps(check).get('if'), "${{ needs.classify.outputs.mode != 'docs-only' }}");
  assert.equal(jobProps(jobBlock('classify')).get('if'), "${{ github.event_name == 'pull_request' || github.event_name == 'merge_group' }}");
  assert.equal(deployProps.get('needs'), 'check');
  assert.equal(deployProps.get('if'), "github.ref == 'refs/heads/main' && github.event_name != 'pull_request'");

  // GitHub only starts a job whose needs are all `success`; a matrix job is
  // `failure`/`cancelled` when any leg is. No status function in deploy may
  // override that default, and no step result may be swallowed anywhere.
  assert.doesNotMatch(deploy, /always\(|failure\(|cancelled\(/);
  assert.doesNotMatch(workflow, /continue-on-error/);
  assert.match(deploy, /uses: actions\/deploy-pages@v4/);

  // The aggregate verdict joins the same run, consumes the shard evidence and
  // still runs on failure paths.
  assert.equal(jobProps(jobBlock('verdict')).get('needs'), '[classify, check]');
  assert.equal(jobProps(jobBlock('verdict')).get('if'), '${{ !cancelled() }}');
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

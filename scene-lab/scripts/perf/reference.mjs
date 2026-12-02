#!/usr/bin/env node
// Isolated production measurement of animations.html and its move reference. Usage from scene-lab:
//   npm run perf:reference -- [--port 4382] [--repeats 3] [--seconds 4] [--cpu-throttle 1] [--profile]
// Builds a production preview, samples rAF intervals, long tasks, CDP main-thread metrics,
// click-to-frame latency and (with --profile) a CPU profile for the first repeat.
// Raw samples and profiles are written under scene-lab/.perf/reference-<run>/.
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { cpus, loadavg, platform, release, totalmem } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frameIntervals, summarize } from './stats.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCENE_LAB = resolve(HERE, '../..');
const VIEWPORT = { width: 1366, height: 768 };
const LAUNCH_ARGS = ['--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows', '--enable-precise-memory-info'];
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.txt': 'text/plain; charset=utf-8',
};

// The catalog sits below the arena. `open-cards` scrolls the first preview into view, so the
// main player leaves the viewport exactly like the reported expanded-catalog case.
const SCENARIOS = [
  { name: 'closed', url: './animations.html', setup: 'closed' },
  { name: 'open-top', url: './animations.html', setup: 'open' },
  { name: 'open-cards', url: './animations.html', setup: 'open-cards', wheel: true },
  { name: 'open-cards-hover', url: './animations.html', setup: 'open-cards', hover: true },
  { name: 'open-cards-paused', url: './animations.html?t=0.3', setup: 'open-cards' },
  { name: 'transport', url: './animations.html', setup: 'open', transport: true },
];

function usage() {
  console.log(`Usage: npm run perf:reference -- [options]

  --port <number>        isolated preview port (default 4382)
  --repeats <number>     repeats of every scenario (default 3)
  --seconds <number>     measured window per repeat (default 4)
  --cpu-throttle <rate>  CDP CPU slowdown multiplier (default 1)
  --dist <path>          measure an existing production build instead of building one
  --profile              capture a CPU profile for the first repeat of every scenario
  --help                 print this text`);
}

function parseOptions(argv) {
  const options = { port: 4382, repeats: 3, seconds: 4, cpuThrottle: 1, profile: false, dist: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { usage(); process.exit(0); }
    else if (arg === '--port') options.port = Number(argv[++i]);
    else if (arg === '--repeats') options.repeats = Number(argv[++i]);
    else if (arg === '--seconds') options.seconds = Number(argv[++i]);
    else if (arg === '--cpu-throttle') options.cpuThrottle = Number(argv[++i]);
    else if (arg === '--dist') options.dist = String(argv[++i]);
    else if (arg === '--profile') options.profile = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) throw new RangeError('--port must be an integer between 1024 and 65535.');
  if (!Number.isInteger(options.repeats) || options.repeats < 1 || options.repeats > 20) throw new RangeError('--repeats must be an integer between 1 and 20.');
  if (!Number.isFinite(options.seconds) || options.seconds < 1 || options.seconds > 30) throw new RangeError('--seconds must be within 1..30.');
  if (!Number.isFinite(options.cpuThrottle) || options.cpuThrottle < 1 || options.cpuThrottle > 20) throw new RangeError('--cpu-throttle must be between 1 and 20.');
  return options;
}

function git(args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('git', args, { cwd: SCENE_LAB, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolvePromise(stdout.trim()) : reject(new Error(`git ${args.join(' ')} failed: ${stderr.trim()}`)));
  });
}

function environment(revision, dirty) {
  const cpu = cpus();
  return {
    revision, dirty, capturedAt: new Date().toISOString(), node: process.version,
    os: `${platform()} ${release()} (${process.arch})`, cpu: cpu[0]?.model?.trim() ?? 'unknown', cores: cpu.length,
    memoryGb: Number((totalmem() / 1024 ** 3).toFixed(1)), loadAverage: loadavg().map(value => Number(value.toFixed(2))),
    viewport: VIEWPORT, deviceScaleFactor: 1, launchArgs: LAUNCH_ARGS,
  };
}

async function buildPreview(runDir) {
  const outDir = `.perf/${runDir}/dist`;
  const started = Date.now();
  const log = [];
  const child = spawn('npm', ['run', 'build', '--', '--outDir', outDir, '--emptyOutDir'], { cwd: SCENE_LAB, stdio: ['ignore', 'pipe', 'pipe'] });
  const capture = chunk => { log.push(String(chunk)); if (log.join('').length > 200000) log.splice(0, log.length - 50); };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  const code = await new Promise((resolvePromise, reject) => { child.on('error', reject); child.on('close', resolvePromise); });
  const distDir = join(SCENE_LAB, outDir);
  if (code !== 0) throw new Error(`Production build failed with code ${code}.\n${log.join('').slice(-4000)}`);
  if (!existsSync(join(distDir, 'animations.html'))) throw new Error('Build output has no animations.html.');
  return { distDir, seconds: (Date.now() - started) / 1000 };
}

function startServer(distDir, port) {
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      let relative = pathname.replace(/^\/+/, '') || 'index.html';
      if (relative.endsWith('/')) relative += 'index.html';
      if (relative.split('/').includes('..')) throw new Error('Unsafe path.');
      const file = join(distDir, relative);
      const info = await stat(file);
      if (!info.isFile()) throw new Error('Not a file.');
      const headers = {
        'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': file.endsWith('.html') ? 'no-store' : 'public, max-age=31536000, immutable',
      };
      const body = await readFile(file);
      response.writeHead(200, { ...headers, 'Content-Length': String(body.length) });
      response.end(body);
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Not found');
    }
  });
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolvePromise(server));
  });
}

function instrument() {
  const state = window.__referencePerf = { frames: [], longTasks: [], longTasksSupported: false, clicks: [], startedAt: performance.now() };
  const raf = window.requestAnimationFrame.bind(window);
  let last = 0;
  let pendingClick = null;
  const loop = now => {
    if (last) state.frames.push(now);
    last = now;
    if (pendingClick) {
      state.clicks.push({ target: pendingClick.target, ms: now - pendingClick.at });
      pendingClick = null;
    }
    raf(loop);
  };
  raf(loop);
  document.addEventListener('click', event => {
    pendingClick = { at: performance.now(), target: event.target instanceof Element ? (event.target.id || event.target.tagName) : 'unknown' };
  }, true);
  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) state.longTasks.push({ start: entry.startTime, duration: entry.duration });
    }).observe({ type: 'longtask', buffered: true });
    state.longTasksSupported = true;
  } catch { state.longTasksSupported = false; }
}

async function metrics(cdp) {
  try {
    const { metrics: values } = await cdp.send('Performance.getMetrics');
    return Object.fromEntries(values.map(metric => [metric.name, metric.value]));
  } catch { return null; }
}

function seconds(before, after, name) {
  if (!before || !after) return null;
  return Number(((after[name] ?? 0) - (before[name] ?? 0)).toFixed(4));
}

function topFunctions(profile, limit = 12) {
  const nodes = new Map(profile.nodes.map(node => [node.id, node]));
  const self = new Map();
  let total = 0;
  for (let index = 0; index < profile.samples.length; index++) {
    const node = nodes.get(profile.samples[index]);
    const delta = profile.timeDeltas[index] ?? 0;
    if (!node || delta <= 0) continue;
    const frame = node.callFrame;
    const url = frame.url.replace(locationOrigin, '');
    const key = `${frame.functionName || '(anonymous)'} @ ${url || '(native)'}:${frame.lineNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + delta);
    total += delta;
  }
  return [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit)
    .map(([name, micros]) => ({ name, ms: Number((micros / 1000).toFixed(1)), percent: Number((micros / total * 100).toFixed(1)) }));
}
let locationOrigin = '';

async function setup(page, scenario) {
  await page.waitForSelector('#viewer-canvas[data-loaded="true"]', { timeout: 60000 });
  if (scenario.setup !== 'closed') {
    await page.locator('#viewer-reference summary').click();
    await page.waitForSelector('#viewer-moves .move-card');
  }
  if (scenario.setup === 'open') {
    // Opening the details auto-scrolls the summary into view; keep the arena in the viewport
    // so this scenario measures an expanded catalog behind the fold, not a scrolled page.
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  if (scenario.setup === 'open-cards') {
    await page.locator('#viewer-moves .move-card').first().scrollIntoViewIfNeeded();
    if (scenario.hover) await page.locator('#viewer-moves .move-card').first().hover();
  }
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    const state = window.__referencePerf;
    state.frames.length = 0;
    state.longTasks.length = 0;
    state.clicks.length = 0;
    state.startMark = performance.now();
  });
}

async function measure(page, scenario, options) {
  const clicks = [];
  const wheels = [];
  const deadline = Date.now() + options.seconds * 1000;
  let nextAction = Date.now() + 500;
  while (Date.now() < deadline) {
    if ((scenario.transport || scenario.wheel) && Date.now() >= nextAction) {
      if (scenario.transport) {
        await page.locator('#viewer-play').click({ force: false });
      } else {
        await page.mouse.wheel(0, 90);
        wheels.push(Date.now());
      }
      nextAction = Date.now() + 900;
    }
    await new Promise(done => setTimeout(done, 100));
  }
  await page.evaluate(() => { window.__referencePerf.endMark = performance.now(); });
  return { clicks, wheels };
}

function markdown(summary) {
  const lines = [];
  lines.push(`### Справочник приёмов на animations.html (${summary.environment.revision.slice(0, 12)}${summary.environment.dirty ? ', dirty' : ''})`, '');
  lines.push(`Chrome ${summary.environment.chrome}, ${summary.environment.viewport.width}×${summary.environment.viewport.height}, DPR ${summary.environment.deviceScaleFactor}, CPU throttle ${summary.options.cpuThrottle}×, повторов ${summary.options.repeats}, окно ${summary.options.seconds} с.`, '');
  lines.push('| Сценарий | Кадров | fps | p50, мс | p95, мс | p99, мс | max, мс | Long tasks | Max long task, мс | Task, с | Script, с | Click→frame p95, мс |'); 
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const scenario of summary.scenarios) {
    const measured = scenario.byRepeat.filter(item => item.frame);
    const repeat = measured[0];
    const clickLatency = scenario.clicks.length ? summarize(scenario.clicks.map(click => click.ms)) : null;
    const task = scenario.taskDuration === null ? '—' : scenario.taskDuration.toFixed(2);
    const script = scenario.scriptDuration === null ? '—' : scenario.scriptDuration.toFixed(2);
    const cells = repeat
      ? [ (1000 / repeat.frame.mean).toFixed(1), repeat.frame.p50.toFixed(1), repeat.frame.p95.toFixed(1), repeat.frame.p99.toFixed(1), Math.max(...measured.map(item => item.frame.max)).toFixed(1) ]
      : [ '—', '—', '—', '—', '—' ];
    lines.push(`| ${scenario.scenario} | ${scenario.byRepeat.map(item => item.frames).join(' / ')} | ${cells.join(' | ')} | ${scenario.longTasks} | ${scenario.maxLongTask.toFixed(0)} | ${task} | ${script} | ${clickLatency ? clickLatency.p95.toFixed(1) : '—'} |`);
  }
  lines.push('');
  if (summary.profiles?.length) {
    lines.push('#### Где тратится время (CPU-профиль первого повтора)', '');
    lines.push('| Сценарий | Топ self-time |', '| --- | --- |');
    for (const entry of summary.profiles) {
      lines.push(`| ${entry.scenario} | ${entry.functions.slice(0, 6).map(fn => `${fn.name} — ${fn.percent}%`).join('<br>')} |`);
    }
    lines.push('');
  }
  lines.push(`Итог: ${summary.failures.length ? `НЕВАЛИДНО (${summary.failures.length})` : 'все замеры собраны'}.`, '');
  return lines.join('\n');
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const revision = await git(['rev-parse', 'HEAD']);
  const dirty = (await git(['status', '--porcelain'])).length > 0;
  const runId = `reference-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  const runDir = join(SCENE_LAB, '.perf', runId);
  const rawDir = join(runDir, 'raw');
  await mkdir(rawDir, { recursive: true });
  const env = environment(revision, dirty);
  const failures = [];
  const sessions = [];
  const profiles = [];
  let server, browser;
  try {
    console.log(`Revision ${revision}${dirty ? ' (dirty)' : ''}`);
    const build = options.dist
      ? { distDir: resolve(SCENE_LAB, options.dist), seconds: 0 }
      : await (async () => { console.log('Building isolated production preview…'); return buildPreview(runId); })();
    if (!existsSync(join(build.distDir, 'animations.html'))) throw new Error(`No animations.html in ${build.distDir}`);
    env.buildSeconds = Number(build.seconds.toFixed(1));
    env.prebuild = Boolean(options.dist);
    console.log(options.dist ? `Serving existing build: ${build.distDir}` : `Build ready in ${build.seconds.toFixed(1)} s.`);
    server = await startServer(build.distDir, options.port);
    browser = await chromium.launch({
      headless: true,
      executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
      args: LAUNCH_ARGS,
    });
    env.chrome = browser.version();
    const base = `http://127.0.0.1:${options.port}/`;
    locationOrigin = base;

    for (const scenario of SCENARIOS) {
      for (let repeat = 1; repeat <= options.repeats; repeat++) {
        const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, locale: 'ru-RU' });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(instrument);
        const cdp = await context.newCDPSession(page);
        await cdp.send('Performance.enable').catch(() => {});
        if (options.cpuThrottle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: options.cpuThrottle });
        const captureProfile = options.profile && repeat === 1;
        if (captureProfile) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); }
        await page.goto(base + scenario.url.replace('./', ''), { waitUntil: 'domcontentloaded', timeout: 60000 });
        await setup(page, scenario);
        const before = await metrics(cdp);
        if (captureProfile) await cdp.send('Profiler.start');
        const actions = await measure(page, scenario, options);
        let profile = null;
        if (captureProfile) profile = (await cdp.send('Profiler.stop')).profile;
        const after = await metrics(cdp);
        const raw = await page.evaluate(() => JSON.parse(JSON.stringify(window.__referencePerf)));
        const counts = await page.evaluate(() => ({
          mainDraws: document.querySelector('#viewer-canvas')?.dataset.mainDraws ?? null,
          previewPaints: document.querySelector('#viewer-canvas')?.dataset.previewPaints ?? null,
          previewActive: document.querySelector('#viewer-canvas')?.dataset.previewActive ?? null,
          previews: document.querySelectorAll('#viewer-moves canvas').length,
        }));
        await context.close();
        if (errors.length) failures.push(`${scenario.name} #${repeat}: ${errors.join(' | ')}`);
        const timestamps = raw.frames.filter(timestamp => timestamp >= raw.startMark && timestamp <= raw.endMark);
        let frame = null;
        if (timestamps.length < 2) failures.push(`${scenario.name} #${repeat}: only ${timestamps.length} frames sampled`);
        else frame = summarize(frameIntervals(timestamps));
        const tasks = raw.longTasks.filter(task => task.start >= raw.startMark && task.start <= raw.endMark);
        sessions.push({
          scenario: scenario.name, repeat, frames: timestamps.length, seconds: (raw.endMark - raw.startMark) / 1000,
          frame, longTasks: tasks.length, maxLongTask: tasks.reduce((max, task) => Math.max(max, task.duration), 0),
          taskDuration: seconds(before, after, 'TaskDuration'), scriptDuration: seconds(before, after, 'ScriptDuration'),
          layoutDuration: seconds(before, after, 'LayoutDuration'), threads: counts,
          clicks: raw.clicks.filter(click => click.ms >= 0), longTasksSupported: raw.longTasksSupported,
        });
        if (profile) {
          profiles.push({ scenario: scenario.name, functions: topFunctions(profile) });
          await writeFile(join(rawDir, `${scenario.name}.cpuprofile`), JSON.stringify(profile));
        }
        await writeFile(join(rawDir, `${scenario.name}-r${repeat}.json`), JSON.stringify({ raw, counts, actions }, null, 2));
        if (frame) console.log(`${scenario.name} #${repeat}: ${timestamps.length} frames, fps ${(1000 / frame.mean).toFixed(1)}, p95 ${frame.p95.toFixed(1)} ms, ${tasks.length} long tasks, clicks ${raw.clicks.length}.`);
      }
    }

    const groups = new Map();
    for (const session of sessions) groups.set(session.scenario, [...(groups.get(session.scenario) ?? []), session]);
    const scenarios = [...groups].map(([scenario, list]) => {
      const repeats = list.map(entry => ({ frames: entry.frames, seconds: entry.seconds, frame: entry.frame }));
      const mean = values => values.reduce((total, value) => total + value, 0) / values.length;
      return {
        scenario, repeats: list.length, byRepeat: repeats,
        longTasks: list.reduce((total, entry) => total + entry.longTasks, 0),
        maxLongTask: Math.max(0, ...list.map(entry => entry.maxLongTask)),
        taskDuration: mean(list.map(entry => entry.taskDuration ?? 0)),
        scriptDuration: mean(list.map(entry => entry.scriptDuration ?? 0)),
        layoutDuration: mean(list.map(entry => entry.layoutDuration ?? 0)),
        threads: list[0].threads,
        clicks: list.flatMap(entry => entry.clicks),
      };
    });
    const summary = { revision, runId, options, environment: env, scenarios, sessions, profiles, failures };
    await writeFile(join(runDir, 'summary.json'), JSON.stringify(summary, null, 2));
    await writeFile(join(runDir, 'environment.json'), JSON.stringify(env, null, 2));
    console.log('\n' + markdown(summary));
    console.log(`Raw artifacts: ${runDir}`);
    if (failures.length) {
      console.error('Validation failures:');
      for (const failure of failures) console.error(`- ${failure}`);
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await new Promise(resolvePromise => server.close(resolvePromise));
  }
}

main().catch(error => { console.error(error instanceof Error ? error.stack ?? error.message : error); process.exitCode = 1; });

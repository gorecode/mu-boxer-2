#!/usr/bin/env node
// Isolated production-build measurement of the browser fight. Usage from scene-lab:
//   npm run perf:fight -- [--port 4381] [--repeats 3] [--cpu-throttle 1] [--network none|fast3g]
// Writes raw frame/resource samples under scene-lab/.perf/<run>/, prints a markdown summary,
// and exits non-zero when the build, server, browser capture, or scenario validation fails.
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { cpus, loadavg, platform, release, totalmem } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aggregateSessions, summarizeSession, validateLoad } from './stats.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SCENE_LAB = resolve(HERE, '../..');
export const BASE_PATH = '/mu-boxer/';
export const VIEWPORT = { width: 1600, height: 900 };
export const LAUNCH_ARGS = ['--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows', '--enable-precise-memory-info'];

const SCENARIOS = [
  {
    name: 'idle-walk', mode: 'fixed', duration: 6, difficulty: 'street',
    schedule: [
      { t: .2, type: 'down', code: 'KeyD' }, { t: 1.2, type: 'up', code: 'KeyD' },
      { t: 1.5, type: 'down', code: 'KeyA' }, { t: 2.5, type: 'up', code: 'KeyA' },
      { t: 2.8, type: 'down', code: 'KeyD' }, { t: 3.8, type: 'up', code: 'KeyD' },
    ],
    requireWalk: true,
  },
  { name: 'exchange', mode: 'boxer', duration: 8, close: 190, attackEvery: .30, attacks: ['KeyJ', 'KeyJ', 'KeyK', 'KeyN'], requireWorkerDamage: true },
  { name: 'contact-burst', mode: 'boxer', duration: 8, close: 150, attackEvery: .28, attacks: ['KeyK', 'KeyN', 'KeyJ'], training: true, dummy: 'idle', requireWorkerDamage: true },
  { name: 'worker-spin', mode: 'stand', duration: 6, requireWorkerAction: 'spin' },
  { name: 'ko', mode: 'boxer', duration: 45, close: 170, attackEvery: .24, attacks: ['KeyK', 'KeyK', 'KeyJ'], difficulty: 'warmup', stopPhases: ['win', 'loss', 'draw'], requireEnding: true },
  { name: 'restart-cycles', mode: 'restart', cycles: 3, fightFor: 1.2, pauseFor: .4, resumeFor: .8, tailFor: .8 },
];

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.txt': 'text/plain; charset=utf-8',
};

function usage() {
  console.log(`Usage: npm run perf:fight -- [options]

  --port <number>        isolated preview port (default 4381)
  --repeats <number>     repeats of every workload (default 3)
  --cpu-throttle <rate>  CDP CPU slowdown multiplier (default 1, no throttling)
  --network <profile>    none | fast3g (default none)
  --help                 print this text`);
}

function parseOptions(argv) {
  const options = { port: 4381, repeats: 3, cpuThrottle: 1, network: 'none' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { usage(); process.exit(0); }
    else if (arg === '--port') options.port = Number(argv[++i]);
    else if (arg === '--repeats') options.repeats = Number(argv[++i]);
    else if (arg === '--cpu-throttle') options.cpuThrottle = Number(argv[++i]);
    else if (arg === '--network') options.network = String(argv[++i]);
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) throw new RangeError('--port must be an integer between 1024 and 65535.');
  if (!Number.isInteger(options.repeats) || options.repeats < 1 || options.repeats > 20) throw new RangeError('--repeats must be an integer between 1 and 20.');
  if (!Number.isFinite(options.cpuThrottle) || options.cpuThrottle < 1 || options.cpuThrottle > 20) throw new RangeError('--cpu-throttle must be between 1 and 20.');
  if (!['none', 'fast3g'].includes(options.network)) throw new RangeError('--network must be "none" or "fast3g".');
  return options;
}

export function git(args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('git', args, { cwd: SCENE_LAB, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolvePromise(stdout.trim()) : reject(new Error(`git ${args.join(' ')} failed: ${stderr.trim()}`)));
  });
}

export async function collectEnvironment(revision, dirty) {
  const cpu = cpus();
  return {
    revision, dirty,
    capturedAt: new Date().toISOString(),
    node: process.version,
    os: `${platform()} ${release()} (${process.arch})`,
    cpu: cpu[0]?.model?.trim() ?? 'unknown', cores: cpu.length,
    memoryGb: Number((totalmem() / 1024 ** 3).toFixed(1)),
    loadAverage: loadavg().map(value => Number(value.toFixed(2))),
    viewport: VIEWPORT, deviceScaleFactor: 1,
    server: { basePath: BASE_PATH, httpCompression: false, htmlCache: 'no-store', assetCache: 'public, max-age=31536000, immutable' },
    launchArgs: LAUNCH_ARGS,
  };
}

export async function buildPreview(runDir) {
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
  if (!existsSync(join(distDir, 'fight.html'))) throw new Error('Build output has no fight.html.');
  return { distDir, seconds: (Date.now() - started) / 1000 };
}

export function startServer(distDir, port) {
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      if (!pathname.startsWith(BASE_PATH)) throw new Error('Outside base path.');
      let relative = pathname.slice(BASE_PATH.length) || 'index.html';
      if (relative.endsWith('/')) relative += 'index.html';
      if (relative.split('/').includes('..')) throw new Error('Unsafe path.');
      const file = join(distDir, relative);
      const info = await stat(file);
      if (!info.isFile()) throw new Error('Not a file.');
      const headers = {
        'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': file.endsWith('.html') ? 'no-store' : 'public, max-age=31536000, immutable',
      };
      const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
      headers.ETag = etag;
      if (request.headers['if-none-match'] === etag) { response.writeHead(304, headers); response.end(); return; }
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

async function applyThrottling(cdp, options) {
  if (options.cpuThrottle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: options.cpuThrottle });
  if (options.network === 'fast3g') {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 150,
      downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8,
    });
  }
}

async function collectMetrics(cdp, collectGarbage = true) {
  try { if (collectGarbage) await cdp.send('HeapProfiler.collectGarbage'); } catch { /* heap profiler may be unavailable */ }
  try {
    const { metrics } = await cdp.send('Performance.getMetrics');
    return Object.fromEntries(metrics.map(metric => [metric.name, metric.value]));
  } catch { return null; }
}

function instrument(config) {
  const state = window.__fightPerf = {
    scenario: config.name, frames: [], longTasks: [], longTasksSupported: false,
    readyAt: 0, startedAt: performance.now(), startMark: 0, endMark: 0, ended: false, endReason: null,
    fightStart: null, endFightTime: null, phases: [], endingStages: [],
    observedPlayer: [], observedWorker: [], playerXMin: null, playerXMax: null,
    driverCostMs: 0, cycles: [], final: null, errors: [], maxSameCallbackPerFrame: 0,
    resourcesAtStart: null, resourcesAtEnd: null,
  };
  const nativeRaf = window.requestAnimationFrame.bind(window);
  let lastRecorded = -1, frameCallback = null, frameRepeats = 0;
  window.requestAnimationFrame = callback => nativeRaf(now => {
    if (now !== lastRecorded) { lastRecorded = now; state.frames.push(now); frameCallback = null; frameRepeats = 0; }
    if (callback === frameCallback) frameRepeats += 1;
    else { frameCallback = callback; frameRepeats = 1; }
    state.maxSameCallbackPerFrame = Math.max(state.maxSameCallbackPerFrame, frameRepeats);
    callback(now);
  });
  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) state.longTasks.push({ start: entry.startTime, duration: entry.duration });
    }).observe({ type: 'longtask', buffered: true });
    state.longTasksSupported = true;
  } catch { state.longTasksSupported = false; }
  const canvas = () => document.getElementById('arena');
  const markReady = () => {
    if (state.readyAt) return;
    const element = canvas();
    if (element && element.dataset.loaded === 'true') state.readyAt = performance.now();
  };
  try {
    new MutationObserver(markReady).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-loaded'] });
  } catch { /* the driver loop still detects readiness */ }
  const text = selector => document.querySelector(selector)?.textContent ?? null;
  const held = new Set();
  const dispatch = (type, code) => document.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true }));
  const press = code => { dispatch('keydown', code); dispatch('keyup', code); };
  const hold = code => { if (!held.has(code)) { held.add(code); dispatch('keydown', code); } };
  const release = code => { if (held.has(code)) { held.delete(code); dispatch('keyup', code); } };
  let started = false, startMark = 0, fightStart = 0, nextAttack = 0, attackIndex = 0;
  let restart = null;
  const finish = reason => {
    if (state.ended) return;
    state.ended = true; state.endReason = reason; state.endMark = performance.now();
    state.resourcesAtEnd = performance.getEntriesByType('resource').length;
    const element = canvas();
    if (element) {
      state.endFightTime = Number(element.dataset.time);
      state.final = {
        phase: element.dataset.phase, playerHp: text('#player-hp'), workerHp: text('#worker-hp'), timer: text('#timer'),
        playerX: Number(element.dataset.playerX), workerX: Number(element.dataset.workerX),
        playerAction: element.dataset.playerAction, workerAction: element.dataset.workerAction,
        ending: element.dataset.ending, endingReason: element.dataset.endingReason,
      };
    }
    for (const code of [...held]) release(code);
  };
  const loop = () => {
    const startedAt = performance.now();
    const element = canvas();
    if (element) {
      markReady();
      const phase = element.dataset.phase;
      if (phase && !state.phases.includes(phase)) state.phases.push(phase);
      const playerAction = element.dataset.playerAction, workerAction = element.dataset.workerAction;
      if (playerAction && !state.observedPlayer.includes(playerAction)) state.observedPlayer.push(playerAction);
      if (workerAction && !state.observedWorker.includes(workerAction)) state.observedWorker.push(workerAction);
      const stage = element.dataset.ending;
      if (stage && !state.endingStages.includes(stage)) state.endingStages.push(stage);
      const playerX = Number(element.dataset.playerX);
      if (Number.isFinite(playerX)) {
        state.playerXMin = state.playerXMin === null ? playerX : Math.min(state.playerXMin, playerX);
        state.playerXMax = state.playerXMax === null ? playerX : Math.max(state.playerXMax, playerX);
      }
      if (!started && phase === 'fighting') {
        started = true; startMark = performance.now(); state.startMark = startMark;
        fightStart = Number(element.dataset.time); state.fightStart = fightStart;
        state.resourcesAtStart = performance.getEntriesByType('resource').length;
      }
      if (started && !state.ended) {
        const fightTime = Number(element.dataset.time);
        const elapsed = fightTime - fightStart;
        if (config.mode === 'fixed') {
          for (const entry of config.schedule) {
            if (entry.fired || elapsed < entry.t) continue;
            entry.fired = true;
            if (entry.type === 'press') press(entry.code);
            else if (entry.type === 'down') hold(entry.code);
            else release(entry.code);
          }
          if (elapsed >= config.duration) finish('duration');
        } else if (config.mode === 'stand') {
          if (elapsed >= config.duration) finish('duration');
        } else if (config.mode === 'boxer') {
          const workerX = Number(element.dataset.workerX), distance = Math.abs(workerX - playerX);
          const toward = workerX > playerX ? 'KeyD' : 'KeyA', away = toward === 'KeyD' ? 'KeyA' : 'KeyD';
          if (distance > config.close) { hold(toward); release(away); }
          else {
            release(toward); release(away);
            if (elapsed >= nextAttack) {
              press(config.attacks[attackIndex % config.attacks.length]);
              attackIndex++; nextAttack = elapsed + config.attackEvery;
            }
          }
          if (config.stopPhases?.includes(phase)) finish(`phase:${phase}`);
          else if (elapsed >= config.duration) finish('duration');
        } else if (config.mode === 'restart') {
          const now = performance.now();
          restart = restart ?? { cycle: 1, stage: 'fight', at: now };
          const since = now - restart.at;
          if (restart.stage === 'fight' && since >= config.fightFor) { press('Escape'); restart = { cycle: restart.cycle, stage: 'pause', at: now }; }
          else if (restart.stage === 'pause' && since >= config.pauseFor) { press('Escape'); restart = { cycle: restart.cycle, stage: 'resume', at: now }; }
          else if (restart.stage === 'resume' && since >= config.resumeFor) {
            press('KeyR'); state.cycles.push({ cycle: restart.cycle, at: now });
            restart = { cycle: restart.cycle, stage: 'countdown', at: now };
          } else if (restart.stage === 'countdown' && phase === 'fighting') {
            restart = restart.cycle >= config.cycles
              ? { cycle: restart.cycle, stage: 'tail', at: now }
              : { cycle: restart.cycle + 1, stage: 'fight', at: now };
          } else if (restart.stage === 'tail' && since >= config.tailFor) finish('duration');
        }
        if (!state.ended && performance.now() - startMark > (config.wallTimeoutMs ?? 90000)) finish('wall-timeout');
      }
    }
    state.driverCostMs += performance.now() - startedAt;
    nativeRaf(loop);
  };
  nativeRaf(loop);
}

async function collectLoad(page, profile) {
  const load = await page.evaluate(() => {
    const navigation = performance.getEntriesByType('navigation')[0];
    const art = performance.getEntriesByType('resource').filter(entry => entry.name.includes('/art/fight/'));
    return {
      readyMs: window.__fightPerf?.readyAt ?? 0,
      domContentLoadedMs: navigation?.domContentLoadedEventEnd ?? 0,
      loadMs: navigation?.loadEventEnd ?? 0,
      totalRequests: performance.getEntriesByType('resource').length,
      resources: art.map(entry => ({
        name: entry.name.split('/art/fight/')[1] ?? entry.name,
        transferSize: entry.transferSize, encodedBodySize: entry.encodedBodySize,
        decodedBodySize: entry.decodedBodySize, duration: entry.duration, startTime: entry.startTime,
      })),
    };
  });
  const rgbEstimateBytes = await page.evaluate(async () => {
    try {
      const response = await fetch('./art/fight/manifest.json', { cache: 'force-cache' });
      const manifest = await response.json();
      let bytes = 0;
      for (const frames of Object.values(manifest)) {
        if (!Array.isArray(frames)) continue;
        for (const frame of frames) bytes += frame.width * frame.height * 4;
      }
      return bytes;
    } catch { return null; }
  });
  return { profile, ...load, rgbEstimateBytes, jsHeapBytes: null };
}

function formatMarkdown(summary) {
  const lines = [];
  lines.push(`### Загрузка (${summary.environment.revision.slice(0, 12)}${summary.environment.dirty ? ', dirty' : ''})`, '');
  lines.push('| Профиль | Управление доступно, мс | DOMContentLoaded, мс | Запросов art | transfer, КБ | cache hits | JS heap, МБ | RGBA-оценка, МБ |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const load of summary.loads) {
    const transfer = load.resources.reduce((total, resource) => total + resource.transferSize, 0);
    const cacheHits = load.resources.filter(resource => resource.transferSize === 0).length;
    lines.push(`| ${load.profile} #${load.repeat ?? 1} | ${load.readyMs.toFixed(0)} | ${load.domContentLoadedMs.toFixed(0)} | ${load.resources.length} | ${(transfer / 1024).toFixed(0)} | ${cacheHits} | ${load.jsHeapBytes === null ? 'не измерено' : (load.jsHeapBytes / 1024 / 1024).toFixed(1)} | ${load.rgbEstimateBytes === null ? 'не измерено' : (load.rgbEstimateBytes / 1024 / 1024).toFixed(1)} |`);
  }
  lines.push('', '### Нагрузки', '');
  lines.push('| Сценарий | Повторов | Кадров | p50, мс | p95, мс | p99, мс | max, мс | Long tasks | Симуляция, с |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const scenario of summary.scenarios) {
    const seconds = scenario.byRepeat.reduce((total, repeat) => total + repeat.seconds, 0) / Math.max(1, scenario.repeats);
    const measured = summary.sessions.some(session => session.scenario === scenario.scenario && session.longTasksSupported);
    const max = Math.max(...scenario.byRepeat.map(repeat => repeat.frame.max)).toFixed(1);
    lines.push(`| ${scenario.scenario} | ${scenario.repeats} | ${scenario.frames} | ${scenario.byRepeat.map(repeat => repeat.frame.p50.toFixed(1)).join(' / ')} | ${scenario.byRepeat.map(repeat => repeat.frame.p95.toFixed(1)).join(' / ')} | ${scenario.byRepeat.map(repeat => repeat.frame.p99.toFixed(1)).join(' / ')} | ${max} | ${measured ? scenario.longTasks : 'не измерено'} | ${seconds.toFixed(1)} |`);
  }
  lines.push('', `Итог: ${summary.failures.length ? `НЕВАЛИДНО (${summary.failures.length})` : 'все сценарии валидны'}.`, '');
  return lines.join('\n');
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const revision = await git(['rev-parse', 'HEAD']);
  const dirty = (await git(['status', '--porcelain'])).length > 0;
  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  const runDir = join(SCENE_LAB, '.perf', runId);
  const rawDir = join(runDir, 'raw');
  await mkdir(rawDir, { recursive: true });
  const environment = await collectEnvironment(revision, dirty);
  const url = `http://127.0.0.1:${options.port}${BASE_PATH}fight.html`;
  const failures = [];
  const sessions = [];
  const rawResults = [];
  let server, browser;
  try {
    console.log(`Revision ${revision}${dirty ? ' (dirty working tree)' : ''}`);
    console.log('Building isolated production preview…');
    const build = await buildPreview(runId);
    environment.buildSeconds = Number(build.seconds.toFixed(1));
    console.log(`Build ready in ${build.seconds.toFixed(1)} s; serving on 127.0.0.1:${options.port}.`);
    server = await startServer(build.distDir, options.port);
    browser = await chromium.launch({
      headless: true,
      executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
      args: LAUNCH_ARGS,
    });
    environment.chrome = browser.version();
    environment.launchMode = 'headless';
    environment.cpuThrottle = options.cpuThrottle;
    environment.networkProfile = options.network;
    try {
      const browserCdp = await browser.newBrowserCDPSession();
      const info = await browserCdp.send('SystemInfo.getInfo');
      environment.systemGpu = (info.gpu?.devices ?? []).map(device => device.auxAttributes?.glRenderer ?? device.deviceString).filter(Boolean).join('; ') || null;
    } catch { environment.systemGpu = null; }

    const loads = [];
    for (let loadRepeat = 1; loadRepeat <= options.repeats; loadRepeat++) {
      const loadContext = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, locale: 'ru-RU' });
      loadContext.on('page', page => page.on('pageerror', error => failures.push(`load page error: ${error.message}`)));
      await loadContext.addInitScript(instrument, { name: 'load', mode: 'none' });
      const loadPage = await loadContext.newPage();
      const loadCdp = await loadContext.newCDPSession(loadPage);
      await loadCdp.send('Performance.enable').catch(() => {});
      await applyThrottling(loadCdp, options);
      if (environment.webglRenderer === undefined) {
        environment.webglRenderer = await loadPage.evaluate(() => {
          const canvas = document.createElement('canvas');
          const gl = canvas.getContext('webgl');
          if (!gl) return null;
          const extension = gl.getExtension('WEBGL_debug_renderer_info');
          return String(extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
        }).catch(() => null);
        environment.gpu = environment.systemGpu ?? environment.webglRenderer;
      }
      for (const profile of ['cold', 'warm']) {
        if (profile === 'cold') {
          await loadPage.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        } else {
          await loadPage.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        }
        await loadPage.waitForFunction(() => window.__fightPerf?.readyAt > 0, null, { timeout: 60000 });
        await loadPage.waitForFunction(() => document.querySelector('#start')?.textContent?.includes('НАЧАТЬ БОЙ'), null, { timeout: 60000 });
        const load = await collectLoad(loadPage, profile);
        load.repeat = loadRepeat;
        load.jsHeapBytes = (await collectMetrics(loadCdp))?.JSHeapUsedSize ?? null;
        validateLoad(load);
        loads.push(load);
        console.log(`${profile} #${loadRepeat} load: controls in ${load.readyMs.toFixed(0)} ms, art requests ${load.resources.length}, transfer ${(load.resources.reduce((total, resource) => total + resource.transferSize, 0) / 1024).toFixed(0)} KB.`);
      }
      await loadContext.close();
    }

    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, locale: 'ru-RU' });
    for (const scenario of SCENARIOS) {
      for (let repeat = 1; repeat <= options.repeats; repeat++) {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(instrument, { ...scenario, name: scenario.name });
        const cdp = await context.newCDPSession(page);
        await cdp.send('Performance.enable').catch(() => {});
        await applyThrottling(cdp, options);
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => document.querySelector('#start')?.textContent?.includes('НАЧАТЬ БОЙ'), null, { timeout: 60000 });
        if (scenario.training) {
          await page.check('#training-mode');
          await page.selectOption('#training-dummy', scenario.dummy ?? 'idle');
        }
        if (scenario.difficulty) await page.selectOption('#difficulty', scenario.difficulty);
        const beforeMetrics = await collectMetrics(cdp);
        await page.click('#start');
        const timeoutMs = (scenario.duration ?? 90) * 2000 + 30000;
        const cycleMetrics = [];
        if (scenario.mode === 'restart') {
          const deadline = Date.now() + timeoutMs;
          let seen = 0;
          for (;;) {
            if (await page.evaluate(() => window.__fightPerf?.ended === true)) break;
            const cycles = await page.evaluate(() => window.__fightPerf?.cycles?.length ?? 0);
            if (cycles > seen) {
              seen = cycles;
              cycleMetrics.push({ cycle: cycles, metrics: await collectMetrics(cdp, false) });
            }
            if (Date.now() > deadline) throw new Error(`${scenario.name} repeat ${repeat}: timeout waiting for lifecycle cycles.`);
            await new Promise(done => setTimeout(done, 100));
          }
        } else {
          await page.waitForFunction(() => window.__fightPerf?.ended === true, null, { timeout: timeoutMs });
        }
        const afterMetrics = await collectMetrics(cdp);
        const raw = await page.evaluate(() => JSON.parse(JSON.stringify(window.__fightPerf)));
        await page.close();
        const frames = raw.frames.filter(timestamp => timestamp >= raw.startMark && timestamp <= raw.endMark);
        if (frames.length < 10) failures.push(`${scenario.name} repeat ${repeat}: only ${frames.length} frame callbacks in the measured window.`);
        if (!/^(duration|phase:)/.test(raw.endReason ?? '')) failures.push(`${scenario.name} repeat ${repeat}: scenario ended with "${raw.endReason}" instead of completing.`);
        if (errors.length) failures.push(`${scenario.name} repeat ${repeat}: page errors: ${errors.join(' | ')}`);
        if (raw.errors.length) failures.push(`${scenario.name} repeat ${repeat}: instrumentation: ${raw.errors.join(' | ')}`);
        if (scenario.requireWorkerAction && !raw.observedWorker.includes(scenario.requireWorkerAction)) failures.push(`${scenario.name} repeat ${repeat}: worker never performed "${scenario.requireWorkerAction}" (saw ${raw.observedWorker.join(', ') || 'nothing'}).`);
        if (scenario.requireWalk) {
          const walked = (raw.playerXMax ?? 0) - (raw.playerXMin ?? 0);
          if (!(walked > 20)) failures.push(`${scenario.name} repeat ${repeat}: player barely moved (${walked.toFixed(1)} px).`);
        }
        if (scenario.requireWorkerDamage) {
          const hp = Number(String(raw.final?.workerHp ?? '').split('/')[0]);
          if (!(hp < 120)) failures.push(`${scenario.name} repeat ${repeat}: worker took no damage (HP ${raw.final?.workerHp}).`);
        }
        if (scenario.requireEnding && !raw.phases.includes('ending')) failures.push(`${scenario.name} repeat ${repeat}: fight never reached the ending stage.`);
        if (scenario.mode === 'restart' && raw.cycles.length !== scenario.cycles) failures.push(`${scenario.name} repeat ${repeat}: expected ${scenario.cycles} restart cycles, saw ${raw.cycles.length}.`);
        const session = {
          scenario: scenario.name, repeat,
          meta: {
            revision, startedAt: new Date().toISOString(), chrome: environment.chrome,
            platform: platform(), viewport: VIEWPORT, gpu: environment.gpu, jsHeapBytes: afterMetrics?.JSHeapUsedSize ?? null,
          },
          frames, longTasks: raw.longTasks, longTasksSupported: raw.longTasksSupported,
        };
        let summary = null;
        try { summary = summarizeSession(session); } catch (error) { failures.push(`${scenario.name} repeat ${repeat}: ${error.message}`); }
        if (summary) sessions.push(session);
        rawResults.push({ scenario: scenario.name, repeat, session: summary, observedPlayer: raw.observedPlayer, observedWorker: raw.observedWorker, phases: raw.phases, endingStages: raw.endingStages, cycles: raw.cycles, cycleMetrics, final: raw.final, endReason: raw.endReason, driverCostMs: raw.driverCostMs, capturedSeconds: (raw.endMark - raw.startMark) / 1000, longTaskCount: raw.longTasks.length, longTasksSupported: raw.longTasksSupported, maxSameCallbackPerFrame: raw.maxSameCallbackPerFrame, resourcesAtStart: raw.resourcesAtStart, resourcesAtEnd: raw.resourcesAtEnd, pageErrors: errors, metrics: { before: beforeMetrics, after: afterMetrics } });
        await writeFile(join(rawDir, `${scenario.name}-r${repeat}.json`), JSON.stringify({ ...raw, framesWindow: frames.length, errors }, null, 2));
        if (summary) console.log(`${scenario.name} #${repeat}: ${summary.frames} frames, p50 ${summary.frame.p50.toFixed(1)} ms, p95 ${summary.frame.p95.toFixed(1)} ms, p99 ${summary.frame.p99.toFixed(1)} ms, ${raw.longTasks.length} long tasks.`);
        if (scenario.mode === 'restart') {
          const listeners = [beforeMetrics?.JSEventListeners, ...cycleMetrics.map(entry => entry.metrics?.JSEventListeners), afterMetrics?.JSEventListeners];
          console.log(`restart lifecycle: listeners ${listeners.join(' -> ')}, resources ${raw.resourcesAtStart} -> ${raw.resourcesAtEnd}, duplicated rAF callbacks/frame ${raw.maxSameCallbackPerFrame}.`);
        }
      }
    }
    await context.close();

    const scenarios = aggregateSessions(sessions);
    const summary = { revision, runId, options, environment, loads, scenarios, sessions: rawResults, failures };
    await writeFile(join(runDir, 'summary.json'), JSON.stringify(summary, null, 2));
    await writeFile(join(runDir, 'environment.json'), JSON.stringify(environment, null, 2));
    console.log('\n' + formatMarkdown(summary));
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

const direct = (() => {
  try { return resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url); } catch { return false; }
})();
if (direct) main().catch(error => { console.error(error instanceof Error ? error.stack ?? error.message : error); process.exitCode = 1; });

#!/usr/bin/env node
// Isolated production-build measurement of the browser fight input-to-draw path. Usage from scene-lab:
//   npm run perf:latency -- [--port 4382] [--repeats 3] [--cpu-throttle 6] [--hosts standalone,game]
// Writes raw episodes and a summary under scene-lab/.perf/<run>/latency/, prints markdown, and exits
// non-zero when a required host/facing/move cell has no visible sample or the page failed.
// Report schema v2 (issue #246): episodes carry a trace id, and `visible` latency is attributed
// through the model's consumption report; v1 (issue #224) attributed the oldest pending sample.
export const LATENCY_SCHEMA_VERSION = 2;
import { chromium } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { platform, release } from 'node:os';
import { join } from 'node:path';
import { buildPreview, collectEnvironment, git, LAUNCH_ARGS, SCENE_LAB, startServer, VIEWPORT } from './measure.mjs';
import { percentile, summarizeLatency } from '../../src/fight/input-latency.ts';

const MOVES = [
  // A light press alternates hands, so the neutral light of either facing is jab or cross.
  { id: 'light', setup: [], press: 'KeyJ', request: 'light', actions: ['jab', 'cross'] },
  { id: 'heavy', setup: [], press: 'KeyK', request: 'heavy', actions: ['heavy'] },
  { id: 'upper', setup: ['KeyS'], press: 'KeyK', request: 'heavy', actions: ['upper'] },
];
const OFFSETS = [2, 7, 12];

function usage() {
  console.log(`Usage: npm run perf:latency -- [options]

  --port <number>          isolated preview port (default 4382)
  --repeats <number>       visible samples per host/facing/move (default 3)
  --attempts <number>      maximum attempts per sample (default 4)
  --cpu-throttle <rate>    CDP CPU slowdown multiplier for the synthetic pass (default 6)
  --hosts <list>           standalone,game or both (default standalone,game)
  --help                   print this text`);
}

function parseOptions(argv) {
  const options = { port: 4382, repeats: 3, attempts: 4, cpuThrottle: 6, hosts: ['standalone', 'game'] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { usage(); process.exit(0); }
    else if (arg === '--port') options.port = Number(argv[++i]);
    else if (arg === '--repeats') options.repeats = Number(argv[++i]);
    else if (arg === '--attempts') options.attempts = Number(argv[++i]);
    else if (arg === '--cpu-throttle') options.cpuThrottle = Number(argv[++i]);
    else if (arg === '--hosts') options.hosts = String(argv[++i]).split(',').filter(Boolean);
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) throw new RangeError('--port must be an integer between 1024 and 65535.');
  for (const key of ['repeats', 'attempts']) if (!Number.isInteger(options[key]) || options[key] < 1 || options[key] > 20) throw new RangeError(`--${key} must be an integer between 1 and 20.`);
  if (!Number.isFinite(options.cpuThrottle) || options.cpuThrottle < 1 || options.cpuThrottle > 20) throw new RangeError('--cpu-throttle must be between 1 and 20.');
  if (!options.hosts.length || options.hosts.some(host => !['standalone', 'game'].includes(host))) throw new RangeError('--hosts must list standalone and/or game.');
  return options;
}

const sleep = ms => new Promise(done => setTimeout(done, ms));
const arena = page => page.locator('#arena');
async function attr(page, name) { return arena(page).getAttribute(`data-${name}`); }
async function readSnapshot(page) {
  return page.evaluate(() => {
    const state = window.__fightLatency;
    return typeof state?.read === 'function' ? state.read() : null;
  });
}
async function optIn(page, active, label) {
  await page.evaluate(([next, value]) => {
    const state = window.__fightLatency;
    if (!state) throw new Error('Latency opt-in object is missing.');
    state.label = value;
    state.active = next;
  }, [active, label]);
}

function frameInstrument() {
  const state = { origin: performance.timeOrigin, frames: [] };
  const native = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = callback => native(now => { state.frames.push(now); callback(now); });
  window.__latencyFrames = state;
}
function latencyConfig() {
  window.__fightLatency = { active: false, label: '', expireMs: 2500 };
}

async function waitReady(page, facing) {
  await page.waitForFunction(expected => {
    const canvas = document.querySelector('#arena');
    if (!canvas || canvas.dataset.phase !== 'fighting') return false;
    if (canvas.dataset.playerAction || canvas.dataset.playerReaction || canvas.dataset.workerReaction) return false;
    if (Number(canvas.dataset.playerY) !== 0 || Number(canvas.dataset.workerY) !== 0) return false;
    if (Number(canvas.dataset.playerStop) !== 0 || Number(canvas.dataset.playerDodge) !== 0) return false;
    return expected === null || canvas.dataset.playerFacing === String(expected);
  }, facing ?? null, { timeout: 30_000 });
  await sleep(80);
}

async function waitForFight(page) {
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#arena');
    return !!canvas && canvas.dataset.phase === 'fighting' && typeof window.__fightLatency?.read === 'function';
  }, null, { timeout: 60_000 });
}

/** Waits for the next completed frame and then for the requested offset in the page. */
async function frameOffset(page, offsetMs) {
  await page.evaluate(offset => new Promise(done => requestAnimationFrame(() => setTimeout(done, offset))), offsetMs);
}

async function waitForNewEpisode(page, before, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  let episode = null;
  for (;;) {
    const snapshot = await readSnapshot(page);
    episode = snapshot?.episodes?.find(entry => entry.id > before) ?? null;
    if (episode && episode.outcome !== 'pending') return episode;
    if (Date.now() > deadline) return episode;
    await sleep(20);
  }
}

async function measureOnce(page, spec, label, offsetMs) {
  await waitReady(page);
  for (const key of spec.setup) await page.keyboard.down(key);
  if (spec.setup.length) await sleep(120);
  await optIn(page, true, label);
  await sleep(80);
  const snapshot = await readSnapshot(page);
  const before = Math.max(0, ...(snapshot?.episodes ?? []).map(episode => episode.id));
  await frameOffset(page, offsetMs);
  await page.keyboard.down(spec.press);
  await sleep(25);
  await page.keyboard.up(spec.press);
  const episode = await waitForNewEpisode(page, before);
  await optIn(page, false, label);
  for (const key of spec.setup) await page.keyboard.up(key);
  return { episode, label, request: spec.request, expectedActions: spec.actions };
}

async function closeDistance(page, target = 260) {
  for (let guard = 0; guard < 120; guard++) {
    const playerX = Number(await attr(page, 'player-x'));
    const workerX = Number(await attr(page, 'worker-x'));
    if (Math.abs(workerX - playerX) <= target) return true;
    const key = workerX > playerX ? 'KeyD' : 'KeyA';
    await page.keyboard.down(key);
    await sleep(60);
    await page.keyboard.up(key);
    if (await attr(page, 'phase') !== 'fighting') return false;
  }
  return false;
}

/**
 * The only ordinary-game way for the player to change sides: a landed heel slide
 * transfers the worker behind the player. It is real keyboard play, retried
 * until the facing flips or the budget ends; the flip itself is not measured.
 */
async function flipFacing(page) {
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      await waitReady(page, 1);
      await closeDistance(page);
      await page.keyboard.down('KeyA'); await sleep(35); await page.keyboard.up('KeyA');
      await sleep(45);
      await page.keyboard.down('KeyD'); await sleep(35); await page.keyboard.up('KeyD');
      await sleep(35);
      await page.keyboard.down('KeyN'); await sleep(30); await page.keyboard.up('KeyN');
      await sleep(1400);
      if (Number(await attr(page, 'player-facing')) === -1) {
        for (let guard = 0; guard < 20; guard++) {
          const playerX = Number(await attr(page, 'player-x'));
          const workerX = Number(await attr(page, 'worker-x'));
          if (Math.abs(workerX - playerX) >= 360) break;
          await page.keyboard.down('KeyD');
          await sleep(80);
          await page.keyboard.up('KeyD');
        }
        await waitReady(page, -1);
        return true;
      }
    } catch { /* A paused or ended fight is retried by the same loop. */ }
    await sleep(600);
  }
  return false;
}

async function runHostMatrix(page, hostLabel, records, failures, plan) {
  await waitForFight(page);
  for (const facing of plan.sides) {
    if (facing === -1) {
      const flipped = await flipFacing(page);
      if (!flipped) {
        failures.push(`${hostLabel}: could not flip the player facing to -1; the other side has no samples.`);
        break;
      }
    }
    for (const spec of MOVES) {
      let visible = 0;
      const label = `${hostLabel}|facing-${facing}|${spec.id}`;
      for (let attempt = 1; attempt <= plan.attempts && visible < plan.repeats; attempt++) {
        const repeat = visible + 1;
        try {
          const record = await measureOnce(page, spec, label, OFFSETS[(repeat - 1) % OFFSETS.length]);
          record.repeat = repeat;
          record.attempt = attempt;
          if (!record.episode) record.missing = 'no-record';
          else if (record.episode.outcome === 'pending') record.missing = 'timeout';
          else if (record.episode.condition !== 'ready') {
            // A hit/stun/hitstop wait is a separate condition, not input latency.
            record.notReady = record.episode.condition;
            record.episode = { ...record.episode, label: `${label}|not-ready:${record.episode.condition}` };
          } else if (record.episode.outcome === 'visible' && !spec.actions.includes(record.episode.action ?? '')) {
            record.notReady = `unexpected-action:${record.episode.action}`;
            record.episode = { ...record.episode, label: `${label}|unexpected-action` };
          } else if (record.episode.outcome === 'no-draw' && record.episode.reason === 'action-ended') {
            // A hit ended the action before its first changed drawing; expected gameplay, not input loss.
            record.notReady = 'interrupted';
            record.episode = { ...record.episode, label: `${label}|interrupted` };
          } else if (record.episode.outcome === 'visible') visible++;
          records.push(record);
        } catch (error) {
          records.push({ label, repeat, attempt, request: spec.request, expectedActions: spec.actions, episode: null, missing: error.message });
        }
        await page.waitForFunction(() => {
          const canvas = document.querySelector('#arena');
          return canvas?.dataset.phase !== 'fighting' || !canvas.dataset.playerAction;
        }, null, { timeout: 10_000 }).catch(() => undefined);
      }
      if (!visible) failures.push(`${label}: no visible sample after ${plan.attempts} attempts.`);
    }

  }
}

/** Keeps the same page and only compares idle frames: no probe / probe off / probe on with no presses. */
async function overheadWindows(context, url) {
  const windows = {};
  for (const mode of ['absent', 'inactive', 'active']) {
    const page = await context.newPage();
    if (mode !== 'absent') await page.addInitScript(latencyConfig);
    await page.addInitScript(frameInstrument);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForFunction(() => document.querySelector('#start')?.textContent?.includes('НАЧАТЬ БОЙ'), null, { timeout: 60_000 });
    if (mode !== 'absent') await page.evaluate(value => { window.__fightLatency.active = value; }, mode === 'active');
    await page.locator('#start').click();
    await page.waitForFunction(() => document.querySelector('#arena').dataset.phase === 'fighting', null, { timeout: 25_000 });
    await page.waitForFunction(() => window.__latencyFrames.frames.length > 10, null, { timeout: 5000 });
    const start = await page.evaluate(() => window.__latencyFrames.frames.length);
    await sleep(2000);
    const frames = await page.evaluate(() => window.__latencyFrames.frames);
    windows[mode] = frameIntervals(frames.slice(start));
    await page.close();
  }
  return windows;
}

function frameIntervals(frames) {
  const intervals = [];
  for (let i = 1; i < frames.length; i++) intervals.push(frames[i] - frames[i - 1]);
  return {
    frames: intervals.length,
    p50: percentile(intervals, 50),
    p95: percentile(intervals, 95),
    p99: percentile(intervals, 99),
    max: intervals.length ? Math.max(...intervals) : null,
    seconds: frames.length ? (frames[frames.length - 1] - frames[0]) / 1000 : 0,
  };
}

function frameOffsetOf(frames, at) {
  if (!frames.length || !Number.isFinite(at)) return null;
  let low = 0, high = frames.length - 1, best = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (frames[middle] <= at) { best = frames[middle]; low = middle + 1; } else high = middle - 1;
  }
  return best === null ? null : at - best;
}

function number(value, digits = 1) {
  return value === null || value === undefined || !Number.isFinite(value) ? '—' : value.toFixed(digits);
}

function groupedSummary(records) {
  const labelled = records.filter(record => record.episode).map(record => ({ ...record.episode, frameOffsetMs: record.offsetMs ?? null }));
  const groups = summarizeLatency(labelled);
  return groups.map(group => {
    const values = labelled.filter(record => record.label === group.label).map(record => record.frameOffsetMs).filter(value => value !== null);
    return { ...group, frameOffset: values.length ? { n: values.length, min: Math.min(...values), median: percentile(values, 50), p95: percentile(values, 95), max: Math.max(...values) } : null };
  });
}

function formatMarkdown(summary) {
  const lines = [];
  lines.push(`### Input → first visibly changed draw (${summary.environment.revision.slice(0, 12)}${summary.environment.dirty ? ', dirty' : ''})`, '');
  lines.push(`Report schema v${LATENCY_SCHEMA_VERSION}: action attribution follows the model's per-step consumption report (trace ids); new outcomes since v1: refused, replaced, blocked, dropped.`, '');
  lines.push(`Chrome ${summary.environment.chrome ?? 'unknown'}; ${summary.environment.os}; ${summary.environment.cpu}; load average ${summary.environment.loadAverage.join(' / ')}; viewport ${VIEWPORT.width}×${VIEWPORT.height}; real wall clock, no fake clock.`, '');
  lines.push('| host / facing / move | n visible | outcomes | actions | total p50 / p95 / max, ms | queue p50, ms | recognition p50 / p95, ms | draw p50 / p95, ms | frame offset p50 / max, ms |');
  lines.push('| --- | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |');
  for (const group of summary.groups) {
    const counts = Object.entries(group.counts).filter(([, count]) => count).map(([outcome, count]) => `${outcome}:${count}`).join(' ');
    const actions = Object.entries(group.actions).map(([action, count]) => `${action}:${count}`).join(' ');
    lines.push(`| ${group.label} | ${group.total?.n ?? 0} | ${counts} | ${actions} | ${number(group.total?.median)} / ${number(group.total?.p95)} / ${number(group.total?.max)} | ${number(group.queue?.median)} | ${number(group.recognition?.median)} / ${number(group.recognition?.p95)} | ${number(group.draw?.median)} / ${number(group.draw?.p95)} | ${number(group.frameOffset?.median)} / ${number(group.frameOffset?.max)} |`);
  }
  lines.push('', 'Frame intervals, ms:', '', '| host / window | frames | p50 | p95 | p99 | max | effective Hz |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const [name, frame] of Object.entries(summary.frames)) {
    lines.push(`| ${name} | ${frame.frames} | ${number(frame.p50)} | ${number(frame.p95)} | ${number(frame.p99)} | ${number(frame.max)} | ${number(frame.p50 ? 1000 / frame.p50 : null)} |`);
  }
  lines.push('', 'Probe overhead over idle frames (standalone, 2 s each):', '', '| probe | frames | p50, ms | p95, ms | max, ms |', '| --- | ---: | ---: | ---: | ---: |');
  for (const [mode, frame] of Object.entries(summary.overhead)) {
    lines.push(`| ${mode} | ${frame.frames} | ${number(frame.p50)} | ${number(frame.p95)} | ${number(frame.max)} |`);
  }
  lines.push('', `Runtime validation: ${summary.failures.length ? `FAILED (${summary.failures.length})` : 'all required cells have visible samples'}.`);
  for (const failure of summary.failures) lines.push(`- ${failure}`);
  return lines.join('\n');
}

async function webglRenderer(page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl');
    if (!gl) return null;
    const extension = gl.getExtension('WEBGL_debug_renderer_info');
    return String(extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  }).catch(() => null);
}

async function measureHost(browser, url, host, hostLabel, options, cdpThrottle = 1, synthetic = null, plan = {}) {
  const matrix = { sides: plan.sides ?? [1, -1], repeats: plan.repeats ?? options.repeats, attempts: plan.attempts ?? options.attempts };
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, locale: 'ru-RU' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(latencyConfig);
  await page.addInitScript(frameInstrument);
  const cdp = await context.newCDPSession(page);
  if (cdpThrottle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cdpThrottle });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  if (cdpThrottle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cdpThrottle }).catch(() => undefined);
  if (host === 'standalone') {
    await page.waitForFunction(() => document.querySelector('#start')?.textContent?.includes('НАЧАТЬ БОЙ'), null, { timeout: 60_000 });
    await page.locator('#start').click();
  } else {
    await reachGameFight(page);
  }
  await waitForFight(page);
  const suite = {
    host, hostLabel, url, throttle: cdpThrottle, synthetic,
    gpu: await webglRenderer(page),
    difficulty: await page.evaluate(() => document.querySelector('#difficulty')?.value ?? 'street'),
    input: 'real Chromium keyboard events via page.keyboard (CDP Input.dispatchKeyEvent)',
    device: 'headless Chrome on the VPS; no physical keyboard or gamepad is claimed',
    records: [], failures: [],
  };
  await runHostMatrix(page, hostLabel, suite.records, suite.failures, matrix);
  suite.matrix = matrix;
  const frames = await page.evaluate(() => window.__latencyFrames.frames);
  suite.rAF = frameIntervals(frames);
  for (const record of suite.records) if (record.episode) record.offsetMs = frameOffsetOf(frames, record.episode.receivedAt);
  suite.errors = errors;
  if (errors.length) suite.failures.push(...errors.map(error => `${host}: page error: ${error.message}`));
  await context.close();
  return suite;
}

/** Opens game.html and plays the real-time intro holds up to the embedded fight. */
async function reachGameFight(page) {
  await page.locator('#new-game').click();
  await page.waitForFunction(() => document.body.dataset.screen === 'intro' || !!document.querySelector('#game-scene'), null, { timeout: 20_000 });
  const deadline = Date.now() + 40_000;
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => {
      const canvas = document.querySelector('#arena');
      const scene = document.querySelector('#game-scene');
      return {
        arena: !!canvas, loaded: canvas?.dataset.loaded === 'true',
        scene: scene ? { id: scene.dataset.scene, load: scene.dataset.load } : null,
      };
    });
    if (state.arena && state.loaded) return;
    if (state.scene && state.scene.load === 'ready') {
      await page.locator('#stage').focus();
      await page.keyboard.down('Space');
      await sleep(870);
      await page.keyboard.up('Space');
      await sleep(120);
      continue;
    }
    await sleep(120);
  }
  throw new Error('Game host never reached the fight arena.');
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const revision = await git(['rev-parse', 'HEAD']);
  const dirty = (await git(['status', '--porcelain'])).length > 0;
  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  const outDir = join(SCENE_LAB, '.perf', runId, 'latency');
  await mkdir(outDir, { recursive: true });
  const environment = await collectEnvironment(revision, dirty);
  const failures = [];
  const suites = [];
  let server, browser;
  try {
    console.log(`Revision ${revision}${dirty ? ' (dirty working tree)' : ''}`);
    console.log('Building isolated production preview…');
    const build = await buildPreview(join(runId, 'latency'));
    environment.buildSeconds = Number(build.seconds.toFixed(1));
    server = await startServer(build.distDir, options.port);
    browser = await chromium.launch({
      headless: true,
      executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
      args: LAUNCH_ARGS,
    });
    environment.chrome = browser.version();
    environment.launchMode = 'headless';
    try {
      const browserCdp = await browser.newBrowserCDPSession();
      const info = await browserCdp.send('SystemInfo.getInfo');
      environment.systemGpu = (info.gpu?.devices ?? []).map(device => device.auxAttributes?.glRenderer ?? device.deviceString).filter(Boolean).join('; ') || null;
    } catch { environment.systemGpu = null; }

    const base = `http://127.0.0.1:${options.port}/mu-boxer/`;
    if (options.hosts.includes('standalone')) {
      console.log('Measuring fight.html …');
      suites.push(await measureHost(browser, `${base}fight.html`, 'standalone', 'fight.html', options));
    }
    if (options.hosts.includes('game')) {
      console.log('Measuring the embedded game fight …');
      suites.push(await measureHost(browser, `${base}game.html`, 'game', 'game.html', options));
    }
    if (options.hosts.includes('standalone') && options.cpuThrottle > 1) {
      console.log(`Measuring synthetic CPU ×${options.cpuThrottle} …`);
      suites.push(await measureHost(browser, `${base}fight.html`, 'standalone', 'fight.html|cpu-synthetic', options, options.cpuThrottle, `cdp CPU throttle ×${options.cpuThrottle}`, { sides: [1], repeats: Math.min(2, options.repeats) }));
    }

    console.log('Comparing probe overhead on idle frames …');
    const overheadContext = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, locale: 'ru-RU' });
    const overhead = await overheadWindows(overheadContext, `${base}fight.html`);
    await overheadContext.close();

    for (const suite of suites) {
      failures.push(...suite.failures);
      if (!suite.records.some(record => record.episode?.outcome === 'visible')) failures.push(`${suite.hostLabel}: suite produced no visible sample at all.`);
    }
    const frames = {};
    for (const suite of suites) frames[suite.hostLabel] = suite.rAF;
    const records = suites.flatMap(suite => suite.records.map(record => ({ host: suite.host, hostLabel: suite.hostLabel, throttle: suite.throttle, synthetic: suite.synthetic, ...record })));
    const groups = groupedSummary(records);
    const summary = {
      revision, dirty, runId, options,
      schemaVersion: LATENCY_SCHEMA_VERSION,
      environment: { ...environment, platform: `${platform()} ${release()}`, viewport: VIEWPORT, webglRenderer: suites.find(suite => suite.gpu)?.gpu ?? null },
      frames, overhead, groups,
      suites: suites.map(suite => ({ host: suite.host, hostLabel: suite.hostLabel, url: suite.url, throttle: suite.throttle, synthetic: suite.synthetic, rAF: suite.rAF, records: suite.records })),
      failures,
    };
    await writeFile(join(outDir, 'raw.json'), JSON.stringify({ environment: summary.environment, schemaVersion: LATENCY_SCHEMA_VERSION, suites, overhead }, null, 2));
    await writeFile(join(outDir, 'summary.json'), JSON.stringify({ environment: summary.environment, schemaVersion: LATENCY_SCHEMA_VERSION, frames, overhead, groups, failures }, null, 2));
    const markdown = formatMarkdown(summary);
    await writeFile(join(outDir, 'summary.md'), markdown);
    console.log('\n' + markdown);
    console.log(`\nRaw artifacts: ${outDir}`);
    if (failures.length) process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    if (server) await new Promise(done => server.close(done));
  }
}

main().catch(error => { console.error(error instanceof Error ? error.stack ?? error.message : error); process.exitCode = 1; });

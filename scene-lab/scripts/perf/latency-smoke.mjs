#!/usr/bin/env node
// Short opt-in smoke of the input-to-draw attribution path (report schema v2, issue #246).
// Usage from scene-lab:
//   npm run perf:latency-smoke -- [--port 4392]
// Builds an isolated production preview, plays a few real keyboard sequences and verifies that
// every press resolves with a consistent fate: the action belongs to the receipt that produced
// it, replacement is reported instead of a stolen measurement, and the stage times stay
// monotonic. This is not the full latency benchmark (`npm run perf:latency`).
import { chromium } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildPreview, git, LAUNCH_ARGS, startServer, VIEWPORT } from './measure.mjs';
import { summarizeLatency } from '../../src/fight/input-latency.ts';

function usage() {
  console.log('Usage: npm run perf:latency-smoke -- [--port 4392]');
}

function parseOptions(argv) {
  const options = { port: 4392 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { usage(); process.exit(0); }
    else if (arg === '--port') options.port = Number(argv[++i]);
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) throw new RangeError('--port must be an integer between 1024 and 65535.');
  return options;
}

const sleep = ms => new Promise(done => setTimeout(done, ms));
function latencyConfig() {
  window.__fightLatency = { active: false, label: '', expireMs: 2500 };
}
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
async function waitQuiet(page) {
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#arena');
    return canvas?.dataset.phase === 'fighting' && !canvas.dataset.playerAction &&
      !canvas.dataset.playerReaction && !canvas.dataset.workerReaction &&
      Number(canvas.dataset.playerY) === 0 && Number(canvas.dataset.playerStop) === 0;
  }, null, { timeout: 30_000 });
  await sleep(120);
}
/** Real key presses with gaps in milliseconds; returns the episodes recorded after the call. */
async function pressSequence(page, before, presses) {
  await optIn(page, true, 'smoke');
  await sleep(60);
  const mark = Math.max(0, ...(await readSnapshot(page)).episodes.map(episode => episode.id));
  for (const { key, gap } of presses) {
    await page.keyboard.down(key);
    await sleep(25);
    await page.keyboard.up(key);
    if (gap) await sleep(gap);
  }
  const deadline = Date.now() + 15_000;
  for (;;) {
    const snapshot = await readSnapshot(page);
    const episodes = snapshot.episodes.filter(episode => episode.id > mark);
    if (episodes.length >= before && episodes.every(episode => episode.outcome !== 'pending')) {
      await optIn(page, false, 'smoke');
      return episodes;
    }
    if (Date.now() > deadline) throw new Error(`Episodes never resolved: ${JSON.stringify(episodes)}`);
    await sleep(40);
  }
}

/** The consistency contract every resolved episode must satisfy. */
function validateEpisodes(episodes, failures, scope) {
  const actionAts = new Set();
  for (const episode of episodes) {
    const name = `${scope} #${episode.id} ${episode.request}`;
    if (episode.outcome === 'pending') failures.push(`${name}: still pending.`);
    if (episode.trace === null) failures.push(`${name}: no trace id on a hooked episode.`);
    if (episode.outcome === 'visible') {
      const { receivedAt, sampledAt, actionAt, visibleAt } = episode;
      if ([receivedAt, sampledAt, actionAt, visibleAt].some(value => value === null || !Number.isFinite(value))) {
        failures.push(`${name}: visible without all four stage times.`);
        continue;
      }
      if (!(sampledAt >= receivedAt && actionAt >= sampledAt && visibleAt >= actionAt)) {
        failures.push(`${name}: non-monotonic stage times.`);
      }
      if (Math.abs((sampledAt - receivedAt) + (actionAt - sampledAt) + (visibleAt - actionAt) - (visibleAt - receivedAt)) > 1e-6) {
        failures.push(`${name}: stage sums disagree with the total.`);
      }
      if (episode.drawn === episode.reference) failures.push(`${name}: visible without a changed drawing.`);
      if (actionAts.has(actionAt)) failures.push(`${name}: one action confirming several receipts.`);
      actionAts.add(actionAt);
    }
    if (episode.request === 'heavy' && episode.outcome === 'visible' && episode.action !== 'heavy') {
      failures.push(`${name}: heavy press credited with "${episode.action}".`);
    }
    if (episode.request === 'light' && episode.outcome === 'visible' && !['jab', 'cross'].includes(episode.action)) {
      failures.push(`${name}: light press credited with "${episode.action}".`);
    }
  }
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const revision = await git(['rev-parse', 'HEAD']);
  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  const failures = [];
  const collected = [];
  let server, browser;
  try {
    console.log(`Revision ${revision}`);
    console.log('Building isolated production preview…');
    const build = await buildPreview(join(runId, 'latency-smoke'));
    server = await startServer(build.distDir, options.port);
    browser = await chromium.launch({
      headless: true,
      executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
      args: LAUNCH_ARGS,
    });
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, locale: 'ru-RU' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(latencyConfig);
    await page.goto(`http://127.0.0.1:${options.port}/mu-boxer/fight.html`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForFunction(() => document.querySelector('#start')?.textContent?.includes('НАЧАТЬ БОЙ'), null, { timeout: 60_000 });
    await page.locator('#start').click();
    await page.waitForFunction(() => {
      const canvas = document.querySelector('#arena');
      return canvas?.dataset.phase === 'fighting' && typeof window.__fightLatency?.read === 'function';
    }, null, { timeout: 60_000 });

    const scenarios = [
      { name: 'single-light', presses: [{ key: 'KeyJ', gap: 0 }], expect: 1 },
      { name: 'heavy-then-light', presses: [{ key: 'KeyK', gap: 30 }, { key: 'KeyJ', gap: 0 }], expect: 2 },
      { name: 'double-light', presses: [{ key: 'KeyJ', gap: 25 }, { key: 'KeyJ', gap: 0 }], expect: 2 },
    ];
    for (const scenario of scenarios) {
      await waitQuiet(page);
      const episodes = await pressSequence(page, scenario.expect, scenario.presses);
      collected.push({ name: scenario.name, episodes });
      if (episodes.length !== scenario.expect) {
        failures.push(`${scenario.name}: expected ${scenario.expect} episodes, got ${episodes.length}.`);
      }
      validateEpisodes(episodes, failures, scenario.name);
      const visible = episodes.filter(episode => episode.outcome === 'visible');
      if (!visible.length) failures.push(`${scenario.name}: no visible sample at all.`);
      console.log(`${scenario.name}: ${episodes.map(episode => `${episode.request}→${episode.outcome}${episode.action ? `:${episode.action}` : ''}`).join(', ')}`);
    }
    await context.close();
    if (errors.length) failures.push(...errors.map(error => `page error: ${error.message}`));

    const labelled = collected.flatMap(entry => entry.episodes.map(episode => ({ ...episode, label: `${entry.name}` })));
    const groups = summarizeLatency(labelled);
    console.log('\n| scenario | outcomes | actions | total p50 / max, ms |');
    console.log('| --- | --- | --- | ---: |');
    for (const group of groups) {
      const outcomes = Object.entries(group.counts).filter(([, count]) => count).map(([outcome, count]) => `${outcome}:${count}`).join(' ');
      const actions = Object.entries(group.actions).map(([action, count]) => `${action}:${count}`).join(' ');
      console.log(`| ${group.label} | ${outcomes} | ${actions} | ${group.total ? `${group.total.median.toFixed(1)} / ${group.total.max.toFixed(1)}` : '—'} |`);
    }
    console.log(`\nAttribution smoke: ${failures.length ? `FAILED (${failures.length})` : 'all episodes consistent'}.`);
    for (const failure of failures) console.error(`- ${failure}`);
    if (failures.length) process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    if (server) await new Promise(done => server.close(done));
  }
}

main().catch(error => { console.error(error instanceof Error ? error.stack ?? error.message : error); process.exitCode = 1; });

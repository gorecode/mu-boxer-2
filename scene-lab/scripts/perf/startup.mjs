/**
 * Cold-cache startup measurement of the story route:
 * menu → New Game → intro → prologue → Worker cutscene → first fight.
 *
 * This is a local comparison tool, not a CI gate: it prints medians for two
 * builds of the same assets so a change can be read against a recorded
 * baseline. Run it against a built `dist` directory:
 *
 *   node scripts/perf/startup.mjs --dist dist --runs 3 --profile throttled
 *
 * Every run starts a fresh browser, so each one begins with an empty cache.
 * The route is the real one: a real click on New Game, then either a real held
 * Space that skips each scene as soon as it reports ready (`--route skip`, the
 * default) or no input at all, so every scene plays to its end (`--route play`).
 * A run stops with an error when a screen reports a presentation error.
 */
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const PROFILES = {
  unthrottled: null,
  /** 10 Mbit/s down, 5 Mbit/s up, 50 ms of added latency. */
  throttled: { latency: 50, downloadThroughput: (10 * 1_000_000) / 8, uploadThroughput: (5 * 1_000_000) / 8 },
  /** 3 Mbit/s down, 4 Mbit/s up, 50 ms of added latency. */
  slow: { latency: 50, downloadThroughput: (3 * 1_000_000) / 8, uploadThroughput: (4 * 1_000_000) / 8 },
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};

const AUDIO = /\.(mp3|ogg|wav|m4a|aac|flac)(\?|$)/i;

function parse(argv) {
  const options = { dist: 'dist', runs: 3, profile: 'throttled', json: '', port: 4319, page: 'game.html', route: 'skip' };
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index].replace(/^--/, '');
    const value = argv[index + 1];
    if (!(key in options)) throw new Error(`Unknown option --${key}`);
    options[key] = key === 'runs' || key === 'port' ? Number(value) : value;
  }
  if (options.route !== 'skip' && options.route !== 'play') throw new Error(`Unknown route ${options.route}`);
  if (!(options.profile in PROFILES)) throw new Error(`Unknown profile ${options.profile}`);
  return options;
}

/** Serves one built directory the way a static host does, with a ten minute cache. */
function serve(dist, port) {
  const base = path.resolve(root, dist);
  if (!existsSync(path.join(base, 'game.html'))) throw new Error(`No built game.html in ${base}; run \`npm run build\` first.`);
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const relative = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    const file = path.join(base, relative === '/' || relative === path.sep ? 'index.html' : relative);
    if (!file.startsWith(base) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end('Not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'public, max-age=600',
    });
    createReadStream(file).pipe(response);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

/** Records every screen and load state change with the page clock of the run. */
const marks = () => {
  window.__marks = [];
  const push = () => {
    const data = document.body?.dataset;
    if (!data) return;
    const key = `${data.screen ?? ''}|${data.stage ?? ''}|${data.load ?? ''}|${data.token ?? ''}`;
    const last = window.__marks.at(-1);
    if (last && last.key === key) return;
    window.__marks.push({
      key,
      t: performance.now(),
      screen: data.screen ?? '',
      stage: data.stage ?? '',
      load: data.load ?? '',
    });
  };
  const observe = () => {
    if (!document.documentElement) return;
    new MutationObserver(push).observe(document.documentElement, {
      attributes: true,
      subtree: true,
      attributeFilter: ['data-screen', 'data-stage', 'data-load', 'data-token'],
    });
  };
  observe();
  document.addEventListener('readystatechange', observe);
  setInterval(push, 10);
};

async function skipWhenReady(page) {
  const token = await page.evaluate(() => document.body.dataset.token);
  await page.waitForFunction(() => document.body.dataset.load === 'ready', null, { timeout: 120_000 });
  await page.keyboard.down('Space');
  await page.waitForFunction((previous) => document.body.dataset.token !== previous, token, { timeout: 120_000 });
  await page.keyboard.up('Space');
}

/** Lets the current scene play to its end instead of skipping it. */
async function letPlayOut(page) {
  const token = await page.evaluate(() => document.body.dataset.token);
  await page.waitForFunction(
    (previous) => document.body.dataset.token !== previous || document.body.dataset.load === 'error',
    token,
    { timeout: 300_000 },
  );
}

async function run(url, profile, route) {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    if (profile) await cdp.send('Network.emulateNetworkConditions', { offline: false, ...profile });
    const urls = new Map();
    let bytes = 0;
    let audioBytes = 0;
    cdp.on('Network.requestWillBeSent', (event) => urls.set(event.requestId, event.request.url));
    cdp.on('Network.loadingFinished', (event) => {
      const url = urls.get(event.requestId) ?? '';
      if (AUDIO.test(url)) audioBytes += event.encodedDataLength;
      else bytes += event.encodedDataLength;
    });
    await page.addInitScript(marks);
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForSelector('#new-game');
    const clickedAt = await page.evaluate(() => performance.now());
    await page.click('#new-game');
    for (;;) {
      const state = await page.evaluate(() => ({ screen: document.body.dataset.screen, load: document.body.dataset.load }));
      if (state.screen === 'fight') break;
      if (state.load === 'error') {
        throw new Error(`Presentation error on ${state.screen}: ${JSON.stringify(await page.evaluate(() => window.__marks))}`);
      }
      if (route === 'play') await letPlayOut(page);
      else await skipWhenReady(page);
    }
    try {
      await page.waitForFunction(
        () => document.body.dataset.screen === 'fight' && document.body.dataset.load === 'ready',
        null,
        { timeout: 120_000 },
      );
    } catch {
      throw new Error(`The first fight never reported ready: ${JSON.stringify(await page.evaluate(() => window.__marks))}`);
    }
    const recorded = await page.evaluate(() => window.__marks);
    const first = (predicate) => recorded.find(predicate);
    const readable = first((mark) => mark.screen === 'intro' && mark.load === 'ready');
    const fight = first((mark) => mark.screen === 'fight' && mark.stage === 'worker' && mark.load === 'ready');
    const presentationErrors = recorded.filter((mark) => mark.load === 'error').map((mark) => ({ screen: mark.screen, stage: mark.stage, ms: Math.round(mark.t - clickedAt) }));
    if (!readable || !fight) throw new Error(`Incomplete route: ${JSON.stringify(recorded)}`);
    return {
      clickToReadableSceneMs: Math.round(readable.t - clickedAt),
      clickToFightReadyMs: Math.round(fight.t - clickedAt),
      transferredBytes: bytes,
      audioBytesExcluded: audioBytes,
      presentationErrors,
      scenes: recorded.filter((mark) => mark.load === 'ready').map((mark) => ({ screen: mark.screen, stage: mark.stage, ms: Math.round(mark.t - clickedAt) })),
    };
  } finally {
    await browser.close();
  }
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
};

const options = parse(process.argv.slice(2));
const server = await serve(options.dist, options.port);
const url = `http://127.0.0.1:${options.port}/${options.page}`;
try {
  const runs = [];
  for (let index = 0; index < options.runs; index += 1) runs.push(await run(url, PROFILES[options.profile], options.route));
  const summary = {
    dist: options.dist,
    profile: options.profile,
    route: options.route,
    runs: options.runs,
    viewport: '1366x768',
    medians: {
      clickToReadableSceneMs: median(runs.map((entry) => entry.clickToReadableSceneMs)),
      clickToFightReadyMs: median(runs.map((entry) => entry.clickToFightReadyMs)),
      transferredBytes: median(runs.map((entry) => entry.transferredBytes)),
      presentationErrors: runs.reduce((total, entry) => total + entry.presentationErrors.length, 0),
    },
    detail: runs,
  };
  if (options.json) {
    await mkdir(path.dirname(path.resolve(options.json)), { recursive: true });
    await writeFile(options.json, `${JSON.stringify(summary, null, 2)}\n`);
  }
  console.log(JSON.stringify(summary, null, 2));
} finally {
  server.close();
}

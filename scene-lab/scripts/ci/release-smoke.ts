/**
 * Browser smoke of the staged release package (`npm run release:smoke`).
 *
 * The full four-shard browser gate keeps running against the complete `dist/`
 * build; this script covers exactly what the Pages upload will serve: it
 * serves `release/pages/` with `vite preview`, walks the game route
 * menu -> backstory -> prologue -> worker -> fight and every DEV entry, and
 * fails on any pageerror, HTTP >= 400 or failed request on the staging origin.
 * A direct request also asserts the excluded `previews/` archive is not served.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from '@playwright/test';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const sceneLabRoot = path.resolve(scriptDir, '../..');
const viteJs = path.join(sceneLabRoot, 'node_modules', 'vite', 'bin', 'vite.js');

const BASE_PATH = '/mu-boxer';
const DEFAULT_PORT = 4397;
const READY_TIMEOUT_MS = 60_000;
const READY_POLL_MS = 200;

/** Pages exercised beyond the game route; the vite entry map, minus the game. */
const DEV_ENTRIES = [
  'fight.html',
  'practice.html',
  'replay.html',
  'scenes.html',
  'animations.html',
  'camera-lab.html',
  'lighting-lab.html',
  'getup-lab.html',
] as const;

type SmokeFailure = { page: string; kind: 'pageerror' | 'http' | 'request'; detail: string };

function parseArgs(argv: string[]): { packageDir: string; port: number } {
  let packageDir = path.join(sceneLabRoot, 'release', 'pages');
  let port = DEFAULT_PORT;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--package') packageDir = path.resolve(argv[++i] ?? '');
    else if (argv[i] === '--port') port = Number(argv[++i]);
    else {
      throw new Error(`Unknown argument: ${argv[i]}`);
    }
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid --port: ${port}`);
  if (!existsSync(path.join(packageDir, 'index.html'))) {
    throw new Error(`${packageDir} is not a staged release package; run npm run package:pages first`);
  }
  return { packageDir, port };
}

async function startPreview(packageDir: string, port: number): Promise<ChildProcess> {
  const origin = `http://127.0.0.1:${port}`;
  const readyUrl = `${origin}${BASE_PATH}/`;
  const child = spawn(process.execPath, [
    viteJs,
    'preview',
    '--outDir',
    path.relative(sceneLabRoot, packageDir),
    '--base',
    `${BASE_PATH}/`,
    '--host',
    '127.0.0.1',
    '--strictPort',
    '--port',
    String(port),
  ], { cwd: sceneLabRoot, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const collect = (chunk: Buffer): void => {
    output = `${output}${chunk.toString()}`.slice(-4_000);
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);

  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`vite preview exited before ${readyUrl} was ready.\n${output}`);
    }
    try {
      const response = await fetch(readyUrl, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) return child;
    } catch {
      // Still starting; poll until the deadline.
    }
    await new Promise(resolve => setTimeout(resolve, READY_POLL_MS));
  }
  child.kill('SIGKILL');
  throw new Error(`vite preview did not answer ${readyUrl} within ${READY_TIMEOUT_MS} ms.\n${output}`);
}

function stopPreview(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
}

/**
 * The game's skip gesture: focus the stage, hold Space for the hold window,
 * release. Runs on the wall clock — the smoke never installs a fake clock.
 */
async function holdSkip(page: Page): Promise<void> {
  await page.locator('#game-scene').waitFor({ state: 'attached' });
  await page.locator('#stage').focus();
  await page.keyboard.down('Space');
  await page.waitForTimeout(900);
  await page.keyboard.up('Space');
  await page.waitForTimeout(120);
}

async function runGameRoute(page: Page, base: string): Promise<void> {
  const name = 'index (menu -> cutscene -> fight)';
  await page.goto(`${base}/`, { waitUntil: 'load' });
  await page.locator('#new-game').click();
  await page.locator('body[data-screen="intro"]').waitFor({ timeout: 15_000 });
  await holdSkip(page);
  await page.locator('#game-scene[data-scene="prologue"][data-load="ready"]').waitFor({ timeout: 20_000 });
  await holdSkip(page);
  await page.locator('#game-scene[data-scene="worker"][data-load="ready"]').waitFor({ timeout: 20_000 });
  await holdSkip(page);
  await page.locator('#arena').waitFor({ state: 'visible', timeout: 20_000 });
  await page.locator('#arena[data-loaded="true"]').waitFor({ timeout: 30_000 });
  await page.locator('#arena[data-phase="fighting"]').waitFor({ timeout: 20_000 });
  console.log(`ok: ${name}`);
}

async function main(argv: string[]): Promise<number> {
  const { packageDir, port } = parseArgs(argv);
  const origin = `http://127.0.0.1:${port}`;
  const base = `${origin}${BASE_PATH}`;
  const child = await startPreview(packageDir, port);
  const failures: SmokeFailure[] = [];
  const track = (page: Page, name: string): void => {
    page.on('pageerror', error => failures.push({ page: name, kind: 'pageerror', detail: String(error) }));
    page.on('response', response => {
      if (!response.url().startsWith(`${origin}/`)) return;
      if (response.status() >= 400) {
        failures.push({ page: name, kind: 'http', detail: `HTTP ${response.status()} ${response.url()}` });
      }
    });
    page.on('requestfailed', request => {
      if (!request.url().startsWith(`${origin}/`)) return;
      const text = request.failure()?.errorText ?? '';
      if (text.includes('ERR_ABORTED')) return;
      failures.push({ page: name, kind: 'request', detail: `${text} ${request.url()}` });
    });
  };

  try {
    const executablePath = existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined;
    const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await context.newPage();

      track(page, 'index (menu -> cutscene -> fight)');
      await runGameRoute(page, base);

      for (const entry of DEV_ENTRIES) {
        const name = `dev entry ${entry}`;
        track(page, name);
        await page.goto(`${base}/${entry}`, { waitUntil: 'load' });
        await page.waitForTimeout(1_200);
        console.log(`ok: ${name}`);
      }

      // The evidence archive must not be served from the staged package. A
      // missing path can still answer HTTP 200: `vite preview` falls back to
      // the SPA index for unknown URLs, so the probe asserts the response is
      // not the archived image itself.
      const archive = await page.request.get(`${base}/previews/boxer-walk/walk.gif`);
      const archiveType = archive.headers()['content-type'] ?? '';
      if (archive.status() === 200 && archiveType.startsWith('image/')) {
        failures.push({
          page: 'excluded archive',
          kind: 'http',
          detail: `staged package served ${base}/previews/... as ${archiveType}, the archive must be absent`,
        });
      } else {
        console.log(`ok: excluded previews/ archive is not served (HTTP ${archive.status()} ${archiveType || 'no type'})`);
      }

      await context.close();
    } finally {
      await browser.close();
    }
  } finally {
    stopPreview(child);
  }

  if (failures.length > 0) {
    console.error(`release smoke failed with ${failures.length} problem(s):`);
    for (const failure of failures) console.error(`  [${failure.kind}] ${failure.page}: ${failure.detail}`);
    return 1;
  }
  console.log(`release smoke passed: game route, ${DEV_ENTRIES.length} DEV entries, no 4xx, no pageerrors, archive absent`);
  return 0;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = await main(process.argv.slice(2));
}

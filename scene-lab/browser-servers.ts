/**
 * Starts and stops the Vite servers used by the Playwright browser tests.
 *
 * By default the harness owns the servers: it refuses busy ports, starts Vite
 * with --strictPort on the ports from browser-harness.ts, waits for both, and
 * stops only the processes it started. MU_BOXER_REUSE_SERVERS=1 switches to an
 * explicit reuse mode that probes a per-run ownership marker first, so a server
 * from another checkout can never silently serve the tests.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  BASE_PATH,
  DEV_PORT_VAR,
  PREVIEW_PORT_VAR,
  REUSE_SERVERS_VAR,
  isReuseServersEnabled,
  type BrowserHarness,
  type HarnessEnv,
} from './browser-harness.ts';

export const sceneLabRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)));

const OWNERSHIP_FILE = 'harness-owner.txt';
const READY_TIMEOUT_MS = 60_000;
const READY_POLL_MS = 200;
const PROBE_TIMEOUT_MS = 2_000;
const STOP_TIMEOUT_MS = 5_000;

export type ServerName = 'preview' | 'dev';

export type BrowserServerPlan = {
  name: ServerName;
  port: number;
  portVar: typeof PREVIEW_PORT_VAR | typeof DEV_PORT_VAR;
  origin: string;
  readyUrl: string;
  command: string;
  args: string[];
  /** File and URL of the ownership marker served by this server. */
  ownership: { file: string; url: string };
};

export type RunningServer = { plan: BrowserServerPlan; child: ChildProcess };
export type BrowserServers = { mode: 'private' | 'reused'; stop(): Promise<void> };

export function browserServerPlans(harness: BrowserHarness, root = sceneLabRoot): BrowserServerPlan[] {
  const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  const commonArgs = ['--host', '127.0.0.1', '--strictPort', `--base=${BASE_PATH}/`];
  const plan = (
    name: ServerName,
    port: number,
    portVar: BrowserServerPlan['portVar'],
    origin: string,
    readyUrl: string,
    ownership: BrowserServerPlan['ownership'],
    extraArgs: string[],
  ): BrowserServerPlan => ({
    name,
    port,
    portVar,
    origin,
    readyUrl,
    command: process.execPath,
    args: [vite, ...extraArgs, ...commonArgs, '--port', String(port)],
    ownership,
  });
  return [
    plan(
      'preview',
      harness.previewPort,
      PREVIEW_PORT_VAR,
      harness.previewOrigin,
      `${harness.previewBase}/`,
      { file: path.join(root, 'dist', OWNERSHIP_FILE), url: `${harness.previewBase}/${OWNERSHIP_FILE}` },
      ['preview'],
    ),
    plan(
      'dev',
      harness.devPort,
      DEV_PORT_VAR,
      harness.devOrigin,
      `${harness.devBase}/`,
      { file: path.join(root, 'tests', 'fixtures', OWNERSHIP_FILE), url: `${harness.devBase}/tests/fixtures/${OWNERSHIP_FILE}` },
      [],
    ),
  ];
}

/** Returns true when nothing accepts connections on the loopback port. */
export async function isPortFree(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.connect({ port, host });
    const finish = (free: boolean): void => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(free);
    };
    socket.setTimeout(PROBE_TIMEOUT_MS);
    socket.once('connect', () => finish(false));
    socket.once('timeout', () => finish(true));
    socket.once('error', () => finish(true));
  });
}

export async function assertPortFree(plan: BrowserServerPlan): Promise<void> {
  if (await isPortFree(plan.port)) return;
  throw new Error(
    `Port ${plan.port} (${plan.portVar}) is already in use. ` +
      `Stop that server, choose another pair of ${PREVIEW_PORT_VAR}/${DEV_PORT_VAR}, ` +
      `or set ${REUSE_SERVERS_VAR}=1 to reuse it only when it belongs to this checkout.`,
  );
}

export async function fetchOwnershipToken(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return ((await response.text()).split('\n')[0] ?? '').trim();
}

/**
 * Refuses to reuse a server unless it serves the marker this run just wrote into
 * this checkout. A foreign checkout serves its own marker, a plain static server
 * serves a 404 page; both fail the token comparison.
 */
export async function verifyServerOwnership(plan: BrowserServerPlan, token: string): Promise<void> {
  let served: string;
  try {
    served = await fetchOwnershipToken(plan.ownership.url);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot reuse the ${plan.name} server on ${plan.origin}: ${plan.ownership.url} did not answer (${detail}). ` +
        `Unset ${REUSE_SERVERS_VAR} to let the harness start its own server on a free ${plan.portVar}.`,
    );
  }
  if (served !== token) {
    throw new Error(
      `The ${plan.name} server on ${plan.origin} belongs to another checkout or a stale run; refusing to reuse it. ` +
        `Stop it or choose another pair of ${PREVIEW_PORT_VAR}/${DEV_PORT_VAR}.`,
    );
  }
}

export function writeOwnershipMarkers(plans: BrowserServerPlan[], token: string): () => void {
  const written: string[] = [];
  try {
    for (const plan of plans) {
      mkdirSync(path.dirname(plan.ownership.file), { recursive: true });
      writeFileSync(plan.ownership.file, `${token}\n`);
      written.push(plan.ownership.file);
    }
  } catch (error) {
    for (const file of written) rmSync(file, { force: true });
    throw error;
  }
  return () => {
    for (const file of written) rmSync(file, { force: true });
  };
}

export async function startServer(
  plan: BrowserServerPlan,
  options: { env?: NodeJS.ProcessEnv; root?: string; timeoutMs?: number } = {},
): Promise<RunningServer> {
  const root = options.root ?? sceneLabRoot;
  const child = spawn(plan.command, plan.args, {
    cwd: root,
    env: { ...process.env, ...options.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const collect = (chunk: Buffer): void => {
    output = `${output}${chunk.toString()}`.slice(-4_000);
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);

  const exited = (): boolean => child.exitCode !== null || child.signalCode !== null;
  const deadline = Date.now() + (options.timeoutMs ?? READY_TIMEOUT_MS);
  while (Date.now() < deadline) {
    if (exited()) {
      throw new Error(`${plan.name} server exited before ${plan.readyUrl} was ready.\n${output}`);
    }
    try {
      const response = await fetch(plan.readyUrl, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
      if (response.ok) return { plan, child };
    } catch {
      // The server is still starting; poll again until the deadline.
    }
    await delay(READY_POLL_MS);
  }
  await stopChild(child);
  throw new Error(
    `${plan.name} server did not answer ${plan.readyUrl} within ${options.timeoutMs ?? READY_TIMEOUT_MS} ms.` +
      `${plan.name === 'preview' ? ' Run `npm run build` first.' : ''}\n${output}`,
  );
}

export async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>(resolve => {
    child.once('exit', () => resolve());
  });
  child.kill('SIGTERM');
  const timedOut = await Promise.race([exited.then(() => false), delay(STOP_TIMEOUT_MS).then(() => true)]);
  if (!timedOut) return;
  child.kill('SIGKILL');
  await Promise.race([exited, delay(STOP_TIMEOUT_MS)]);
}

export async function startBrowserServers(
  harness: BrowserHarness,
  env: HarnessEnv = process.env,
  root = sceneLabRoot,
): Promise<BrowserServers> {
  const plans = browserServerPlans(harness, root);
  if (isReuseServersEnabled(env)) {
    const token = randomUUID();
    const removeMarkers = writeOwnershipMarkers(plans, token);
    try {
      for (const plan of plans) await verifyServerOwnership(plan, token);
    } finally {
      removeMarkers();
    }
    return { mode: 'reused', stop: async () => {} };
  }
  return startPrivateServers(plans, env, root);
}

/** Starts the given plans and stops exactly those processes on failure or stop(). */
export async function startPrivateServers(
  plans: BrowserServerPlan[],
  env: HarnessEnv = process.env,
  root = sceneLabRoot,
): Promise<BrowserServers> {
  for (const plan of plans) await assertPortFree(plan);
  const started: RunningServer[] = [];
  const stop = async (): Promise<void> => {
    while (started.length > 0) await stopChild(started.pop()!.child);
  };
  try {
    for (const plan of plans) started.push(await startServer(plan, { env, root }));
  } catch (error) {
    await stop();
    throw error;
  }

  const killOnExit = (): void => {
    for (const server of started) {
      if (server.child.exitCode === null && server.child.signalCode === null) server.child.kill('SIGTERM');
    }
  };
  process.once('exit', killOnExit);
  let stopped = false;
  return {
    mode: 'private',
    stop: async () => {
      if (stopped) return;
      stopped = true;
      process.removeListener('exit', killOnExit);
      await stop();
    },
  };
}

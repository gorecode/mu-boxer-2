/**
 * Single source of truth for the Playwright browser origins.
 *
 * Ports come from PREVIEW_PORT and DEV_PORT (4197 and 4198 by default). Origins,
 * the `/mu-boxer/` base and Playwright's baseURL are derived from those ports so
 * the server launcher, specs and fixtures cannot drift apart. The legacy
 * MU_BOXER_PAGE_ORIGIN / MU_BOXER_DEV_ORIGIN overrides are accepted only when
 * they match the origin derived from the ports.
 */

export const BASE_PATH = '/mu-boxer';
export const DEFAULT_PREVIEW_PORT = 4197;
export const DEFAULT_DEV_PORT = 4198;
export const PREVIEW_PORT_VAR = 'PREVIEW_PORT';
export const DEV_PORT_VAR = 'DEV_PORT';
export const PREVIEW_ORIGIN_VAR = 'MU_BOXER_PAGE_ORIGIN';
export const DEV_ORIGIN_VAR = 'MU_BOXER_DEV_ORIGIN';
export const REUSE_SERVERS_VAR = 'MU_BOXER_REUSE_SERVERS';

export type HarnessEnv = Record<string, string | undefined>;

export type BrowserHarness = {
  previewPort: number;
  devPort: number;
  previewOrigin: string;
  devOrigin: string;
  /** Preview origin with the `/mu-boxer` base, without a trailing slash. */
  previewBase: string;
  devBase: string;
  /** Playwright baseURL; preview pages resolve against it. */
  baseURL: string;
  previewUrl(page: string): string;
  devUrl(page: string): string;
  isPreviewRequest(url: string): boolean;
};

function fail(message: string): never {
  throw new Error(message);
}

function readPort(env: HarnessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) fail(`${name} must be an integer between 1 and 65535, got "${raw}"`);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    fail(`${name} must be an integer between 1 and 65535, got "${raw}"`);
  }
  return value;
}

function checkOriginOverride(env: HarnessEnv, name: string, derived: string, portVar: string): void {
  const raw = env[name];
  if (raw === undefined || raw === '') return;
  const normalized = raw.replace(/\/+$/, '');
  if (normalized !== derived) {
    fail(`${name}=${raw} contradicts ${derived} derived from ${portVar}; set only ${PREVIEW_PORT_VAR} and ${DEV_PORT_VAR}`);
  }
}

function pageUrl(base: string, page: string): string {
  if (page === '') return `${base}/`;
  return page.startsWith('/') ? `${base}${page}` : `${base}/${page}`;
}

export function resolveBrowserHarness(env: HarnessEnv): BrowserHarness {
  const previewPort = readPort(env, PREVIEW_PORT_VAR, DEFAULT_PREVIEW_PORT);
  const devPort = readPort(env, DEV_PORT_VAR, DEFAULT_DEV_PORT);
  if (previewPort === devPort) {
    fail(`${PREVIEW_PORT_VAR} and ${DEV_PORT_VAR} must differ, both are ${previewPort}`);
  }
  const previewOrigin = `http://127.0.0.1:${previewPort}`;
  const devOrigin = `http://127.0.0.1:${devPort}`;
  checkOriginOverride(env, PREVIEW_ORIGIN_VAR, previewOrigin, PREVIEW_PORT_VAR);
  checkOriginOverride(env, DEV_ORIGIN_VAR, devOrigin, DEV_PORT_VAR);
  const previewBase = `${previewOrigin}${BASE_PATH}`;
  const devBase = `${devOrigin}${BASE_PATH}`;
  return {
    previewPort,
    devPort,
    previewOrigin,
    devOrigin,
    previewBase,
    devBase,
    baseURL: `${previewBase}/`,
    previewUrl: page => pageUrl(previewBase, page),
    devUrl: page => pageUrl(devBase, page),
    isPreviewRequest: url => url.startsWith(`${previewOrigin}/`),
  };
}

export function isReuseServersEnabled(env: HarnessEnv): boolean {
  const raw = env[REUSE_SERVERS_VAR];
  if (raw === undefined || raw === '' || raw === '0') return false;
  if (raw === '1') return true;
  fail(`${REUSE_SERVERS_VAR} must be 1 or unset, got "${raw}"`);
}

/** Resolved once per process for specs and the Playwright config. */
export const harness = resolveBrowserHarness(process.env);

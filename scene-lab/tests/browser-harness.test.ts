import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { isReuseServersEnabled, resolveBrowserHarness } from '../browser-harness.ts';

test('default ports drive every preview and dev origin', () => {
  const harness = resolveBrowserHarness({});
  assert.equal(harness.previewPort, 4197);
  assert.equal(harness.devPort, 4198);
  assert.equal(harness.previewOrigin, 'http://127.0.0.1:4197');
  assert.equal(harness.devOrigin, 'http://127.0.0.1:4198');
  assert.equal(harness.previewBase, 'http://127.0.0.1:4197/mu-boxer');
  assert.equal(harness.baseURL, 'http://127.0.0.1:4197/mu-boxer/');
  assert.equal(harness.previewUrl('/game.html'), 'http://127.0.0.1:4197/mu-boxer/game.html');
  assert.equal(harness.devUrl('tests/fixtures/lifecycle.html'), 'http://127.0.0.1:4198/mu-boxer/tests/fixtures/lifecycle.html');
  assert.equal(harness.previewUrl(''), 'http://127.0.0.1:4197/mu-boxer/');
});

test('a second checkout moves both ports and the derived URLs together', () => {
  const harness = resolveBrowserHarness({ PREVIEW_PORT: '5297', DEV_PORT: '6298' });
  assert.equal(harness.previewUrl('/game.html'), 'http://127.0.0.1:5297/mu-boxer/game.html');
  assert.equal(harness.devUrl('/tests/fixtures/cutscene.html'), 'http://127.0.0.1:6298/mu-boxer/tests/fixtures/cutscene.html');
  assert.equal(harness.previewUrl('/'), harness.baseURL);
});

test('equal preview and dev ports are rejected', () => {
  assert.throws(() => resolveBrowserHarness({ PREVIEW_PORT: '4300', DEV_PORT: '4300' }), /PREVIEW_PORT and DEV_PORT must differ/);
});

test('invalid ports name the variable and the value', () => {
  for (const value of ['abc', '0', '65536', '4197.5', ' 4197', '-1', '0x10']) {
    assert.throws(() => resolveBrowserHarness({ PREVIEW_PORT: value }), /PREVIEW_PORT must be an integer between 1 and 65535/, value);
    assert.throws(() => resolveBrowserHarness({ DEV_PORT: value }), /DEV_PORT must be an integer between 1 and 65535/, value);
  }
});

test('legacy origin overrides are accepted only when they match the ports', () => {
  const matching = resolveBrowserHarness({
    PREVIEW_PORT: '5300',
    DEV_PORT: '6300',
    MU_BOXER_PAGE_ORIGIN: 'http://127.0.0.1:5300/',
    MU_BOXER_DEV_ORIGIN: 'http://127.0.0.1:6300',
  });
  assert.equal(matching.previewOrigin, 'http://127.0.0.1:5300');

  assert.throws(
    () => resolveBrowserHarness({ PREVIEW_PORT: '5300', MU_BOXER_PAGE_ORIGIN: 'http://127.0.0.1:4197' }),
    /MU_BOXER_PAGE_ORIGIN=http:\/\/127\.0\.0\.1:4197 contradicts http:\/\/127\.0\.0\.1:5300 derived from PREVIEW_PORT/,
  );
  assert.throws(
    () => resolveBrowserHarness({ DEV_PORT: '6300', MU_BOXER_DEV_ORIGIN: 'http://localhost:6300' }),
    /MU_BOXER_DEV_ORIGIN=http:\/\/localhost:6300 contradicts/,
  );
});

test('only the harness preview origin counts as local for request checks', () => {
  const harness = resolveBrowserHarness({ PREVIEW_PORT: '5297', DEV_PORT: '6298' });
  assert.equal(harness.isPreviewRequest('http://127.0.0.1:5297/mu-boxer/art/a.webp'), true);
  assert.equal(harness.isPreviewRequest('http://127.0.0.1:6298/mu-boxer/art/a.webp'), false);
  assert.equal(harness.isPreviewRequest('http://127.0.0.1:4197/mu-boxer/art/a.webp'), false);
  assert.equal(harness.isPreviewRequest('https://example.com/art/a.webp'), false);
  assert.equal(harness.isPreviewRequest('data:image/png;base64,AAAA'), false);
});

test('reuse mode needs an explicit 1', () => {
  assert.equal(isReuseServersEnabled({}), false);
  assert.equal(isReuseServersEnabled({ MU_BOXER_REUSE_SERVERS: '' }), false);
  assert.equal(isReuseServersEnabled({ MU_BOXER_REUSE_SERVERS: '0' }), false);
  assert.equal(isReuseServersEnabled({ MU_BOXER_REUSE_SERVERS: '1' }), true);
  assert.throws(() => isReuseServersEnabled({ MU_BOXER_REUSE_SERVERS: 'yes' }), /must be 1 or unset/);
});

test('only GitHub Actions enables automatic traces, starting on the first retry', () => {
  const command = 'import config from "./playwright.config.ts"; console.log(config.use.trace);';
  const cases = [
    { title: 'local default', env: {}, trace: 'off' },
    { title: 'local CI reproduction', env: { CI: '1' }, trace: 'off' },
    { title: 'explicitly outside GitHub Actions', env: { CI: '1', GITHUB_ACTIONS: 'false' }, trace: 'off' },
    { title: 'GitHub Actions', env: { CI: 'true', GITHUB_ACTIONS: 'true' }, trace: 'on-first-retry' },
  ];

  for (const { title, env, trace } of cases) {
    const configuredTrace = execFileSync(process.execPath, ['--input-type=module', '--eval', command], {
      cwd: new URL('../', import.meta.url),
      env,
      encoding: 'utf8',
    }).trim();
    assert.equal(configuredTrace, trace, title);
  }
});

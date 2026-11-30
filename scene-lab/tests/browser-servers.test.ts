import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { resolveBrowserHarness } from '../browser-harness.ts';
import {
  browserServerPlans,
  isPortFree,
  startPrivateServers,
  verifyServerOwnership,
  writeOwnershipMarkers,
  type BrowserServerPlan,
} from '../browser-servers.ts';

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

async function listen(server: http.Server, port: number): Promise<void> {
  await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve));
}

async function close(server: http.Server): Promise<void> {
  await new Promise<void>(resolve => server.close(() => resolve()));
}

function dummyPlan(name: 'preview' | 'dev', port: number, script: string, args: string[] = []): BrowserServerPlan {
  return {
    name,
    port,
    portVar: name === 'preview' ? 'PREVIEW_PORT' : 'DEV_PORT',
    origin: `http://127.0.0.1:${port}`,
    readyUrl: `http://127.0.0.1:${port}/`,
    command: process.execPath,
    args: [script, String(port), ...args],
    ownership: { file: path.join(tmpdir(), `unused-${port}.txt`), url: `http://127.0.0.1:${port}/owner.txt` },
  };
}

test('reuse accepts only a server that serves this checkout ownership marker', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'browser-owner-'));
  const previewPort = await freePort();
  const devPort = await freePort();
  const harness = resolveBrowserHarness({ PREVIEW_PORT: String(previewPort), DEV_PORT: String(devPort) });
  const plans = browserServerPlans(harness, root);
  const [preview, dev] = plans as [BrowserServerPlan, BrowserServerPlan];

  const previewServer = http.createServer((_request, response) => {
    try {
      const marker = readFileSync(preview.ownership.file);
      response.writeHead(200);
      response.end(marker);
    } catch {
      response.writeHead(404);
      response.end('not found');
    }
  });
  const foreignServer = http.createServer((_request, response) => {
    response.writeHead(404);
    response.end('<html>another checkout</html>');
  });
  await listen(previewServer, previewPort);
  await listen(foreignServer, devPort);
  try {
    const token = 'run-token-a';
    const removeMarkers = writeOwnershipMarkers(plans, token);
    try {
      await verifyServerOwnership(preview, token);
      await assert.rejects(verifyServerOwnership(preview, 'other-run-token'), /belongs to another checkout or a stale run/);
      await assert.rejects(verifyServerOwnership(dev, token), /did not answer/);
    } finally {
      removeMarkers();
    }
    await assert.rejects(verifyServerOwnership(preview, token), /did not answer/);
  } finally {
    await close(previewServer);
    await close(foreignServer);
    rmSync(root, { recursive: true, force: true });
  }
});

test('a busy port is reported instead of reused silently', async () => {
  const busy = http.createServer((_request, response) => response.end('foreign'));
  const port = await freePort();
  await listen(busy, port);
  try {
    const harness = resolveBrowserHarness({ PREVIEW_PORT: String(port), DEV_PORT: String(await freePort()) });
    const [preview] = browserServerPlans(harness, mkdtempSync(path.join(tmpdir(), 'browser-busy-')));
    await assert.rejects(
      startPrivateServers([preview!], {}),
      new RegExp(`Port ${port} \\(PREVIEW_PORT\\) is already in use`),
    );
  } finally {
    await close(busy);
  }
});

test('private servers stop on failure and leave unrelated servers alone', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'browser-servers-'));
  const okScript = path.join(root, 'serve.mjs');
  writeFileSync(
    okScript,
    `import http from 'node:http';
const port = Number(process.argv[2]);
http.createServer((request, response) => { response.writeHead(200); response.end('ready'); }).listen(port, '127.0.0.1');
`,
  );
  const failScript = path.join(root, 'fail.mjs');
  writeFileSync(failScript, 'process.exit(3);\n');

  const unrelated = http.createServer((_request, response) => response.end('unrelated'));
  const unrelatedPort = await freePort();
  await listen(unrelated, unrelatedPort);
  try {
    const firstPort = await freePort();
    const secondPort = await freePort();

    const servers = await startPrivateServers([dummyPlan('preview', firstPort, okScript), dummyPlan('dev', secondPort, okScript)]);
    assert.equal(servers.mode, 'private');
    assert.equal(await (await fetch(`http://127.0.0.1:${firstPort}/`)).text(), 'ready');
    assert.equal(await (await fetch(`http://127.0.0.1:${secondPort}/`)).text(), 'ready');
    await servers.stop();
    assert.equal(await isPortFree(firstPort), true);
    assert.equal(await isPortFree(secondPort), true);
    assert.equal(await (await fetch(`http://127.0.0.1:${unrelatedPort}/`)).text(), 'unrelated');

    const failingFirstPort = await freePort();
    const failingSecondPort = await freePort();
    await assert.rejects(
      startPrivateServers([dummyPlan('preview', failingFirstPort, okScript), dummyPlan('dev', failingSecondPort, failScript)]),
      /dev server exited before/,
    );
    assert.equal(await isPortFree(failingFirstPort), true);
    assert.equal(await isPortFree(failingSecondPort), true);
  } finally {
    await close(unrelated);
    rmSync(root, { recursive: true, force: true });
  }
});

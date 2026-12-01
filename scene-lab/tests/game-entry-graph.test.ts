import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

const here = import.meta.dirname;
const root = path.join(here, '..');

// Literals that exist only in the DEV tool modules: neither in the page markup
// the game page embeds as text, nor in the i18n dictionaries.
const trainingMarker = 'Момент сохранён.';
const practiceMarker = 'practice-lesson';
const viewerMarker = 'Нет сценария состояния';

const outDir = mkdtempSync(path.join(tmpdir(), 'mu-boxer-entry-graph-'));
after(() => rmSync(outDir, { recursive: true, force: true }));

/** Builds the game host and the tool pages exactly as production does. */
async function bundleToolPages(): Promise<void> {
  await build({
    root,
    base: './',
    plugins: [react()],
    logLevel: 'silent',
    build: {
      outDir,
      emptyOutDir: true,
      rolldownOptions: { input: { game: 'game.html', fight: 'fight.html', practice: 'practice.html', animations: 'animations.html' } },
    },
  });
}

function pageChunks(page: string): Set<string> {
  const html = readFileSync(path.join(outDir, page), 'utf8');
  return new Set([...html.matchAll(/assets\/[^"']+/g)].map(match => match[0]));
}

function chunksWith(marker: string): string[] {
  const assets = path.join(outDir, 'assets');
  return readdirSync(assets)
    .filter(file => file.endsWith('.js') && readFileSync(path.join(assets, file), 'utf8').includes(marker))
    .map(file => `assets/${file}`);
}

test('the game runtime graph ships no DEV fight tool DOM code', async () => {
  await bundleToolPages();
  const game = pageChunks('game.html');
  const fight = pageChunks('fight.html');
  const practice = pageChunks('practice.html');
  const animations = pageChunks('animations.html');

  const inGame = (marker: string): string[] => chunksWith(marker).filter(chunk => game.has(chunk));
  assert.deepEqual(inGame(trainingMarker), [], 'the game page must not load the training editor code');
  assert.deepEqual(inGame(practiceMarker), [], 'the game page must not load the practice harness code');
  assert.deepEqual(inGame(viewerMarker), [], 'the game page must not load the DEV animation viewer');

  // Everything carrying tool code stays reachable only from the owning tool page.
  for (const chunk of chunksWith(trainingMarker)) {
    assert.ok(fight.has(chunk), `training editor code leaked outside the fight page: ${chunk}`);
  }
  for (const chunk of chunksWith(practiceMarker)) {
    assert.ok(practice.has(chunk), `practice harness code leaked outside the practice page: ${chunk}`);
  }
  for (const chunk of chunksWith(viewerMarker)) {
    assert.ok(animations.has(chunk), `animation viewer code leaked outside its page: ${chunk}`);
  }

  // Positive controls: the check itself would notice a reintroduced mount.
  assert.ok(chunksWith(trainingMarker).some(chunk => fight.has(chunk)), 'the fight page must still load the training editor');
  assert.ok(chunksWith(practiceMarker).some(chunk => practice.has(chunk)), 'the practice page must still load the lesson harness');
  assert.ok(chunksWith(viewerMarker).some(chunk => animations.has(chunk)), 'the animations page must still load the DEV viewer');
});

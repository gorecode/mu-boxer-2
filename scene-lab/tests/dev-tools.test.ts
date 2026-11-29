import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createFlowState, reduceFlow, type FlowState } from '../src/game/flow.ts';
import { devTools } from '../src/game/dev-tools.ts';
import { legacySceneRedirect } from '../src/game/legacy.ts';

function inMenu(): FlowState {
  return reduceFlow(createFlowState(), { type: 'intro-skip', token: 1 });
}

test('the menu opens the DEV submenu and «Назад» returns to the menu', () => {
  const state = inMenu();
  assert.equal(state.screen.kind, 'menu');
  const dev = reduceFlow(state, { type: 'open-dev-tools' });
  assert.equal(dev.screen.kind, 'dev');
  const back = reduceFlow(dev, { type: 'dev-back' });
  assert.equal(back.screen.kind, 'menu');
});

test('DEV submenu actions are ignored everywhere else', () => {
  const fresh = createFlowState();
  assert.equal(reduceFlow(fresh, { type: 'open-dev-tools' }).screen.kind, 'intro');
  assert.equal(reduceFlow(fresh, { type: 'dev-back' }).screen.kind, 'intro');
  const dev = reduceFlow(inMenu(), { type: 'open-dev-tools' });
  assert.equal(reduceFlow(dev, { type: 'open-dev-tools' }).screen.kind, 'dev');
  const finished = reduceFlow(dev, { type: 'dev-back' });
  assert.equal(reduceFlow(finished, { type: 'dev-back' }).screen.kind, 'menu');
});

test('old stand links on the root page move to the viewer with the hash intact', () => {
  assert.equal(legacySceneRedirect('/', '#scene=precinct&t=6.5'), 'scenes.html#scene=precinct&t=6.5');
  assert.equal(legacySceneRedirect('/index.html', '#scene=queue&t=0'), 'scenes.html#scene=queue&t=0');
  assert.equal(legacySceneRedirect('/mu-boxer/', '#scene=intro'), 'scenes.html#scene=intro');
});

test('the game pages and non-scene hashes never redirect', () => {
  assert.equal(legacySceneRedirect('/game.html', '#scene=precinct&t=0'), null);
  assert.equal(legacySceneRedirect('/sound-lab.html', '#scene=precinct&t=0'), null);
  assert.equal(legacySceneRedirect('/', ''), null);
  assert.equal(legacySceneRedirect('/', '#other=1'), null);
  assert.equal(legacySceneRedirect('/index.html', '#scene='), 'scenes.html#scene=');
});

test('every published DEV tool is a built page with a unique link and key', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const hrefs = devTools.map((tool) => tool.href);
  const keys = devTools.map((tool) => tool.key);
  assert.ok(devTools.length >= 8, 'the catalog keeps every existing tool');
  assert.equal(new Set(hrefs).size, hrefs.length, 'links are unique');
  assert.equal(new Set(keys).size, keys.length, 'i18n keys are unique');
  for (const tool of devTools) {
    assert.match(tool.href, /^\.\/[a-z-]+\.html$/, 'links stay inside the stand folder');
    assert.ok(existsSync(fileURLToPath(new URL(`../${tool.href.slice(2)}`, import.meta.url))), `${tool.href} exists in ${root}`);
  }
});

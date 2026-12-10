import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createFlowState, reduceFlow, type FlowState } from '../src/game/flow.ts';
import { devPortraits, devTools } from '../src/game/dev-tools.ts';
import { createGridKeyboard, gridNeighbor, type GridRect } from '../src/game/dev-grid.ts';
import { legacySceneRedirect } from '../src/game/legacy.ts';
import { primaryPadDirection } from '../src/input/pad-nav.ts';

function inMenu(): FlowState {
  return createFlowState();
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
  const intro = reduceFlow(fresh, { type: 'new-game' });
  assert.equal(reduceFlow(intro, { type: 'open-dev-tools' }).screen.kind, 'intro');
  assert.equal(reduceFlow(intro, { type: 'dev-back' }).screen.kind, 'intro');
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
  assert.equal(legacySceneRedirect('/practice.html', '#scene=precinct&t=0'), null);
  assert.equal(legacySceneRedirect('/', ''), null);
  assert.equal(legacySceneRedirect('/', '#other=1'), null);
  assert.equal(legacySceneRedirect('/index.html', '#scene='), 'scenes.html#scene=');
});

test('every published DEV tool is a built page with a unique link and key', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const hrefs = devTools.map((tool) => tool.href);
  const keys = devTools.map((tool) => tool.key);
  assert.deepEqual(keys, [
    'fight', 'animations', 'scenes', 'lighting', 'camera', 'getup', 'replay',
  ]);
  assert.equal(devTools.length, 7, 'the workshop keeps the seven menu tools');
  assert.ok(hrefs.includes('./getup-lab.html'), 'the getup stand is a menu entry');
  assert.ok(existsSync(fileURLToPath(new URL('../getup-lab.html', import.meta.url))), 'the getup technical stand stays on disk');
  assert.ok(hrefs.includes('./camera-lab.html'), 'the camera stand is a menu entry');
  assert.ok(existsSync(fileURLToPath(new URL('../camera-lab.html', import.meta.url))), 'the camera technical stand stays on disk');
  assert.ok(hrefs.includes('./replay.html'), 'the replay stand is a menu entry');
  assert.ok(!hrefs.includes('./layered.html'), 'the integrated layer etude is not a menu entry');
  assert.ok(!existsSync(fileURLToPath(new URL('../layered.html', import.meta.url))), 'the layered page is removed');
  assert.equal(new Set(hrefs).size, hrefs.length, 'links are unique');
  assert.equal(new Set(keys).size, keys.length, 'i18n keys are unique');
  for (const tool of devTools) {
    assert.match(tool.href, /^\.\/[a-z-]+\.html$/, 'links stay inside the stand folder');
    assert.ok(existsSync(fileURLToPath(new URL(`../${tool.href.slice(2)}`, import.meta.url))), `${tool.href} exists in ${root}`);
    assert.ok(existsSync(fileURLToPath(new URL(`../public/${tool.art}`, import.meta.url))), tool.art);
  }
  for (const path of Object.values(devPortraits)) {
    assert.ok(existsSync(fileURLToPath(new URL(`../public/${path}`, import.meta.url))), path);
  }
});

test('the removed film page keeps no page, build entry, body flag or catalog link', () => {
  assert.ok(!existsSync(fileURLToPath(new URL('../film.html', import.meta.url))), 'the film page is gone');
  assert.ok(!devTools.some((tool) => tool.href.includes('film')), 'the workshop has no film card');
  const vite = readFileSync(fileURLToPath(new URL('../vite.config.ts', import.meta.url)), 'utf8');
  assert.ok(!vite.includes('film.html'), 'the build no longer inputs the film page');
  const scenesPage = readFileSync(fileURLToPath(new URL('../scenes.html', import.meta.url)), 'utf8');
  assert.ok(!scenesPage.includes('data-view'), 'the single page has no film body flag');
  for (const page of ['src/main.tsx', 'src/player/app.tsx', 'src/player/store.ts', 'src/style.css']) {
    const source = readFileSync(fileURLToPath(new URL(`../${page}`, import.meta.url)), 'utf8');
    assert.ok(!source.includes('film.html'), `${page} keeps no film page link`);
    assert.ok(!source.includes('filmPage'), `${page} keeps no film page flag`);
    assert.ok(!source.includes('film-view'), `${page} keeps no film-only layout`);
  }
});

test('the removed sound lab keeps no page, entry, source or catalog link', () => {
  assert.ok(!existsSync(fileURLToPath(new URL('../sound-lab.html', import.meta.url))), 'the sound lab page is gone');
  assert.ok(!existsSync(fileURLToPath(new URL('../src/sound-lab', import.meta.url))), 'the lab-only sources are gone');
  assert.ok(!devTools.some((tool) => tool.href.includes('sound-lab')), 'the workshop has no sound lab card');
  const vite = readFileSync(fileURLToPath(new URL('../vite.config.ts', import.meta.url)), 'utf8');
  assert.ok(!vite.includes('sound-lab'), 'the build no longer inputs the sound lab page');
  for (const page of ['src/game/app.tsx', 'src/player/app.tsx', 'src/fight/shell.ts']) {
    const source = readFileSync(fileURLToPath(new URL(`../${page}`, import.meta.url)), 'utf8');
    assert.ok(!source.includes('sound-lab.html'), `${page} keeps no sound lab link`);
  }
});

/** The desktop cells measured at 1600×900: 388×186 with one empty slot, back under the left column. */
function wideGrid(): GridRect[] {
  const cells: GridRect[] = [];
  const keys = ['fight', 'animations', 'scenes', 'lighting', 'camera', 'getup', 'replay'];
  keys.forEach((id, index) => {
    const column = index % 3;
    const row = Math.floor(index / 3);
    cells.push({ id, left: column * 398, top: row * 196, width: 388, height: 186 });
  });
  cells.push({ id: 'back', left: -173, top: 635, width: 224, height: 45 });
  return cells;
}

test('workshop focus follows the painted columns, the incomplete last row and the way out', () => {
  const wide = wideGrid();
  assert.equal(gridNeighbor(wide, null, 'right'), 'fight');
  assert.equal(gridNeighbor(wide, 'fight', 'right'), 'animations');
  assert.equal(gridNeighbor(wide, 'animations', 'right'), 'scenes');
  assert.equal(gridNeighbor(wide, 'scenes', 'right'), null);
  assert.equal(gridNeighbor(wide, 'fight', 'left'), null);
  assert.equal(gridNeighbor(wide, 'fight', 'up'), null);
  assert.equal(gridNeighbor(wide, 'fight', 'down'), 'lighting');
  assert.equal(gridNeighbor(wide, 'animations', 'down'), 'camera', 'the column mate comes first');
  assert.equal(gridNeighbor(wide, 'scenes', 'down'), 'getup', 'the column mate comes first');
  assert.equal(gridNeighbor(wide, 'lighting', 'up'), 'fight');
  assert.equal(gridNeighbor(wide, 'camera', 'up'), 'animations');
  assert.equal(gridNeighbor(wide, 'getup', 'up'), 'scenes');
  assert.equal(gridNeighbor(wide, 'lighting', 'down'), 'replay', 'the last row follows under the first column');
  assert.equal(gridNeighbor(wide, 'camera', 'down'), null, 'nothing sits below the second column');
  assert.equal(gridNeighbor(wide, 'getup', 'down'), null, 'nothing sits below the third column');
  assert.equal(gridNeighbor(wide, 'replay', 'up'), 'lighting');
  assert.equal(gridNeighbor(wide, 'lighting', 'left'), 'back', 'the return control sits left of the first column');
  assert.equal(gridNeighbor(wide, 'lighting', 'right'), 'camera', 'the nearest column to the right wins');
  assert.equal(gridNeighbor(wide, 'replay', 'down'), 'back', 'the return control is reachable from the last row');
  assert.equal(gridNeighbor(wide, 'back', 'up'), 'replay');
  assert.equal(gridNeighbor([], 'fight', 'right'), null);

  const narrow: GridRect[] = [
    { id: 'fight', left: 0, top: 0, width: 200, height: 80 },
    { id: 'animations', left: 0, top: 100, width: 200, height: 80 },
  ];
  assert.equal(gridNeighbor(narrow, 'fight', 'right'), null);
  assert.equal(gridNeighbor(narrow, 'fight', 'down'), 'animations');

  const two: GridRect[] = [
    { id: 'fight', left: 0, top: 0, width: 100, height: 80 },
    { id: 'animations', left: 120, top: 0, width: 100, height: 80 },
    { id: 'scenes', left: 0, top: 100, width: 100, height: 80 },
    { id: 'lighting', left: 120, top: 100, width: 100, height: 80 },
  ];
  assert.equal(gridNeighbor(two, 'animations', 'right'), null);
  assert.equal(gridNeighbor(two, 'animations', 'down'), 'lighting');
  assert.equal(gridNeighbor(two, 'fight', 'down'), 'scenes');
});

test('a held workshop confirmation does not repeat, and a diagonal moves one axis', () => {
  const moves: string[] = [];
  const prevented: string[] = [];
  const keyboard = createGridKeyboard((direction) => moves.push(direction));
  const event = (key: string, repeat: boolean, timeStamp: number) => ({
    key,
    repeat,
    timeStamp,
    preventDefault() { prevented.push(key + (repeat ? ':repeat' : '')); },
  });
  keyboard.handle(event('ArrowRight', false, 0));
  keyboard.handle(event('ArrowRight', true, 100));
  keyboard.handle(event('ArrowRight', true, 420));
  keyboard.handle(event('Enter', false, 500));
  keyboard.handle(event('Enter', true, 700));
  keyboard.handle(event(' ', true, 800));
  assert.deepEqual(moves, ['right', 'right']);
  assert.deepEqual(prevented, ['ArrowRight', 'ArrowRight:repeat', 'ArrowRight:repeat', 'Enter:repeat', ' :repeat']);
  keyboard.reset();
  keyboard.handle(event('ArrowDown', true, 900));
  assert.deepEqual(moves, ['right', 'right', 'down']);

  assert.equal(primaryPadDirection({ left: false, right: true, up: false, down: true }), 'right');
  assert.equal(primaryPadDirection({ left: true, right: false, up: true, down: false }), 'left');
  assert.equal(primaryPadDirection({ left: false, right: false, up: false, down: true }), 'down');
  assert.equal(primaryPadDirection({ left: false, right: false, up: false, down: false }), 0);
});

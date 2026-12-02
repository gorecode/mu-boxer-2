import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseMenuFocus,
  parsePracticeEntry,
  practiceEntryHref,
  practiceExitHref,
} from '../src/game/navigation.ts';
import { createMenuFlowState, currentStage, currentToken } from '../src/game/flow.ts';
import { legacySceneRedirect } from '../src/game/legacy.ts';

test('practice accepts only the two named internal entries and ignores return URLs', () => {
  assert.equal(parsePracticeEntry('?from=menu'), 'menu');
  assert.equal(parsePracticeEntry('?from=fight'), 'fight');
  assert.equal(parsePracticeEntry('?from=menu&return=https%3A%2F%2Fevil.example'), 'menu');
  assert.equal(parsePracticeEntry('?return=https%3A%2F%2Fevil.example'), null);
  assert.equal(parsePracticeEntry('?from=external'), null);
  assert.equal(parsePracticeEntry('?from='), null);
  assert.equal(parsePracticeEntry(''), null);
});

test('practice entry links stay inside the stand and carry the context explicitly', () => {
  assert.equal(practiceEntryHref('menu'), './practice.html?from=menu');
  assert.equal(practiceEntryHref('fight'), './practice.html?from=fight');
});

test('practice exits to the menu by default and to the fight only for the fight entry', () => {
  assert.equal(practiceExitHref(null), './index.html?focus=practice');
  assert.equal(practiceExitHref('menu'), './index.html?focus=practice');
  assert.equal(practiceExitHref('fight'), './fight.html');
});

test('the menu focus entry is a narrow practice return, not a general route', () => {
  assert.equal(parseMenuFocus('?focus=practice'), 'practice');
  assert.equal(parseMenuFocus('?focus=practice&return=https://evil.example'), 'practice');
  assert.equal(parseMenuFocus('?focus=https://evil.example'), null);
  assert.equal(parseMenuFocus('?focus=settings'), null);
  assert.equal(parseMenuFocus('?focus=dev'), null);
  assert.equal(parseMenuFocus('#focus=practice'), null);
  assert.equal(parseMenuFocus(''), null);
});

test('the practice return opens the menu with the practice item focused and no intro token', () => {
  const state = createMenuFlowState('practice');
  assert.deepEqual(state.screen, { kind: 'menu', focus: 'practice' });
  assert.equal(currentToken(state), undefined);
  assert.equal(currentStage(state), undefined);
});

test('legacy scene hashes keep redirecting to the viewer and are not practice entries', () => {
  assert.equal(legacySceneRedirect('/mu-boxer/index.html', '#scene=precinct&t=6.5'), 'scenes.html#scene=precinct&t=6.5');
  assert.equal(legacySceneRedirect('/mu-boxer/game.html', '#scene=precinct'), null);
  assert.equal(parseMenuFocus('?focus=practice'), 'practice');
});

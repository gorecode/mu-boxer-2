import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { checkFighterHandoffs } from '../scripts/ci/fighter-handoffs.ts';
import { FIGHTERS, defineFighterRegistry } from '../src/fight/fighters.ts';
import { stages, type Stage } from '../src/game/route.ts';

const approvedArt = 'https://github.com/gorecode/mu-boxer-2/tree/1800ec00e14931162d522e40727aedf7098ddf55/handoff/animator/feral-base-v1';
const playable = { approvedArt, intent: 'playable', promotionIssue: 858, storyChapter: 'animator' };
const animator = FIGHTERS.descriptor('animator');
const emptyRegistry = defineFighterRegistry([]);
const temporaryStory: readonly Stage[] = stages.map(stage => stage.id === 'animator'
  ? { ...stage, encounter: { ...stage.encounter!, character: 'story-dummy', temporary: true } }
  : stage);

function handoffStore(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'fighter-handoffs-'));
  t.after(() => rmSync(directory, { recursive: true }));
  return {
    directory,
    add(id: string, manifest: unknown) {
      const pack = join(directory, id);
      mkdirSync(pack, { recursive: true });
      writeFileSync(join(pack, 'manifest.json'), JSON.stringify(manifest));
    },
  };
}

test('an approved art package with no runtime fighter already needs its own promotion issue', t => {
  const store = handoffStore(t);
  mkdirSync(join(store.directory, 'animator'));
  assert.throws(() => checkFighterHandoffs(store.directory, emptyRegistry, temporaryStory), /animator\/manifest\.json/);

  for (const promotionIssue of [undefined, '858', 0, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    store.add('animator', { ...playable, promotionIssue });
    assert.throws(() => checkFighterHandoffs(store.directory, emptyRegistry, temporaryStory), /promotionIssue/);
  }
  store.add('animator', { ...playable, approvedArt: approvedArt.replace(/tree\/[a-f0-9]{40}/, 'tree/main') });
  assert.throws(() => checkFighterHandoffs(store.directory, emptyRegistry, temporaryStory), /pinned art files/);

  store.add('animator', { ...playable, storyChapter: null });
  assert.doesNotThrow(() => checkFighterHandoffs(store.directory, emptyRegistry, temporaryStory));
});

test('an early stand milestone can stay staged against its own promotion issue', t => {
  const store = handoffStore(t);
  const wip = defineFighterRegistry([{
    ...animator, vitals: 'dummy', policy: undefined, picker: false, roster: false,
    publication: { state: 'staged', issue: 858 },
  }]);

  assert.throws(() => checkFighterHandoffs(store.directory, wip, temporaryStory), /missing handoff/);
  store.add('animator', { ...playable, promotionIssue: 830 });
  assert.throws(() => checkFighterHandoffs(store.directory, wip, temporaryStory), /must point to promotion issue #830/);
  store.add('animator', playable);
  assert.doesNotThrow(() => checkFighterHandoffs(store.directory, wip, temporaryStory));
});

test('promotion requires public pickers and the actual named Story encounter', t => {
  const store = handoffStore(t);
  const released = defineFighterRegistry([animator]);
  assert.throws(() => checkFighterHandoffs(store.directory, released, stages), /missing handoff/);

  store.add('animator', { ...playable, storyChapter: null });
  assert.throws(() => checkFighterHandoffs(store.directory, released, temporaryStory), /resolve the Story chapter/);

  store.add('animator', playable);
  const hidden = defineFighterRegistry([{ ...animator, picker: false }]);
  assert.throws(() => checkFighterHandoffs(store.directory, hidden, stages), /Versus and Free Practice/);
  const neutral = defineFighterRegistry([{ ...animator, policy: undefined }]);
  assert.throws(() => checkFighterHandoffs(store.directory, neutral, stages), /named CPU policy/);
  assert.throws(() => checkFighterHandoffs(store.directory, released, temporaryStory), /Story chapter animator/);
  assert.doesNotThrow(() => checkFighterHandoffs(store.directory, released, stages));
});

test('a preview or Story omission needs an explicit owner decision', t => {
  const store = handoffStore(t);
  const decision = 'https://github.com/gorecode/mu-boxer-2/issues/875#issuecomment-1';
  store.add('animator', { approvedArt, intent: 'preview-only' });
  assert.throws(() => checkFighterHandoffs(store.directory, emptyRegistry, stages), /needs an owner decision/);
  store.add('animator', { approvedArt, intent: 'preview-only', previewDecision: decision });
  assert.doesNotThrow(() => checkFighterHandoffs(store.directory, emptyRegistry, stages));
  assert.throws(() => checkFighterHandoffs(store.directory, FIGHTERS, stages), /cannot have a runtime fighter/);

  const released = defineFighterRegistry([animator]);
  store.add('animator', { ...playable, storyChapter: null, storyOmissionDecision: 'planned later' });
  assert.throws(() => checkFighterHandoffs(store.directory, released, temporaryStory), /Story omission needs an owner decision/);
  store.add('animator', { ...playable, storyChapter: null, storyOmissionDecision: decision });
  assert.doesNotThrow(() => checkFighterHandoffs(store.directory, released, temporaryStory));
});

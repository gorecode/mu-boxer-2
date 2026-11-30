import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFight, idleInput, stepFight, type Input } from '../src/fight/model.ts';
import { moves, workerAttacks, type Attack } from '../src/fight/moves.ts';
import { formatRecipe, guideCopy, guideEntries, guideEntryById, guideEntryByMove, keyboardLabels, padLabels, type GuideEntry } from '../src/fight/move-guide.ts';
import { characters, copyFor } from '../src/animation-viewer/catalog.ts';

const dt = 1 / 120;
const frames = (s: ReturnType<typeof createFight>, input: Partial<Input>, count: number): void => {
  for (let i = 0; i < count; i++) stepFight(s, { ...idleInput(), ...input }, dt);
};

function ready(facing: 1 | -1) {
  const s = createFight('street', true);
  s.phase = 'fighting';
  s.player.x = 700; s.player.facing = facing;
  s.worker.x = facing === 1 ? 920 : 480; s.worker.facing = facing === 1 ? -1 : 1;
  return s;
}

/** One guide recipe executed through the ordinary input path; returns the last move it produced. */
function execute(entry: GuideEntry, facing: 1 | -1): Attack | undefined {
  const s = ready(facing);
  const raw = (dir: string): string => dir === 'forward' ? (facing === 1 ? 'right' : 'left')
    : dir === 'back' ? (facing === 1 ? 'left' : 'right') : dir;
  for (const step of entry.steps) {
    for (const tap of step.seq ?? []) {
      const key = raw(tap.dir);
      frames(s, { [key]: true } as Partial<Input>, 4);
      frames(s, {}, 2);
      if (tap.taps === 2) {
        frames(s, { [key]: true } as Partial<Input>, 4);
        frames(s, {}, 2);
      }
    }
    if (step.button) {
      const held: Partial<Input> = {};
      for (const dir of step.hold ?? []) (held as Record<string, boolean>)[raw(dir)] = true;
      frames(s, { ...held, [step.button]: true } as Partial<Input>, 2);
      frames(s, held, 1);
    }
    frames(s, {}, 2);
  }
  // Drain until the recipe settles: a buffered second light starts once the jab lands.
  const seen: Attack[] = [];
  let last: Attack | undefined;
  for (let i = 0; i < 60; i++) {
    stepFight(s, idleInput(), dt);
    const kind = s.player.action?.kind;
    if (kind && kind !== last) { seen.push(kind); last = kind; }
  }
  return seen.at(-1);
}

test('the guide covers exactly the player command families and no worker attacks', () => {
  const playerMoves = (Object.keys(moves) as Attack[]).filter(move => !workerAttacks.includes(move)).sort();
  const covered = guideEntries.filter(entry => entry.move).map(entry => entry.move!).sort();
  assert.deepEqual(covered, playerMoves);
  for (const move of workerAttacks) assert.equal(guideEntryByMove(move), undefined, `worker move ${move} must not be a player command`);
  assert.equal(guideEntryById('series')?.move, undefined);
  assert.equal(guideEntryById('block')?.move, undefined);
});

test('every entry has complete RU and EN copy, and unknown locales fall back to RU', () => {
  for (const entry of guideEntries) {
    for (const locale of ['ru', 'en']) {
      const copy = guideCopy(entry, locale);
      assert.ok(copy.label && copy.use && copy.limit, `${entry.id} misses ${locale} copy`);
    }
    assert.equal(guideCopy(entry, 'de').label, guideCopy(entry, 'ru').label);
  }
});

test('recipes print arrows relative to the boxer side and device buttons', () => {
  const backfist = guideEntryById('backfist')!;
  assert.equal(formatRecipe(backfist.steps, keyboardLabels(1), 1), '← + K');
  assert.equal(formatRecipe(backfist.steps, keyboardLabels(1), -1), '→ + K');
  const sweep = guideEntryById('crouchSweep')!;
  assert.equal(formatRecipe(sweep.steps, keyboardLabels(1), 1), '↓ + ← + N');
  assert.equal(formatRecipe(sweep.steps, keyboardLabels(1), -1), '↓ + → + N');
  const long = guideEntryById('long')!;
  assert.equal(formatRecipe(long.steps, keyboardLabels(1), 1), '→ ×2 + K');
  assert.equal(formatRecipe(long.steps, padLabels(1), 1), '→ ×2 + X/□');
  assert.equal(formatRecipe(guideEntryById('jab')!.steps, padLabels(1), 1), 'A/×');
});

test('the DEV viewer catalog reuses the shared guide copy and recipes', () => {
  const boxer = characters[0];
  for (const meta of boxer.scenes.filter(scene => scene.kind === 'attack')) {
    const copy = copyFor(boxer, meta);
    const entry = guideEntryByMove(meta.move!);
    assert.ok(copy && entry, `${meta.id} has no shared copy`);
    assert.equal(copy.label, guideCopy(entry, 'ru').label);
    assert.equal(copy.command, formatRecipe(entry.steps, keyboardLabels(1), 1));
    assert.ok(!/\b(вперёд|назад)\b/.test(copy.command), 'command prints arrows, not side words');
  }
});

test('every recipe executes through the real recognizer on both sides', () => {
  for (const entry of guideEntries) {
    if (!entry.move) continue;
    for (const facing of [1, -1] as const) {
      assert.equal(execute(entry, facing), entry.move, `${entry.id} recipe must recognize as ${entry.move} (facing ${facing})`);
    }
  }
});

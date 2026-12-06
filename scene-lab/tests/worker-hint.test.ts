import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hud as hudEn } from '../src/i18n/resources.en.ts';
import { hud as hudRu } from '../src/i18n/resources.ts';
import { changeLocale } from '../src/i18n/index.ts';
import { createMoveCatalog, editCel, moves, snapshotCels } from '../src/fight/moves.ts';
import { workerAttackHint } from '../src/fight/worker-hint.ts';

const sum = (durations: readonly { duration: number }[], until: number) => durations.slice(0, until).reduce((total, cel) => total + cel.duration, 0);

test('worker hints follow custom windup, active, recovery and the lowHigh split without touching the shipped profile', async () => {
  const shipped = snapshotCels(moves);
  const catalog = createMoveCatalog();
  editCel('poke', 0, { duration: 1 }, catalog);
  editCel('poke', 1, { duration: 2 }, catalog);
  editCel('poke', 3, { duration: 2 }, catalog);
  const preview = sum(catalog.poke.cels, 1) + Math.min(1 / 120, catalog.poke.cels[1].duration / 2);
  const deepActive = sum(catalog.poke.cels, 2) - 0.01;
  const settle = sum(catalog.poke.cels, 2) + 0.01;
  const recovery = sum(catalog.poke.cels, 3) + 0.01;
  const stillRecovering = sum(catalog.poke.cels, 4) - 0.01;

  assert.ok(preview > 1);
  assert.equal(workerAttackHint('poke', preview, catalog), hudRu.hints.poke);
  assert.equal(workerAttackHint('poke', preview, moves), hudRu.hints.recover);
  assert.equal(workerAttackHint('poke', deepActive, catalog), hudRu.hints.poke);
  assert.equal(workerAttackHint('poke', deepActive, moves), hudRu.hints.recover);
  assert.equal(workerAttackHint('poke', settle, catalog), hudRu.hints.recover);
  assert.equal(workerAttackHint('poke', recovery, catalog), hudRu.hints.recover);
  assert.equal(workerAttackHint('poke', stillRecovering, catalog), hudRu.hints.recover);
  assert.equal(workerAttackHint('poke', stillRecovering + 1, catalog), hudRu.hints.recover);
  assert.equal(workerAttackHint('poke', -1, catalog), hudRu.hints.poke);

  const low = createMoveCatalog();
  editCel('lowHigh', 0, { duration: 2 }, low);
  const lowContact = sum(low.lowHigh.cels, 1) + 0.01;
  const highStart = sum(low.lowHigh.cels, 3);
  assert.equal(workerAttackHint('lowHigh', lowContact, low), hudRu.hints.lowHighLow);
  assert.equal(workerAttackHint('lowHigh', lowContact, moves), hudRu.hints.recover);
  assert.equal(workerAttackHint('lowHigh', highStart - 1e-4, low), hudRu.hints.recover);
  assert.equal(workerAttackHint('lowHigh', highStart, low), hudRu.hints.lowHighHigh);
  assert.equal(workerAttackHint('lowHigh', highStart + 0.01, low), hudRu.hints.lowHighHigh);
  assert.equal(workerAttackHint('shove', 0.3, moves), hudRu.hints.shove);
  assert.equal(workerAttackHint('shove', 0.5, moves), hudRu.hints.recover);

  await changeLocale('en');
  try {
    assert.equal(workerAttackHint('poke', preview, catalog), hudEn.hints.poke);
    assert.equal(workerAttackHint('poke', preview, moves), hudEn.hints.recover);
    assert.equal(workerAttackHint('poke', deepActive, catalog), hudEn.hints.poke);
    assert.equal(workerAttackHint('poke', settle, catalog), hudEn.hints.recover);
    assert.equal(workerAttackHint('lowHigh', lowContact, low), hudEn.hints.lowHighLow);
    assert.equal(workerAttackHint('lowHigh', highStart, low), hudEn.hints.lowHighHigh);
  } finally {
    await changeLocale('ru');
  }
  assert.equal(workerAttackHint('poke', preview, catalog), hudRu.hints.poke);
  assert.deepEqual(snapshotCels(moves), shipped);
  assert.equal(catalog.poke.cels[2].duration, moves.poke.cels[2].duration);
});

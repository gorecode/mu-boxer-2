import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stages, stubMessage } from '../src/game/route.ts';

test('every stub stage carries its approved message and real fights carry none', () => {
  const expected: Record<string, string> = {
    animator: 'Заглушка боя с Аниматором. После победы Боксёр продолжил бы путь к МФЦ.',
    slider: 'Заглушка боя с Неформалом. После победы Боксёр продолжил бы путь к зданию МФЦ.',
    service: 'Заглушка боя с Анжеликой. После победы Боксёр отправился бы за справкой к другим сотрудникам.',
    queue: 'Заглушка боя с Бабкой. После победы Боксёр прошёл бы к окошку.',
    bandit: 'Заглушка боя с Бандитом. После победы Боксёр забрал бы пустой бланк справки.',
  };
  const stubStages = stages.filter((stage) => stage.encounter?.kind === 'stub').map((stage) => stage.id);
  assert.deepEqual(stubStages.sort(), Object.keys(expected).sort());
  for (const stage of stages) {
    const encounter = stage.encounter;
    if (encounter?.kind === 'stub') assert.equal(encounter.message, expected[stage.id]);
    else assert.equal(encounter === null || !('message' in encounter), true);
  }
  assert.deepEqual(stages.filter((stage) => stage.encounter?.kind === 'fight').map((stage) => stage.id), ['worker', 'precinct']);
});

test('stubMessage rejects stages without a stub fight', () => {
  assert.throws(() => stubMessage('worker'), /no stub fight/);
  assert.throws(() => stubMessage('precinct'), /no stub fight/);
  assert.throws(() => stubMessage('prologue'), /no stub fight/);
  assert.throws(() => stubMessage('epilogue'), /no stub fight/);
  assert.equal(stubMessage('queue'), 'Заглушка боя с Бабкой. После победы Боксёр прошёл бы к окошку.');
});

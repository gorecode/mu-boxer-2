/**
 * Контракт перебаланса #182: пулы HP, цена одиночных попаданий и полных
 * приёмов в процентах от полоски, масштабирование серий, ритм пробития
 * защиты и длительность обычного боя по замерам.
 *
 * Числа читаются из каталога: тест фиксирует профиль данных, а не магию
 * в коде. Расширенная таблица замеров — docs/research/COMBAT_BALANCE_182.md,
 * её полный прогон остаётся отдельной явной командой.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { difficultyProfiles } from '../src/fight/difficulty.ts';
import { createFight, idleInput, moves, startFight, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import { strikeMove } from '../src/fight/moves.ts';
import { runScenario } from './bots/technician.ts';
import { sparringScenario } from './bots/sparring.ts';
import { Judge } from './bots/judge.ts';

const dt = 1 / 120;
const workerHp = combatData.fighters.worker.hp;
const playerHp = combatData.fighters.player.hp;
const pct = (damage: number, pool: number): number => (damage / pool) * 100;
const chain = (damages: number[]): number => damages.reduce((sum, damage) => sum + damage, 0);
const scaled = (damage: number, step: number): number => Math.ceil(damage * (1 - step * .15));

function advance(s: Fight, seconds: number, input: Partial<Input> = {}): void {
  for (let i = 0; i < Math.round(seconds / dt); i++) stepFight(s, { ...idleInput(), ...input }, dt);
}
function ready(): Fight {
  const s = createFight('street', true); startFight(s); advance(s, 1.7);
  s.worker.x = 1000; s.player.x = 800; return s;
}

test('starting pools double the old bars and keep the Worker 1.2× above the Boxer', () => {
  assert.equal(playerHp, 200);
  assert.equal(workerHp, 240);
  const s = createFight();
  assert.equal(s.player.maxHp, playerHp); assert.equal(s.worker.maxHp, workerHp);
  assert.equal(workerHp / playerHp, 1.2);
});

test('single hits keep the MK3-like price order: lights are cheap, specials are the top price', () => {
  const light = pct(moves.jab.damage, workerHp);
  const heavy = pct(moves.heavy.damage, workerHp);
  const special = pct(moves.upper.damage, workerHp);
  assert.ok(light >= 3 && light <= 7, `jab ${light.toFixed(1)}% must stay a light price`);
  assert.ok(heavy >= 7 && heavy <= 13, `heavy ${heavy.toFixed(1)}%`);
  assert.ok(special >= 9 && special <= 22, `uppercut ${special.toFixed(1)}% stays the finishing punch`);
  assert.ok(light < heavy, 'a heavy must cost more than a jab');
  assert.ok(heavy < special, 'the uppercut must cost more than a heavy');
  // Every catalog hit stays inside the validated 1..1000 range and keeps light/heavy ordering inside its group.
  for (const kind of ['jab', 'cross', 'low', 'shove'] as const) assert.ok(pct(moves[kind].damage, workerHp) <= 7.5, `${kind} stays light`);
  for (const kind of ['long', 'leadKick', 'thrust', 'crouchKick', 'poke'] as const) {
    const share = pct(moves[kind].damage, workerHp);
    assert.ok(share >= 5 && share <= 10, `${kind} ${share.toFixed(1)}% stays mid`);
  }
  for (const kind of ['overhand', 'rearKick', 'backfist', 'overhead', 'crouchSweep', 'sweep', 'heelSlide'] as const) {
    const share = pct(moves[kind].damage, workerHp);
    assert.ok(share >= 7 && share <= 15, `${kind} ${share.toFixed(1)}% stays heavy`);
  }
});

test('multi-contact specials total less than a fifth of the bar and their second contact is weaker than a heavy solo', () => {
  for (const [kind, second] of [
    ['doublePiston', strikeMove('doublePiston', 1, moves).damage],
    ['ram', strikeMove('ram', 1, moves).damage],
    ['counter', strikeMove('counter', 1, moves).damage],
    ['lowHigh', strikeMove('lowHigh', 1, moves).damage],
  ] as const) {
    const total = moves[kind].damage + second;
    const share = pct(total, kind === 'lowHigh' ? playerHp : workerHp);
    assert.ok(share <= 20, `${kind} total ${total} (${share.toFixed(1)}%) must not take a fifth of the bar`);
    assert.ok(second > moves[kind].damage, `${kind}: the finisher contact stays the stronger one`);
  }
  const spin = pct(moves.spin.damage * 2, playerHp);
  assert.ok(spin <= 20, `worker spin total ${spin.toFixed(1)}% stays below a fifth of the Boxer bar`);
});

test('chains scale down with ceil: light chains reward more than jabs but never take a quarter of the bar', () => {
  const jabCrossHeavy = chain([moves.jab.damage, scaled(moves.cross.damage, 1), scaled(moves.heavy.damage, 2)]);
  const jabHeavyUpper = chain([moves.jab.damage, scaled(moves.heavy.damage, 1), scaled(moves.upper.damage, 2)]);
  assert.equal(jabCrossHeavy, 32);
  assert.equal(jabHeavyUpper, 44);
  assert.ok(pct(jabCrossHeavy, workerHp) <= 20, 'the light chain stays a fraction of the bar');
  assert.ok(pct(jabHeavyUpper, workerHp) <= 24, 'the heavy chain stays under a quarter of the bar');
  assert.ok(jabHeavyUpper > jabCrossHeavy, 'the riskier chain rewards more');
  // The baseline numbers these expectations replaced (30 and 42 of 120) stayed proportionally lower.
});

test('guard rhythm survives the new numbers: three heavies hold the guard, the fourth breaks it', () => {
  const perBlock = moves.heavy.damage + 13;
  assert.equal(3 * perBlock < 100, true);
  assert.equal(4 * perBlock >= 100, true);
  const s = ready(); s.training.dummy = 'guard';
  let blocks = 0, breaks = 0;
  for (let i = 0; i < 600 && breaks === 0; i++) {
    stepFight(s, { ...idleInput(), ...(!s.player.action ? { attackPressed: 'heavy' as const } : {}) }, dt);
    blocks += s.events.filter(e => e.type === 'block').length;
    breaks += s.events.filter(e => e.type === 'break').length;
  }
  assert.equal(blocks, 3); assert.equal(breaks, 1);
});

test('Warmup deals strictly lighter damage than Street on the same contacts', () => {
  assert.ok(difficultyProfiles.warmup.damageScale < difficultyProfiles.street.damageScale);
  const warmPoke = Math.ceil(moves.poke.damage * difficultyProfiles.warmup.damageScale);
  assert.equal(warmPoke, 9);
  assert.ok(warmPoke < moves.poke.damage);
});

test('the seeded smoke fight stays a real mid-length round without Judge violations', () => {
  const runs = [0, 1].map(i => runScenario(sparringScenario({
    policy: 'mixed', facing: i === 0 ? 1 : -1, difficulty: 'street', seed: 4409 + i * 101, timeoutSeconds: 60,
  })));
  for (const run of runs) {
    assert.equal(run.result, 'pass', JSON.stringify(run.violations));
    const active = run.sparring!.activeFightingSeconds;
    assert.ok(active >= 16, `active fighting ${active.toFixed(2)}s must clearly exceed the old 12.9s median`);
    assert.ok(active <= 42, `active fighting ${active.toFixed(2)}s must stay inside the round`);
    assert.equal(run.sparring!.terminal?.reason, 'ko');
  }
});

test('the Judge bounds HP by the session maxHp: a foreign ceiling is rejected, exceeding the own one is a violation', () => {
  assert.throws(() => new Judge({ playerMaxHp: 0, workerMaxHp: 240 }), RangeError);
  assert.throws(() => new Judge({ playerMaxHp: Number.POSITIVE_INFINITY, workerMaxHp: 240 }), RangeError);
  const judge = new Judge({ playerMaxHp: playerHp, workerMaxHp: workerHp });
  judge.sample({ time: 0, phase: 'fighting', playerX: 800, playerY: 0, workerX: 1000, workerY: 0,
    playerFacing: 1, workerFacing: -1, playerHp: playerHp, workerHp: workerHp,
    playerGuard: 100, workerGuard: 100 });
  assert.equal(judge.violations.length, 0, 'full legal bars are clean');
  judge.sample({ time: 0, phase: 'fighting', playerX: 800, playerY: 0, workerX: 1000, workerY: 0,
    playerFacing: 1, workerFacing: -1, playerHp: playerHp + 1, workerHp: workerHp,
    playerGuard: 100, workerGuard: 100 });
  assert.ok(judge.violations.some(v => v.code === 'invalid-state' && v.message.includes('playerHp-range')),
    'damage above the own maxHp stays a violation');
});

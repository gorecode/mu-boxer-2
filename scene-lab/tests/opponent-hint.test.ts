import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATTACK_IDS, type Attack } from '../src/fight/combat-data.ts';
import { moves, type CelPhase } from '../src/fight/moves.ts';
import { lossCopy, opponentAttackHint, opponentIdleHint, winCopy } from '../src/fight/presentation.ts';
import { changeLocale } from '../src/i18n/index.ts';
import { hud as hudEn } from '../src/i18n/resources.en.ts';
import { hud as hudRu } from '../src/i18n/resources.ts';

/** Opponents that never own authored Worker copy. */
const OTHER_OPPONENTS = ['animator', 'officer', 'story-dummy', 'boxer'] as const;
const PHASES: readonly CelPhase[] = ['windup', 'active', 'settle', 'recovery'];

/** One action time inside the first cel of a phase of the shipped move; null when the clip has no such phase. */
function phaseTime(kind: Attack, phase: CelPhase): number | null {
  let elapsed = 0;
  for (const cel of moves[kind].cels) {
    if (cel.phase === phase) return elapsed + Math.min(cel.duration / 2, 0.01);
    elapsed += cel.duration;
  }
  return null;
}

/** The same time, for a phase the shipped clip must have. */
function at(kind: Attack, phase: CelPhase): number {
  const time = phaseTime(kind, phase);
  if (time === null) throw new Error(`${kind} has no ${phase} cel`);
  return time;
}

const workerCopy = (hud: typeof hudRu): string[] => Object.values(hud.hints).filter(line => line !== hud.hints.neutralRecover);

test('the Worker keeps every authored cue through the shared resolver', () => {
  assert.equal(opponentAttackHint('worker', 'poke', at('poke', 'active'), moves), hudRu.hints.poke);
  assert.equal(opponentAttackHint('worker', 'sweep', at('sweep', 'windup'), moves), hudRu.hints.sweep);
  assert.equal(opponentAttackHint('worker', 'shove', at('shove', 'active'), moves), hudRu.hints.shove);
  assert.equal(opponentAttackHint('worker', 'lowHigh', at('lowHigh', 'windup'), moves), hudRu.hints.lowHighLow);
  assert.equal(opponentAttackHint('worker', 'poke', at('poke', 'settle'), moves), hudRu.hints.recover);
  assert.equal(opponentAttackHint('worker', 'poke', at('poke', 'recovery'), moves), hudRu.hints.recover);
  assert.equal(opponentIdleHint('worker', 0.5), hudRu.hints.gripSwap);
  assert.equal(opponentIdleHint('worker', 0), '');
});

test('no non-Worker opponent resolves Worker copy for any action id or phase', () => {
  const allowed = new Set(['', hudRu.hints.neutralRecover]);
  for (const opponent of OTHER_OPPONENTS) {
    for (const kind of ATTACK_IDS) {
      for (const phase of PHASES) {
        const time = phaseTime(kind, phase);
        if (time === null) continue;
        const hint = opponentAttackHint(opponent, kind, time, moves);
        assert.ok(allowed.has(hint), `${opponent}/${kind}/${phase} resolved ${JSON.stringify(hint)}`);
        assert.ok(!workerCopy(hudRu).includes(hint), `${opponent}/${kind}/${phase} borrowed Worker copy`);
      }
    }
    assert.equal(opponentIdleHint(opponent, 0.5), '', `${opponent} must not show the Worker grip-swap tell`);
  }
});

test('an unlisted non-Worker action gets the neutral cue or an empty caption, never the Worker line', () => {
  // The Animator's brick release and the Officer's aimed shot wind up or strike: nothing is claimed.
  assert.equal(opponentAttackHint('animator', 'animatorBrickPocket', at('animatorBrickPocket', 'windup'), moves), '');
  assert.equal(opponentAttackHint('animator', 'animatorBrickPocket', at('animatorBrickPocket', 'active'), moves), '');
  assert.equal(opponentAttackHint('officer', 'shot', at('shot', 'windup'), moves), '');
  assert.equal(opponentAttackHint('officer', 'shot', at('shot', 'active'), moves), '');
  // The recovery cue follows the resolved phase of that very move.
  assert.equal(opponentAttackHint('animator', 'animatorClawPounce', at('animatorClawPounce', 'active'), moves), '');
  assert.equal(opponentAttackHint('animator', 'animatorClawPounce', at('animatorClawPounce', 'recovery'), moves), hudRu.hints.neutralRecover);
  assert.equal(opponentAttackHint('animator', 'animatorBrickPocket', at('animatorBrickPocket', 'settle'), moves), hudRu.hints.neutralRecover);
  assert.equal(opponentAttackHint('officer', 'shot', at('shot', 'recovery'), moves), hudRu.hints.neutralRecover);
  // A Worker-family action id played by another opponent stays neutral too.
  assert.equal(opponentAttackHint('boxer', 'poke', at('poke', 'active'), moves), '');
  assert.equal(opponentAttackHint('boxer', 'poke', at('poke', 'recovery'), moves), hudRu.hints.neutralRecover);
  assert.notEqual(hudRu.hints.neutralRecover, hudRu.hints.recover);
  assert.notEqual(hudEn.hints.neutralRecover, hudEn.hints.recover);
  assert.ok(!/лопат/i.test(hudRu.hints.neutralRecover));
  assert.ok(!/shovel/i.test(hudEn.hints.neutralRecover));
});

test('loss copy follows the actual opponent in both languages', async () => {
  const check = (copy: typeof hudRu.result | typeof hudEn.result) => {
    const roster = ['officer', 'animator', 'slider', 'angelika', 'grandma', 'bandit'] as const;
    for (const opponent of roster) assert.equal(lossCopy(opponent), copy[`${opponent}Tip`], opponent);
    assert.equal(lossCopy('bandit', 'warmup'), copy.banditTip);
    assert.equal(lossCopy('bandit', 'street'), copy.banditStreetTip);
    assert.notEqual(copy.banditStreetTip, copy.banditTip);
    assert.equal(lossCopy('worker', 'street'), copy.copyLoss);
    for (const opponent of ['story-dummy', 'boxer']) assert.equal(lossCopy(opponent), copy.copyLossNeutral);
    assert.equal(new Set([...roster, 'worker', 'story-dummy'].map(id => lossCopy(id))).size, 8);
  };
  check(hudRu.result);
  assert.match(winCopy('angelika'), /не возражала\.$/);
  assert.match(winCopy('grandma'), /не возражала\.$/);
  assert.match(winCopy('officer'), /не возражал\.$/);
  await changeLocale('en');
  try {
    check(hudEn.result);
    assert.match(winCopy('angelika'), /^Angelika raised/);
    assert.ok(!/shovel/i.test(hudEn.result.copyLossNeutral));
  } finally {
    await changeLocale('ru');
  }
  assert.equal(lossCopy('animator'), hudRu.result.animatorTip);
  assert.ok(!/лопат/i.test(hudRu.result.copyLossNeutral));
});

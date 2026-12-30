import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATTACK_IDS, combatData, type Attack } from '../src/fight/combat-data.ts';
import { actionDeadline, moves, type CelPhase } from '../src/fight/moves.ts';
import { createStoryHint, createVersusHint, lossCopy, opponentAttackHint, opponentIdleHint, winCopy } from '../src/fight/presentation.ts';
import { createFightState } from '../src/fight/state.ts';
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

const workerCopy = (hud: typeof hudRu): string[] => Object.entries(hud.hints)
  .filter(([key]) => key !== 'neutralRecover' && key !== 'releaseBlock' && key !== 'counterNow').map(([, line]) => line);

function closeRecovery() {
  const s = createFightState();
  s.phase = 'fighting';
  s.match = { ...s.match, p2: 'slider' };
  s.worker.x = s.player.x + 260;
  s.worker.action = { kind: 'sliderKneeSlide', time: at('sliderKneeSlide', 'settle'), connected: true, result: 'block' };
  return s;
}

for (const cpu of ['p1', 'p2'] as const) {
  test(`Quick Fight reads the human's reach and guard against CPU ${cpu}`, () => {
    const s = closeRecovery();
    s.match = cpu === 'p1'
      ? { p1: 'slider', p2: 'officer', controllers: { p1: 'ai', p2: 'human' } }
      : { p1: 'officer', p2: 'slider', controllers: { p1: 'human', p2: 'ai' } };
    if (cpu === 'p1') {
      s.player.action = s.worker.action;
      s.worker.action = null;
    }
    const [human, bot, seat] = cpu === 'p1' ? [s.worker, s.player, s.p2] as const : [s.player, s.worker, s] as const;
    const hint = createVersusHint();
    const check = () => hint(s, moves);
    seat.lightHand = 'cross';
    s.worker.x = s.player.x + moves.lightRight.range + 1;
    assert.equal(check(), '');
    s.worker.x--;
    seat.held.block = true;
    s.hitstop = .05;
    assert.equal(check(), '');
    s.hitstop = 0;
    human.reaction = 'guard';
    assert.equal(check(), '');
    human.reaction = null;
    assert.equal(check(), hudRu.hints.releaseBlock);
    seat.held.block = false;
    assert.equal(check(), hudRu.hints.counterNow);
    human.stun = .1;
    assert.equal(check(), '');
    human.stun = 0;
    seat.getup.state = { phase: 'delay', armed: true, landing: 0, deadline: .5, progress: 0 };
    assert.equal(check(), '');
    seat.getup.state = null;
    bot.action = { kind: 'sliderKneeSlide', time: at('sliderKneeSlide', 'recovery'), connected: false };
    assert.equal(check(), hudRu.hints.counterNow);
    human.action = { kind: 'lightRight', time: 0, connected: false };
    assert.equal(check(), '');
    human.action = null;
    assert.equal(check(), hudRu.hints.counterNow);
    assert.equal(hint(null, moves), '');
    bot.action.time = actionDeadline(moves.sliderKneeSlide, undefined) - .08;
    assert.equal(check(), '');
  });
}

test('Quick Fight keeps tells, gaps, throws and human matches free from counter prompts', () => {
  const hint = createVersusHint();
  const s = closeRecovery();
  s.match.p2 = 'worker';
  const check = () => hint(s, moves);
  s.worker.action = null;
  s.brain.stageTime = .6;
  assert.equal(check(), '');
  for (const phase of ['windup', 'active', 'settle'] as const) {
    s.worker.action = { kind: 'lowHigh', time: at('lowHigh', phase), connected: false };
    assert.equal(check(), '', phase);
  }
  s.worker.action = { kind: 'lowHigh', time: at('lowHigh', 'recovery'), connected: false };
  assert.equal(check(), hudRu.hints.counterNow);
  s.match.controllers.p2 = 'human';
  assert.equal(check(), '');
  s.match.controllers.p2 = 'ai';
  s.match.p2 = 'bandit';
  s.worker.action = { kind: 'banditGroundWave', time: at('banditGroundWave', 'recovery'), connected: false };
  assert.equal(check(), '');
});

test('Story waits through impact, distinguishes held guard and drops the invitation on the first attack', () => {
  const s = closeRecovery();
  const hint = createStoryHint();
  s.player.blocking = s.held.block = true;
  s.hitstop = .02;
  assert.equal(hint(s, moves), '');
  s.hitstop = 0;
  s.player.reaction = 'guard';
  assert.equal(hint(s, moves), '');
  s.player.reaction = null;
  assert.equal(hint(s, moves), hudRu.hints.releaseBlock);
  s.player.blocking = false;
  assert.equal(hint(s, moves), hudRu.hints.releaseBlock);
  s.held.block = false;
  assert.equal(hint(s, moves), hudRu.hints.neutralRecover);
  s.player.action = { kind: 'jab', time: 0, connected: false };
  assert.equal(hint(s, moves), '');
});

test('Story only invites a grounded, close and available response in a live round', () => {
  const hint = createStoryHint();
  const s = closeRecovery();
  const check = () => hint(s, moves);
  assert.equal(check(), hudRu.hints.neutralRecover);
  for (const phase of ['paused', 'ending', 'draw', 'win', 'loss', 'countdown'] as const) {
    s.phase = phase;
    assert.equal(check(), '', phase);
  }
  s.phase = 'fighting';
  for (const who of [s.player, s.worker]) {
    const hp = who.hp;
    who.hp = 0;
    assert.equal(check(), '');
    who.hp = hp;
    who.y = 1;
    assert.equal(check(), '');
    who.y = 0;
  }
  for (const reaction of ['light', 'down', 'getup'] as const) {
    s.player.reaction = reaction;
    assert.equal(check(), '', reaction);
  }
  s.player.reaction = null;
  s.getup.state = { phase: 'delay', armed: true, landing: 0, deadline: .5, progress: 0 };
  assert.equal(check(), '');
  s.getup.state = null;
  for (const field of ['stun', 'dodge'] as const) {
    s.player[field] = .01;
    assert.equal(check(), '', field);
    s.player[field] = 0;
  }
  s.player.dash = { time: .01, direction: 1, travel: 1 };
  assert.equal(check(), '');
  s.player.dash = null;
  s.worker.x = s.player.x + moves.jab.range + 1;
  assert.equal(check(), '');
  s.worker.x--;
  assert.equal(check(), hudRu.hints.neutralRecover);
  s.player.facing = -1;
  assert.equal(check(), '');
});

test('no flash on a late unlock, a new move or a changed instruction near the deadline', () => {
  const hint = createStoryHint();
  const s = closeRecovery(), a = s.worker.action!;
  const end = actionDeadline(moves[a.kind], a.result);
  a.time = end - .08;
  assert.equal(hint(s, moves), '');
  a.time = end - .17;
  assert.equal(hint(s, moves), hudRu.hints.neutralRecover);
  for (let i = 19; i > 0; i--) {
    a.time = end - i / 120;
    assert.equal(hint(s, moves), hudRu.hints.neutralRecover);
  }
  s.held.block = true;
  assert.equal(hint(s, moves), '');
  s.held.block = false;
  assert.equal(hint(s, moves), '');
  a.time = end - .25;
  assert.equal(hint(s, moves), hudRu.hints.neutralRecover);
  s.worker.action = { ...a, time: end - .01 };
  assert.equal(hint(s, moves), '');
  s.worker.action = a;
  s.remaining = .04;
  assert.equal(hint(s, moves), '');
});

test('Story keeps Worker tells, not an opening between strikes or during a projectile release', async () => {
  const s = closeRecovery();
  const hint = createStoryHint();
  s.match = { ...s.match, p2: 'worker' };
  const action = s.worker.action!;
  action.kind = 'lowHigh';
  action.time = at(action.kind, 'windup');
  assert.equal(hint(s, moves), hudRu.hints.lowHighLow);
  action.time = at(action.kind, 'settle');
  assert.equal(hint(s, moves), '');
  action.time = at(action.kind, 'recovery');
  assert.equal(hint(s, moves), hudRu.hints.recover);
  s.worker.action = null;
  s.brain.stageTime = .6;
  assert.equal(hint(s, moves), hudRu.hints.gripSwap);
  s.player.stun = .1;
  assert.equal(hint(s, moves), '');
  s.player.stun = s.brain.stageTime = 0;
  assert.equal(hint(s, moves), '');
  s.match = { ...s.match, p2: 'bandit' };
  s.worker.action = { kind: 'banditGroundWave', connected: false, time: at('banditGroundWave', 'recovery') };
  assert.equal(hint(s, moves), '');
  s.worker.action = { kind: 'banditLowStraight', connected: true, result: 'block', time: at('banditLowStraight', 'settle') };
  await changeLocale('en');
  try {
    s.player.blocking = true;
    assert.equal(hint(s, moves), hudEn.hints.releaseBlock);
    s.player.blocking = false;
    assert.equal(hint(s, moves), hudEn.hints.neutralRecover);
  } finally { await changeLocale('ru'); }
});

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
    for (const opponent of roster) {
      const expected = copy[`${opponent}Tip`].replace('{{magazine}}', String(combatData.shot.magazine));
      assert.equal(lossCopy(opponent), expected, opponent);
    }
    for (const difficulty of ['warmup', 'street'] as const) {
      assert.match(lossCopy('officer', difficulty), /6 (выстрелов|shots)/);
    }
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

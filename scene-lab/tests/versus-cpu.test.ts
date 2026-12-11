import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import {
  createVersusMatch,
  reduceVersusMatch,
  type VersusMatchConfig,
  type VersusMatchEvent,
  type VersusMatchState,
} from '../src/game/versus-match.ts';
import { defineFighterRegistry, FIGHTERS, type FighterDescriptor } from '../src/fight/fighters.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';
import type { Fight, InputEvent, PressButton } from '../src/fight/model.ts';

/**
 * Fixtures for the tie and CPU rules. After the Officer's shot integration
 * (#521) no production lineup is scoreless, so the neutral-mirror test stages
 * its own registered pair without any granted attack. The jabber owns a jab
 * behind the Officer policy, whose paths never request it (#626).
 */
const SPECTATOR: FighterDescriptor = {
  id: 'spectator',
  vitals: 'worker',
  control: 'worker',
  geometry: 'officer',
  art: { spriteSet: 'officer', idle: { poses: [0, 1], durationsMs: [400, 600] }, walk: null, reactions: 'idle' },
  commands: [],
  grants: [],
  getup: 'natural',
  roster: false,
  name: { key: 'officer' },
  portrait: 'art/fight/officer-0.webp',
};
const JABBER: FighterDescriptor = {
  ...SPECTATOR,
  id: 'jabber',
  commands: ['light'],
  grants: ['walk', 'jab'],
  policy: 'officer',
};
const FIXTURES = defineFighterRegistry([SPECTATOR, JABBER]);
const scorelessLineup = { p1: 'spectator' as const, p2: 'spectator' as const };

const dt = STEP_SECONDS;
const neutral = (): { left: boolean; right: boolean; down: boolean; up: boolean; block: boolean } =>
  ({ left: false, right: false, down: false, up: false, block: false });
const frameOf = (held: Partial<ReturnType<typeof neutral>> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const dirs = (held: Partial<ReturnType<typeof neutral>> = {}): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });

/**
 * The minimum a versus host does (see game/versus-fight.ts): it owns the match reducer,
 * creates each round from the launch intent and reports the finished outcome back.
 */
function hostMatch(config: VersusMatchConfig, fighters = FIGHTERS): {
  state: VersusMatchState;
  round: PvPRound | null;
  launchId: number | null;
  apply(event: VersusMatchEvent): void;
} {
  let match = createVersusMatch({ ...config, fighters });
  let round: PvPRound | null = null;
  let launchId: number | null = null;
  const apply = (event: VersusMatchEvent): void => {
    const step = reduceVersusMatch(match, event, fighters);
    match = step.state;
    if (step.intent?.type === 'launch') {
      round?.dispose();
      round = createPvPRound({
        p1: step.intent.lineup.p1,
        p2: step.intent.lineup.p2,
        p2Controller: step.intent.p2Controller,
      }, fighters);
      round.start();
      launchId = step.intent.launchId;
    }
  };
  return {
    get state() { return match; },
    get round() { return round; },
    get launchId() { return launchId; },
    apply,
  };
}

function skipCountdown(round: PvPRound): void {
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 300 && s.phase === 'countdown'; i++) round.stepCpuRound(frameOf());
  assert.equal(s.phase, 'fighting');
}
const runCpu = (round: PvPRound, seconds: number, sample: (i: number) => FightInput = () => frameOf()): void => {
  for (let i = 0; i < Math.round(seconds / dt); i++) round.stepCpuRound(sample(i));
};
const until = (round: PvPRound, predicate: () => boolean, sample: (i: number) => FightInput = () => frameOf(), limit = 600): boolean => {
  for (let i = 0; i < limit && !predicate(); i++) round.stepCpuRound(sample(i));
  return predicate();
};
/** The finished round's fade, reported the way the host reports it. */
function reportFade(game: ReturnType<typeof hostMatch>, round: PvPRound): void {
  const outcome = round.outcome();
  assert.ok(outcome);
  game.apply({ type: 'presented', launchId: game.launchId!, stage: 'fade', outcome });
}
/** A heavy press of the p1 seat; the CPU round takes no second sample. */
const heavy = () => frameOf({}, [dirs(), press('heavy')]);

test('Boxer against the CPU Worker plays a two-win match through clean relaunches', () => {
  const game = hostMatch({ lineup: { p1: 'boxer', p2: 'worker' }, p2Controller: 'ai' });
  game.apply({ type: 'start' });
  let round = game.round!;
  assert.equal(round.p2Controller, 'ai');
  let s = round.state as unknown as Fight;
  skipCountdown(round);

  // The CPU plays real moves on its own; nobody feeds seat p2.
  assert.equal(until(round, () => s.worker.action !== null), true, 'the CPU opens a real action');
  assert.throws(
    () => round.stepFrame({ p1: frameOf(), p2: frameOf({}, [press('light')]) }),
    /no second sample/,
    'P2 keys have no path into a CPU round',
  );

  // A pause spends no round time and wakes up into a live CPU.
  round.pause();
  const remaining = s.remaining;
  runCpu(round, 1.5);
  assert.equal(s.remaining, remaining, 'pause spends no round clock');
  round.resume();
  assert.equal(s.phase, 'fighting');

  // P1 wins round one by KO.
  s.player.x = 795; s.worker.x = 815; s.player.facing = 1; s.worker.facing = -1;
  s.worker.hp = 1;
  assert.equal(until(round, () => s.ending !== null, heavy), true, 'the KO lands');
  runCpu(round, 2.8);
  assert.equal(s.phase, 'win');
  reportFade(game, round);
  assert.deepEqual(game.state.score, { p1: 1, p2: 0 });

  // The relaunch is a clean world and keeps the CPU.
  round = game.round!;
  s = round.state as unknown as Fight;
  assert.equal(round.p2Controller, 'ai');
  assert.equal(game.state.launchId, 2);
  assert.equal(s.player.hp, s.player.maxHp);
  assert.equal(s.worker.hp, s.worker.maxHp);
  assert.equal(s.ending, null);
  skipCountdown(round);
  assert.equal(until(round, () => s.worker.action !== null), true, 'the CPU returns in the next round');

  // An equal time-out draws without a point and still relaunches the CPU.
  s.player.hp = Math.floor(s.player.maxHp / 2);
  s.worker.hp = Math.floor(s.worker.maxHp / 2);
  s.remaining = .2;
  assert.equal(until(round, () => s.ending !== null), true);
  assert.deepEqual(round.outcome(), { winner: null, reason: 'time' });
  runCpu(round, 2.8);
  assert.equal(s.phase, 'draw');
  reportFade(game, round);
  assert.deepEqual(game.state.score, { p1: 1, p2: 0 });

  // The second win closes the match.
  round = game.round!;
  s = round.state as unknown as Fight;
  assert.equal(round.p2Controller, 'ai');
  skipCountdown(round);
  s.player.x = 795; s.worker.x = 815; s.player.facing = 1; s.worker.facing = -1;
  s.worker.hp = 1;
  assert.equal(until(round, () => s.ending !== null, heavy), true);
  runCpu(round, 2.8);
  reportFade(game, round);
  assert.deepEqual(game.state.score, { p1: 2, p2: 0 });
  assert.equal(game.state.phase, 'result');

  // The rematch starts over with the same CPU contract.
  game.apply({ type: 'rematch' });
  assert.deepEqual(game.state.score, { p1: 0, p2: 0 });
  round = game.round!;
  assert.equal(round.p2Controller, 'ai');
  assert.equal(game.state.p2Controller, 'ai');
  round.dispose();
});

test('Worker on P1 against the CPU Worker resolves a round by the same rules', () => {
  const game = hostMatch({ lineup: { p1: 'worker', p2: 'worker' }, p2Controller: 'ai' });
  game.apply({ type: 'start' });
  const round = game.round!;
  const s = round.state as unknown as Fight;
  skipCountdown(round);
  // The human worker's own profile works against the CPU brain.
  assert.equal(until(round, () => s.player.action !== null, () => frameOf({}, [dirs(), press('light')])), true);
  assert.equal(s.player.action?.kind, 'poke');
  s.player.x = 795; s.worker.x = 815; s.player.facing = 1; s.worker.facing = -1;
  s.worker.hp = 1;
  assert.equal(until(round, () => s.ending !== null, heavy), true, 'the KO lands');
  runCpu(round, 2.8);
  assert.equal(s.phase, 'win');
  reportFade(game, round);
  assert.deepEqual(game.state.score, { p1: 1, p2: 0 });
  assert.equal(game.round!.p2Controller, 'ai');
  game.round!.dispose();
});

test('the host config answers a neutral CPU seat and refuses an unregistered character before any launch', () => {
  // A brain-less CPU seat is valid: the session starts the neutral policy.
  const neutral = hostMatch({ lineup: { p1: 'boxer', p2: 'boxer' }, p2Controller: 'ai' });
  neutral.apply({ type: 'start' });
  assert.equal(neutral.round!.p2Controller, 'ai');
  neutral.round!.dispose();
  assert.throws(
    () => hostMatch({ lineup: { p1: 'boxer', p2: 'ghost' as 'boxer' }, p2Controller: 'ai' }),
    /Unknown versus lineup/,
  );
});

test('a scoreless CPU mirror ties at the clock and reaches the draw result without a point', () => {
  const game = hostMatch({ lineup: scorelessLineup, p2Controller: 'ai' }, FIXTURES);
  game.apply({ type: 'start' });
  const round = game.round!;
  const s = round.state as unknown as Fight;
  skipCountdown(round);
  assert.equal(round.p2Controller, 'ai');

  // Nobody can score: both seats idle and walk into the round clock (90 s at
  // the 120 Hz step, plus the countdown).
  for (let i = 0; i < 13000 && s.ending === null; i++) round.stepCpuRound(frameOf());
  assert.ok(s.ending, 'the neutral mirror reaches the round clock');
  assert.deepEqual(round.outcome(), { winner: null, reason: 'time' });
  assert.equal(s.player.hp, s.player.maxHp, 'no hit ever landed');
  assert.equal(s.worker.hp, s.worker.maxHp);
  runCpu(round, 2.8);
  assert.equal(s.phase, 'draw');

  // The fade reports the tie: a pair that cannot score ends the match, 0:0.
  reportFade(game, round);
  assert.equal(game.state.phase, 'result');
  assert.deepEqual(game.state.score, { p1: 0, p2: 0 });

  // Retry restarts the same idle mirror; reselect and quit stay the other answers.
  game.apply({ type: 'rematch' });
  assert.equal(game.state.phase, 'round');
  assert.equal(game.state.launchId, 2);
  assert.equal(game.round!.p2Controller, 'ai');
  game.round!.dispose();
});

test('a jab-only Officer-policy CPU cannot score, so its clock draw ends the match 0:0', () => {
  const game = hostMatch({ lineup: { p1: 'spectator', p2: 'jabber' }, p2Controller: 'ai' }, FIXTURES);
  game.apply({ type: 'start' });
  const round = game.round!;
  const s = round.state as unknown as Fight;
  skipCountdown(round);
  assert.equal(round.p2Controller, 'ai');

  // The Officer policy has no jab path: through a full fixed-step round the CPU
  // walks, never starts an action and issues no action id.
  let actionSteps = 0;
  for (let i = 0; i < 13000 && s.ending === null; i++) {
    round.stepCpuRound(frameOf());
    if (s.player.action || s.worker.action) actionSteps++;
  }
  assert.equal(actionSteps, 0, 'the granted jab stays unreachable');
  assert.ok(s.ending, 'the round reaches the clock');
  assert.deepEqual(round.outcome(), { winner: null, reason: 'time' });
  assert.equal(s.player.hp, s.player.maxHp, 'no hit ever landed');
  assert.equal(s.worker.hp, s.worker.maxHp);
  runCpu(round, 2.8);
  assert.equal(s.phase, 'draw');

  // Neither active controller can score: the tie goes to the 0:0 result board.
  reportFade(game, round);
  assert.equal(game.state.phase, 'result');
  assert.deepEqual(game.state.score, { p1: 0, p2: 0 });
  assert.equal(game.state.launchId, null);

  // Retry restarts the same pair, with the CPU still on the Officer policy.
  game.apply({ type: 'rematch' });
  assert.equal(game.state.phase, 'round');
  assert.equal(game.state.launchId, 2);
  assert.equal(game.round!.p2Controller, 'ai');
  game.round!.dispose();
});

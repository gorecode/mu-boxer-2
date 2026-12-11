import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RoundOutcome } from '../src/fight/pvp.ts';
import {
  createVersusMatch,
  reduceVersusMatch,
  VERSUS_TARGET_WINS,
  type VersusMatchEvent,
  type VersusMatchIntent,
  type VersusMatchState,
} from '../src/game/versus-match.ts';
import { defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';

const lineup = { p1: 'boxer' as const, p2: 'worker' as const };

function run(events: VersusMatchEvent[], start = createVersusMatch({ lineup, devices: { p1: 'keys', p2: 'pad-a' } }), fighters?: FighterRegistry): {
  state: VersusMatchState;
  intents: VersusMatchIntent[];
} {
  const intents: VersusMatchIntent[] = [];
  let state = start;
  for (const event of events) {
    const step = reduceVersusMatch(state, event, fighters);
    state = step.state;
    if (step.intent) intents.push(step.intent);
  }
  return { state, intents };
}

function presented(launchId: number, outcome: RoundOutcome, stage: 'fall' | 'ko' | 'fade' = 'fade') {
  return { type: 'presented' as const, launchId, stage, outcome };
}

/**
 * Fixtures for the tie rule. The scoreless spectator owns no attack; the
 * puncher owns a jab but no named policy, so its CPU seat runs the neutral
 * default; the jabber owns only a jab behind the Officer policy, whose paths
 * never request it (#626); the presser owns the Officer shot, which that policy
 * can request (#537). After the Officer's shot integration (#521) no
 * production lineup is scoreless, so these rules stage their own registered
 * fighters.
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
const PUNCHER: FighterDescriptor = {
  ...SPECTATOR,
  id: 'puncher',
  commands: ['light'],
  grants: ['walk', 'jab'],
};
const JABBER: FighterDescriptor = {
  ...SPECTATOR,
  id: 'jabber',
  commands: ['light'],
  grants: ['walk', 'jab'],
  policy: 'officer',
};
const PRESSER: FighterDescriptor = {
  ...SPECTATOR,
  id: 'presser',
  commands: ['heavy'],
  grants: ['walk', 'shot'],
  policy: 'officer',
};
const FIXTURES = defineFighterRegistry([SPECTATOR, PUNCHER, JABBER, PRESSER]);
const scorelessLineup = { p1: 'spectator' as const, p2: 'spectator' as const };

function finish(launchId: number, winner: RoundOutcome['winner'], reason: RoundOutcome['reason'] = 'ko') {
  return [
    presented(launchId, { winner, reason }, 'fall'),
    presented(launchId, { winner, reason }, 'ko'),
    presented(launchId, { winner, reason }, 'fade'),
  ];
}

describe('versus match', () => {
  it('rejects an unknown lineup and a malformed live result', () => {
    assert.throws(() => createVersusMatch({ lineup: { p1: 'boxer', p2: 'hero' as 'boxer' } }), RangeError);
    // The registry answers the seats: a campaign-only registered fighter is valid.
    assert.equal(createVersusMatch({ lineup: { p1: 'officer', p2: 'worker' } }).lineup.p1, 'officer');
    const started = run([{ type: 'start' }]);
    assert.throws(
      () => reduceVersusMatch(started.state, presented(1, { winner: 'player' as 'p1', reason: 'ko' })),
      RangeError,
    );
    assert.throws(
      () => reduceVersusMatch(started.state, { type: 'disconnect', seat: 'left' as 'p1' }),
      RangeError,
    );
  });

  it('scores P1 2:0 only after fade and opens the next countdown between wins', () => {
    const { state, intents } = run([
      { type: 'start' },
      ...finish(1, 'p1'),
      ...finish(2, 'p1'),
    ]);
    assert.equal(VERSUS_TARGET_WINS, 2);
    assert.deepEqual(state.score, { p1: 2, p2: 0 });
    assert.equal(state.phase, 'result');
    assert.equal(state.launchId, null);
    assert.deepEqual(intents.map(intent => intent.type), ['launch', 'launch']);
    assert.equal(intents[0]?.type === 'launch' && intents[0].releaseHeld, true);
    assert.deepEqual(intents.map(intent => intent.type === 'launch' ? intent.launchId : null), [1, 2]);
  });

  it('scores P2 0:2, a 1:1 comeback to 2:1, and repeats a draw without a point', () => {
    const sweep = run([{ type: 'start' }, ...finish(1, 'p2', 'time'), ...finish(2, 'p2')]);
    assert.deepEqual(sweep.state.score, { p1: 0, p2: 2 });
    assert.equal(sweep.state.phase, 'result');

    const comeback = run([
      { type: 'start' },
      ...finish(1, 'p1'),
      ...finish(2, 'p2', 'time'),
      ...finish(3, 'p1'),
    ]);
    assert.deepEqual(comeback.state.score, { p1: 2, p2: 1 });

    const drawn = run([
      { type: 'start' },
      ...finish(1, null, 'ko'),
      ...finish(2, null, 'time'),
      ...finish(3, 'p2'),
      ...finish(4, 'p2'),
    ]);
    assert.deepEqual(drawn.state.score, { p1: 0, p2: 2 });
    assert.equal(drawn.intents.filter(intent => intent.type === 'launch').length, 4);
  });

  it('a tied round ends the match without a point only for a pair that cannot score', () => {
    // The scoreless fixture pair owns no attack: the tied round goes to the result board.
    const idle = run([
      { type: 'start' },
      ...finish(1, null, 'time'),
    ], createVersusMatch({ lineup: scorelessLineup, fighters: FIXTURES }), FIXTURES);
    assert.equal(idle.state.phase, 'result');
    assert.deepEqual(idle.state.score, { p1: 0, p2: 0 });
    assert.equal(idle.state.launchId, null);
    assert.deepEqual(idle.intents.map(intent => intent.type), ['launch']);

    // The result board answers: a rematch restarts the same idle mirror at 0:0.
    const retry = run([{ type: 'rematch' }], idle.state, FIXTURES);
    assert.equal(retry.state.phase, 'round');
    assert.equal(retry.state.launchId, 2);

    // A capable pair keeps the ordinary rule: the drawn round repeats, a point never moves.
    const capable = run([
      { type: 'start' },
      ...finish(1, null, 'time'),
      ...finish(2, null, 'time'),
    ]);
    assert.equal(capable.state.phase, 'round');
    assert.deepEqual(capable.state.score, { p1: 0, p2: 0 });
    assert.equal(capable.intents.filter(intent => intent.type === 'launch').length, 3);

    // Capability, not id: the Officer mirror scores through its shot now, so its draws repeat too.
    const mirror = run([
      { type: 'start' },
      ...finish(1, null, 'time'),
    ], createVersusMatch({ lineup: { p1: 'officer', p2: 'officer' } }));
    assert.equal(mirror.state.phase, 'round');
    assert.equal(mirror.intents.filter(intent => intent.type === 'launch').length, 2);

    // Capability, not id: a mixed lineup with one scorer repeats its draws too.
    const mixed = run([
      { type: 'start' },
      ...finish(1, null, 'time'),
    ], createVersusMatch({ lineup: { p1: 'officer', p2: 'worker' } }));
    assert.equal(mixed.state.phase, 'round');
    assert.equal(mixed.intents.filter(intent => intent.type === 'launch').length, 2);

    // Capability is read under the seat's controller, not its grants alone
    // (#537): the puncher owns a jab, but its neutral CPU seat starts nothing,
    // so a scoreless human seat still ends the tie on the result board.
    const neutralCpu = run([
      { type: 'start' },
      ...finish(1, null, 'time'),
    ], createVersusMatch({ lineup: { p1: 'spectator', p2: 'puncher' }, p2Controller: 'ai', fighters: FIXTURES }), FIXTURES);
    assert.equal(neutralCpu.state.phase, 'result');
    assert.deepEqual(neutralCpu.state.score, { p1: 0, p2: 0 });
    assert.equal(neutralCpu.intents.filter(intent => intent.type === 'launch').length, 1);

    // The same puncher on the human seat answers its jab, so its tie repeats.
    const humanPuncher = run([
      { type: 'start' },
      ...finish(1, null, 'time'),
    ], createVersusMatch({ lineup: { p1: 'puncher', p2: 'spectator' }, fighters: FIXTURES }), FIXTURES);
    assert.equal(humanPuncher.state.phase, 'round');
    assert.equal(humanPuncher.intents.filter(intent => intent.type === 'launch').length, 2);

    // A named policy only scores through an ability it can request (#626):
    // the Officer policy has no jab path, so its jab-only CPU seat cannot
    // settle a tie and the round goes to the 0:0 result board.
    const unreachableCpu = run([
      { type: 'start' },
      ...finish(1, null, 'time'),
    ], createVersusMatch({ lineup: { p1: 'spectator', p2: 'jabber' }, p2Controller: 'ai', fighters: FIXTURES }), FIXTURES);
    assert.equal(unreachableCpu.state.phase, 'result');
    assert.deepEqual(unreachableCpu.state.score, { p1: 0, p2: 0 });
    assert.equal(unreachableCpu.intents.filter(intent => intent.type === 'launch').length, 1);

    // A named CPU policy makes its scoring grant reachable in the CPU seat:
    // the same Officer policy can request the shot, so the tie repeats.
    const namedCpu = run([
      { type: 'start' },
      ...finish(1, null, 'time'),
    ], createVersusMatch({ lineup: { p1: 'spectator', p2: 'presser' }, p2Controller: 'ai', fighters: FIXTURES }), FIXTURES);
    assert.equal(namedCpu.state.phase, 'round');
    assert.equal(namedCpu.intents.filter(intent => intent.type === 'launch').length, 2);
  });

  it('ignores a raw KO, a duplicate fade, and a stale launch token', () => {
    const early = run([{ type: 'start' }, presented(1, { winner: 'p1', reason: 'ko' }, 'ko')]);
    assert.deepEqual(early.state.score, { p1: 0, p2: 0 });
    assert.equal(early.state.launchId, 1);
    assert.equal(early.intents.length, 1);

    const duplicate = run([
      { type: 'start' },
      ...finish(1, 'p1'),
      presented(1, { winner: 'p1', reason: 'ko' }),
      presented(1, { winner: 'p2', reason: 'time' }),
    ]);
    assert.deepEqual(duplicate.state.score, { p1: 1, p2: 0 });
    assert.equal(duplicate.state.launchId, 2);
    assert.equal(duplicate.intents.length, 2);
  });

  it('does not score or advance while paused, unfocused, or disconnected', () => {
    for (const hold of [
      { type: 'pause' } as const,
      { type: 'focus' } as const,
      { type: 'disconnect', seat: 'p2' } as const,
    ]) {
      const held = run([{ type: 'start' }, hold, ...finish(1, 'p1'), { type: 'resume' }]);
      assert.deepEqual(held.state.score, { p1: 0, p2: 0 });
      assert.equal(held.state.phase, 'round');
      assert.equal(held.state.launchId, 1);
      assert.equal(held.state.suspended, null);
      assert.equal(held.intents.length, 1);
    }

    const after = run([{ type: 'start' }, { type: 'pause' }, { type: 'resume' }, ...finish(1, 'p1')]);
    assert.deepEqual(after.state.score, { p1: 1, p2: 0 });
    assert.equal(after.state.launchId, 2);
  });

  it('invalidates the live round on quit and ignores a late callback', () => {
    const { state, intents } = run([{ type: 'start' }, { type: 'quit' }, ...finish(1, 'p1'), { type: 'rematch' }]);
    assert.equal(state.phase, 'exited');
    assert.equal(state.launchId, null);
    assert.equal(state.ready, false);
    assert.deepEqual(state.devices, { p1: null, p2: null });
    assert.deepEqual(state.score, { p1: 0, p2: 0 });
    assert.deepEqual(intents.map(intent => intent.type), ['launch', 'exit']);
  });

  it('rematches at 0:0 and keeps devices while clearing ready on reselection', () => {
    const rematch = run([
      { type: 'start' },
      ...finish(1, 'p1'),
      ...finish(2, 'p1'),
      { type: 'rematch' },
      ...finish(3, 'p2'),
    ]);
    assert.deepEqual(rematch.state.score, { p1: 0, p2: 1 });
    assert.equal(rematch.state.launchId, 4);
    assert.deepEqual(rematch.state.lineup, lineup);
    assert.deepEqual(rematch.state.devices, { p1: 'keys', p2: 'pad-a' });

    const changed = run([
      { type: 'start' },
      ...finish(1, 'p2'),
      ...finish(2, 'p2'),
      { type: 'reselect' },
      { type: 'confirm', lineup: { p1: 'worker', p2: 'worker' } },
    ]);
    const select = changed.intents.find(intent => intent.type === 'select');
    const relaunch = changed.intents.at(-1);
    assert.ok(select);
    assert.equal(relaunch?.type, 'launch');
    if (relaunch?.type === 'launch') assert.deepEqual(relaunch.lineup, { p1: 'worker', p2: 'worker' });
    assert.deepEqual(changed.state.score, { p1: 0, p2: 0 });
    assert.equal(changed.state.ready, true);
    assert.deepEqual(changed.state.devices, { p1: 'keys', p2: 'pad-a' });

    const mid = run([{ type: 'start' }, ...finish(1, 'p1'), ...finish(2, 'p1'), { type: 'reselect' }]);
    assert.equal(mid.state.phase, 'select');
    assert.equal(mid.state.ready, false);
    assert.equal(mid.state.launchId, null);
    const ignored = reduceVersusMatch(mid.state, presented(2, { winner: 'p1', reason: 'ko' }));
    assert.equal(ignored.intent, null);
    assert.equal(ignored.state.ready, false);
  });

  it('does not launch a second round from the result callbacks', () => {
    const done = run([{ type: 'start' }, ...finish(1, 'p1'), ...finish(2, 'p1')]);
    const late = reduceVersusMatch(done.state, presented(2, { winner: 'p1', reason: 'ko' }));
    assert.deepEqual(late.state.score, { p1: 2, p2: 0 });
    assert.equal(late.intent, null);
    assert.equal(reduceVersusMatch(done.state, { type: 'start' }).intent, null);
  });

  describe('cpu seat', () => {
    const launchOf = (step: { intents: VersusMatchIntent[] }): VersusMatchIntent | undefined =>
      step.intents.find(intent => intent.type === 'launch');

    it('defaults to two humans and answers any registered fighter in the CPU seat', () => {
      assert.equal(createVersusMatch({ lineup }).p2Controller, 'human');
      // The neutral policy keeps a brain-less CPU seat valid (#510/#512).
      assert.equal(createVersusMatch({ lineup: { p1: 'boxer', p2: 'boxer' }, p2Controller: 'ai' }).p2Controller, 'ai');
      assert.equal(createVersusMatch({ lineup: { p1: 'officer', p2: 'officer' }, p2Controller: 'ai' }).p2Controller, 'ai');
      assert.throws(
        () => createVersusMatch({ lineup, p2Controller: 'bot' as unknown as 'ai' }),
        /Unknown versus p2 controller/,
      );
      assert.throws(
        () => createVersusMatch({ lineup: { p1: 'boxer', p2: 'ghost' as 'boxer' }, p2Controller: 'ai' }),
        /Unknown versus lineup/,
      );
    });

    it('repeats a tied round when only the human seat can score', () => {
      // The neutral CPU Boxer starts nothing; the human Boxer answers its
      // scoring grants, so the pair can still settle the tie (#537).
      const tied = run([
        { type: 'start' },
        ...finish(1, null, 'time'),
      ], createVersusMatch({ lineup: { p1: 'boxer', p2: 'boxer' }, p2Controller: 'ai' }));
      assert.equal(tied.state.phase, 'round');
      assert.deepEqual(tied.state.score, { p1: 0, p2: 0 });
      assert.equal(tied.intents.filter(intent => intent.type === 'launch').length, 2);
    });

    it('keeps the CPU through round wins, draws and the rematch', () => {
      const started = run([{ type: 'start' }], createVersusMatch({ lineup, p2Controller: 'ai' }));
      const first = launchOf(started);
      assert.ok(first?.type === 'launch' && first.p2Controller === 'ai');

      const won = run([...finish(1, 'p1')], started.state);
      const second = launchOf(won);
      assert.ok(second?.type === 'launch' && second.p2Controller === 'ai');
      assert.deepEqual(won.state.score, { p1: 1, p2: 0 });

      const drawn = run([...finish(2, null, 'time')], won.state);
      const third = launchOf(drawn);
      assert.ok(third?.type === 'launch' && third.p2Controller === 'ai');
      assert.deepEqual(drawn.state.score, { p1: 1, p2: 0 });

      const closed = run([...finish(3, 'p1')], drawn.state);
      assert.equal(closed.state.phase, 'result');
      const rematch = run([{ type: 'rematch' }], closed.state);
      assert.equal(rematch.state.p2Controller, 'ai');
      assert.deepEqual(rematch.state.score, { p1: 0, p2: 0 });
      const fourth = launchOf(rematch);
      assert.ok(fourth?.type === 'launch' && fourth.p2Controller === 'ai');
    });

    it('confirm sets the p2 controller, defaults to humans and validates the lineup', () => {
      const reselected = run([
        { type: 'start' },
        ...finish(1, 'p1'),
        ...finish(2, 'p1'),
        { type: 'reselect' },
      ]);
      const cpu = reduceVersusMatch(reselected.state, { type: 'confirm', lineup: { p1: 'worker', p2: 'worker' }, p2Controller: 'ai' });
      assert.ok(cpu.intent?.type === 'launch' && cpu.intent.p2Controller === 'ai');
      assert.equal(cpu.state.p2Controller, 'ai');
      const neutral = reduceVersusMatch(reselected.state, { type: 'confirm', lineup: { p1: 'officer', p2: 'boxer' }, p2Controller: 'ai' });
      assert.ok(neutral.intent?.type === 'launch' && neutral.intent.p2Controller === 'ai');
      assert.throws(
        () => reduceVersusMatch(reselected.state, { type: 'confirm', lineup: { p1: 'boxer', p2: 'ghost' as 'boxer' }, p2Controller: 'ai' }),
        /Unknown versus lineup/,
      );
      const human = reduceVersusMatch(reselected.state, { type: 'confirm', lineup });
      assert.ok(human.intent?.type === 'launch' && human.intent.p2Controller === 'human');
      assert.equal(human.state.p2Controller, 'human');
    });
  });
});

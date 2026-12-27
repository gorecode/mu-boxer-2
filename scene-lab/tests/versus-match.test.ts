import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RoundOutcome } from '../src/fight/pvp.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import {
  createVersusMatch,
  reduceVersusMatch,
  resolveVersusMatchup,
  VERSUS_TARGET_WINS,
  type VersusMatchEvent,
  type VersusMatchIntent,
  type VersusMatchState,
  type VersusMatchup,
  type VersusDevices,
  type VersusLineup,
} from '../src/game/versus-match.ts';
import { defineFighterRegistry, type FighterDescriptor } from '../src/fight/fighters.ts';

const lineup = { p1: 'boxer' as const, p2: 'worker' as const };
const base = resolveVersusMatchup({ lineup, fighters: FIGHTERS });

function run(events: VersusMatchEvent[], start?: VersusMatchState, matchup: VersusMatchup = base, devices?: Partial<VersusDevices>): {
  state: VersusMatchState;
  intents: VersusMatchIntent[];
  matchup: VersusMatchup;
} {
  let state = start ?? createVersusMatch(matchup, devices);
  const intents: VersusMatchIntent[] = [];
  for (const event of events) {
    const step = reduceVersusMatch(state, event, matchup);
    state = step.state;
    if (step.intent) intents.push(step.intent);
  }
  return { state, intents, matchup };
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
  publication: { state: 'released' },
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
const scorelessMatchup = resolveVersusMatchup({ lineup: scorelessLineup, fighters: FIXTURES });

function finish(launchId: number, winner: RoundOutcome['winner'], reason: RoundOutcome['reason'] = 'ko') {
  return [
    presented(launchId, { winner, reason }, 'fall'),
    presented(launchId, { winner, reason }, 'ko'),
    presented(launchId, { winner, reason }, 'fade'),
  ];
}

describe('versus match', () => {
  it('rejects an unknown lineup and a malformed live result', () => {
    assert.throws(
      () => resolveVersusMatchup({ lineup: { p1: 'boxer', p2: 'hero' as 'boxer' }, fighters: FIGHTERS }),
      /Unknown versus lineup/,
    );
    // The registry answers the seats: a campaign-only registered fighter is valid.
    assert.equal(createVersusMatch(resolveVersusMatchup({ lineup: { p1: 'officer', p2: 'worker' }, fighters: FIGHTERS })).lineup.p1, 'officer');
    const started = run([{ type: 'start' }]);
    assert.throws(
      () => reduceVersusMatch(started.state, presented(1, { winner: 'player' as 'p1', reason: 'ko' }), started.matchup),
      RangeError,
    );
    assert.throws(
      () => reduceVersusMatch(started.state, { type: 'disconnect', seat: 'left' as 'p1' }, started.matchup),
      RangeError,
    );
    assert.throws(
      () => resolveVersusMatchup({ lineup, p2Controller: 'bot' as unknown as 'ai', fighters: FIGHTERS }),
      /Unknown versus p2 controller/,
    );
  });

  it('binds one frozen matchup: a later mutation of the registration input cannot change the active match', () => {
    const registration: VersusLineup = { p1: 'boxer', p2: 'worker' };
    const bound = resolveVersusMatchup({ lineup: registration, fighters: FIGHTERS });
    assert.equal(bound.fighters, FIGHTERS);
    assert.equal(bound.p2Controller, 'human');
    // Mutating the caller's registration input after resolution leaves the
    // resolved copy of the seats untouched.
    registration.p1 = 'worker';
    assert.deepEqual(bound.lineup, lineup);
    // The resolved context is frozen: neither the context nor its seats accept writes.
    assert.ok(Object.isFrozen(bound));
    assert.ok(Object.isFrozen(bound.lineup));
    assert.throws(() => { (bound.lineup as { p1: string }).p1 = 'officer'; }, TypeError);
    assert.throws(() => { (bound as { p2Controller: string }).p2Controller = 'ai'; }, TypeError);
    // The opened match mirrors the bound context as plain data.
    const match = createVersusMatch(bound);
    assert.deepEqual(match.lineup, bound.lineup);
    assert.equal(match.p2Controller, bound.p2Controller);
    // A CPU seat resolves through the same entry once.
    const cpu = resolveVersusMatchup({ lineup, p2Controller: 'ai', fighters: FIGHTERS });
    assert.equal(cpu.p2Controller, 'ai');
    assert.deepEqual(createVersusMatch(cpu, { p1: 'keys' }).devices, { p1: 'keys', p2: null });
  });

  it('reuses the bound registry for rematch and internal events; a new accepted selection resolves a new context', () => {
    // The scoreless custom pair ends its tie on the result board through the
    // bound registry — the stock default would not even know these fighters.
    const done = run([{ type: 'start' }, ...finish(1, null, 'time')], undefined, scorelessMatchup);
    assert.equal(done.state.phase, 'result');
    assert.deepEqual(done.state.score, { p1: 0, p2: 0 });

    // The rematch carries the same bound context: no fresh default, no new resolution.
    const retry = run([{ type: 'rematch' }], done.state, done.matchup);
    assert.equal(retry.state.phase, 'round');
    const relaunch = retry.intents.at(-1);
    assert.ok(relaunch?.type === 'launch');
    assert.equal(relaunch.matchup, done.matchup);
    assert.equal(relaunch.matchup.fighters, FIXTURES);

    // The reselect hands the match to the selection; the confirm resolves a
    // NEW context with the requested lineup under the SAME source registry.
    const reselect = run([{ type: 'reselect' }], done.state, done.matchup);
    assert.equal(reselect.state.phase, 'select');
    const confirmed = reduceVersusMatch(
      reselect.state,
      { type: 'confirm', lineup: { p1: 'puncher', p2: 'spectator' }, p2Controller: 'ai' },
      done.matchup,
    );
    assert.ok(confirmed.intent?.type === 'launch');
    assert.notEqual(confirmed.intent.matchup, done.matchup);
    assert.deepEqual(confirmed.intent.matchup.lineup, { p1: 'puncher', p2: 'spectator' });
    assert.equal(confirmed.intent.matchup.p2Controller, 'ai');
    assert.equal(confirmed.intent.matchup.fighters, FIXTURES);
    assert.deepEqual(confirmed.state.lineup, { p1: 'puncher', p2: 'spectator' });
    assert.equal(confirmed.state.p2Controller, 'ai');

    // An unknown fighter is rejected before any live round changes: the
    // selection state stays open for a valid answer.
    assert.throws(
      () => reduceVersusMatch(reselect.state, { type: 'confirm', lineup: { p1: 'ghost' as 'boxer', p2: 'worker' } }, done.matchup),
      /Unknown versus lineup/,
    );
    const afterReject = reduceVersusMatch(reselect.state, { type: 'confirm', lineup: scorelessLineup }, done.matchup);
    assert.ok(afterReject.intent?.type === 'launch');
    assert.equal(afterReject.intent.matchup.fighters, FIXTURES);
  });

  it('ignores a stale previous result across the next launch and the new selection', () => {
    const reselected = run([
      { type: 'start' },
      ...finish(1, 'p1'),
      ...finish(2, 'p1'),
      { type: 'reselect' },
    ]);
    assert.equal(reselected.state.launchId, null);
    // The consumed launch token cannot score the selection.
    const stale = reduceVersusMatch(reselected.state, presented(2, { winner: 'p1', reason: 'ko' }), reselected.matchup);
    assert.equal(stale.intent, null);
    assert.equal(stale.state.ready, false);

    // A stale result reported after the accepted selection cannot score the
    // new matchup either: only the current launch identity reports.
    const confirmed = reduceVersusMatch(reselected.state, { type: 'confirm', lineup }, reselected.matchup);
    assert.ok(confirmed.intent?.type === 'launch');
    const staleLaunch = reduceVersusMatch(confirmed.state, presented(2, { winner: 'p2', reason: 'ko' }), reselected.matchup);
    assert.equal(staleLaunch.intent, null);
    assert.deepEqual(staleLaunch.state.score, { p1: 0, p2: 0 });
    assert.equal(confirmed.intent.launchId, 3);
    const fresh = reduceVersusMatch(confirmed.state, presented(3, { winner: 'p1', reason: 'ko' }), reselected.matchup);
    assert.ok(fresh.intent?.type === 'launch');
    assert.deepEqual(fresh.state.score, { p1: 1, p2: 0 });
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
    ], undefined, scorelessMatchup);
    assert.equal(idle.state.phase, 'result');
    assert.deepEqual(idle.state.score, { p1: 0, p2: 0 });
    assert.equal(idle.state.launchId, null);
    assert.deepEqual(idle.intents.map(intent => intent.type), ['launch']);

    // The result board answers: a rematch restarts the same idle mirror at 0:0.
    const retry = run([{ type: 'rematch' }], idle.state, idle.matchup);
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
    ], undefined, resolveVersusMatchup({ lineup: { p1: 'officer', p2: 'officer' }, fighters: FIGHTERS }));
    assert.equal(mirror.state.phase, 'round');
    assert.equal(mirror.intents.filter(intent => intent.type === 'launch').length, 2);

    // Capability, not id: a mixed lineup with one scorer repeats its draws too.
    const mixed = run([
      { type: 'start' },
      ...finish(1, null, 'time'),
    ], undefined, resolveVersusMatchup({ lineup: { p1: 'officer', p2: 'worker' }, fighters: FIGHTERS }));
    assert.equal(mixed.state.phase, 'round');
    assert.equal(mixed.intents.filter(intent => intent.type === 'launch').length, 2);

    // Capability is read under the seat's controller, not its grants alone
    // (#537): the puncher owns a jab, but its neutral CPU seat starts nothing,
    // so a scoreless human seat still ends the tie on the result board.
    const neutralCpu = run([
      { type: 'start' },
      ...finish(1, null, 'time'),
    ], undefined, resolveVersusMatchup({ lineup: { p1: 'spectator', p2: 'puncher' }, p2Controller: 'ai', fighters: FIXTURES }));
    assert.equal(neutralCpu.state.phase, 'result');
    assert.deepEqual(neutralCpu.state.score, { p1: 0, p2: 0 });
    assert.equal(neutralCpu.intents.filter(intent => intent.type === 'launch').length, 1);

    // The same puncher on the human seat answers its jab, so its tie repeats.
    const humanPuncher = run([
      { type: 'start' },
      ...finish(1, null, 'time'),
    ], undefined, resolveVersusMatchup({ lineup: { p1: 'puncher', p2: 'spectator' }, fighters: FIXTURES }));
    assert.equal(humanPuncher.state.phase, 'round');
    assert.equal(humanPuncher.intents.filter(intent => intent.type === 'launch').length, 2);

    // A named policy only scores through an ability it can request (#626):
    // the Officer policy has no jab path, so its jab-only CPU seat cannot
    // settle a tie and the round goes to the 0:0 result board.
    const unreachableCpu = run([
      { type: 'start' },
      ...finish(1, null, 'time'),
    ], undefined, resolveVersusMatchup({ lineup: { p1: 'spectator', p2: 'jabber' }, p2Controller: 'ai', fighters: FIXTURES }));
    assert.equal(unreachableCpu.state.phase, 'result');
    assert.deepEqual(unreachableCpu.state.score, { p1: 0, p2: 0 });
    assert.equal(unreachableCpu.intents.filter(intent => intent.type === 'launch').length, 1);

    // A named CPU policy makes its scoring grant reachable in the CPU seat:
    // the same Officer policy can request the shot, so the tie repeats.
    const namedCpu = run([
      { type: 'start' },
      ...finish(1, null, 'time'),
    ], undefined, resolveVersusMatchup({ lineup: { p1: 'spectator', p2: 'presser' }, p2Controller: 'ai', fighters: FIXTURES }));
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
    ], undefined, base, { p1: 'keys', p2: 'pad-a' });
    assert.deepEqual(rematch.state.score, { p1: 0, p2: 1 });
    assert.equal(rematch.state.launchId, 4);
    assert.deepEqual(rematch.state.lineup, lineup);
    assert.deepEqual(rematch.state.devices, { p1: 'keys', p2: 'pad-a' });

    const changed = run([
      { type: 'start' },
      ...finish(1, 'p2'),
      ...finish(2, 'p2'),
      { type: 'reselect' },
    ], undefined, base, { p1: 'keys', p2: 'pad-a' });
    const confirmed = reduceVersusMatch(changed.state, { type: 'confirm', lineup: { p1: 'worker', p2: 'worker' } }, changed.matchup);
    const select = changed.intents.find(intent => intent.type === 'select');
    const relaunch = confirmed.intent;
    assert.ok(select);
    assert.equal(relaunch?.type, 'launch');
    if (relaunch?.type === 'launch') assert.deepEqual(relaunch.matchup.lineup, { p1: 'worker', p2: 'worker' });
    assert.deepEqual(confirmed.state.score, { p1: 0, p2: 0 });
    assert.equal(confirmed.state.ready, true);
    assert.deepEqual(confirmed.state.devices, { p1: 'keys', p2: 'pad-a' });

    const mid = run([{ type: 'start' }, ...finish(1, 'p1'), ...finish(2, 'p1'), { type: 'reselect' }]);
    assert.equal(mid.state.phase, 'select');
    assert.equal(mid.state.ready, false);
    assert.equal(mid.state.launchId, null);
    const ignored = reduceVersusMatch(mid.state, presented(2, { winner: 'p1', reason: 'ko' }), mid.matchup);
    assert.equal(ignored.intent, null);
    assert.equal(ignored.state.ready, false);
  });

  it('does not launch a second round from the result callbacks', () => {
    const done = run([{ type: 'start' }, ...finish(1, 'p1'), ...finish(2, 'p1')]);
    const late = reduceVersusMatch(done.state, presented(2, { winner: 'p1', reason: 'ko' }), done.matchup);
    assert.deepEqual(late.state.score, { p1: 2, p2: 0 });
    assert.equal(late.intent, null);
    assert.equal(reduceVersusMatch(done.state, { type: 'start' }, done.matchup).intent, null);
  });

  describe('cpu seat', () => {
    const launchOf = (step: { intents: VersusMatchIntent[] }): VersusMatchIntent | undefined =>
      step.intents.find(intent => intent.type === 'launch');

    it('defaults to two humans and answers any registered fighter in the CPU seat', () => {
      assert.equal(createVersusMatch(base).p2Controller, 'human');
      // The neutral policy keeps a brain-less CPU seat valid (#510/#512).
      assert.equal(resolveVersusMatchup({ lineup: { p1: 'boxer', p2: 'boxer' }, p2Controller: 'ai', fighters: FIGHTERS }).p2Controller, 'ai');
      assert.equal(resolveVersusMatchup({ lineup: { p1: 'officer', p2: 'officer' }, p2Controller: 'ai', fighters: FIGHTERS }).p2Controller, 'ai');
      assert.throws(
        () => resolveVersusMatchup({ lineup, p2Controller: 'bot' as unknown as 'ai', fighters: FIGHTERS }),
        /Unknown versus p2 controller/,
      );
      assert.throws(
        () => resolveVersusMatchup({ lineup: { p1: 'boxer', p2: 'ghost' as 'boxer' }, p2Controller: 'ai', fighters: FIGHTERS }),
        /Unknown versus lineup/,
      );
    });

    it('repeats a tied round when only the human seat can score', () => {
      // The neutral CPU Boxer starts nothing; the human Boxer answers its
      // scoring grants, so the pair can still settle the tie (#537).
      const tied = run([
        { type: 'start' },
        ...finish(1, null, 'time'),
      ], undefined, resolveVersusMatchup({ lineup: { p1: 'boxer', p2: 'boxer' }, p2Controller: 'ai', fighters: FIGHTERS }));
      assert.equal(tied.state.phase, 'round');
      assert.deepEqual(tied.state.score, { p1: 0, p2: 0 });
      assert.equal(tied.intents.filter(intent => intent.type === 'launch').length, 2);
    });

    it('keeps the CPU through round wins, draws and the rematch on either seat', () => {
      const inverse = resolveVersusMatchup({ lineup: { p1: 'angelika', p2: 'boxer' }, p1Controller: 'ai', p2Controller: 'human', fighters: FIGHTERS });
      const inverseStarted = run([{ type: 'start' }], undefined, inverse);
      assert.ok(inverseStarted.intents[0]?.type === 'launch' && inverseStarted.intents[0].matchup.p1Controller === 'ai');
      const inverseWon = run([...finish(1, 'p1'), ...finish(2, 'p1')], inverseStarted.state, inverseStarted.matchup);
      assert.equal(inverseWon.state.phase, 'result');
      const inverseRematch = run([{ type: 'rematch' }], inverseWon.state, inverseWon.matchup);
      assert.equal(inverseRematch.state.p1Controller, 'ai');
      assert.equal(inverseRematch.state.p2Controller, 'human');
      assert.ok(inverseRematch.intents[0]?.type === 'launch' && inverseRematch.intents[0].matchup.p1Controller === 'ai');

      const started = run([{ type: 'start' }], undefined, resolveVersusMatchup({ lineup, p2Controller: 'ai', fighters: FIGHTERS }));
      const first = launchOf(started);
      assert.ok(first?.type === 'launch' && first.matchup.p2Controller === 'ai');

      const won = run([...finish(1, 'p1')], started.state, started.matchup);
      const second = launchOf(won);
      assert.ok(second?.type === 'launch' && second.matchup.p2Controller === 'ai');
      assert.deepEqual(won.state.score, { p1: 1, p2: 0 });

      const drawn = run([...finish(2, null, 'time')], won.state, won.matchup);
      const third = launchOf(drawn);
      assert.ok(third?.type === 'launch' && third.matchup.p2Controller === 'ai');
      assert.deepEqual(drawn.state.score, { p1: 1, p2: 0 });

      const closed = run([...finish(3, 'p1')], drawn.state, drawn.matchup);
      assert.equal(closed.state.phase, 'result');
      const rematch = run([{ type: 'rematch' }], closed.state, closed.matchup);
      assert.equal(rematch.state.p2Controller, 'ai');
      assert.deepEqual(rematch.state.score, { p1: 0, p2: 0 });
      const fourth = launchOf(rematch);
      assert.ok(fourth?.type === 'launch' && fourth.matchup.p2Controller === 'ai');
    });

    it('resolves CPU on P1 with a human P2, validates single-CPU and policy seat rules, and scores it by seat', () => {
      const inverse = resolveVersusMatchup({
        lineup: { p1: 'angelika', p2: 'boxer' },
        p1Controller: 'ai',
        p2Controller: 'human',
        fighters: FIGHTERS,
      });
      assert.equal(inverse.p1Controller, 'ai');
      assert.equal(inverse.p2Controller, 'human');
      assert.ok(Object.isFrozen(inverse));
      const opened = createVersusMatch(inverse);
      assert.equal(opened.p1Controller, 'ai');
      assert.equal(opened.p2Controller, 'human');
      const started = run([{ type: 'start' }, ...finish(1, 'p1')], opened, inverse);
      assert.deepEqual(started.state.score, { p1: 1, p2: 0 });
      const rematch = run([{ type: 'rematch' }], { ...started.state, phase: 'result' }, inverse);
      const rematchIntent = rematch.intents.at(-1);
      assert.ok(rematchIntent?.type === 'launch');
      assert.equal(rematchIntent.matchup.p1Controller, 'ai');
      assert.equal(rematch.state.p1Controller, 'ai');
      assert.equal(rematch.state.p2Controller, 'human');

      assert.throws(
        () => resolveVersusMatchup({ lineup: { p1: 'boxer', p2: 'boxer' }, p1Controller: 'ai', p2Controller: 'ai', fighters: FIGHTERS }),
        /only one seat may be CPU/,
      );
      assert.throws(
        () => resolveVersusMatchup({ lineup: { p1: 'worker', p2: 'boxer' }, p1Controller: 'ai', p2Controller: 'human', fighters: FIGHTERS }),
        /CPU policy "worker" does not drive seat p1/,
      );
      assert.throws(
        () => resolveVersusMatchup({ lineup, p1Controller: 'bot' as unknown as 'ai', fighters: FIGHTERS }),
        /Unknown versus p1 controller/,
      );

      // The tied-round rule reads the controller of seat p1: a neutral CPU
      // puncher cannot score, so the tied round ends on the result board; the
      // named CPU policy that can request a granted move repeats the tie.
      const neutralP1 = run([
        { type: 'start' },
        ...finish(1, null, 'time'),
      ], undefined, resolveVersusMatchup({ lineup: { p1: 'puncher', p2: 'spectator' }, p1Controller: 'ai', p2Controller: 'human', fighters: FIXTURES }));
      assert.equal(neutralP1.state.phase, 'result');
      assert.deepEqual(neutralP1.state.score, { p1: 0, p2: 0 });
      const namedP1 = run([
        { type: 'start' },
        ...finish(1, null, 'time'),
      ], undefined, resolveVersusMatchup({ lineup: { p1: 'presser', p2: 'spectator' }, p1Controller: 'ai', p2Controller: 'human', fighters: FIXTURES }));
      assert.equal(namedP1.state.phase, 'round');
      assert.deepEqual(namedP1.state.score, { p1: 0, p2: 0 });
      const humanP1 = run([
        { type: 'start' },
        ...finish(1, null, 'time'),
      ], undefined, resolveVersusMatchup({ lineup: { p1: 'puncher', p2: 'spectator' }, p2Controller: 'human', fighters: FIXTURES }));
      assert.equal(humanP1.state.phase, 'round', 'the same puncher on human p1 still answers its jab');
    });

    it('confirm sets the p2 controller, defaults to humans and validates the lineup', () => {
      const reselected = run([
        { type: 'start' },
        ...finish(1, 'p1'),
        ...finish(2, 'p1'),
        { type: 'reselect' },
      ]);
      const cpu = reduceVersusMatch(reselected.state, { type: 'confirm', lineup: { p1: 'worker', p2: 'worker' }, p2Controller: 'ai' }, reselected.matchup);
      assert.ok(cpu.intent?.type === 'launch' && cpu.intent.matchup.p2Controller === 'ai');
      assert.equal(cpu.state.p2Controller, 'ai');
      const neutral = reduceVersusMatch(reselected.state, { type: 'confirm', lineup: { p1: 'officer', p2: 'boxer' }, p2Controller: 'ai' }, reselected.matchup);
      assert.ok(neutral.intent?.type === 'launch' && neutral.intent.matchup.p2Controller === 'ai');
      assert.throws(
        () => reduceVersusMatch(reselected.state, { type: 'confirm', lineup: { p1: 'boxer', p2: 'ghost' as 'boxer' }, p2Controller: 'ai' }, reselected.matchup),
        /Unknown versus lineup/,
      );
      const human = reduceVersusMatch(reselected.state, { type: 'confirm', lineup }, reselected.matchup);
      assert.ok(human.intent?.type === 'launch' && human.intent.matchup.p2Controller === 'human');
      assert.equal(human.state.p2Controller, 'human');
    });
  });
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FightSession, type Fight } from '../src/fight/model.ts';
import { createFightState } from '../src/fight/state.ts';
import { createLatencyRecorder, playerDraw, type InputTraceReport, type LatencyCondition, type LatencySource } from '../src/fight/input-latency.ts';
import type { DirectionFrame, FightView, InputEvent } from '../src/fight/types.ts';

/**
 * Core-level regressions for report schema v2 (issue #246): the recorder and the real
 * `FightSession` are wired like the fight page tick, so every fate below is the model's own
 * answer about the traced press, never a guess from the recognized action name.
 */
const STEP_MS = 6;
const fixtures = new WeakMap<FightSession, Fight>();
const neutral = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });

function harness(): {
  s: Fight;
  session: FightSession;
  probe: ReturnType<typeof createLatencyRecorder>;
  tick: (events?: InputEvent[], held?: Partial<DirectionFrame>, jump?: boolean) => void;
  press: (request: string, trace: number, source?: LatencySource) => void;
  runUntilResolved: (limit?: number) => void;
} {
  const s = createFightState('street', true);
  const session = new FightSession('street', true, s);
  fixtures.set(session, s);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0;
  s.player.x = 700; s.worker.x = 920; s.player.facing = 1; s.worker.facing = -1;
  s.aiWait = 999; s.brain.timer = 999;
  const recorderState = { active: true, label: 'unit|facing-1' };
  const probe = createLatencyRecorder({ active: () => recorderState.active, label: () => recorderState.label, expireMs: 5000 });
  let clock = 0;
  let previous: FightView['player']['action'] = null;
  const condition = (): LatencyCondition => {
    const p = s.player;
    if (s.hitstop > 0) return 'hitstop';
    if (p.stun > 0) return 'stunned';
    if (p.reaction) return 'reaction';
    if (p.action) return 'action';
    return 'ready';
  };
  const tick = (events: InputEvent[] = [], held: Partial<DirectionFrame> = {}, jump = false): void => {
    clock += STEP_MS;
    probe.sample(clock, condition());
    session.stepFrame({ held: { ...neutral(), ...held }, events, jump, dodge: false });
    const action = session.state.player.action;
    probe.step(clock, action?.kind ?? null, !!action && action !== previous, session.inputTrace ?? undefined);
    previous = action;
    probe.draw(clock, playerDraw(session.state.player, session.moves));
  };
  const press = (request: string, trace: number, source: LatencySource = 'keyboard'): void => {
    probe.press({ source, request, at: clock, trace });
  };
  // The page renderer draws before any press, so the first receipt always has a reference.
  probe.draw(clock, playerDraw(session.state.player, session.moves));
  const runUntilResolved = (limit = 400): void => {
    for (let i = 0; i < limit && probe.snapshot(0).episodes.some(episode => episode.outcome === 'pending'); i++) tick();
    assert.equal(probe.snapshot(0).episodes.some(episode => episode.outcome === 'pending'), false, 'episodes never resolved');
  };
  return { s, session, probe, tick, press, runUntilResolved };
}

const pressEvent = (button: 'light' | 'heavy' | 'leadKick' | 'rearKick', trace?: number): InputEvent =>
  trace === undefined ? { type: 'press', button } : { type: 'press', button, trace };

test('the light press that replaces the buffered heavy is measured, never the heavy (issue #246 repro)', () => {
  const h = harness();
  h.s.player.stun = .1;
  h.press('heavy', 1);
  h.tick([pressEvent('heavy', 1)]);
  h.tick(); h.tick();
  h.press('light', 2);
  h.tick([pressEvent('light', 2)]);
  h.runUntilResolved();
  const [heavy, light] = h.probe.snapshot(0).episodes;
  assert.equal(heavy.request, 'heavy');
  assert.equal(heavy.outcome, 'replaced');
  assert.equal(heavy.reason, 'buffer-replaced');
  assert.equal(heavy.action, null);
  assert.equal(heavy.totalMs, null);
  assert.equal(heavy.condition, 'stunned');
  assert.equal(light.request, 'light');
  assert.equal(light.outcome, 'visible');
  assert.equal(light.action, 'jab');
  assert.notEqual(light.drawn, light.reference);
  assert.ok(light.queueMs !== null && light.recognitionMs !== null && light.drawMs !== null && light.totalMs !== null);
});

test('two identical replacing buttons: the second one wins the buffer and the action', () => {
  const h = harness();
  h.press('heavy', 1);
  h.press('heavy', 2);
  h.tick([pressEvent('heavy', 1), pressEvent('heavy', 2)]);
  h.runUntilResolved();
  const [first, second] = h.probe.snapshot(0).episodes;
  assert.equal(first.request, 'heavy');
  assert.equal(first.outcome, 'replaced');
  assert.equal(first.action, null);
  assert.equal(second.outcome, 'visible');
  assert.equal(second.action, 'heavy');
  assert.equal(second.trace, 2);
});

test('JJK executes its queue in order and each receipt keeps its own action', () => {
  const h = harness();
  h.press('light', 1);
  h.tick([pressEvent('light', 1)]);
  for (let guard = 0; guard < 40 && h.s.hits === 0; guard++) h.tick();
  assert.equal(h.s.hits, 1, 'jab never landed');
  h.press('light', 2);
  h.tick([pressEvent('light', 2)]);
  assert.deepEqual(h.s.comboQueue, ['cross']);
  h.press('heavy', 3);
  h.tick([pressEvent('heavy', 3)]);
  assert.deepEqual(h.s.comboQueue, ['cross', 'heavy']);
  h.runUntilResolved();
  const [jab, cross, heavy] = h.probe.snapshot(0).episodes;
  assert.equal(jab.outcome, 'visible');
  assert.equal(jab.action, 'jab');
  assert.equal(cross.outcome, 'visible');
  assert.equal(cross.action, 'cross');
  assert.equal(heavy.outcome, 'visible');
  assert.equal(heavy.action, 'heavy');
  assert.ok(jab.actionAt! < cross.actionAt! && cross.actionAt! < heavy.actionAt!);
  // One action per receipt: no shared confirmations.
  assert.deepEqual(new Set([jab.actionAt, cross.actionAt, heavy.actionAt]).size, 3);
});

test('a press under held block is blocked and a mixed pad receipt still follows the model', () => {
  const h = harness();
  h.press('light', 1);
  h.tick([pressEvent('light', 1)], { block: true });
  const [blocked] = h.probe.snapshot(0).episodes;
  assert.equal(blocked.outcome, 'blocked');
  assert.equal(blocked.reason, 'blocked');
  assert.equal(blocked.action, null);
  h.tick([], { block: false });
  h.press('heavy', 2, 'pad');
  h.tick([pressEvent('heavy', 2)]);
  h.runUntilResolved();
  const [, heavy] = h.probe.snapshot(0).episodes;
  assert.equal(heavy.source, 'pad');
  assert.equal(heavy.outcome, 'visible');
  assert.equal(heavy.action, 'heavy');
});

test('a buffered request that outlives its buffer expires explicitly during stun', () => {
  const h = harness();
  h.s.player.stun = .4;
  h.press('heavy', 1);
  h.tick([pressEvent('heavy', 1)]);
  for (let i = 0; i < 30; i++) h.tick();
  const [episode] = h.probe.snapshot(0).episodes;
  assert.equal(episode.outcome, 'no-action');
  assert.equal(episode.reason, 'buffer-expired');
  assert.equal(episode.totalMs, null);
});

test('hitstop keeps the buffered request attributed until it starts', () => {
  const h = harness();
  h.s.player.stop = .2; h.s.hitstop = .2;
  h.press('heavy', 1);
  h.tick([pressEvent('heavy', 1)]);
  h.runUntilResolved();
  const [episode] = h.probe.snapshot(0).episodes;
  assert.equal(episode.outcome, 'visible');
  assert.equal(episode.action, 'heavy');
  assert.equal(episode.condition, 'hitstop');
});

test('clearing the session input without a lifecycle cancel drops the traced request', () => {
  const h = harness();
  h.s.player.stop = .2; h.s.hitstop = .2;
  h.press('heavy', 1);
  h.tick([pressEvent('heavy', 1)]);
  assert.equal(h.s.buffered?.kind, 'heavy');
  h.session.clearInput();
  h.tick();
  const [episode] = h.probe.snapshot(0).episodes;
  assert.equal(episode.outcome, 'dropped');
  assert.equal(episode.reason, 'input-cleared');
});

test('a facing flip while the model holds a buffered request discards it instead of misattributing it', () => {
  const h = harness();
  // Airborne: the player cannot start the grounded kick, so the request rides the buffer.
  h.tick([], {}, true);
  h.press('leadKick', 1);
  h.tick([{ type: 'press', button: 'leadKick', trace: 1 }]);
  assert.equal(h.s.buffered?.kind, 'leadKick');
  assert.equal(h.session.inputTrace?.buffered, 1);
  h.tick();
  // The worker crosses over; the side switch discards the buffered request mid-flight.
  h.s.worker.x = h.s.player.x - 220;
  h.tick();
  h.runUntilResolved();
  const [episode] = h.probe.snapshot(0).episodes;
  assert.equal(episode.outcome, 'dropped');
  assert.equal(episode.reason, 'facing');
  assert.equal(episode.action, null);
});

test('identical FightInput with and without traces produces identical states and contacts', () => {
  const traced = harness();
  const plain = harness();
  const script: Array<{ events: InputEvent[]; held: Partial<DirectionFrame> }> = [
    { events: [pressEvent('light', 1)], held: {} },
    { events: [], held: {} },
    { events: [pressEvent('light', 2), pressEvent('heavy', 3)], held: {} },
    { events: [], held: { block: true } },
    { events: [], held: { block: false } },
    { events: [pressEvent('heavy', 4)], held: { down: true } },
    { events: [{ type: 'attack', kind: 'upper', trace: 5 }], held: { down: true } },
    { events: [], held: {} },
  ];
  for (const { events, held } of script) {
    const plainEvents = events.map(event => {
      if (event.type === 'press') return pressEvent(event.button);
      if (event.type === 'attack') return { type: 'attack' as const, kind: event.kind };
      return event;
    });
    traced.tick(events, held);
    plain.tick(plainEvents, held);
    assert.deepEqual(structuredClone(traced.s), structuredClone(plain.s));
  }
  for (let i = 0; i < 120; i++) {
    traced.tick(); plain.tick();
    assert.deepEqual(structuredClone(traced.s), structuredClone(plain.s));
  }
});

test('the input trace report reflects buffer and queue membership after the step', () => {
  const h = harness();
  h.s.player.stop = .2; h.s.hitstop = .2;
  h.press('light', 1);
  h.tick([pressEvent('light', 1)]);
  const report: InputTraceReport | null = h.session.inputTrace;
  assert.deepEqual(report, { buffered: 1, queue: [], started: null, replaced: [], blocked: [], dropped: [] });
  // A rear kick does not extend the jab recipe: it replaces the buffered light.
  h.press('rearKick', 2);
  h.tick([{ type: 'press', button: 'rearKick', trace: 2 }]);
  assert.equal(h.session.inputTrace?.buffered, 2);
  assert.deepEqual(h.session.inputTrace?.replaced, [1]);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFight, idleInput, sessionOf, type DirectionFrame, type Fight, type InputEvent } from '../src/fight/model.ts';
import { copyFightInput, fightInput, type FightInput } from '../src/fight/control-input.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';

const neutral = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });
const frame = (held = neutral(), events: InputEvent[] = []): FightInput => ({ held, events, jump: false, dodge: false });
function ready(facing: 1 | -1, gap = 220): Fight {
  const s = createFight('street', true);
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = 600; s.worker.x = 600 + gap * facing;
  s.player.facing = facing; s.worker.facing = facing === 1 ? -1 : 1;
  return s;
}
const observation = (s: Fight) => ({ ...s, held: undefined });
function stepPair(s: Fight, old: Fight, input: FightInput): void {
  sessionOf(s).stepFrame(input);
  sessionOf(old).step({ ...idleInput(), ...input.held, jump: input.jump, dodge: input.dodge, events: structuredClone(input.events) as InputEvent[] }, STEP_SECONDS);
  assert.deepEqual(observation(s), observation(old));
}

test('ordered input matches the legacy event path through mirrored ram movement, hitstop and both contacts', () => {
  for (const facing of [1, -1] as const) {
    const s = ready(facing, 400), old = ready(facing, 400);
    const forward = { ...neutral(), [facing === 1 ? 'right' : 'left']: true };
    const contacts: number[] = [];
    for (let tick = 0; tick < 180; tick++) {
      const held = tick === 0 || tick === 2 ? forward : neutral();
      const events: InputEvent[] = tick <= 3 ? [{ type: 'directions', frame: held }] : [];
      if (tick === 2) events.push({ type: 'press', button: 'light' });
      stepPair(s, old, frame(held, events));
      if (tick === 2) assert.equal(s.player.action?.kind, 'ram');
      for (const event of s.events) if (event.target === 'worker' && event.type === 'hit') contacts.push(event.strike!);
    }
    assert.deepEqual(contacts, [0, 1]);
  }
});

test('several presses within one tick retain order and a blocked press never fires on release', () => {
  const s = ready(1), old = ready(1), hits: string[] = [];
  stepPair(s, old, frame(neutral(), [{ type: 'press', button: 'light' }, { type: 'press', button: 'light' }, { type: 'press', button: 'heavy' }]));
  assert.deepEqual(s.comboQueue, ['cross', 'heavy']);
  for (let i = 0; i < 180; i++) {
    stepPair(s, old, frame());
    for (const event of s.events) if (event.target === 'worker' && event.type === 'hit') hits.push(event.attack!);
  }
  assert.deepEqual(hits, ['jab', 'cross', 'heavy']);
  const blocked = { ...neutral(), block: true };
  stepPair(s, old, frame(blocked, [{ type: 'directions', frame: blocked }, { type: 'press', button: 'heavy' }]));
  stepPair(s, old, frame(neutral(), [{ type: 'directions', frame: neutral() }]));
  assert.equal(s.player.action, null); assert.equal(s.buffered, null);
});

test('side changes invalidate old forward taps, and a pause clears a buffered input', () => {
  const s = ready(1), session = sessionOf(s), forward = { ...neutral(), right: true };
  session.stepFrame(frame(forward, [{ type: 'directions', frame: forward }]));
  session.stepFrame(frame(neutral(), [{ type: 'directions', frame: neutral() }]));
  s.player.facing = -1; s.worker.facing = 1;
  session.stepFrame(frame(neutral(), [{ type: 'press', button: 'heavy' }]));
  assert.equal(s.player.action?.kind, 'heavy');
  s.player.stop = s.worker.stop = s.hitstop = .05;
  session.stepFrame(frame(neutral(), [{ type: 'press', button: 'light' }]));
  session.pause(); assert.equal(s.buffered, null); assert.deepEqual(s.comboQueue, []);
  const before = structuredClone(s); session.stepFrame(frame()); assert.deepEqual(s, before);
});

test('input data round-trips through JSON, owns nested values and rejects invalid samples before mutation', () => {
  const directions = neutral(), original = frame(directions, [{ type: 'directions', frame: directions }]);
  const owned = copyFightInput(JSON.parse(JSON.stringify(original)));
  directions.down = true;
  assert.equal(owned.held.down, false);
  assert.equal(owned.events[0].type === 'directions' && owned.events[0].frame.down, false);
  const s = ready(1), session = sessionOf(s), before = structuredClone(s);
  for (const invalid of [null, {}, { ...frame(), jump: 1 }, { ...frame(), held: { ...neutral(), left: NaN } },
    { ...frame(), events: [{ type: 'press', button: 'unknown' }] }, { ...frame(), events: [{ type: 'press', button: { toString: () => 'light' } }] },
    { ...frame(), events: [{ type: 'attack', kind: '__proto__' }] },
    { ...frame(), events: [{ type: 'directions', frame: {} }] }, { ...frame(), extra: true },
    { ...frame(), events: [{ type: 'press', button: 'light', trace: 0 }] }, { ...frame(), events: [{ type: 'press', button: 'light', trace: 1.5 }] },
    { ...frame(), events: [{ type: 'attack', kind: 'upper', trace: 'x' }] }]) {
    assert.throws(() => session.stepFrame(invalid as FightInput), RangeError); assert.deepEqual(s, before);
  }
  session.dispose(); assert.throws(() => session.stepFrame(frame()), /disposed/);
});

test('a diagnostic trace id round-trips through copied input without changing behavior', () => {
  const traced = frame(neutral(), [
    { type: 'press', button: 'light', trace: 7 },
    { type: 'attack', kind: 'upper', trace: 9 },
  ]);
  const owned = copyFightInput(JSON.parse(JSON.stringify(traced)));
  assert.deepEqual(owned.events, traced.events);
  const s = ready(1);
  sessionOf(s).stepFrame(traced);
  assert.equal(s.player.action?.kind, 'upper');
  // The same input without traces must produce the same result: the trace never changes behavior.
  const plain = ready(1);
  sessionOf(plain).stepFrame(frame(neutral(), [{ type: 'press', button: 'light' }, { type: 'attack', kind: 'upper' }]));
  assert.equal(plain.player.action?.kind, s.player.action?.kind);
  assert.deepEqual(structuredClone(plain), structuredClone(s));
});

test('the semantic constructor builds one legal frame and keeps the Dog call absent unless asked (#725)', () => {
  const directions = neutral();
  directions.down = true;
  const events: InputEvent[] = [{ type: 'press', button: 'light' }];
  const ordinary = fightInput({ held: directions, events });
  directions.down = false;
  events.push({ type: 'attack', kind: 'upper' });
  assert.deepEqual(ordinary, { held: { ...neutral(), down: true }, events: [{ type: 'press', button: 'light' }], jump: false, dodge: false });
  assert.equal('dog' in ordinary, false, 'an ordinary frame carries no dog key');
  assert.deepEqual(copyFightInput(ordinary), ordinary, 'the model accepts the built frame unchanged');

  const called = fightInput({ held: neutral(), jump: true, dodge: true, dog: true });
  assert.deepEqual(called, { held: neutral(), events: [], jump: true, dodge: true, dog: true });
  assert.equal(fightInput({ held: neutral(), dog: false }).dog, undefined, 'a false request stays absent, not discriminable');
});

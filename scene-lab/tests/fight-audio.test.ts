import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Fight, FightEvent, Input } from '../src/fight/model.ts';
import { FightAudio } from '../src/fight/fight-audio.ts';
import { baselinePreset, fightNoiseInto, renderVoice, resolveEventSound, screamVoice } from '../src/audio/synth.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState, idleInput } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { SEQUENCE_CONTACTS } from '../src/fight/sequence.ts';
import type { InputEvent } from '../src/fight/types.ts';
import type { FightInput } from '../src/fight/control-input.ts';

type FightSignalEvent = Exclude<FightEvent, { type: 'projectile' }>;
const fightEvent = (type: FightSignalEvent['type'], target: 'player' | 'worker', power = 0, attack?: FightEvent['attack']): FightSignalEvent =>
  ({ type, target, power, x: 0, y: 0, ...(attack ? { attack, direction: 1 as const } : {}) });

test('dirt clod events route as a defined thud and quiet phase sounds, not accidental impacts', () => {
  assert.deepEqual(resolveEventSound({ type: 'projectile', target: 'player', projectile: { phase: 'contact', id: 1, owner: 'worker', outcome: 'face' } }),
    { kind: 'impact', material: 'body', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'projectile', target: 'worker', projectile: { phase: 'contact', id: 1, owner: 'player', outcome: 'body' } }),
    { kind: 'impact', material: 'body', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'projectile', target: 'worker', projectile: { phase: 'contact', id: 1, owner: 'player', outcome: 'blocked' } }),
    { kind: 'impact', material: 'body', heavy: false });
  assert.equal(resolveEventSound({ type: 'projectile', target: 'worker', projectile: { phase: 'contact', id: 1, owner: 'player', outcome: 'suppressed' } }), null);
  assert.deepEqual(resolveEventSound({ type: 'projectile', target: 'worker', projectile: { phase: 'spawn', id: 1, owner: 'player' } }),
    { kind: 'whiff', material: 'body', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'projectile', target: 'worker', projectile: { phase: 'expire', id: 1, owner: 'player', reason: 'ttl' } }),
    { kind: 'whiff', material: 'body', heavy: false });
});

test('event routing keeps fist and shovel apart and reads target semantics correctly', () => {
  // Hit: target is the victim, the attacker is the opposite fighter.
  assert.deepEqual(resolveEventSound({ type: 'hit', target: 'worker', power: 8, attack: 'jab' }), { kind: 'impact', material: 'fist', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'hit', target: 'player', power: 17, attack: 'sweep' }), { kind: 'impact', material: 'shovel', heavy: true });
  assert.deepEqual(resolveEventSound({ type: 'hit', target: 'player', power: 12, attack: 'poke' }), { kind: 'impact', material: 'shaft', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'hit', target: 'player', power: 14, attack: 'thrust' }), { kind: 'impact', material: 'shovel', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'hit', target: 'worker', power: 20, attack: 'rearKick' }), { kind: 'impact', material: 'boot', heavy: true });
  assert.deepEqual(resolveEventSound({ type: 'hit', target: 'worker', power: 14, attack: 'leadKick' }), { kind: 'impact', material: 'boot', heavy: false });
  // Block: target is the blocker. The boxer's fist and the worker's wood do not swap.
  assert.deepEqual(resolveEventSound({ type: 'block', target: 'player', power: 8, attack: 'jab' }), { kind: 'block', material: 'glove', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'block', target: 'worker', power: 8, attack: 'jab' }), { kind: 'block', material: 'wood', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'break', target: 'worker', power: 22, attack: 'overhead' }), { kind: 'break', material: 'wood', heavy: true });
  // miss/jump/land: target is the fighter itself.
  assert.deepEqual(resolveEventSound({ type: 'miss', target: 'player', attack: 'jab' }), { kind: 'whiff', material: 'fist', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'miss', target: 'worker', attack: 'thrust' }), { kind: 'whiff', material: 'shovel', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'jump', target: 'worker' }), { kind: 'whiff', material: 'body', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'land', target: 'player' }), { kind: 'land', material: 'body', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'land', target: 'worker', down: true }), { kind: 'fall', material: 'body', heavy: true });
  assert.deepEqual(resolveEventSound({ type: 'start', target: 'player' }), { kind: 'start', material: 'bell', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'finish', target: 'worker' }), { kind: 'ko', material: 'body', heavy: true });
  // The power threshold is the fight sound's 17.
  assert.equal(resolveEventSound({ type: 'hit', target: 'worker', power: 16, attack: 'heavy' }).heavy, false);
  assert.equal(resolveEventSound({ type: 'hit', target: 'worker', power: 17, attack: 'jab' }).heavy, true);
});

test('every FightEvent type routes to a sound', () => {
  for (const type of ['hit', 'block', 'break', 'miss', 'jump', 'land', 'start', 'finish'] as const) {
    const sound = resolveEventSound(fightEvent(type, 'player'));
    assert.ok(['impact', 'whiff', 'block', 'break', 'land', 'fall', 'ko', 'start'].includes(sound.kind), type);
  }
});

test('the scream voices its pinned short shriek once at the release boundary', () => {
  assert.deepEqual(screamVoice, {
    noise: { type: 'highpass', frequency: 2600, q: 1.1, duration: .34, gain: .05 },
    tones: [
      { type: 'sawtooth', from: 640, to: 236, ramp: .3, duration: .38, gain: .11, stop: .39 },
      { type: 'sawtooth', from: 952, to: 356, ramp: .3, duration: .36, gain: .05, delay: .015, stop: .38 },
      { type: 'triangle', from: 1280, to: 480, ramp: .34, duration: .3, gain: .035, delay: .02, stop: .33 },
    ],
  }, 'the Normie Nightmare cue is the original pinned voice');
});

test('baseline reproduces the frozen FightAudio parameters', () => {
  const voice = (event: FightSignalEvent) => baselinePreset.voice(resolveEventSound(event));
  assert.deepEqual(voice(fightEvent('hit', 'worker', 8)), { noise: { type: 'lowpass', frequency: 650, q: 1, duration: .13, gain: .21 }, tones: [{ type: 'triangle', from: 155, to: 45, ramp: .2, duration: .23, gain: .23, stop: .24 }] });
  assert.deepEqual(voice(fightEvent('hit', 'worker', 25)), { noise: { type: 'lowpass', frequency: 650, q: 1, duration: .13, gain: .32 }, tones: [{ type: 'triangle', from: 95, to: 45, ramp: .2, duration: .23, gain: .23, stop: .24 }] });
  assert.deepEqual(voice(fightEvent('block', 'worker', 8)), { noise: { type: 'lowpass', frequency: 3200, q: 1, duration: .08, gain: .12 }, tones: [] });
  assert.deepEqual(voice(fightEvent('break', 'player', 22)), { noise: { type: 'lowpass', frequency: 650, q: 1, duration: .08, gain: .12 }, tones: [] });
  assert.deepEqual(voice(fightEvent('miss', 'player')), { noise: { type: 'lowpass', frequency: 1100, q: 1, duration: .08, gain: .12 }, tones: [] });
  assert.deepEqual(voice(fightEvent('jump', 'player')), { noise: { type: 'lowpass', frequency: 1100, q: 1, duration: .08, gain: .12 }, tones: [] });
  assert.deepEqual(voice(fightEvent('land', 'player')), { noise: { type: 'lowpass', frequency: 650, q: 1, duration: .08, gain: .12 }, tones: [] });
  // A knockdown in the game sounds like a normal landing; the fight adds no second sound.
  assert.deepEqual(baselinePreset.voice(resolveEventSound({ type: 'land', target: 'player', down: true })), voice(fightEvent('land', 'player')));
  assert.deepEqual(voice(fightEvent('start', 'player')), { noise: null, tones: [{ type: 'triangle', from: 260, to: 45, ramp: .2, duration: .23, gain: .23, stop: .24 }] });
  assert.deepEqual(voice(fightEvent('finish', 'worker')), { noise: null, tones: [{ type: 'triangle', from: 180, to: 45, ramp: .2, duration: .23, gain: .23, stop: .24 }] });
});

test('deterministic fight noise matches the LCG used by FightAudio', () => {
  const data = new Float32Array(4);
  fightNoiseInto(data);
  let seed = 917;
  const expected: number[] = [];
  for (let i = 0; i < 4; i++) { seed = (seed * 16807) % 2147483647; expected.push(Math.fround((seed / 1073741824 - 1) * (1 - i / 4))); }
  assert.deepEqual([...data], expected);
});

// --- AudioContext stub: verify our scheduling and cleanup, not the browser's synthesis. ---
interface StubSource { started: boolean; startArgs: number[]; stopArgs: number[] }
class StubNode {
  gain = { value: 1, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} };
  frequency = { value: 0, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} };
  Q = { value: 1 };
  type = '';
  buffer: unknown = null;
  connect = (node: unknown): StubNode => node as StubNode;
  start = (...args: number[]) => { (this as unknown as StubSource).started = true; (this as unknown as StubSource).startArgs = args; };
  stop = (...args: number[]) => { (this as unknown as StubSource).stopArgs = args; };
}
class StubContext {
  state = 'running';
  currentTime = 0;
  sampleRate = 32000;
  destination = new StubNode();
  created: StubNode[] = [];
  createGain(): StubNode { return this.node(); }
  createBiquadFilter(): StubNode { return this.node(); }
  createOscillator(): StubNode { return this.node(); }
  createBufferSource(): StubNode { return this.node(); }
  createBuffer(): { getChannelData: () => Float32Array } { return { getChannelData: () => new Float32Array(64) }; }
  private node(): StubNode { const node = new StubNode(); this.created.push(node); return node; }
}

test('renderVoice builds the graph from parameters', () => {
  const context = new StubContext();
  const sources = renderVoice(context as unknown as BaseAudioContext, context.destination as unknown as AudioNode, {
    noise: { type: 'bandpass', frequency: 900, q: 2.5, duration: .055, gain: .075 },
    tones: [{ type: 'sine', from: 130, to: 42, ramp: .18, duration: .2, gain: .137, delay: .05 }],
  }, 3);
  assert.equal(sources.length, 2);
  const osc = sources[1] as unknown as StubSource;
  assert.deepEqual(osc.startArgs, [3.05]);
  assert.ok(context.created.length >= 5);
});

// --- FightAudio adapter: a missing or failing device never reaches the fight lifecycle. ---
class FightAudioContext extends StubContext {
  override state: AudioContextState = 'suspended';
  resumeCalls = 0;
  suspendCalls = 0;
  closeCalls = 0;
  failOscillators = 0;
  resumeImpl: () => Promise<void> = async () => { this.state = 'running'; };
  suspendImpl: () => Promise<void> = async () => { this.state = 'suspended'; };
  closeImpl: () => Promise<void> = async () => { this.state = 'closed'; };
  resume(): Promise<void> { this.resumeCalls++; return this.resumeImpl(); }
  suspend(): Promise<void> { this.suspendCalls++; return this.suspendImpl(); }
  close(): Promise<void> { this.closeCalls++; return this.closeImpl(); }
  override createOscillator(): StubNode {
    if (this.failOscillators > 0) { this.failOscillators--; throw new Error('Synthesis failed'); }
    return super.createOscillator();
  }
}

interface AudioStub { contexts: FightAudioContext[]; attempts: number; restore: () => void }

/** Replaces the global constructor; a throwing factory mimics a refusing browser. */
function installAudioContext(factory: () => FightAudioContext): AudioStub {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  const contexts: FightAudioContext[] = [];
  let attempts = 0;
  Object.defineProperty(globalThis, 'AudioContext', {
    configurable: true,
    writable: true,
    value: function AudioContextStub() {
      attempts++;
      const context = factory();
      contexts.push(context);
      return context;
    },
  });
  return {
    contexts,
    get attempts() { return attempts; },
    restore() {
      if (previous) Object.defineProperty(globalThis, 'AudioContext', previous);
      else Reflect.deleteProperty(globalThis, 'AudioContext');
    },
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test('a failing AudioContext constructor cannot escape the fight audio adapter', async t => {
  const stub = installAudioContext(() => { throw new Error('Audio unavailable'); });
  t.after(stub.restore);
  const audio = new FightAudio();
  assert.doesNotThrow(() => audio.setEnabled(true));
  assert.doesNotThrow(() => audio.resume());
  assert.doesNotThrow(() => audio.event(fightEvent('start', 'player')));
  assert.doesNotThrow(() => audio.stop());
  assert.doesNotThrow(() => audio.dispose());
  assert.doesNotThrow(() => audio.dispose());
  assert.equal(stub.contexts.length, 0);

  // An explicit user attempt still reports the failure once, without keeping half a context.
  const explicit = new FightAudio();
  await assert.rejects(explicit.toggle(), /Audio unavailable/);
  explicit.dispose();
  assert.equal(stub.contexts.length, 0);
});

test('a rejected resume stays contained and a later gesture reuses the same context', async t => {
  let rejectResume = true;
  const stub = installAudioContext(() => {
    const context = new FightAudioContext();
    context.resumeImpl = async () => {
      if (rejectResume) { rejectResume = false; throw new Error('Autoplay blocked'); }
      context.state = 'running';
    };
    return context;
  });
  t.after(stub.restore);
  const audio = new FightAudio();
  audio.setEnabled(true);
  const context = stub.contexts[0]!;
  assert.equal(stub.contexts.length, 1);
  assert.equal(context.resumeCalls, 1);

  // The blocked start leaves the fight usable and the same context present.
  assert.equal(context.state, 'suspended');
  assert.doesNotThrow(() => audio.event(fightEvent('start', 'player')));
  assert.equal(context.created.length, 0);

  // The next allowed gesture resumes that context instead of making a second one.
  audio.resume();
  await Promise.resolve();
  assert.equal(context.resumeCalls, 2);
  assert.equal(context.state, 'running');
  assert.equal(stub.contexts.length, 1);
  audio.event(fightEvent('start', 'player'));
  assert.ok(context.created.length > 0);
  audio.dispose();
});

test('repeated enabling, muting and a fresh gesture keep one context', async t => {
  const stub = installAudioContext(() => new FightAudioContext());
  t.after(stub.restore);
  const audio = new FightAudio();
  audio.setEnabled(true);
  audio.setEnabled(true);
  assert.equal(stub.contexts.length, 1);
  const context = stub.contexts[0]!;

  audio.stop();
  assert.equal(context.suspendCalls, 1);
  audio.setEnabled(false);
  audio.setEnabled(true);
  assert.equal(stub.contexts.length, 1);

  assert.equal(await audio.toggle(), false);
  assert.equal(await audio.toggle(), true);
  assert.equal(stub.contexts.length, 1);
  assert.equal(context.closeCalls, 0);
  audio.dispose();
});

test('a late synthesis failure on a fight event leaves the context and later frames usable', async t => {
  const stub = installAudioContext(() => new FightAudioContext());
  t.after(stub.restore);
  const audio = new FightAudio();
  audio.setEnabled(true);
  const context = stub.contexts[0]!;
  context.state = 'running';
  context.failOscillators = 1;

  assert.doesNotThrow(() => audio.event(fightEvent('start', 'player')));
  assert.equal(context.created.length, 0);
  assert.doesNotThrow(() => audio.event(fightEvent('start', 'player')));
  assert.ok(context.created.length > 0);
  assert.equal(context.closeCalls, 0);
  audio.dispose();
});

test('dispose during a pending start closes once and late completion revives nothing', async t => {
  const first = deferred();
  const second = deferred();
  const pending: Array<ReturnType<typeof deferred>> = [first, second];
  const stub = installAudioContext(() => {
    const context = new FightAudioContext();
    const index = stub.contexts.length;
    context.resumeImpl = () => pending[index]!.promise;
    return context;
  });
  t.after(stub.restore);
  const audio = new FightAudio();
  audio.setEnabled(true);
  const context = stub.contexts[0]!;
  audio.dispose();
  assert.equal(context.closeCalls, 1);
  first.resolve();
  await Promise.resolve();
  await Promise.resolve();
  audio.resume();
  audio.setEnabled(true);
  audio.event(fightEvent('start', 'player'));
  assert.equal(stub.contexts.length, 1);
  assert.equal(context.resumeCalls, 1);
  assert.equal(context.closeCalls, 1);

  // A toggle waiting on resume resolves false after dispose and cannot re-enable sound.
  const toggling = new FightAudio();
  const result = toggling.toggle();
  await Promise.resolve();
  const secondContext = stub.contexts[1]!;
  toggling.dispose();
  second.resolve();
  assert.equal(await result, false);
  assert.equal(secondContext.closeCalls, 1);
  toggling.resume();
  toggling.event(fightEvent('start', 'player'));
  assert.equal(stub.contexts.length, 2);
  assert.equal(secondContext.resumeCalls, 1);
});

// --- Suppressed clod contacts (#871): the real simulation drives the production handler. ---

const dt = 1 / 120;
const maxX = combatData.arena.maxX;
const frame = (held: Partial<FightInput['held']> = {}, events: InputEvent[] = []): FightInput => ({
  held: { left: false, right: false, down: false, up: false, block: false, ...held },
  events, jump: false, dodge: false,
});
const idle = frame();

/** FightAudio with sound enabled on a running stub context; each voiced event schedules nodes there. */
function soundingAudio(stub: AudioStub): { audio: FightAudio; context: FightAudioContext } {
  const audio = new FightAudio();
  audio.setEnabled(true);
  const context = stub.contexts[0]!;
  context.state = 'running';
  return { audio, context };
}

/** Whether passing one event to the production handler scheduled a voice on the stub context. */
function schedulesVoice(context: FightAudioContext, audio: FightAudio, event: FightEvent): boolean {
  const before = context.created.length;
  audio.event(event);
  return context.created.length > before;
}

/** A two-human corner with the Worker at the right wall and the Boxer one jab reach away. */
function protectedCorner(): { session: FightSession; s: Fight } {
  const s = createFightState('street', false, { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.worker.x = maxX - 20; s.worker.facing = -1;
  s.player.x = maxX - 220; s.player.facing = 1;
  return { session, s };
}

interface Stage { session: FightSession; s: Fight }
/** Training fixture with the Worker's clod launched at the Boxer; both stay idle otherwise. */
function clodStage(playerX = 430, workerX = 1170): Stage {
  const s = createFightState('street', true), session = new FightSession('street', true, s);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0;
  s.player.x = playerX; s.worker.x = workerX;
  s.player.facing = playerX < workerX ? 1 : -1; s.worker.facing = playerX < workerX ? -1 : 1;
  session.training.launchDirtFlick('worker');
  return { session, s };
}
/** Steps until the clod's spawn and contact events have both appeared; fails after a bound. */
function untilContact(stage: Stage, input: () => Input = idleInput, bound = 420): { spawn: FightEvent; contact: FightEvent } {
  let spawn: FightEvent | undefined, contact: FightEvent | undefined;
  for (let i = 0; i < bound && !(spawn && contact); i++) {
    stage.session.step(input(), dt);
    spawn ??= stage.s.events.find(e => e.type === 'projectile' && e.projectile?.phase === 'spawn');
    contact ??= stage.s.events.find(e => e.type === 'projectile' && e.projectile?.phase === 'contact');
  }
  assert.ok(spawn && contact, 'the clod reached its contact within the bound');
  stage.session.dispose();
  return { spawn: spawn!, contact: contact! };
}

test('the terminal melee tick keeps its hit voice and the suppressed clod stays silent', async t => {
  const stub = installAudioContext(() => new FightAudioContext());
  t.after(stub.restore);
  const { audio, context } = soundingAudio(stub);
  const { session, s } = protectedCorner();
  s.p2.sequence = { total: SEQUENCE_CONTACTS - 1, airborne: 0, handback: false };
  const jab = moves.jab;
  s.player.action = { kind: 'jab', time: jab.windup + jab.active * .5, connected: false, exec: ++s.actionSeq };
  s.dirtFlick.active.push({ id: 1, owner: 'player', facing: 1, x: maxX - 30, y: 400, vx: -800, vy: 0, age: 0 });
  session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.dirtFlick.active.length, 0, 'the clod was consumed once');
  const events = [...s.events];
  const clod = events.filter(e => e.type === 'projectile' && e.projectile?.phase === 'contact');
  assert.equal(clod.length, 1, 'the clod emitted one lifecycle contact');
  assert.equal(clod[0]!.projectile!.outcome, 'suppressed', 'the protected contact is the harmless lifecycle outcome');
  assert.equal(events.filter(e => e.type === 'hit').length, 1, 'the terminal jab hit once');
  session.dispose();
  let hitVoice = false;
  for (const event of events) {
    const voiced = schedulesVoice(context, audio, event);
    if (event.type === 'hit') hitVoice = voiced;
    else assert.equal(voiced, false, `only the melee hit sounds (${event.type})`);
  }
  assert.equal(hitVoice, true, 'the terminal melee hit keeps its impact voice');
});

test('a clod consumed on the protected recovery tick schedules no voice', async t => {
  const stub = installAudioContext(() => new FightAudioContext());
  t.after(stub.restore);
  const { audio, context } = soundingAudio(stub);
  const { session, s } = protectedCorner();
  s.p2.sequence = { total: 0, airborne: 0, handback: true };
  const hpBefore = s.worker.hp;
  s.dirtFlick.active.push({ id: 1, owner: 'player', facing: 1, x: maxX - 30, y: 400, vx: -800, vy: 0, age: 0 });
  session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.dirtFlick.active.length, 0, 'the clod was consumed once');
  assert.equal(s.worker.hp, hpBefore, 'the protected contact costs no HP');
  const events = [...s.events];
  const clod = events.filter(e => e.type === 'projectile' && e.projectile?.phase === 'contact');
  assert.equal(clod.length, 1, 'the clod emitted one lifecycle contact');
  assert.equal(clod[0]!.projectile!.outcome, 'suppressed', 'the protected contact is the harmless lifecycle outcome');
  session.dispose();
  for (const event of events) {
    assert.equal(schedulesVoice(context, audio, event), false, `the protected tick stays silent (${event.type})`);
  }
});

test('ordinary clod cues keep their voices: the release whiff and the body impact', async t => {
  const stub = installAudioContext(() => new FightAudioContext());
  t.after(stub.restore);
  const { audio, context } = soundingAudio(stub);
  const { spawn, contact } = untilContact(clodStage(430));
  assert.equal(contact.projectile!.outcome, 'body', 'the fixture produced the ordinary body contact');
  assert.equal(schedulesVoice(context, audio, spawn), true, 'the release keeps its whiff cue');
  assert.equal(schedulesVoice(context, audio, contact), true, 'the body contact keeps its impact voice');
});

test('an ordinary clod face hit keeps its impact voice', async t => {
  const stub = installAudioContext(() => new FightAudioContext());
  t.after(stub.restore);
  const { audio, context } = soundingAudio(stub);
  const { contact } = untilContact(clodStage(780));
  assert.equal(contact.projectile!.outcome, 'face', 'the fixture produced the face contact');
  assert.equal(schedulesVoice(context, audio, contact), true, 'the face contact keeps its impact voice');
});

test('an ordinary blocked clod keeps its impact voice', async t => {
  const stub = installAudioContext(() => new FightAudioContext());
  t.after(stub.restore);
  const { audio, context } = soundingAudio(stub);
  const holdBlock = () => ({ ...idleInput(), block: true });
  const { contact } = untilContact(clodStage(620), holdBlock);
  assert.equal(contact.projectile!.outcome, 'blocked', 'the held guard met the clod');
  assert.equal(schedulesVoice(context, audio, contact), true, 'the blocked contact keeps its impact voice');
});

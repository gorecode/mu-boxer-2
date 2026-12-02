import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FightEvent } from '../src/fight/model.ts';
import { SoundLabAudio, type ScenarioStep } from '../src/sound-lab/engine.ts';
import { allScenarios, describeEvent, traceScenario, catalog } from '../src/sound-lab/scenarios.ts';
import { baselinePreset, dryPreset, densePreset, presets, renderVoice, resolveEventSound, voiceBudget, fightNoiseInto } from '../src/sound-lab/synth.ts';

const fightEvent = (type: FightEvent['type'], target: 'player' | 'worker', power = 0, attack?: FightEvent['attack']): FightEvent =>
  ({ type, target, power, x: 0, y: 0, ...(attack ? { attack, direction: 1 as const } : {}) });

test('event routing keeps fist and shovel apart and reads target semantics correctly', () => {
  // Попадание: target — пострадавший, атакующий — противоположный боец.
  assert.deepEqual(resolveEventSound({ type: 'hit', target: 'worker', power: 8, attack: 'jab' }), { kind: 'impact', material: 'fist', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'hit', target: 'player', power: 17, attack: 'sweep' }), { kind: 'impact', material: 'shovel', heavy: true });
  assert.deepEqual(resolveEventSound({ type: 'hit', target: 'player', power: 12, attack: 'poke' }), { kind: 'impact', material: 'shaft', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'hit', target: 'player', power: 14, attack: 'thrust' }), { kind: 'impact', material: 'shovel', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'hit', target: 'worker', power: 20, attack: 'rearKick' }), { kind: 'impact', material: 'boot', heavy: true });
  assert.deepEqual(resolveEventSound({ type: 'hit', target: 'worker', power: 14, attack: 'leadKick' }), { kind: 'impact', material: 'boot', heavy: false });
  // Блок: target — блокирующий. Кулак и лопата не меняются местами.
  assert.deepEqual(resolveEventSound({ type: 'block', target: 'player', power: 8, attack: 'jab' }), { kind: 'block', material: 'glove', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'block', target: 'worker', power: 8, attack: 'jab' }), { kind: 'block', material: 'wood', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'break', target: 'worker', power: 22, attack: 'overhead' }), { kind: 'break', material: 'wood', heavy: true });
  // miss/jump/land: target — сам боец.
  assert.deepEqual(resolveEventSound({ type: 'miss', target: 'player', attack: 'jab' }), { kind: 'whiff', material: 'fist', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'miss', target: 'worker', attack: 'thrust' }), { kind: 'whiff', material: 'shovel', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'jump', target: 'worker' }), { kind: 'whiff', material: 'body', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'land', target: 'player' }), { kind: 'land', material: 'body', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'land', target: 'worker', down: true }), { kind: 'fall', material: 'body', heavy: true });
  assert.deepEqual(resolveEventSound({ type: 'start', target: 'player' }), { kind: 'start', material: 'bell', heavy: false });
  assert.deepEqual(resolveEventSound({ type: 'finish', target: 'worker' }), { kind: 'ko', material: 'body', heavy: true });
  // Порог силы 17 — как в текущем звуке боя.
  assert.equal(resolveEventSound({ type: 'hit', target: 'worker', power: 16, attack: 'heavy' }).heavy, false);
  assert.equal(resolveEventSound({ type: 'hit', target: 'worker', power: 17, attack: 'jab' }).heavy, true);
});

test('every FightEvent type routes to a sound', () => {
  for (const type of ['hit', 'block', 'break', 'miss', 'jump', 'land', 'start', 'finish'] as const) {
    const sound = resolveEventSound(fightEvent(type, 'player'));
    assert.ok(['impact', 'whiff', 'block', 'break', 'land', 'fall', 'ko', 'start'].includes(sound.kind), type);
  }
});

// Замороженная спецификация текущего звука боя: FightAudio играет именно эти значения через baseline.
test('baseline preset reproduces the frozen FightAudio parameters', () => {
  const voice = (event: FightEvent) => baselinePreset.voice(resolveEventSound(event));
  assert.deepEqual(voice(fightEvent('hit', 'worker', 8)), { noise: { type: 'lowpass', frequency: 650, q: 1, duration: .13, gain: .21 }, tones: [{ type: 'triangle', from: 155, to: 45, ramp: .2, duration: .23, gain: .23, stop: .24 }] });
  assert.deepEqual(voice(fightEvent('hit', 'worker', 25)), { noise: { type: 'lowpass', frequency: 650, q: 1, duration: .13, gain: .32 }, tones: [{ type: 'triangle', from: 95, to: 45, ramp: .2, duration: .23, gain: .23, stop: .24 }] });
  assert.deepEqual(voice(fightEvent('block', 'worker', 8)), { noise: { type: 'lowpass', frequency: 3200, q: 1, duration: .08, gain: .12 }, tones: [] });
  assert.deepEqual(voice(fightEvent('break', 'player', 22)), { noise: { type: 'lowpass', frequency: 650, q: 1, duration: .08, gain: .12 }, tones: [] });
  assert.deepEqual(voice(fightEvent('miss', 'player')), { noise: { type: 'lowpass', frequency: 1100, q: 1, duration: .08, gain: .12 }, tones: [] });
  assert.deepEqual(voice(fightEvent('jump', 'player')), { noise: { type: 'lowpass', frequency: 1100, q: 1, duration: .08, gain: .12 }, tones: [] });
  assert.deepEqual(voice(fightEvent('land', 'player')), { noise: { type: 'lowpass', frequency: 650, q: 1, duration: .08, gain: .12 }, tones: [] });
  // Нокдаун в игре звучит как обычное приземление — лаборатория не добавляет звук задним числом.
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

test('candidate presets keep the shared peak budget for every kind and material', () => {
  const materials = ['fist', 'boot', 'shovel', 'shaft', 'glove', 'wood', 'body', 'bell'] as const;
  const kinds = ['impact', 'whiff', 'block', 'break', 'land', 'fall', 'ko', 'start'] as const;
  for (const preset of presets) {
    for (const kind of kinds) for (const material of materials) for (const heavy of [false, true]) {
      const voice = preset.voice({ kind, material, heavy });
      const total = (voice.noise?.gain ?? 0) + voice.tones.reduce((sum, tone) => sum + tone.gain, 0);
      assert.ok(Math.abs(total - voiceBudget({ kind, material, heavy })) < 1e-6, `${preset.id} ${kind} ${material} ${heavy}: ${total}`);
    }
  }
  // Слои кандидатов не превышают бюджет мгновенно: слои разнесены или делят бюджет.
  for (const preset of [dryPreset, densePreset]) {
    for (const voice of [preset.voice({ kind: 'impact', material: 'shovel', heavy: true }), preset.voice({ kind: 'ko', material: 'body', heavy: true })]) {
      const peak = (voice.noise?.gain ?? 0) + voice.tones.filter(tone => !tone.delay).reduce((sum, tone) => sum + tone.gain, 0);
      assert.ok(peak <= voiceBudget({ kind: 'impact', material: 'shovel', heavy: true }) + 1e-9);
    }
  }
});

test('presets differ in character, not only in names', () => {
  for (const sound of [{ kind: 'impact' as const, material: 'fist' as const, heavy: true }, { kind: 'block' as const, material: 'wood' as const, heavy: false }, { kind: 'ko' as const, material: 'body' as const, heavy: true }]) {
    const trio = presets.map(preset => JSON.stringify(preset.voice(sound)));
    assert.equal(new Set(trio).size, 3);
  }
});

test('scenarios have ascending schedules and the required sequences', () => {
  const byId = new Map(allScenarios.map(scenario => [scenario.id, scenario]));
  for (const scenario of allScenarios) {
    assert.ok(scenario.steps.length > 0, scenario.id);
    for (let i = 1; i < scenario.steps.length; i++) assert.ok(scenario.steps[i].at > scenario.steps[i - 1].at, scenario.id);
    for (const step of scenario.steps) assert.equal(step.label, describeEvent(step.event));
  }
  const spin = byId.get('spin-contacts')!;
  assert.equal(spin.steps.length, 2);
  assert.deepEqual(spin.steps.map(step => (step.event.attack)), ['spin', 'spin']);
  assert.ok(spin.steps[0].at < spin.steps[1].at);
  const ko = byId.get('ko-fall')!;
  assert.deepEqual(ko.steps.map(step => step.event.type), ['hit', 'land', 'finish']);
  assert.equal(ko.steps[1].event.down, true);
  assert.ok(byId.get('combat-trace')!.steps.length === traceScenario.steps.length);
});

test('the recorded trace carries real fight events in order', () => {
  const steps = traceScenario.steps;
  assert.ok(steps.length >= 8);
  assert.equal(steps[0].event.type, 'start');
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i].at > steps[i - 1].at);
  const materials = steps.filter(step => step.event.type === 'hit').map(step => resolveEventSound(step.event).material);
  assert.ok(materials.includes('fist') && materials.includes('shovel') && materials.includes('shaft') && materials.includes('boot'));
  assert.ok(steps.some(step => step.event.type === 'block' && resolveEventSound(step.event).material === 'wood'));
});

test('catalog covers every FightEvent type with labelled buttons', () => {
  const types = new Set(catalog.map(item => item.event.type));
  for (const type of ['hit', 'block', 'break', 'miss', 'jump', 'land', 'start', 'finish']) assert.ok(types.has(type as FightEvent['type']), type);
  for (const item of catalog) { assert.ok(item.title.length > 0); assert.ok(item.hint.length > 0); }
});

// --- Заглушка AudioContext: проверяем наш код (вызовы, расписание, очистку), а не синтез браузера. ---
interface StubSource { stopped: boolean; started: boolean; startArgs: number[]; stopArgs: number[]; kind: 'buffer' | 'osc' }
class StubNode {
  stopped = false;
  gain = {
    value: 1,
    targets: [] as number[],
    setValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
    setTargetAtTime: (value: number) => { this.gain.targets.push(value); },
  };
  frequency = { value: 0, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} };
  Q = { value: 1 };
  type = '';
  buffer: unknown = null;
  onended: (() => void) | null = null;
  connect = (node: unknown): StubNode => node as StubNode;
  start = (...args: number[]) => { (this as unknown as StubSource).started = true; (this as unknown as StubSource).startArgs = args; };
  stop = (...args: number[]) => { (this as unknown as StubSource).stopped = true; (this as unknown as StubSource).stopArgs = args; };
}
class StubContext {
  state = 'running';
  currentTime = 0;
  sampleRate = 32000;
  destination = new StubNode();
  closed = false;
  created: StubNode[] = [];
  async resume(): Promise<void> { this.state = 'running'; }
  async close(): Promise<void> { this.closed = true; }
  createGain(): StubNode { return this.node(); }
  createBiquadFilter(): StubNode { return this.node(); }
  createOscillator(): StubNode { return this.node(); }
  createBufferSource(): StubNode { return this.node(); }
  createBuffer(): { getChannelData: () => Float32Array } { return { getChannelData: () => new Float32Array(64) }; }
  private node(): StubNode { const node = new StubNode(); this.created.push(node); return node; }
}

const asContext = (stub: StubContext) => stub as unknown as AudioContext;
const event = (power = 8): { type: 'hit'; target: 'worker'; power: number; attack: 'jab' } => ({ type: 'hit', target: 'worker', power, attack: 'jab' });
const steps: ScenarioStep[] = [
  { at: 0, label: 'первый', event: event() },
  { at: .5, label: 'второй', event: event(20) },
  { at: 1, label: 'третий', event: { type: 'block', target: 'worker', power: 8, attack: 'jab' } },
];

test('engine stays silent without unlock and reports a rejected AudioContext', async () => {
  const audio = new SoundLabAudio();
  assert.equal(audio.state, 'idle');
  assert.equal(audio.playEvent(event(), baselinePreset, 'x'), false);
  assert.equal(audio.playScenario(steps, baselinePreset), false);
  const audio2 = new SoundLabAudio(() => { throw new Error('rejected'); });
  assert.equal(await audio2.unlock(), false);
  assert.equal(audio2.state, 'failed');
});

test('engine resumes after a failed unlock attempt', async () => {
  let throwing = true;
  const audio = new SoundLabAudio(() => {
    if (throwing) { throwing = false; throw new Error('no'); }
    return asContext(new StubContext());
  });
  assert.equal(await audio.unlock(), false);
  assert.equal(audio.state, 'failed');
  assert.equal(await audio.unlock(), true);
  assert.equal(audio.state, 'running');
});

test('playScenario schedules every step at its offset and stop clears everything', async () => {
  const context = new StubContext();
  const audio = new SoundLabAudio(() => asContext(context));
  assert.equal(await audio.unlock(), true);
  context.currentTime = 10;
  assert.equal(audio.playScenario(steps, baselinePreset), true);
  const started = context.created.filter(node => (node as unknown as StubSource).started);
  // Удар (шум+тон), тяжёлый удар (шум+тон), блок (шум) — пять источников.
  assert.equal(started.length, 5);
  const offsets = started.map(node => (node as unknown as StubSource).startArgs[0] - 10).sort((a, b) => a - b);
  assert.ok(Math.abs(offsets[0] - .06) < 1e-9);
  assert.ok(offsets.at(-1)! <= 1.0601);
  assert.equal(audio.currentLabel(), null);
  context.currentTime = 10.06;
  assert.equal(audio.currentLabel(), 'первый');
  context.currentTime = 10.6;
  assert.equal(audio.currentLabel(), 'второй');
  context.currentTime = 11.4;
  assert.equal(audio.currentLabel(), 'третий');
  context.currentTime = 12.4;
  assert.equal(audio.currentLabel(), null);
  audio.stop();
  assert.equal(audio.activeVoices, 0);
  for (const node of started) assert.equal((node as unknown as StubSource).stopped, true);
  assert.equal(audio.currentLabel(), null);
});

test('playEvent requires running state and labels the current event', async () => {
  const context = new StubContext();
  const audio = new SoundLabAudio(() => asContext(context));
  await audio.unlock();
  assert.equal(audio.playEvent(event(), baselinePreset, 'джеб'), true);
  assert.equal(audio.currentLabel(), 'джеб');
  context.state = 'suspended';
  assert.equal(audio.playEvent(event(), baselinePreset, 'x'), false);
});

test('an event cancels the scheduled scenario instead of playing on top of it', async () => {
  const context = new StubContext();
  const audio = new SoundLabAudio(() => asContext(context));
  await audio.unlock();
  assert.equal(audio.playScenario(steps, baselinePreset), true);
  const scenarioSources = context.created.filter(node => (node as unknown as StubSource).started);
  assert.equal(scenarioSources.length, 5);
  assert.equal(audio.playEvent(event(), baselinePreset, 'один'), true);
  for (const node of scenarioSources) assert.equal((node as unknown as StubSource).stopped, true);
  assert.equal(audio.currentLabel(), 'один');
  assert.equal(audio.activeVoices, 2);
});

test('mute and volume drive the single master gain', async () => {
  const context = new StubContext();
  const audio = new SoundLabAudio(() => asContext(context));
  await audio.unlock();
  const master = context.created[0];
  assert.equal(master.gain.value, .8);
  audio.setMuted(true);
  assert.equal(audio.isMuted, true);
  assert.equal(master.gain.targets.at(-1), 0);
  audio.setVolume(.3);
  assert.equal(audio.volumeLevel, .3);
  assert.equal(master.gain.targets.at(-1), 0);
  audio.setMuted(false);
  assert.equal(audio.isMuted, false);
  assert.equal(master.gain.targets.at(-1), .3);
  audio.setVolume(2);
  assert.equal(audio.volumeLevel, 1);
  audio.setVolume(-1);
  assert.equal(audio.volumeLevel, 0);
});

test('active voices stay bounded under rapid clicks', async () => {
  const context = new StubContext();
  const audio = new SoundLabAudio(() => asContext(context));
  await audio.unlock();
  for (let i = 0; i < 60; i++) assert.equal(audio.playEvent(event(), baselinePreset, `клик ${i}`), true);
  assert.ok(audio.activeVoices <= audio.maxVoices);
  assert.ok(audio.activeVoices >= 1);
});

test('dispose stops voices and closes the context', async () => {
  const context = new StubContext();
  const audio = new SoundLabAudio(() => asContext(context));
  await audio.unlock();
  audio.playScenario(steps, baselinePreset);
  audio.dispose();
  assert.equal(audio.activeVoices, 0);
  assert.equal(audio.state, 'idle');
  assert.equal(context.closed, true);
});

test('renderVoice builds the graph from parameters', () => {
  const context = new StubContext();
  const sources = renderVoice(asContext(context), context.destination as unknown as AudioNode, {
    noise: { type: 'bandpass', frequency: 900, q: 2.5, duration: .055, gain: .075 },
    tones: [{ type: 'sine', from: 130, to: 42, ramp: .18, duration: .2, gain: .137, delay: .05 }],
  }, 3);
  assert.equal(sources.length, 2);
  const osc = sources[1] as unknown as StubSource;
  assert.deepEqual(osc.startArgs, [3.05]);
  assert.ok(context.created.length >= 5);
});

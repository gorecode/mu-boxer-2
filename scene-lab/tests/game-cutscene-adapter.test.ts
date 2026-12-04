import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { configure } from 'mobx';
import { compileScene, type CompiledScene } from '../src/scene.ts';
import { PLAYER_ART_LOAD_TIMEOUT_MS, type PlayerServices } from '../src/player/store.ts';
import { CutsceneAdapter, type CutsceneEvents } from '../src/game/cutscene-adapter.ts';
import { createFlowState, currentStage, currentToken, reduceFlow, type FlowAction, type FlowState } from '../src/game/flow.ts';

configure({ enforceActions: 'always' });
const camera = { scale: 1, x: 50, y: 50 };

/** `line` → optional versus card → `last`; the card never ends the scene. */
function scene(id: string, versus = false): CompiledScene {
  return compileScene({
    id, title: id, subtitle: '', image: `${id}.webp`, imageAlt: id, opponent: id,
    cues: [
      { id: 'line', label: '', duration: 2000, speaker: id, text: 'Да.', voice: 'boxer', camera },
      ...(versus ? [{ id: 'versus', label: '', duration: 1000, speaker: '', text: '', camera, fight: true }] : []),
      { id: 'last', label: '', duration: 1000, speaker: '', text: '', camera },
    ],
  });
}

interface Load { resolve(): void; reject(error: Error): void; signal: AbortSignal }

function services() {
  let now = 0;
  let pendingAudio: Promise<void> | undefined;
  const loads: Load[] = [];
  const calls: string[] = [];
  const audioErrors: (() => void)[] = [];
  const value: PlayerServices = {
    now: () => now,
    writeLink: () => { throw new Error('Game mode must not touch the address bar'); },
    writeView: () => { throw new Error('Game mode must not touch the address bar'); },
    loadImages: (_sources, signal) => new Promise<void>((resolve, reject) => { loads.push({ resolve, reject, signal }); }),
    createAudio: (onError) => {
      audioErrors.push(onError);
      calls.push('create');
      let active = false;
      return {
        setActive: async (value) => { active = value; calls.push(`active:${value}`); if (value) await pendingAudio; },
        setMuted: async (muted) => { calls.push(`muted:${muted}`); },
        setVolume: (volume) => { calls.push(`volume:${volume}`); },
        speak: (_plan, offset, rate) => { if (active) calls.push(`speak:${offset}:${rate}`); },
        play: (sound) => { if (active) calls.push(sound); },
        dispose: () => { calls.push('dispose'); },
      };
    },
  };
  return {
    value, loads, calls, audioErrors,
    setNow: (time: number) => { now = time; },
    delayAudio: (promise: Promise<void>) => { pendingAudio = promise; },
  };
}

function recorder() {
  const events: string[] = [];
  const cutscene: CutsceneEvents = {
    ready: () => { events.push('ready'); },
    error: () => { events.push('error'); },
    end: () => { events.push('end'); },
    skip: () => { events.push('skip'); },
  };
  return { events, cutscene };
}

function launch(art: CompiledScene, options: { autoplay?: () => boolean; sound?: boolean } = {}) {
  const h = services();
  const r = recorder();
  const adapter = new CutsceneAdapter({ scene: art, events: r.cutscene, services: h.value, autoplay: options.autoplay });
  if (options.sound !== undefined) adapter.setSound(options.sound);
  adapter.start();
  return { ...h, ...r, adapter, store: adapter.store };
}

/** Lets every pending promise callback (load results, audio activation) run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test('a story scene starts by itself once loaded and reports its natural end once, after the last cue rather than the versus card', async () => {
  const h = launch(scene('worker', true), { autoplay: () => true });
  assert.deepEqual(h.events, []);
  h.loads[0].resolve();
  await flush();
  assert.deepEqual(h.events, ['ready']);
  assert.equal(h.store.timeline.playing, true);
  assert.equal(h.calls.filter((call) => call === 'active:true').length, 1);
  h.adapter.tick(1000);
  h.adapter.tick(2500);
  assert.equal(h.store.cue.id, 'versus');
  assert.equal(h.store.started, true);
  assert.deepEqual(h.events, ['ready']);
  h.adapter.tick(4000);
  assert.equal(h.store.timeline.time, h.store.scene.duration);
  assert.equal(h.store.timeline.playing, false);
  assert.deepEqual(h.events, ['ready', 'end']);
  assert.equal(h.adapter.finished, true);
  h.adapter.tick(5000);
  h.adapter.tick(9000);
  h.adapter.resume();
  h.adapter.skip();
  assert.equal(h.store.timeline.time, h.store.scene.duration);
  assert.deepEqual(h.events, ['ready', 'end']);
  assert.equal(h.calls.at(-1), 'active:false');
  h.adapter.dispose();
});

test('skip during loading aborts the load, disposes audio and ignores the late load result', async () => {
  const h = launch(scene('intro'));
  h.adapter.skip();
  assert.deepEqual(h.events, ['skip']);
  assert.equal(h.loads[0].signal.aborted, true);
  assert.ok(h.calls.includes('dispose'));
  h.loads[0].resolve();
  await flush();
  h.adapter.tick(1000);
  h.adapter.skip();
  h.adapter.resume();
  assert.deepEqual(h.events, ['skip']);
  assert.equal(h.store.loadState, 'loading');
  assert.equal(h.store.timeline.playing, false);
  assert.equal(h.calls.filter((call) => call === 'dispose').length, 1);
});

test('skip during playback stops picture and sound, and a late end is not reported', async () => {
  const h = launch(scene('intro'), { autoplay: () => true });
  h.loads[0].resolve();
  await flush();
  h.adapter.tick(1000);
  assert.equal(h.store.timeline.time, 1000);
  h.adapter.skip();
  assert.deepEqual(h.events, ['ready', 'skip']);
  assert.equal(h.store.timeline.playing, false);
  assert.equal(h.calls.at(-1), 'dispose');
  assert.ok(h.calls.includes('active:false'));
  h.adapter.tick(10_000);
  assert.equal(h.store.timeline.time, 1000);
  assert.deepEqual(h.events, ['ready', 'skip']);
});

test('pause freezes the frame and cancels speech; resume continues from the same frame without a time jump', async () => {
  const h = launch(scene('prologue'), { autoplay: () => true });
  h.loads[0].resolve();
  await flush();
  h.adapter.tick(1000);
  h.adapter.tick(1100);
  assert.equal(h.store.timeline.time, 1100);
  assert.equal(h.calls.filter((call) => call.startsWith('speak:')).length, 1);
  h.adapter.pause();
  assert.equal(h.store.timeline.playing, false);
  assert.equal(h.calls.at(-1), 'active:false');
  h.adapter.tick(5000);
  assert.equal(h.store.timeline.time, 1100);
  h.setNow(5000);
  h.adapter.resume();
  await flush();
  assert.equal(h.calls.at(-1), 'speak:1100:1');
  h.adapter.tick(5016);
  assert.equal(h.store.timeline.time, 1116);
  assert.equal(h.calls.filter((call) => call.startsWith('speak:')).length, 2);
});

test('autoplay declined while the window is unfocused still counts as requested, so the first resume starts the scene', async () => {
  const h = launch(scene('prologue'), { autoplay: () => false });
  h.loads[0].resolve();
  await flush();
  assert.equal(h.store.timeline.playing, false);
  h.adapter.resume();
  assert.equal(h.store.timeline.playing, true);
});

test('an art failure is reported without finishing the scene, and a fresh launch is the retry', async () => {
  const h = services();
  const first = recorder();
  const failed = new CutsceneAdapter({ scene: scene('epilogue'), events: first.cutscene, services: h.value, autoplay: () => true });
  failed.start();
  h.loads[0].reject(new Error('missing.webp'));
  await flush();
  assert.deepEqual(first.events, ['error']);
  assert.equal(failed.finished, false);
  failed.tick(1000);
  failed.resume();
  assert.equal(failed.store.timeline.playing, false);
  assert.deepEqual(first.events, ['error']);
  const second = recorder();
  const retry = new CutsceneAdapter({ scene: scene('epilogue'), events: second.cutscene, services: h.value, autoplay: () => true });
  retry.start();
  h.loads[1].resolve();
  await flush();
  assert.deepEqual(second.events, ['ready']);
  assert.equal(retry.store.timeline.playing, true);
});

test('an art load that never settles times out into the error event; a fresh launch retries with a new budget', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const h = launch(scene('prologue'), { autoplay: () => true });
    mock.timers.tick(PLAYER_ART_LOAD_TIMEOUT_MS - 1);
    assert.deepEqual(h.events, []);
    mock.timers.tick(1);
    assert.deepEqual(h.events, ['error']);
    assert.equal(h.store.loadState, 'error');
    assert.equal(h.loads[0].signal.aborted, true);
    assert.equal(h.store.timeline.playing, false);
    // The failed attempt cannot start playback or the next cue after its deadline.
    h.loads[0].resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(h.events, ['error']);
    assert.equal(h.store.timeline.playing, false);
    assert.equal(h.adapter.nextCue(), 'blocked');
    h.adapter.resume();
    assert.equal(h.store.timeline.playing, false);
    assert.deepEqual(h.events, ['error']);
    h.adapter.dispose();

    // The retry is a new launch with its own deadline and a successful load.
    const retry = launch(scene('prologue'), { autoplay: () => true });
    mock.timers.tick(PLAYER_ART_LOAD_TIMEOUT_MS - 1);
    assert.deepEqual(retry.events, []);
    retry.loads[0].resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(retry.events, ['ready']);
    assert.equal(retry.store.timeline.playing, true);
    // The successful load drops its deadline; the old attempt also cannot touch this launch.
    mock.timers.tick(PLAYER_ART_LOAD_TIMEOUT_MS * 2);
    h.loads[0].resolve();
    await Promise.resolve();
    assert.deepEqual(retry.events, ['ready']);
    assert.equal(retry.store.loadState, 'ready');
    assert.deepEqual(h.events, ['error']);
    retry.adapter.dispose();
  } finally {
    mock.timers.reset();
  }
});

test('the sound setting is applied before connecting and toggles live without restarting the scene', async () => {
  const h = launch(scene('prologue'), { autoplay: () => true, sound: false });
  assert.equal(h.store.muted, true);
  assert.ok(h.calls.includes('muted:true'));
  h.loads[0].resolve();
  await flush();
  h.adapter.tick(1000);
  h.adapter.setSound(false);
  assert.equal(h.calls.filter((call) => call === 'muted:true').length, 1);
  h.adapter.setSound(true);
  assert.equal(h.calls.at(-1), 'muted:false');
  h.adapter.setSound(true);
  assert.equal(h.calls.filter((call) => call === 'muted:false').length, 1);
  h.adapter.setSound(false);
  assert.equal(h.calls.at(-1), 'muted:true');
  assert.equal(h.loads.length, 1);
  assert.equal(h.store.timeline.time, 1000);
  assert.equal(h.store.timeline.playing, true);
});

test('audio that never activates cannot stall the picture; speech catches up from the current frame once it runs', async () => {
  const h = launch(scene('intro'), { autoplay: () => true });
  let release!: () => void;
  h.delayAudio(new Promise<void>((resolve) => { release = resolve; }));
  h.loads[0].resolve();
  await flush();
  assert.equal(h.store.timeline.playing, true);
  h.adapter.tick(1000);
  assert.equal(h.store.timeline.time, 1000);
  assert.equal(h.calls.some((call) => call.startsWith('speak:')), false);
  release();
  await flush();
  assert.equal(h.calls.at(-1), 'speak:1000:1');

  const paused = launch(scene('intro'), { autoplay: () => true });
  let releasePaused!: () => void;
  paused.delayAudio(new Promise<void>((resolve) => { releasePaused = resolve; }));
  paused.loads[0].resolve();
  await flush();
  paused.adapter.tick(500);
  paused.adapter.pause();
  releasePaused();
  await flush();
  assert.equal(paused.calls.some((call) => call.startsWith('speak:')), false);
  assert.equal(paused.calls.at(-1), 'active:false');
});

test('an unavailable audio context is visible on the store and does not block the end', async () => {
  const h = launch(scene('prologue'), { autoplay: () => true });
  h.loads[0].resolve();
  await flush();
  h.audioErrors[0]();
  assert.equal(h.store.error, 'audio');
  assert.equal(h.store.timeline.playing, true);
  h.adapter.tick(3000);
  assert.deepEqual(h.events, ['ready', 'end']);
});

test('dispose is idempotent and silences everything; a remount re-arms the same adapter once', async () => {
  const h = launch(scene('prologue'), { autoplay: () => true });
  h.loads[0].resolve();
  await flush();
  h.adapter.tick(1000);
  h.adapter.dispose();
  h.adapter.dispose();
  assert.equal(h.calls.filter((call) => call === 'dispose').length, 1);
  assert.equal(h.store.timeline.playing, false);
  h.adapter.tick(9000);
  h.adapter.skip();
  h.adapter.resume();
  h.adapter.setSound(false);
  assert.deepEqual(h.events, ['ready']);
  assert.equal(h.calls.some((call) => call === 'muted:true'), false);
  h.adapter.start();
  h.loads[1].resolve();
  await flush();
  assert.deepEqual(h.events, ['ready', 'ready']);
  assert.equal(h.store.timeline.playing, true);
  h.adapter.tick(4000);
  assert.deepEqual(h.events, ['ready', 'ready', 'end']);
});

test('a StrictMode mount-unmount-remount keeps one active launch', async () => {
  const h = services();
  const r = recorder();
  const adapter = new CutsceneAdapter({ scene: scene('intro'), events: r.cutscene, services: h.value, autoplay: () => true });
  adapter.start();
  adapter.dispose();
  adapter.start();
  assert.equal(h.loads[0].signal.aborted, true);
  assert.equal(h.calls.filter((call) => call === 'create').length, 2);
  h.loads[1].resolve();
  await flush();
  h.loads[0].resolve();
  await flush();
  assert.deepEqual(r.events, ['ready']);
  assert.equal(adapter.store.timeline.playing, true);
  adapter.dispose();
});

/** A mini shell: adapter events are tagged with the launch token and reduced into `box.state`. */
function flow(initial: FlowState) {
  const box = { state: initial };
  const dispatch = (...actions: FlowAction[]) => {
    for (const action of actions) box.state = reduceFlow(box.state, action);
  };
  const launch = (token: number, intro: boolean) => {
    const h = services();
    const r = recorder();
    const cutscene: CutsceneEvents = {
      ready: () => { r.events.push('ready'); dispatch({ type: intro ? 'intro-ready' : 'stage-ready', token }); },
      error: () => { r.events.push('error'); dispatch({ type: intro ? 'intro-error' : 'stage-error', token }); },
      end: () => { r.events.push('end'); dispatch({ type: intro ? 'intro-end' : 'scene-end', token }); },
      skip: () => { r.events.push('skip'); dispatch({ type: 'intro-skip', token }); },
    };
    const adapter = new CutsceneAdapter({ scene: scene(intro ? 'intro' : 'prologue'), events: cutscene, services: h.value, autoplay: () => true });
    return { adapter, events: r.events, loads: h.loads };
  };
  return { box, dispatch, launch };
}

type Shell = ReturnType<typeof flow>;
const kind = (f: Shell) => f.box.state.screen.kind;
const stage = (f: Shell) => currentStage(f.box.state);
const token = (f: Shell) => {
  const value = currentToken(f.box.state);
  assert.equal(typeof value, 'number', 'a launch is on screen');
  return value!;
};
const load = (f: Shell) => {
  const screen = f.box.state.screen;
  assert.ok(screen.kind === 'intro' || screen.kind === 'cutscene' || screen.kind === 'fight', 'a launch is on screen');
  return screen.load;
};
const paused = (f: Shell) => {
  const screen = f.box.state.screen;
  assert.ok(screen.kind === 'cutscene' || screen.kind === 'fight', 'a stage is on screen');
  return screen.paused;
};

test('flow integration: tagged intro events drive the reducer; stale, closed and retried launches cannot move the story', async () => {
  const f = flow(createFlowState());
  f.dispatch({ type: 'backstory' });
  const first = f.launch(1, true);
  first.adapter.start();
  first.loads[0].resolve();
  await flush();
  assert.equal(kind(f), 'intro');
  assert.equal(load(f), 'ready');
  first.adapter.skip();
  first.adapter.dispose();
  assert.deepEqual(f.box.state.screen, { kind: 'menu', focus: 'backstory' });

  f.dispatch({ type: 'backstory' });
  const broken = f.launch(2, true);
  broken.adapter.start();
  broken.loads[0].reject(new Error('missing.webp'));
  await flush();
  assert.equal(kind(f), 'intro');
  assert.equal(load(f), 'error');
  broken.adapter.tick(60_000);
  broken.adapter.resume();
  assert.equal(kind(f), 'intro');
  assert.deepEqual(broken.events, ['error']);

  f.dispatch({ type: 'intro-retry' });
  assert.equal(token(f), 3);
  const retry = f.launch(3, true);
  retry.adapter.start();
  retry.loads[0].resolve();
  await flush();
  assert.equal(load(f), 'ready');
  retry.adapter.tick(3000);
  assert.deepEqual(f.box.state.screen, { kind: 'menu', focus: 'backstory' });
  assert.deepEqual(retry.events, ['ready', 'end']);

  broken.adapter.tick(3000);
  f.dispatch({ type: 'intro-end', token: 3 }, { type: 'intro-skip', token: 3 });
  assert.equal(kind(f), 'menu');

  f.dispatch({ type: 'backstory' });
  const left = f.launch(4, true);
  left.adapter.start();
  left.loads[0].resolve();
  await flush();
  f.dispatch({ type: 'intro-skip', token: 4 });
  left.adapter.tick(3000);
  left.adapter.skip();
  assert.deepEqual(f.box.state.screen, { kind: 'menu', focus: 'backstory' });
  assert.deepEqual(left.events, ['ready', 'end']);
});

test('nextCue keeps playing from the next cue and does not write the stand link', async () => {
  const h = launch(scene('prologue'), { autoplay: () => true, sound: false });
  h.loads[0].resolve();
  await flush();
  h.adapter.tick(500);
  assert.equal(h.store.cue.id, 'line');
  assert.equal(h.adapter.nextCue(), 'advanced');
  assert.equal(h.store.cue.id, 'last');
  assert.equal(h.store.timeline.time, 2000);
  assert.equal(h.store.timeline.playing, true);
  assert.equal(h.store.muted, true);
  await flush();
  assert.ok(h.calls.includes('speak:0:1'));
  h.adapter.tick(100);
  assert.equal(h.store.timeline.time, 2100);
  assert.equal(h.store.cue.id, 'last');
  assert.deepEqual(h.events, ['ready']);
});

test('nextCue does not seek while art is loading or failed, and the last cue finishes once', async () => {
  const loading = launch(scene('worker', true));
  assert.equal(loading.adapter.nextCue(), 'blocked');
  assert.equal(loading.store.timeline.time, 0);
  assert.deepEqual(loading.events, []);
  loading.loads[0].reject(new Error('missing.webp'));
  await flush();
  assert.equal(loading.adapter.nextCue(), 'blocked');
  assert.deepEqual(loading.events, ['error']);
  assert.equal(loading.store.timeline.time, 0);

  const h = launch(scene('intro'), { autoplay: () => true });
  h.loads[0].resolve();
  await flush();
  assert.equal(h.adapter.nextCue(), 'advanced');
  assert.equal(h.store.cue.id, 'last');
  assert.equal(h.adapter.nextCue(), 'finished');
  assert.deepEqual(h.events, ['ready', 'end']);
  assert.equal(h.adapter.finished, true);
  assert.equal(h.calls.at(-1), 'dispose');
  h.adapter.tick(10_000);
  h.adapter.nextCue();
  h.adapter.finish();
  h.adapter.skip();
  assert.deepEqual(h.events, ['ready', 'end']);
});

test('flow integration: a story scene pauses and resumes through the flow, and a blur racing the last frame is resolved on resume', async () => {
  const f = flow(createFlowState());
  f.dispatch({ type: 'new-game' }, { type: 'intro-skip', token: 1 });
  assert.equal(kind(f), 'cutscene');
  const launch = token(f);
  const h = f.launch(launch, false);
  h.adapter.start();
  h.loads[0].resolve();
  await flush();
  assert.equal(load(f), 'ready');
  assert.equal(h.adapter.store.timeline.playing, true);
  f.dispatch({ type: 'stage-pause', token: launch });
  h.adapter.pause();
  h.adapter.tick(10_000);
  assert.equal(h.adapter.store.timeline.time, 0);
  f.dispatch({ type: 'stage-resume', token: launch });
  h.adapter.resume();
  h.adapter.tick(16);
  assert.equal(h.adapter.store.timeline.time, 16);
  f.dispatch({ type: 'stage-pause', token: launch });
  h.adapter.tick(3016);
  assert.deepEqual(h.events, ['ready', 'end']);
  assert.equal(kind(f), 'cutscene');
  assert.equal(paused(f), true);
  f.dispatch({ type: 'stage-resume', token: launch }, { type: 'scene-end', token: launch });
  assert.equal(kind(f), 'cutscene');
  assert.equal(stage(f), 'worker');
  f.dispatch({ type: 'scene-end', token: launch }, { type: 'stage-pause', token: launch });
  assert.equal(stage(f), 'worker');
});

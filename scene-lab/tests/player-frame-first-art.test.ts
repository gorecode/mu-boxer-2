import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { configure } from 'mobx';
import { compileScene, sceneImages, visualImages, type CompiledScene } from '../src/scene.ts';
import { PLAYER_ART_LOAD_TIMEOUT_MS, PlayerStore, type PlayerServices } from '../src/player/store.ts';
import { CutsceneAdapter, type CutsceneEvents } from '../src/game/cutscene-adapter.ts';

configure({ enforceActions: 'always' });
const camera = { scale: 1, x: 50, y: 50 };

/** Two cues: the opening one paints the scene image, the second its own illustration. */
const scene: CompiledScene = compileScene({
  id: 'frames',
  title: 'frames',
  subtitle: '',
  image: 'one.webp',
  imageAlt: 'one',
  opponent: 'frames',
  cues: [
    { id: 'opening', label: '', duration: 1000, speaker: 'frames', text: 'Да.', voice: 'boxer', camera },
    { id: 'second', label: '', duration: 1000, speaker: '', text: '', camera, image: 'three.webp', imageAlt: 'three' },
  ],
});

interface Attempt {
  sources: string[];
  signal: AbortSignal;
  /** Decodes one source of this attempt and reports it the way the browser loader does. */
  load(source: string): void;
  /** Fails the whole attempt, exactly as one rejected image does. */
  fail(source: string): void;
}

function setup(progressive: boolean) {
  let now = 0;
  const attempts: Attempt[] = [];
  const services = loader(attempts, () => now);
  const store = new PlayerStore([scene], false, '', services, progressive);
  return {
    store,
    services,
    attempts,
    attempt: () => attempts.at(-1)!,
    setNow: (value: number) => { now = value; },
  };
}

/** One attempt per call, decoded source by source exactly like the browser loader. */
function loader(attempts: Attempt[], now: () => number): PlayerServices {
  return {
    now,
    writeLink: () => {},
    writeView: () => {},
    loadImages: (sources, signal, onLoaded) => new Promise<void>((resolve, reject) => {
      const decoded = new Set<string>();
      attempts.push({
        sources,
        signal,
        load: (source) => {
          decoded.add(source);
          onLoaded?.(source);
          if (sources.every((candidate) => decoded.has(candidate))) resolve();
        },
        fail: (source) => reject(new Error(source)),
      });
    }),
    createAudio: () => ({
      setActive: async () => {},
      setMuted: async () => {},
      setVolume: () => {},
      speak: () => {},
      play: () => {},
      dispose: () => {},
    }),
  };
}

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

test('the frame set is the opening illustration plus every pinned art layer', () => {
  assert.deepEqual(sceneImages(scene), ['one.webp', 'three.webp']);
  assert.deepEqual(visualImages(scene, 0), ['one.webp']);
  assert.deepEqual(visualImages(scene, 1500), ['three.webp']);
});

test('a frame-first screen is ready on its opening frame while the rest keeps loading', () => {
  const h = setup(true);
  h.store.connect();
  assert.deepEqual(h.attempt().sources, ['one.webp', 'three.webp']);
  assert.equal(h.store.loadState, 'loading');
  h.attempt().load('one.webp');
  assert.equal(h.store.loadState, 'ready');
  assert.equal(h.store.artReadyAt(0), true);
  assert.equal(h.store.artReadyAt(1500), false);
  h.store.disconnect();
});

test('the stand still waits for the whole scene', () => {
  const h = setup(false);
  h.store.connect();
  h.attempt().load('one.webp');
  assert.equal(h.store.loadState, 'loading');
  assert.equal(h.store.artReadyAt(1500), true);
  h.attempt().load('three.webp');
  return flush().then(() => {
    assert.equal(h.store.loadState, 'ready');
    h.store.disconnect();
  });
});

test('the picture holds on its painted frame and resumes without a jump', () => {
  const h = setup(true);
  h.store.connect();
  h.attempt().load('one.webp');
  h.setNow(0);
  h.store.start();
  h.store.tick(500);
  assert.equal(h.store.timeline.time, 500);
  // The next cue needs an illustration that is still downloading.
  h.store.tick(1200);
  assert.equal(h.store.timeline.time, 500);
  assert.equal(h.store.timeline.playing, true);
  h.attempt().load('three.webp');
  h.store.tick(1300);
  assert.equal(h.store.timeline.time, 600);
  h.store.disconnect();
});

test('a seek onto art that is still downloading leaves the picture where it is', () => {
  const h = setup(true);
  h.store.connect();
  h.attempt().load('one.webp');
  h.store.seek(1500);
  assert.equal(h.store.timeline.time, 0);
  h.attempt().load('three.webp');
  h.store.seek(1500);
  assert.equal(h.store.timeline.time, 1500);
  h.store.disconnect();
});

test('a failed illustration still enters recovery at once', async () => {
  const h = setup(true);
  h.store.connect();
  h.attempt().load('one.webp');
  assert.equal(h.store.loadState, 'ready');
  h.attempt().fail('three.webp');
  await flush();
  assert.equal(h.store.loadState, 'error');
  assert.equal(h.store.error, 'image');
  h.store.disconnect();
});

test('art the picture has not reached yet is lost at the deadline and asks for recovery when it is needed', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const h = setup(true);
    h.store.connect();
    h.attempt().load('one.webp');
    h.setNow(0);
    h.store.start();
    mock.timers.tick(PLAYER_ART_LOAD_TIMEOUT_MS);
    // The frame on screen stays: only the art behind it is gone.
    assert.equal(h.store.loadState, 'ready');
    assert.equal(h.store.error, undefined);
    h.store.tick(PLAYER_ART_LOAD_TIMEOUT_MS + 1500);
    assert.equal(h.store.loadState, 'error');
    assert.equal(h.store.error, 'image');
    assert.equal(h.store.timeline.playing, false);
    h.store.disconnect();
  } finally {
    mock.timers.reset();
  }
});

test('an abandoned attempt cannot ready or fail a later one', async () => {
  const h = setup(true);
  h.store.connect();
  const abandoned = h.attempt();
  h.store.disconnect();
  assert.equal(abandoned.signal.aborted, true);
  h.store.connect();
  abandoned.load('one.webp');
  abandoned.fail('three.webp');
  await flush();
  assert.equal(h.store.loadState, 'loading');
  assert.equal(h.store.error, undefined);
  h.attempt().load('one.webp');
  assert.equal(h.store.loadState, 'ready');
  h.store.disconnect();
});

test('the game shell starts on the opening frame and blocks a cue whose art is not in', async () => {
  const attempts: Attempt[] = [];
  const events: string[] = [];
  const cutscene: CutsceneEvents = {
    ready: () => events.push('ready'),
    error: () => events.push('error'),
    end: () => events.push('end'),
    skip: () => events.push('skip'),
  };
  const adapter = new CutsceneAdapter({
    scene,
    events: cutscene,
    services: loader(attempts, () => 0),
    autoplay: () => true,
  });
  adapter.start();
  assert.deepEqual(events, []);
  attempts.at(-1)!.load('one.webp');
  await flush();
  assert.deepEqual(events, ['ready']);
  assert.equal(adapter.nextCue(), 'blocked');
  assert.equal(adapter.store.timeline.time, 0);
  attempts.at(-1)!.load('three.webp');
  assert.equal(adapter.nextCue(), 'advanced');
  assert.equal(adapter.store.timeline.time, 1000);
  adapter.dispose();
});

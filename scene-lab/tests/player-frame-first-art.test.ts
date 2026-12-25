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

function setup(progressive: boolean) {
  let now = 0;
  const attempts: Attempt[] = [];
  const store = new PlayerStore([scene], false, '', loader(attempts, () => now), progressive);
  return {
    store,
    attempts,
    setNow: (value: number) => { now = value; },
  };
}

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

/** Opens a frame-first attempt and decodes its opening frame, which starts the rest of the scene. */
async function openFrameFirst(h: ReturnType<typeof setup>) {
  h.store.connect();
  h.attempts[0].load('one.webp');
  await flush();
  return h.attempts[1];
}

test('the frame set is the opening illustration plus every pinned art layer', () => {
  assert.deepEqual(sceneImages(scene), ['one.webp', 'three.webp']);
  assert.deepEqual(visualImages(scene, 0), ['one.webp']);
  assert.deepEqual(visualImages(scene, 1500), ['three.webp']);
});

test('a frame-first screen is ready on its opening frame while the rest keeps loading', async () => {
  const h = setup(true);
  h.store.connect();
  assert.deepEqual(h.attempts[0].sources, ['one.webp']);
  assert.equal(h.store.loadState, 'loading');
  h.attempts[0].load('one.webp');
  assert.equal(h.store.loadState, 'ready');
  assert.equal(h.store.artReadyAt(0), true);
  assert.equal(h.store.artReadyAt(1500), false);
  await flush();
  assert.deepEqual(h.attempts[1].sources, ['three.webp']);
  h.store.disconnect();
});

test('the stand still asks for the whole scene in one attempt', async () => {
  const h = setup(false);
  h.store.connect();
  assert.deepEqual(h.attempts[0].sources, ['one.webp', 'three.webp']);
  h.attempts[0].load('one.webp');
  assert.equal(h.store.loadState, 'loading');
  assert.equal(h.store.artReadyAt(1500), true);
  h.attempts[0].load('three.webp');
  await flush();
  assert.equal(h.store.loadState, 'ready');
  h.store.disconnect();
});

test('the clock keeps running while the picture stays on the last frame it can paint', async () => {
  const h = setup(true);
  const rest = await openFrameFirst(h);
  h.setNow(0);
  h.store.start();
  h.store.tick(500);
  assert.equal(h.store.timeline.time, 500);
  assert.equal(h.store.visual.image, 'one.webp');
  // The next cue needs an illustration that is still downloading.
  h.store.tick(1200);
  assert.equal(h.store.timeline.time, 1200);
  assert.equal(h.store.cue.id, 'second');
  assert.equal(h.store.visual.image, 'one.webp');
  assert.equal(h.store.timeline.playing, true);
  rest.load('three.webp');
  assert.equal(h.store.visual.image, 'three.webp');
  h.store.disconnect();
});

test('a seek onto art that is still downloading moves the clock and keeps the painted frame', async () => {
  const h = setup(true);
  const rest = await openFrameFirst(h);
  h.store.seek(1500);
  assert.equal(h.store.timeline.time, 1500);
  assert.equal(h.store.visual.image, 'one.webp');
  rest.load('three.webp');
  assert.equal(h.store.visual.image, 'three.webp');
  h.store.disconnect();
});

test('a failed illustration still enters recovery at once', async () => {
  const h = setup(true);
  const rest = await openFrameFirst(h);
  assert.equal(h.store.loadState, 'ready');
  rest.fail('three.webp');
  await flush();
  assert.equal(h.store.loadState, 'error');
  assert.equal(h.store.error, 'image');
  h.store.disconnect();
});

test('a required opening frame that never arrives still reaches recovery at the accepted limit', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const h = setup(true);
    h.store.connect();
    assert.equal(h.store.loadState, 'loading');
    mock.timers.tick(PLAYER_ART_LOAD_TIMEOUT_MS);
    assert.equal(h.store.loadState, 'error');
    assert.equal(h.store.error, 'image');
    h.store.disconnect();
  } finally {
    mock.timers.reset();
  }
});

test('a slow first batch cannot fail a screen that already shows its frame', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const h = setup(true);
    h.store.connect();
    h.attempts[0].load('one.webp');
    await flush();
    h.setNow(0);
    h.store.start();
    // The rest of the scene is still downloading far behind the accepted limit.
    mock.timers.tick(PLAYER_ART_LOAD_TIMEOUT_MS * 5);
    assert.equal(h.store.loadState, 'ready');
    assert.equal(h.store.error, undefined);
    h.store.tick(PLAYER_ART_LOAD_TIMEOUT_MS * 5);
    assert.equal(h.store.timeline.time, 2000);
    assert.equal(h.store.visual.image, 'one.webp');
    h.store.disconnect();
  } finally {
    mock.timers.reset();
  }
});

test('an abandoned attempt cannot ready or fail a later one', async () => {
  const h = setup(true);
  h.store.connect();
  const abandoned = h.attempts[0];
  h.store.disconnect();
  assert.equal(abandoned.signal.aborted, true);
  h.store.connect();
  abandoned.load('one.webp');
  abandoned.fail('three.webp');
  await flush();
  assert.equal(h.store.loadState, 'loading');
  assert.equal(h.store.error, undefined);
  h.attempts[1].load('one.webp');
  assert.equal(h.store.loadState, 'ready');
  h.store.disconnect();
});

test('the game shell starts on the opening frame and pages a cue whose art is still downloading', async () => {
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
  attempts[0].load('one.webp');
  assert.deepEqual(events, ['ready']);
  await flush();
  assert.equal(adapter.nextCue(), 'advanced');
  assert.equal(adapter.store.timeline.time, 1000);
  // The clock moved; the picture stays on the frame it can paint.
  assert.equal(adapter.store.visual.image, 'one.webp');
  attempts[1].load('three.webp');
  assert.equal(adapter.store.visual.image, 'three.webp');
  adapter.dispose();
});

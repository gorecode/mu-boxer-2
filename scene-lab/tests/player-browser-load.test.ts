import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { configure } from 'mobx';
import { compileScene, sceneImages } from '../src/scene.ts';
import { browserServices } from '../src/player/browser.ts';
import {
  PLAYER_ART_LOAD_TIMEOUT_MS,
  PlayerStore,
  type PlayerServices,
} from '../src/player/store.ts';

configure({ enforceActions: 'always' });

/** The browser loader creates `Image` objects only; this stand-in records their handlers and requests. */
class FakeImage {
  static created: FakeImage[] = [];
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  source = '';
  constructor() {
    FakeImage.created.push(this);
  }
  get src(): string {
    return this.source;
  }
  set src(value: string) {
    this.source = value;
  }
  removeAttribute(name: string): void {
    if (name === 'src') this.source = '';
  }
  succeed(): void {
    const handler = this.onload;
    assert.ok(handler, 'a loaded image still has its onload handler');
    handler();
  }
  fail(): void {
    const handler = this.onerror;
    assert.ok(handler, 'a failed image still has its onerror handler');
    handler();
  }
}

function stubImages(): () => void {
  const original = globalThis.Image;
  FakeImage.created = [];
  Object.defineProperty(globalThis, 'Image', { value: FakeImage, configurable: true, writable: true });
  return () => {
    FakeImage.created = [];
    if (original === undefined) Reflect.deleteProperty(globalThis, 'Image');
    else Object.defineProperty(globalThis, 'Image', { value: original, configurable: true, writable: true });
  };
}

const scene = compileScene({
  id: 'load',
  title: 'load',
  subtitle: '',
  image: 'one.webp',
  imageAlt: 'one',
  opponent: 'load',
  cues: [
    { id: 'a', label: '', duration: 1000, speaker: '', text: '', camera: { scale: 1, x: 50, y: 50 }, image: 'two.webp' },
    { id: 'b', label: '', duration: 1000, speaker: '', text: '', camera: { scale: 1, x: 50, y: 50 }, image: 'three.webp' },
  ],
});

const services = (): PlayerServices => ({
  ...browserServices,
  createAudio: () => ({
    setActive: async () => {},
    setMuted: async () => {},
    setVolume: () => {},
    speak: () => {},
    play: () => {},
    dispose: () => {},
  }),
});

const drain = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const detached = (image: FakeImage): boolean =>
  image.onload === null && image.onerror === null;

test('the scene preloads every layer through one loader', () => {
  assert.deepEqual(sceneImages(scene), ['one.webp', 'two.webp', 'three.webp']);
});

test('a successful load detaches every handler, so a later abort is inert', async () => {
  const restore = stubImages();
  try {
    const controller = new AbortController();
    const loading = browserServices.loadImages(['a.webp', 'b.webp'], controller.signal);
    assert.equal(FakeImage.created.length, 2);
    FakeImage.created[0].succeed();
    FakeImage.created[1].succeed();
    await loading;
    controller.abort();
    assert.equal(FakeImage.created.every(detached), true);
    assert.deepEqual(FakeImage.created.map((image) => image.src), ['a.webp', 'b.webp']);
  } finally {
    restore();
  }
});

test('one image error enters recovery and releases the other images of the attempt', async () => {
  const restore = stubImages();
  try {
    const store = new PlayerStore([scene], false, '', services());
    store.connect();
    assert.equal(FakeImage.created.length, 3);
    FakeImage.created[0].fail();
    await drain();
    assert.equal(store.loadState, 'error');
    assert.equal(store.error, 'image');
    assert.equal(FakeImage.created.every(detached), true);
    assert.deepEqual(FakeImage.created.slice(1).map((image) => image.src), ['', '']);
    store.disconnect();
  } finally {
    restore();
  }
});

test('images that never settle are released by the deadline', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const restore = stubImages();
  try {
    const store = new PlayerStore([scene], false, '', services());
    store.connect();
    assert.equal(store.loadState, 'loading');
    mock.timers.tick(PLAYER_ART_LOAD_TIMEOUT_MS);
    await drain();
    assert.equal(store.loadState, 'error');
    assert.equal(FakeImage.created.every(detached), true);
    assert.deepEqual(FakeImage.created.map((image) => image.src), ['', '', '']);
    store.disconnect();
  } finally {
    mock.timers.reset();
    restore();
  }
});

test('an already aborted attempt releases what it created and rejects with AbortError', async () => {
  const restore = stubImages();
  try {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(browserServices.loadImages(['a.webp', 'b.webp'], controller.signal), {
      name: 'AbortError',
    });
    assert.equal(FakeImage.created.every(detached), true);
    assert.deepEqual(FakeImage.created.map((image) => image.src), ['', '']);
  } finally {
    restore();
  }
});

test('aborting an attempt in flight detaches every image and rejects with AbortError', async () => {
  const restore = stubImages();
  try {
    const controller = new AbortController();
    const loading = browserServices.loadImages(['a.webp', 'b.webp'], controller.signal);
    controller.abort();
    await assert.rejects(loading, { name: 'AbortError' });
    assert.equal(FakeImage.created.every(detached), true);
    assert.deepEqual(FakeImage.created.map((image) => image.src), ['', '']);
  } finally {
    restore();
  }
});

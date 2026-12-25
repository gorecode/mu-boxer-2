import { planSpeech, type SpeechPlan, type Voice } from './speech.ts';

export type Sound = 'ring' | 'ringback' | 'receiver' | 'paper' | 'chair' | 'impact' | 'queue-chime' | 'siren';
export interface Camera { scale: number; x: number; y: number }
interface Shot {
  at: number;
  image: string;
  imageAlt: string;
  camera: Camera;
  cameraEnd?: Camera;
}

/**
 * One declarative visual layer of the stage stack. `art` layers live inside
 * the camera frame; the other kinds are the frame's own overlays. Render
 * order comes from the unique integer `z`; higher draws on top.
 */
export type StageLayerKind = 'art' | 'shade' | 'texture' | 'flash' | 'blackout' | 'fight' | 'title';
export interface StageLayer {
  id: string;
  z: number;
  kind: StageLayerKind;
  /** Pinned resource; without it an art layer follows the cue and shot images. */
  image?: string;
  imageAlt?: string;
}

/** Names of the GSAP-style easings a track may use; the pure path mirrors them. */
export type LayerEase = 'none' | 'power1.out' | 'power2.out' | 'power3.out' | 'back.out(1.4)';
export type LayerProp = 'x' | 'y' | 'scale' | 'rotate' | 'opacity';

/**
 * One animated property of one art layer: `from` at `at` becomes `to` after
 * `duration` (milliseconds inside the cue). Overlay layers keep their own
 * cue flags (`flash`, `blackout`, `fight`, `titleCard`) and accept no tracks.
 */
export interface LayerTrack {
  layer: string;
  prop: LayerProp;
  from: number;
  to: number;
  at: number;
  duration: number;
  ease?: LayerEase;
}

export interface Cue {
  id: string;
  label: string;
  duration: number;
  speaker: string;
  text: string;
  voice?: Voice;
  speechDelay?: number;
  speechRate?: number;
  image?: string;
  imageAlt?: string;
  camera: Camera;
  shots?: Shot[];
  sounds?: { at: number; sound: Sound }[];
  fight?: boolean;
  flash?: boolean;
  blackout?: { from: number; to: number };
  titleCard?: { eyebrow: string; title: string };
  setting?: string;
  tracks?: LayerTrack[];
}

/**
 * The standard stage composition shared by every authored scene: the shot
 * art inside the camera, the fixed shade and texture, then the overlays.
 */
export const standardStageLayers: StageLayer[] = [
  { id: 'art', z: 0, kind: 'art' },
  { id: 'shade', z: 1, kind: 'shade' },
  { id: 'texture', z: 2, kind: 'texture' },
  { id: 'flash', z: 3, kind: 'flash' },
  { id: 'blackout', z: 4, kind: 'blackout' },
  { id: 'fight', z: 5, kind: 'fight' },
  { id: 'title', z: 6, kind: 'title' },
];

export interface Scene {
  id: string;
  title: string;
  subtitle: string;
  image: string;
  imageAlt: string;
  opponent: string;
  intro?: { location: string; title: string };
  hardCuts?: boolean;
  layers?: StageLayer[];
  cues: Cue[];
}
export interface TimedCue extends Cue { start: number; end: number; speech: SpeechPlan }
export interface CompiledScene extends Omit<Scene, 'cues' | 'layers'> {
  layers: StageLayer[];
  cues: TimedCue[];
  duration: number;
  events: { time: number; sound: Sound }[];
}

export function compileScene(scene: Scene): CompiledScene {
  if (!scene.id || scene.cues.length === 0) throw new Error('Сцена должна содержать кадры');
  const layers = validateLayers(scene.layers ?? standardStageLayers);
  let time = 0;
  const ids = new Set<string>();
  const cues = scene.cues.map((cue) => {
    if (!cue.id || ids.has(cue.id)) throw new Error('Повторяющийся или пустой ID кадра');
    ids.add(cue.id);
    if (cue.titleCard && (!cue.titleCard.title.trim() || cue.fight)) throw new Error('Неверный титр');
    if (!Number.isFinite(cue.duration) || cue.duration <= 0) throw new Error('Неверная длительность кадра');
    if (cue.blackout && ![cue.blackout.from, cue.blackout.to].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
      throw new Error('Неверное затемнение');
    }
    validateCamera(cue.camera);
    if (cue.shots) {
      if (!cue.shots.length || cue.shots[0].at !== 0) throw new Error('Планы должны начинаться с нуля');
      for (const [index, shot] of cue.shots.entries()) {
        if (!Number.isFinite(shot.at) || shot.at < 0 || shot.at >= cue.duration ||
          (index > 0 && shot.at <= cue.shots[index - 1].at) || !shot.image.trim() || !shot.imageAlt.trim()) {
          throw new Error('Неверный план внутри кадра');
        }
        validateCamera(shot.camera);
        if (shot.cameraEnd) validateCamera(shot.cameraEnd);
      }
    }
    for (const event of cue.sounds ?? []) {
      if (!Number.isFinite(event.at) || event.at < 0 || event.at >= cue.duration) throw new Error('Звук вне кадра');
    }
    validateTracks(cue.tracks ?? [], layers, cue.duration, cue.id);
    const delay = cue.speechDelay ?? 0;
    if (!Number.isFinite(delay) || delay < 0 || delay >= cue.duration) throw new Error('Неверная задержка речи');
    const rate = cue.speechRate ?? 1;
    if (!Number.isFinite(rate) || rate < .5 || rate > 2) throw new Error('Неверный темп речи');
    const speech = planSpeech(cue.text, cue.voice);
    if (rate !== 1) {
      speech.duration /= rate;
      speech.letters = speech.letters.map(letter => ({ ...letter, at: letter.at / rate }));
      speech.syllables = speech.syllables.map(syllable => ({ ...syllable, at: syllable.at / rate, end: syllable.end / rate }));
    }
    if (speech.duration > 0 && delay > 0) {
      speech.duration += delay;
      speech.letters = speech.letters.map((letter) => ({ ...letter, at: letter.at + delay }));
      speech.syllables = speech.syllables.map((syllable) => ({ ...syllable, at: syllable.at + delay, end: syllable.end + delay }));
    }
    if (speech.duration > cue.duration) throw new Error(`Реплика не помещается в кадр: ${cue.id}`);
    const result = { ...cue, start: time, end: time + cue.duration, speech };
    time = result.end;
    return result;
  });
  return { ...scene, layers, cues, duration: time, events: cues.flatMap((cue) =>
    (cue.sounds ?? []).map((event) => ({ time: cue.start + event.at, sound: event.sound })),
  ).sort((a, b) => a.time - b.time) };
}

const OVERLAY_KINDS: ReadonlySet<StageLayerKind> = new Set(['fight', 'title']);

function validateLayers(layers: StageLayer[]): StageLayer[] {
  if (!layers.length) throw new Error('Сцена требует хотя бы один слой');
  const ids = new Set<string>();
  const order = new Set<number>();
  for (const layer of layers) {
    if (!layer.id || ids.has(layer.id)) throw new Error('Повторяющийся или пустой ID слоя');
    ids.add(layer.id);
    if (!Number.isInteger(layer.z) || order.has(layer.z)) throw new Error('Слои требуют уникальный целочисленный z-order');
    order.add(layer.z);
    if (layer.kind === 'art') {
      if (layer.image !== undefined && (!layer.image.trim() || !layer.imageAlt?.trim())) {
        throw new Error('Художественный слой с закреплённым рисунком требует подписи');
      }
      continue;
    }
    if (layer.image !== undefined || layer.imageAlt !== undefined) {
      throw new Error('Только художественный слой несёт рисунок');
    }
  }
  const overlays = layers.filter(layer => OVERLAY_KINDS.has(layer.kind)).map(layer => layer.z);
  const under = layers.filter(layer => !OVERLAY_KINDS.has(layer.kind)).map(layer => layer.z);
  if (under.length && overlays.length && Math.max(...under) > Math.min(...overlays)) {
    throw new Error('Боевой оверлей и титр рисуются выше слоёв кадра');
  }
  return layers.toSorted((a, b) => a.z - b.z);
}

const EASES: ReadonlySet<LayerEase> = new Set<LayerEase>(['none', 'power1.out', 'power2.out', 'power3.out', 'back.out(1.4)']);
const PROPS: ReadonlySet<LayerProp> = new Set<LayerProp>(['x', 'y', 'scale', 'rotate', 'opacity']);

function validateTracks(tracks: LayerTrack[], layers: StageLayer[], duration: number, cueId: string): void {
  const art = new Map(layers.filter(layer => layer.kind === 'art').map(layer => [layer.id, layer]));
  const windows = new Map<string, [number, number][]>();
  for (const track of tracks) {
    if (!art.has(track.layer)) throw new Error(`Дорожка слоя вне художественных слоёв: ${cueId}`);
    if (!PROPS.has(track.prop)) throw new Error(`Неизвестное свойство дорожки: ${track.prop}`);
    if (![track.from, track.to, track.at, track.duration].every(Number.isFinite)) {
      throw new Error(`Неконечное значение дорожки: ${cueId}`);
    }
    if (track.duration <= 0 || track.at < 0 || track.at + track.duration > duration) {
      throw new Error(`Дорожка вне границ кадра: ${cueId}`);
    }
    if (track.prop === 'opacity' && ![track.from, track.to].every(value => value >= 0 && value <= 1)) {
      throw new Error(`Прозрачность дорожки вне 0–1: ${cueId}`);
    }
    if (track.prop === 'scale' && ![track.from, track.to].every(value => value > 0)) {
      throw new Error(`Масштаб дорожки должен быть положительным: ${cueId}`);
    }
    if (track.ease !== undefined && !EASES.has(track.ease)) throw new Error(`Неизвестная кривая дорожки: ${track.ease}`);
    const key = `${track.layer}/${track.prop}`;
    const list = windows.get(key) ?? [];
    for (const [from, to] of list) {
      if (track.at < to && from < track.at + track.duration) {
        throw new Error(`Перекрывающиеся дорожки одного свойства: ${cueId}`);
      }
    }
    list.push([track.at, track.at + track.duration]);
    windows.set(key, list);
  }
}

function validateCamera({ scale, x, y }: Camera): void {
  if (![scale, x, y].every(Number.isFinite) || scale < 1 || scale > 5 || x < 0 || x > 100 || y < 0 || y > 100) {
    throw new Error('Неверное кадрирование');
  }
}

export function cueAt(scene: CompiledScene, time: number): TimedCue {
  return scene.cues.find((cue) => time < cue.end) ?? scene.cues[scene.cues.length - 1];
}

export function blackoutAt(scene: CompiledScene, time: number): number {
  const cue = cueAt(scene, time);
  if (!cue.blackout) return 0;
  const progress = Math.max(0, Math.min(1, (time - cue.start) / cue.duration));
  return cue.blackout.from + (cue.blackout.to - cue.blackout.from) * progress;
}

export function visualAt(scene: CompiledScene, time: number, reducedMotion = false): { image: string; imageAlt: string; camera: Camera } {
  const cue = cueAt(scene, time);
  const elapsed = Math.max(0, Math.min(cue.duration, time - cue.start));
  const shots = cue.shots;
  const index = shots?.findLastIndex((shot) => shot.at <= elapsed) ?? -1;
  const shot = shots?.[index];
  const camera = shot?.camera ?? cue.camera;
  const end = shot?.cameraEnd;
  if (!shot || !end || reducedMotion) {
    return { image: shot?.image ?? cue.image ?? scene.image, imageAlt: shot?.imageAlt ?? cue.imageAlt ?? scene.imageAlt, camera };
  }
  const duration = (shots?.[index + 1]?.at ?? cue.duration) - shot.at;
  const progress = Math.min(1, (elapsed - shot.at) / duration);
  const ease = progress * progress * (3 - 2 * progress);
  return { image: shot.image, imageAlt: shot.imageAlt, camera: {
    scale: camera.scale + (end.scale - camera.scale) * ease,
    x: camera.x + (end.x - camera.x) * ease,
    y: camera.y + (end.y - camera.y) * ease,
  } };
}

export function sceneImages(scene: CompiledScene): string[] {
  return [...new Set([scene.image,
    ...scene.layers.flatMap(layer => layer.kind === 'art' && layer.image ? [layer.image] : []),
    ...scene.cues.flatMap((cue) => [cue.image ?? scene.image, ...(cue.shots ?? []).map((shot) => shot.image)])])];
}

/**
 * The images the stage paints at `time`: the shot art of that moment plus every
 * pinned art layer. A subset of `sceneImages`, so a frame can be shown as soon
 * as its own art is in, while the rest of the scene is still downloading.
 */
export function visualImages(scene: CompiledScene, time: number): string[] {
  return [...new Set([visualAt(scene, time).image,
    ...scene.layers.flatMap(layer => layer.kind === 'art' && layer.image ? [layer.image] : [])])];
}

export function sceneLink(scene: CompiledScene, time: number): string {
  return `#scene=${encodeURIComponent(scene.id)}&t=${(Math.max(0, Math.min(scene.duration, time)) / 1000).toFixed(1)}`;
}

export function readSceneLink(hash: string, scenes: CompiledScene[]): { scene: CompiledScene; time: number } {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const matched = scenes.find((scene) => scene.id === params.get('scene'));
  const scene = matched ?? scenes[0];
  const seconds = Number(params.get('t') ?? 0);
  return { scene, time: matched && Number.isFinite(seconds) ? Math.max(0, Math.min(scene.duration, Math.round(seconds * 1000))) : 0 };
}

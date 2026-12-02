import { gsap } from 'gsap/gsap-core';
import type { CompiledScene, LayerEase, LayerTrack } from '../scene.ts';

/** Transform and opacity state of one stage layer. */
export interface LayerState { x: number; y: number; scale: number; rotate: number; opacity: number }
/** Layer states keyed by the layer id declared in the scene. */
export type StageLayerState = Record<string, LayerState>;

export const initialLayerState: LayerState = { x: 0, y: 0, scale: 1, rotate: 0, opacity: 1 };

/**
 * Initial states of the art layers: the declared `from` of the earliest track
 * on each property seeds the layer, so a track never jumps before it starts.
 */
export function initialStageLayerState(scene: CompiledScene): StageLayerState {
  const states: StageLayerState = {};
  for (const layer of scene.layers) {
    if (layer.kind === 'art') states[layer.id] = { ...initialLayerState };
  }
  for (const cue of scene.cues) {
    for (const track of cue.tracks ?? []) {
      states[track.layer][track.prop] = track.from;
    }
  }
  return states;
}

/**
 * The pure reference path: layer states computed straight from the compiled
 * scene. Reduced motion skips the motion and snaps every track to its `to`
 * value at the moment the track starts.
 */
export function stageLayersAt(scene: CompiledScene, time: number, reducedMotion = false): StageLayerState {
  if (!Number.isFinite(time)) throw new Error('Invalid layer time');
  const position = Math.max(0, Math.min(scene.duration, time));
  const states = initialStageLayerState(scene);
  for (const cue of scene.cues) {
    if (cue.start > position) break;
    for (const track of cue.tracks ?? []) {
      const start = cue.start + track.at;
      if (start > position) continue;
      const progress = reducedMotion ? 1 : Math.min(1, (position - start) / track.duration);
      states[track.layer][track.prop] = trackValue(track, progress);
    }
  }
  return states;
}

const EASES: Record<LayerEase, (progress: number) => number> = {
  'none': progress => progress,
  'power1.out': progress => 1 - (1 - progress) ** 2,
  'power2.out': progress => 1 - (1 - progress) ** 3,
  'power3.out': progress => 1 - (1 - progress) ** 4,
  'back.out(1.4)': progress => {
    const rest = progress - 1;
    return 1 + 2.4 * rest ** 3 + 1.4 * rest ** 2;
  },
};

function trackValue(track: LayerTrack, progress: number): number {
  return track.from + (track.to - track.from) * EASES[track.ease ?? 'none'](progress);
}

const GSAP_EASES = EASES;

/**
 * The GSAP path over the same scene data: a paused timeline positioned by the
 * common player clock. `at()` clones the state, so callers cannot corrupt the
 * timeline, and `dispose()` kills the track once the scene is released.
 */
export function createStageLayerTracks(scene: CompiledScene) {
  const states = initialStageLayerState(scene);
  const track = gsap.timeline({ paused: true });
  for (const cue of scene.cues) {
    for (const layer of cue.tracks ?? []) {
      track.fromTo(states[layer.layer], { [layer.prop]: layer.from } as Partial<LayerState>, {
        [layer.prop]: layer.to,
        duration: layer.duration / 1000,
        ease: GSAP_EASES[layer.ease ?? 'none'],
        immediateRender: false,
      } as gsap.TweenVars, (cue.start + layer.at) / 1000);
    }
  }
  let disposed = false;
  return {
    at(time: number): StageLayerState {
      if (disposed) throw new Error('Stage layer tracks disposed');
      if (!Number.isFinite(time)) throw new Error('Invalid layer time');
      track.time(Math.max(0, Math.min(scene.duration, time)) / 1000, true);
      const result: StageLayerState = {};
      for (const [id, state] of Object.entries(states)) result[id] = { ...state };
      return result;
    },
    dispose(): void {
      track.kill();
      disposed = true;
    },
  };
}

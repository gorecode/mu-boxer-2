import { gsap } from 'gsap/gsap-core';
import { createGsapCamera } from './gsap-camera.ts';
import { stageLayersAt, createStageLayerTracks, initialLayerState, type LayerState, type StageLayerState } from './player/layers.ts';
import { visualAt, type Camera, type CompiledScene, type StageLayer } from './scene.ts';

/**
 * One animation frame of the common stage: the camera of the art frame plus
 * the state of every declared layer. Overlay layers (`flash`, `blackout`,
 * `fight`, `title`) keep their approved cue-flag choreography; art layers run
 * the declarative tracks. Reduced motion returns settled, readable states.
 */
export interface SceneFrame {
  camera: Camera;
  layers: Record<string, LayerState>;
}

export function createSceneAnimation(scene: CompiledScene) {
  const camera = createGsapCamera(scene);
  const art = createStageLayerTracks(scene);
  const effects = { blackout: scene.cues[0].blackout?.from ?? 0,
    flash: scene.cues[0].flash || scene.cues[0].fight ? 0.8 : 0,
    fightScale: scene.cues[0].fight ? 0.94 : 1, fightY: scene.cues[0].fight ? 12 : 0,
    titleOpacity: scene.cues[0].titleCard ? 0 : 1, titleY: scene.cues[0].titleCard ? 12 : 0 };
  const track = gsap.timeline({ paused: true });
  for (const [index, cue] of scene.cues.entries()) {
    const start = cue.start / 1000;
    track.addLabel(cue.id, start);
    if (cue.blackout) {
      track.fromTo(effects, { blackout: cue.blackout.from }, { blackout: cue.blackout.to,
        duration: cue.duration / 1000, ease: 'none', immediateRender: false }, start);
    } else track.set(effects, { blackout: 0 }, start);
    const fightStart = cue.fight && !scene.cues[index - 1]?.fight;
    if (cue.flash || fightStart) {
      track.fromTo(effects, { flash: 0.8 }, { flash: 0, duration: Math.min(120, cue.duration) / 1000,
        ease: 'power1.out', immediateRender: false }, start);
    }
    if (fightStart) {
      track.fromTo(effects, { fightScale: 0.94, fightY: 12 }, { fightScale: 1, fightY: 0,
        duration: 0.32, ease: 'power3.out', immediateRender: false }, start);
    }
    if (cue.titleCard) {
      track.fromTo(effects, { titleOpacity: 0, titleY: 12 }, { titleOpacity: 1, titleY: 0,
        duration: Math.min(450, cue.duration) / 1000, ease: 'power2.out', immediateRender: false }, start);
    }
  }
  let disposed = false;
  return {
    at(time: number, reducedMotion = false): SceneFrame {
      if (disposed) throw new Error('Scene animation disposed');
      if (!Number.isFinite(time)) throw new Error('Invalid animation time');
      const position = Math.max(0, Math.min(scene.duration, time));
      track.time(position / 1000, true);
      const artStates: StageLayerState = reducedMotion
        ? stageLayersAt(scene, position, true)
        : art.at(position);
      const layers: Record<string, LayerState> = {};
      for (const layer of scene.layers) layers[layer.id] = layerState(layer, effects, artStates, reducedMotion);
      return { camera: reducedMotion ? { ...visualAt(scene, position, true).camera } : camera.at(position), layers };
    },
    dispose(): void { camera.dispose(); art.dispose(); track.kill(); disposed = true; },
  };
}

function layerState(
  layer: StageLayer,
  effects: { blackout: number; flash: number; fightScale: number; fightY: number; titleOpacity: number; titleY: number },
  artStates: StageLayerState,
  reducedMotion: boolean,
): LayerState {
  switch (layer.kind) {
    case 'art': return artStates[layer.id];
    case 'flash': return { ...initialLayerState, opacity: reducedMotion ? 0 : effects.flash };
    case 'blackout': return { ...initialLayerState, opacity: effects.blackout };
    case 'title': return { ...initialLayerState, opacity: reducedMotion ? 1 : effects.titleOpacity, y: reducedMotion ? 0 : effects.titleY };
    case 'fight': return { ...initialLayerState, scale: reducedMotion ? 1 : effects.fightScale, y: reducedMotion ? 0 : effects.fightY };
    default: return { ...initialLayerState };
  }
}

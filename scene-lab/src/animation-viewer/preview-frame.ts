import type { IsolatedScene } from '../fight/scene-preview.ts';
import { stepIsolatedScene } from '../fight/scene-preview.ts';
import {
  fitPreviewCrop, mergePreviewBounds, previewDrawBounds, previewFighterDraws,
  type GuideCrop, type PreviewBounds,
} from '../fight/guide-frame.ts';
import type { SpriteManifest } from '../fight/sprite.ts';

/**
 * Union of both silhouettes over the whole isolated scene, in arena pixels.
 * The reference cards compute it once from the real sprite transforms, so the
 * card camera holds one composition instead of zooming or drifting per frame.
 * Steps take the same route as playback, so staged p2 scenes keep their pair.
 */
export function scenePreviewBounds(scene: IsolatedScene, manifest: SpriteManifest, reducedMotion: boolean): PreviewBounds | null {
  const fight = scene.setup();
  let bounds: PreviewBounds | null = null;
  for (let step = 0; step <= scene.steps; step++) {
    bounds = mergePreviewBounds(bounds, previewDrawBounds(previewFighterDraws(fight, manifest, reducedMotion)));
    if (step < scene.steps) stepIsolatedScene(fight, scene, step);
  }
  return bounds;
}

/** Stable 16:9 card camera for one scene: the pair and its whole trajectory, with arena air. */
export function scenePreviewCrop(scene: IsolatedScene, manifest: SpriteManifest, reducedMotion: boolean): GuideCrop {
  return fitPreviewCrop(scenePreviewBounds(scene, manifest, reducedMotion));
}

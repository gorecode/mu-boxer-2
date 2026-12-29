import type { IsolatedScene } from '../fight/scene-preview.ts';
import { stepIsolatedScene } from '../fight/scene-preview.ts';
import {
  fitPreviewCrop, mergePreviewBounds, previewDrawBounds, previewFighterDraws,
  type GuideCrop, type PreviewBounds,
} from '../fight/guide-frame.ts';
import type { SpriteManifest } from '../fight/sprite.ts';

/** Pan the magnified arena within the canvas. Mirror the bounded viewport as a whole. */
export function viewerCamera(width: number, height: number, x: number, y: number, zoom: number, side: 1 | -1) {
  const pan = (size: number, offset: number) => Math.max(size * (1 - zoom), Math.min(0, offset));
  const left = pan(width, width * .5 - zoom * x);
  const top = pan(height, height * .51 - zoom * y);
  return { a: zoom * side, d: zoom, e: side === 1 ? left : width - left, f: top };
}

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

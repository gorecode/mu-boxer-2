import { combatData } from './combat-data.ts';
import { apply, fighterSprites, spriteMatrix, type SpriteDraw, type SpriteManifest } from './sprite.ts';
import type { FightView } from './types.ts';

const ARENA_W = combatData.arena.width;
const ARENA_H = combatData.arena.height;
/** The preview canvas is 16:9, so the source window keeps that ratio and does not stretch the fighters. */
const ASPECT = 16 / 9;

export interface GuideCrop { sx: number; sy: number; sw: number; sh: number }

/** Sprites the guide preview actually draws, with the same flight and rise the renderer uses. */
export function previewFighterDraws(state: FightView, manifest: SpriteManifest, reducedMotion: boolean): SpriteDraw[] {
  const flight = state.transfer;
  const progress = flight ? flight.time / flight.duration : undefined;
  const rise = state.getup.state?.phase === 'getup' ? state.getup.state.progress : undefined;
  return [
    ...fighterSprites(state.player, false, manifest, state.time, state.ending, reducedMotion, false,
      flight?.victim === 'player' ? progress : undefined, rise),
    ...fighterSprites(state.worker, true, manifest, state.time, state.ending, reducedMotion, state.brain.stageTime > 0,
      flight?.victim === 'worker' ? progress : undefined, undefined),
  ];
}

function drawnBounds(draws: readonly SpriteDraw[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const draw of draws) {
    const matrix = spriteMatrix(draw);
    const { width, height } = draw.frame;
    for (const [x, y] of [[0, 0], [width, 0], [0, height], [width, height]] as const) {
      const [ax, ay] = apply(matrix, x, y);
      if (!Number.isFinite(ax) || !Number.isFinite(ay)) continue;
      minX = Math.min(minX, ax);
      minY = Math.min(minY, ay);
      maxX = Math.max(maxX, ax);
      maxY = Math.max(maxY, ay);
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/**
 * Source window for the pause-guide preview. A fixed band cut the heads off and
 * missed hops and long reaches; this follows both fighters and stays 16:9.
 */
export function guidePreviewCrop(state: FightView, manifest: SpriteManifest, reducedMotion: boolean): GuideCrop {
  const full = { sx: 0, sy: 0, sw: ARENA_W, sh: ARENA_H };
  const box = drawnBounds(previewFighterDraws(state, manifest, reducedMotion));
  if (!box) return full;
  const pad = 36;
  const minX = box.minX - pad;
  const minY = box.minY - pad;
  const maxX = box.maxX + pad;
  const maxY = box.maxY + pad;
  let width = Math.max(1, maxX - minX);
  let height = Math.max(1, maxY - minY);
  if (width / height < ASPECT) width = height * ASPECT;
  else height = width / ASPECT;
  if (width > ARENA_W || height > ARENA_H) return full;
  return {
    sx: Math.max(0, Math.min(ARENA_W - width, (minX + maxX) / 2 - width / 2)),
    sy: Math.max(0, Math.min(ARENA_H - height, (minY + maxY) / 2 - height / 2)),
    sw: width,
    sh: height,
  };
}

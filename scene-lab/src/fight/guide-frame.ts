import { combatData } from './combat-data.ts';
import { apply, fighterSprites, spriteMatrix, type SpriteDraw, type SpriteManifest } from './sprite.ts';
import { FIGHTERS, type FighterRegistry } from './fighters.ts';
import { boxerBodyJabForSlot } from './matchup-calibration.ts';
import type { FightView } from './types.ts';

const ARENA_W = combatData.arena.width;
const ARENA_H = combatData.arena.height;
/** The preview canvas is 16:9, so the source window keeps that ratio and does not stretch the fighters. */
const ASPECT = 16 / 9;
/** Arena pixels kept around the outermost silhouette so heads, hands and feet are not flush with the frame. */
export const PREVIEW_CROP_PADDING = 36;

export interface GuideCrop { sx: number; sy: number; sw: number; sh: number }
export interface PreviewBounds { minX: number; minY: number; maxX: number; maxY: number }

/**
 * Sprites the guide preview actually draws, with the same flight and rise the
 * renderer uses. Both seats resolve their fighter through the running match,
 * so a mixed or mirrored lineup previews the fighters actually sitting in it.
 * The registry defaults to the game's; custom registries pass their own.
 */
export function previewFighterDraws(state: FightView, manifest: SpriteManifest, reducedMotion: boolean, fighters: FighterRegistry = FIGHTERS): SpriteDraw[] {
  const flight = state.transfer;
  const progress = flight ? flight.time / flight.duration : undefined;
  const rise = state.getup.state?.phase === 'getup' ? state.getup.state.progress : undefined;
  const p1BodyJab = boxerBodyJabForSlot(state, 'player', undefined, fighters);
  const p2BodyJab = boxerBodyJabForSlot(state, 'worker', undefined, fighters);
  return [
    ...fighterSprites(state.player, false, manifest, state.time, state.ending, reducedMotion, false,
      flight?.victim === 'player' ? progress : undefined, rise, undefined, state.match.p1, fighters, null, p1BodyJab),
    ...fighterSprites(state.worker, true, manifest, state.time, state.ending, reducedMotion, state.brain.stageTime > 0,
      flight?.victim === 'worker' ? progress : undefined, undefined, undefined, state.match.p2, fighters, null, p2BodyJab),
  ];
}

/** Transformed corners of every drawn sprite; non-finite corners are skipped so one bad drawing cannot poison the frame. */
export function previewDrawBounds(draws: readonly SpriteDraw[]): PreviewBounds | null {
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

/** Union of two frames; missing sides are ignored. */
export function mergePreviewBounds(a: PreviewBounds | null, b: PreviewBounds | null): PreviewBounds | null {
  if (!a) return b;
  if (!b) return a;
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

/**
 * Source window that fits every transformed corner into a 16:9 crop with arena
 * air around the silhouettes. A long slide can need more than the arena height
 * with the full padding; the window then halves the air before falling back to
 * the whole arena, so the pair still fits and nothing is cut off.
 */
export function fitPreviewCrop(bounds: PreviewBounds | null, padding = PREVIEW_CROP_PADDING): GuideCrop {
  const full = { sx: 0, sy: 0, sw: ARENA_W, sh: ARENA_H };
  if (!bounds || ![bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].every(Number.isFinite)) return full;
  for (let pad = Math.max(0, padding); pad >= 0; pad = pad === 0 ? -1 : Math.floor(pad / 2)) {
    const minX = bounds.minX - pad;
    const minY = bounds.minY - pad;
    const maxX = bounds.maxX + pad;
    const maxY = bounds.maxY + pad;
    let width = Math.max(1, maxX - minX);
    let height = Math.max(1, maxY - minY);
    if (width / height < ASPECT) width = height * ASPECT;
    else height = width / ASPECT;
    if (width > ARENA_W || height > ARENA_H) continue;
    return {
      sx: Math.max(0, Math.min(ARENA_W - width, (minX + maxX) / 2 - width / 2)),
      sy: Math.max(0, Math.min(ARENA_H - height, (minY + maxY) / 2 - height / 2)),
      sw: width,
      sh: height,
    };
  }
  return full;
}

/**
 * Source window for the pause-guide preview. A fixed band cut the heads off and
 * missed hops and long reaches; this follows both fighters and stays 16:9.
 */
export function guidePreviewCrop(state: FightView, manifest: SpriteManifest, reducedMotion: boolean, fighters: FighterRegistry = FIGHTERS): GuideCrop {
  return fitPreviewCrop(previewDrawBounds(previewFighterDraws(state, manifest, reducedMotion, fighters)));
}

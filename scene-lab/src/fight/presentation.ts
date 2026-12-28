/**
 * The shared fighter presentation adapters (#511): every consumer — the Canvas
 * renderer, the guide preview crop, the story host, the standalone stand and
 * the versus screens — resolves names, portraits, seat labels and the per-
 * sprite draw op through this module instead of branching on character ids or
 * slot names. A new descriptor with valid owned assets therefore needs no
 * name, render or load change anywhere.
 */
import { i18n } from '../i18n/index.ts';
import type { Difficulty } from './difficulty.ts';
import { ARENAS, type ArenaId, type ArenaRegistry } from './arenas.ts';
import { FIGHTERS, type FighterRegistry } from './fighters.ts';
import { celAt, type Attack, type MoveCatalog } from './moves.ts';
import { angelikaWarpSlices, type SpriteSegmentWarp } from './fighter-scale.ts';
import type { SpriteCategory, SpriteFrame } from './sprite-sets.ts';
import type { SpriteDraw } from './sprite.ts';
import type { CharacterId } from './types.ts';
import { workerAttackHint } from './worker-hint.ts';

/** Localized display name of a fighter (the HUD's uppercase prose): the descriptor's i18n key, resolved fresh at call time. */
export function fighterName(character: CharacterId, source: FighterRegistry = FIGHTERS): string {
  return i18n.t(`hud:names.${source.descriptor(character).name.key}`);
}

/** Sentence-case proper name of a fighter, the way arena and result labels spell it. */
export function fighterDisplayName(character: CharacterId, source: FighterRegistry = FIGHTERS): string {
  return i18n.t(`game:versus.characters.${source.descriptor(character).name.key}`);
}

/** Declined (genitive) proper name of a fighter for the arena label's «against …» slot. */
export function fighterDisplayNameGenitive(character: CharacterId, source: FighterRegistry = FIGHTERS): string {
  return i18n.t(`game:versus.charactersGenitive.${source.descriptor(character).name.key}`);
}

/** Relative public URL of the fighter's portrait: the descriptor path through the host's asset base. */
export function fighterPortraitUrl(character: CharacterId, source: FighterRegistry = FIGHTERS): string {
  return publicAssetUrl(source.descriptor(character).portrait);
}

/**
 * Authored live cues belong to one registered opponent: the Worker owns the
 * shovel copy (#936). Every other identity — including a seat that plays a
 * Worker-family action id — resolves the neutral phase cue or an empty
 * caption, so the shared HUD route never borrows Worker text for it.
 */
const AUTHORED_HINT_OPPONENTS: ReadonlySet<string> = new Set(['worker']);

/** Whether this opponent has authored live cues; an opponent without them only gets the neutral phase cue. */
export function opponentHasAuthoredHints(opponent: CharacterId): boolean {
  return AUTHORED_HINT_OPPONENTS.has(opponent);
}

/**
 * Live caption of the opponent's current action: the authored Worker cue for
 * the Worker, otherwise the neutral recovery cue while the resolved phase is
 * settle or recovery and an empty caption while it winds up or strikes.
 */
export function opponentAttackHint(opponent: CharacterId, kind: Attack, time: number, catalog: MoveCatalog): string {
  if (opponentHasAuthoredHints(opponent)) return workerAttackHint(kind, time, catalog);
  const phase = celAt(kind, time, catalog).cel.phase;
  return phase === 'settle' || phase === 'recovery' ? i18n.t('hud:hints.neutralRecover') : '';
}

/** Idle caption: the Worker's grip-swap tell stays Worker-only; every other opponent stays silent. */
export function opponentIdleHint(opponent: CharacterId, stageTime: number): string {
  return opponentHasAuthoredHints(opponent) && stageTime > 0 ? i18n.t('hud:hints.gripSwap') : '';
}

/** Authored loss lines by registered opponent id; an opponent without one reads the neutral line. */
const LOSS_COPY: Readonly<Record<string, string>> = {
  worker: 'hud:result.copyLoss',
  officer: 'hud:result.officerTip',
  animator: 'hud:result.animatorTip',
  slider: 'hud:result.sliderTip',
  angelika: 'hud:result.angelikaTip',
  grandma: 'hud:result.grandmaTip',
  bandit: 'hud:result.banditTip',
};

export function winCopy(opponent: CharacterId, source: FighterRegistry = FIGHTERS): string {
  const key = opponent === 'angelika' || opponent === 'grandma' ? 'hud:result.copyWinFemale' : 'hud:result.copyWin';
  return i18n.t(key, { name: fighterDisplayName(opponent, source) });
}

/** Localized loss copy of the actual opponent: its authored line, or the neutral fallback (#936). */
export function lossCopy(opponent: CharacterId, difficulty?: Difficulty): string {
  if (opponent === 'bandit' && difficulty === 'street') return i18n.t('hud:result.banditStreetTip');
  return i18n.t(LOSS_COPY[opponent] ?? 'hud:result.copyLossNeutral');
}


/** Public URL of a catalog-owned asset path through the host asset base. */
export function publicAssetUrl(path: string): string {
  return `${import.meta.env?.BASE_URL ?? './'}${path}`;
}

/** Localized display name of an arena: the catalog name key resolved fresh at call time. */
export function arenaName(arena: ArenaId, source: ArenaRegistry = ARENAS): string {
  return i18n.t(`hud:arenas.${source.descriptor(arena).name.key}`);
}

/** Relative public URL of the arena's approved full plate. */
export function arenaImageUrl(arena: ArenaId, source: ArenaRegistry = ARENAS): string {
  return publicAssetUrl(source.descriptor(arena).image);
}

/** Relative public URL of the arena's approved thumbnail. */
export function arenaThumbnailUrl(arena: ArenaId, source: ArenaRegistry = ARENAS): string {
  return publicAssetUrl(source.descriptor(arena).thumbnail);
}

/** The loaded sprite images a draw op reads; the asset loader's `Assets` satisfies it. */
export type SpriteImageSets = { readonly [K in SpriteCategory]: readonly (HTMLImageElement | undefined)[] };

/**
 * Cache of segment-warped bitmaps keyed by the source image object and exact
 * warp registration: exact-reuse slots share the source image and therefore
 * share the same pre-warped canvas without extra memory.
 */
const segmentWarpCache = new WeakMap<HTMLImageElement, Map<string, HTMLCanvasElement>>();

/**
 * Pre-warped RGBA canvas of one approved drawing under `warp` at the exact
 * bitmap registration of `frame`. Drawn in a handful of contiguous segment
 * slices sharing exact integer destination edges (a few drawImage calls per
 * bitmap, never per-pixel-row calls), with no horizontal stretch or floor drift.
 */
export function warmSpriteSegmentWarp(source: HTMLImageElement, frame: SpriteFrame, warp: SpriteSegmentWarp): HTMLCanvasElement {
  const key = `${warp.family}:${frame.width}:${frame.height}:${frame.anchorX}:${frame.anchorY}:${frame.scale}:${warp.sourceAnchorY}:${warp.sourceScale}:${warp.sourceHeight}`;
  let byKey = segmentWarpCache.get(source);
  if (!byKey) { byKey = new Map(); segmentWarpCache.set(source, byKey); }
  const cached = byKey.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('segment warp canvas context unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'low';
  for (const s of angelikaWarpSlices(frame, warp)) {
    ctx.drawImage(source, s.sx, s.sy, s.sw, s.sh, s.dx, s.dy, s.dw, s.dh);
  }
  byKey.set(key, canvas);
  return canvas;
}

/**
 * The one Canvas draw op behind every sprite: the exact transform order the
 * draw list describes (see `SpriteDraw`) and the same geometry `spriteMatrix`
 * hands a WebGL consumer. Renderers never inline their own copy.
 */
export function drawSpriteDraw(ctx: CanvasRenderingContext2D, s: SpriteDraw, images: SpriteImageSets): void {
  const frame: SpriteFrame = s.frame;
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.scale(s.facing * s.squash, 1);
  ctx.translate(s.offsetX, -220);
  ctx.rotate(s.rotation);
  ctx.translate(0, 220);
  ctx.scale(frame.scale, frame.scale);
  ctx.globalAlpha = s.alpha;
  if (s.hurt) ctx.filter = 'brightness(1.45) sepia(.22)';
  const source = images[s.category][s.index]!;
  const drawable: CanvasImageSource = s.warp ? warmSpriteSegmentWarp(source, frame, s.warp) : source;
  ctx.drawImage(drawable, -frame.anchorX, -frame.anchorY + s.breath, frame.width, frame.height);
  ctx.restore();
}

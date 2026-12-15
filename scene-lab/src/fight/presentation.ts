/**
 * The shared fighter presentation adapters (#511): every consumer — the Canvas
 * renderer, the guide preview crop, the story host, the standalone stand and
 * the versus screens — resolves names, portraits, seat labels and the per-
 * sprite draw op through this module instead of branching on character ids or
 * slot names. A new descriptor with valid owned assets therefore needs no
 * name, render or load change anywhere.
 */
import { i18n } from '../i18n/index.ts';
import { ARENAS, type ArenaId, type ArenaRegistry } from './arenas.ts';
import { FIGHTERS, type FighterRegistry } from './fighters.ts';
import type { SpriteCategory, SpriteFrame } from './sprite-sets.ts';
import type { SpriteDraw } from './sprite.ts';
import type { CharacterId } from './types.ts';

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
  ctx.drawImage(images[s.category][s.index]!, -frame.anchorX, -frame.anchorY + s.breath, frame.width, frame.height);
  ctx.restore();
}

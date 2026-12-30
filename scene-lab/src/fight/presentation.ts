/**
 * The shared fighter presentation adapters (#511): every consumer — the Canvas
 * renderer, the guide preview crop, the story host, the standalone stand and
 * the versus screens — resolves names, portraits, seat labels and the per-
 * sprite draw op through this module instead of branching on character ids or
 * slot names. A new descriptor with valid owned assets therefore needs no
 * name, render or load change anywhere.
 */
import { costumeScale } from './costume.ts';
import { i18n } from '../i18n/index.ts';
import type { Difficulty } from './difficulty.ts';
import { ARENAS, type ArenaId, type ArenaRegistry } from './arenas.ts';
import { combatData } from './combat-data.ts';
import { lightHandOf } from './commands.ts';
import { FIGHTERS, fighterAttackGrants, type FighterRegistry } from './fighters.ts';
import { actionDeadline, celAt, type Attack, type MoveCatalog } from './moves.ts';
import { angelikaWarpSlices, calibrateGrandmaFrame, type SpriteSegmentWarp } from './fighter-scale.ts';
import type { SpriteCategory, SpriteFrame, SpriteManifest } from './sprite-sets.ts';
import type { SpriteDraw } from './sprite.ts';
import type { CharacterId, FightView } from './types.ts';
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

/** English "VS THE" supplies the article. Russian «ПРОТИВ» needs the declined name. */
export function matchupCallout(left: CharacterId, right: CharacterId, source: FighterRegistry = FIGHTERS): string {
  const p2 = i18n.language === 'en' ? fighterName(right, source) : fighterDisplayNameGenitive(right, source).toUpperCase();
  return i18n.t('hud:callout.versus', { p1: fighterName(left, source), p2 });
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

// Do not introduce a caption on the last few frames of a recovery. Once
// visible it lasts only while that same opportunity still exists.
const MIN_OPENING_SECONDS = .16;

export const createStoryHint = () => createOpponentHint('story');
export const createVersusHint = () => createOpponentHint('versus');

function createOpponentHint(mode: 'story' | 'versus') {
  const story = mode === 'story';
  let visibleFor: FightView['worker']['action'] | 'grip' | undefined;
  let release = false;
  return (fight: FightView | null, catalog: MoveCatalog, fighters: FighterRegistry = FIGHTERS): string => {
    const previous = visibleFor;
    visibleFor = undefined;
    if (!fight || fight.phase !== 'fighting' || fight.ending || fight.player.hp <= 0 || fight.worker.hp <= 0) return '';
    const { match } = fight;
    if (!story && match.controllers.p1 === match.controllers.p2) return '';
    const reversed = !story && match.controllers.p1 === 'ai';
    const player = reversed ? fight.worker : fight.player;
    const opponent = reversed ? fight.player : fight.worker;
    const seat = reversed ? fight.p2 : fight;
    const attack = opponent.action;
    let remaining: number;
    if (attack) {
      const { phase } = celAt(attack.kind, attack.time, catalog).cel;
      if (phase === 'windup' || phase === 'active') {
        return story ? opponentAttackHint(match.p2, attack.kind, attack.time, catalog) : '';
      }
      const move = catalog[attack.kind];
      // Settle can separate two strikes. Finishing a throw animation also
      // says nothing about whether its projectile is still dangerous.
      if (attack.time + 1e-9 < move.windup + move.active || !move.cels.some(cel => cel.hit.length)) return '';
      remaining = actionDeadline(move, attack.result) - attack.time;
    } else {
      if (!story || !opponentHasAuthoredHints(match.p2) || fight.brain.stageTime <= 0) return '';
      remaining = fight.brain.stageTime;
    }

    // The message is for a fresh grounded response, not a buffered cancel.
    // Check facing and normal punch range, without predicting a future hit.
    const gap = (opponent.x - player.x) * player.facing;
    if (fight.hitstop > 0 || fight.transfer || seat.getup.state || player.stun > 0 || player.reaction ||
        player.action || player.dash || player.dodge > 0 || player.y > 0 || opponent.y > 0 || gap <= 0) return '';
    const reply = story ? seat.lightHand : fighterAttackGrants(reversed ? match.p2 : match.p1, fighters)
      .find(kind => kind === 'poke' || lightHandOf(kind) === seat.lightHand);
    if (!reply || gap > catalog[reply].range) return '';
    const opening = attack ?? 'grip';
    const left = Math.min(remaining, fight.remaining);
    const blocking = player.blocking || seat.held.block;
    if (left <= 0 || ((previous !== opening || release !== blocking) && left < MIN_OPENING_SECONDS)) return '';
    visibleFor = opening;
    release = blocking;
    if (blocking) return i18n.t('hud:hints.releaseBlock');
    if (!story) return i18n.t('hud:hints.counterNow');
    return attack ? opponentAttackHint(match.p2, attack.kind, attack.time, catalog)
      : opponentIdleHint(match.p2, fight.brain.stageTime);
  };
}

/** The simulation emits a miss only at the end of an unconnected move.
 * Sample every step, since a render may span several event lists. */
export class StoryTechnique {
  private missedAt: number | null = null;

  step({ phase, player, events, held, comboQueue, time }: FightView): void {
    if (phase !== 'fighting' || player.action || comboQueue.length || player.reaction || player.stun > 0 ||
        player.dash || player.dodge > 0 || player.blocking || held.block || player.y > 0) {
      this.missedAt = null;
    } else if (events.some(event => event.type === 'miss' && event.target === 'player')) {
      this.missedAt = time;
    }
  }

  outcome(fight: FightView): 'hit' | 'block' | 'miss' | undefined {
    if (fight.phase !== 'fighting') {
      this.missedAt = null;
      return;
    }
    if (fight.player.action) return fight.player.action.result;
    if (this.missedAt === null) return;
    // Let a follow-up take this line without flashing MISS between inputs.
    // Half a second of copy, on the fight clock, never a delayed input.
    const age = fight.time - this.missedAt;
    if (age >= .1 && age < .6) return 'miss';
  }
}

/** Authored loss lines by registered opponent id; an opponent without one reads the neutral line. */
const LOSS_COPY: Readonly<Record<string, string>> = {
  worker: 'hud:result.copyLoss',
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
  if (opponent === 'officer') return i18n.t('hud:result.officerTip', { magazine: combatData.shot.magazine });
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

// In floor-relative coordinates the seams run below the moving sleeves and above
// the stitched patch. Both palms share the same preparation and recovery drawing.
const lap = [
  [-225, 180], [-108, 180], [-62, 173], [-38, 161], [-22, 140], [-8, 129], [13, 120],
  [27, 109], [34, 107], [41, 108], [47, 108], [52, 112], [65, 121], [78, 115], [90, 105], [104, 96], [110, 103],
] as const;
const palmSeams = {
  open: [...lap, [116, 125], [120, 136], [125, 139], [134, 132], [140, 134], [154, 144], [260, 144]],
  grandmaLowPalm: [...lap, [111, 120], [110, 130], [105, 142], [98, 154], [88, 169], [101, 164], [125, 156], [145, 150], [260, 147]],
  grandmaLowRise: [
    [-225, 247], [-69, 247], [-64, 198], [-50, 172], [-27, 149], [-16, 134], [-5, 124], [14, 110],
    [27, 99], [41, 98], [53, 106], [75, 126], [82, 115], [88, 107], [99, 101], [106, 95], [111, 86], [118, 71], [260, 71],
  ],
} as const;

function plantedCrouch(ctx: CanvasRenderingContext2D, seam: typeof palmSeams[keyof typeof palmSeams],
  image: HTMLImageElement, frame: SpriteFrame): void {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-225, 50);
  // Underlap the steep back seam horizontally too. At the front keep the
  // crouch below the far fingertips so they never show under the extended arm.
  for (const [x, y] of seam) {
    const height = x >= 88 ? Math.min(y + 3, 107) : y + 3;
    ctx.lineTo(x < 0 ? x + 3 : x, -height);
  }
  ctx.lineTo(260, 50);
  ctx.clip();
  ctx.scale(frame.scale, frame.scale);
  ctx.drawImage(image, -frame.anchorX, -frame.anchorY, frame.width, frame.height);
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(-225, -420);
  for (const [x, y] of seam) ctx.lineTo(x, -y);
  ctx.lineTo(260, -420);
  ctx.clip();
  ctx.beginPath();
}

// Centre and tilt of the printed 9 in the three right-facing source cels.
// The viewer reverses an existing snapshot. Switching to the separate left
// poses here would also move the hand, face and silhouette relative to its boxes.
const canPrints = [
  { x: 427.5, y: 227.5, tilt: .015 },
  { x: 445.5, y: 172, tilt: .19 },
  { x: 320.5, y: 340.5, tilt: .35 },
] as const;

/**
 * The one Canvas draw op behind every sprite: the exact transform order the
 * draw list describes (see `SpriteDraw`) and the same geometry `spriteMatrix`
 * hands a WebGL consumer. Renderers never inline their own copy.
 */
export function drawSpriteDraw(ctx: CanvasRenderingContext2D, s: SpriteDraw, images: SpriteImageSets & { manifest: SpriteManifest }, outputMirrored = false): void {
  const frame: SpriteFrame = s.frame;
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.scale(s.facing * s.squash, 1);
  ctx.translate(s.offsetX, -220);
  ctx.rotate(s.rotation);
  ctx.translate(0, 220);
  ctx.globalAlpha = s.alpha;
  if (s.hurt) ctx.filter = 'brightness(1.45) sepia(.22)';
  if (s.category === 'grandmaLowRise' || s.category === 'grandmaLowPalm') {
    const crouch = calibrateGrandmaFrame('grandma', images.manifest.grandma[6]);
    plantedCrouch(ctx, s.index === 0 ? palmSeams.open : palmSeams[s.category], images.grandma[6]!, crouch);
  }
  const scale = frame.scale * costumeScale(s.category, s.index);
  ctx.scale(scale, scale);
  const source = images[s.category][s.index]!;
  const drawable: CanvasImageSource = s.warp ? warmSpriteSegmentWarp(source, frame, s.warp) : source;
  ctx.drawImage(drawable, -frame.anchorX, -frame.anchorY + s.breath, frame.width, frame.height);
  const label = outputMirrored && s.category === 'banditNineCan' && canPrints[s.index];
  if (label) {
    ctx.translate(label.x - frame.anchorX, label.y - frame.anchorY + s.breath);
    ctx.rotate(label.tilt);
    ctx.beginPath();
    ctx.roundRect(-12, -14, 24, 28, 5);
    ctx.clip();
    ctx.beginPath();
    ctx.scale(-1, 1);
    ctx.rotate(-label.tilt);
    ctx.drawImage(drawable, -label.x, -label.y, frame.width, frame.height);
  }
  ctx.restore();
}

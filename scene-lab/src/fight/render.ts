import { combatData } from './combat-data.ts';
import { celAt, strikeAt, strikeMove, type MoveCatalog } from './moves.ts';
import { fighterGeometry, fighterFaceZones } from './geometry.ts';
import { BOXER_BODY_JAB_GEOMETRY, boxerBodyJabForSlot } from './matchup-calibration.ts';
import { moves } from './moves.ts';
import type { FightView as Fight, FighterView as Fighter, DeepReadonly, FightEvent, CharacterId } from './types.ts';
import { arenaSlotPlan, arenaSeatMarkers, seatMarkerCompensation, seatMarkerViewport, SEAT_MARKER, type ArenaSlot, type SeatMarkerBox } from './slot-draw.ts';
import { dogSprites, fighterSprites, fighterAnchor, hairWhirlSprites } from './sprite.ts';
import { officerSummonCel } from './dog-animation.ts';
import { dogCallTiming } from './difficulty.ts';
import { FIGHTERS, fighterControlFamily, lineupSpriteCategories, type FighterRegistry } from './fighters.ts';
import { CueRegistry, SHOT_RELEASE, cueFromEvent, dirtFeedback, muzzleFlashHandler, muzzleFlashLifeAt, type DirtFeedback, type MuzzleFlashEffect } from './cues.ts';
import { FOLDER_PAPER, FOLDER_PAPER_BURST, FOLDER_PROP, FOLDER_SHAPES, folderHeldPose, folderSpin } from './folder-prop.ts';
import { screamWaveCrosses } from './scream-wave.ts';
import { folderFlightSeconds } from './folder.ts';
import { drawSpriteDraw, publicAssetUrl, warmSpriteSegmentWarp } from './presentation.ts';
import { costumeImage } from './costume.ts';
import { ARENAS, type ArenaId, type ArenaRegistry, type RegisteredArena } from './arenas.ts';
import { bindReusedSpriteFrames, reusedFrameSource, spriteCategories, spriteSets, type SpriteCategory, type SpriteManifest } from './sprite-sets.ts';
import { banditProportionsFile, fightArtManifest } from './bandit-proportions.ts';
import { i18n } from '../i18n/index.ts';
import { shotTrailLength } from './shot-tracer.ts';
import { angelikaSpriteSegmentWarp, calibrateFighterFrame, calibrateGrandmaFrame } from './fighter-scale.ts';
import { skyBellyDust, skyBellyMarker, SKY_BELLY_DUST_SECONDS, SKY_BELLY_MARKER_RADIUS } from './sky-belly.ts';
import { UMBRELLA_PROPS, umbrellaPropForFighter } from './umbrella.ts';
import { umbrellaBoomerangCatchPose } from './umbrella-boomerang.ts';
import { TROLLEY_PROPS, trolleyPropForFighter, trolleyWrapCatchPose } from './trolley.ts';
import { banditTileCracks, banditTileGrabChips } from './bandit-floor-tile.ts';
import { WHIP_CLIPS, whipDraw } from './angelika-whip.ts';
import { lastDanceHeldVictim, lastDanceLoopGeometry } from './angelika-last-dance.ts';
import { banditNineCanHealCue } from './bandit-nine-can.ts';
import { HOT_SET_TRACKS, hotSetRevealTracks } from './hot-set.ts';
import { STARLIGHT_FLASH_ORIGIN, STARLIGHT_LINING, starlightReveal, starlightWorldPoint } from './angelika-starlight.ts';

export type { SpriteCategory, SpriteFrame, SpriteManifest } from './sprite.ts';
export { FightAudio } from './fight-audio.ts';
export interface ViewTransform { scale: number; x: number; y: number }
export const identityView = (): ViewTransform => ({ scale: 1, x: 0, y: 0 });
/** Raster scales of the arena backing store; drawing always uses the 1600 × 900 logical coordinates. */
export type RasterScale = 1 | 0.25;
export const supportedRasterScale = (value: number | undefined): RasterScale => value === 0.25 ? 0.25 : 1;
export const logicalArena = { width: combatData.arena.width, height: combatData.arena.height } as const;
export type { ArenaSlot, ArenaSlotDraw, ArenaSlotPlan } from './slot-draw.ts';
export { arenaSlotPlan } from './slot-draw.ts';
export type SpriteImages = { [K in SpriteCategory]: HTMLImageElement[] };
export interface Assets extends SpriteImages {
  /** The loaded full plate of the resolved arena. */
  arena: HTMLImageElement;
  /** The resolved arena identity and stage metadata the plate was loaded for. */
  arenaEntry: RegisteredArena;
  manifest: SpriteManifest;
}
const assetBase = `${import.meta.env.BASE_URL}art/fight/`;
/** A cancelled load rejects with the caller's abort reason so the UI can tell timeout from error. */
function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('Asset load aborted', 'AbortError');
}
/**
 * A load failure that keeps its catalog key and interpolation params (#465):
 * the note can be rendered again after a locale change, while `message` stays
 * the string of the locale the failure happened in.
 */
export class AssetLoadError extends Error {
  readonly key: string;
  readonly params?: Record<string, unknown>;
  constructor(key: string, params?: Record<string, unknown>) {
    super(i18n.t(key, params ?? {}));
    this.name = 'AssetLoadError';
    this.key = key;
    this.params = params;
  }
}
function loadImage(url: string, signal: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortReason(signal)); return; }
    const image = new Image();
    const cleanup = (): void => { image.onload = null; image.onerror = null; signal.removeEventListener('abort', abort); };
    const abort = (): void => { cleanup(); image.removeAttribute('src'); reject(abortReason(signal)); };
    image.onload = () => { cleanup(); resolve(image); };
    image.onerror = () => { cleanup(); reject(new AssetLoadError('hud:load.image', { name: url.split('/').pop() })); };
    signal.addEventListener('abort', abort, { once: true });
    image.src = url;
  });
}
export interface AssetLoadOptions {
  /** Cancels the manifest request and every unfinished image, releasing their handlers. */
  signal?: AbortSignal;
  /** Arena requested for this fight; absent loads the explicit default courtyard. */
  arena?: ArenaId;
  /** Shared catalog used to resolve the arena; defaults to the shipped one. */
  arenas?: ArenaRegistry;
  /**
   * The two seated fighters (#940): only the sprite sets and effects they can
   * draw are requested. Absent keeps the whole registered composition, which the
   * hosts that switch fighters or inspect every drawing still need.
   */
  lineup?: { p1: CharacterId; p2: CharacterId };
  /** Shared descriptor registry used to resolve the lineup's art; defaults to the shipped one. */
  fighters?: FighterRegistry;
  /** Reports every resource of the batch that arrived, so a host can bound a stall instead of the whole batch. */
  onProgress?: (progress: ArtLoadProgress) => void;
}

export interface ArtLoadProgress {
  loaded: number;
  total: number;
}

export const ART_LOAD_IDLE_MS = 20_000;

export function watchArtLoad(controller: AbortController) {
  const expire = () => controller.abort(new DOMException('Art load stalled', 'TimeoutError'));
  let deadline = setTimeout(expire, ART_LOAD_IDLE_MS);
  return {
    progress() {
      if (controller.signal.aborted) return;
      clearTimeout(deadline);
      deadline = setTimeout(expire, ART_LOAD_IDLE_MS);
    },
    clear: () => clearTimeout(deadline),
    timedOut: () => controller.signal.reason instanceof DOMException && controller.signal.reason.name === 'TimeoutError',
  };
}
// Inset of the same 111 illustration shown in the queue scene. The old
// vfx/ticket export has a rectangular thumb mask through its first numeral.
const ticketSheet = { width: 1448, height: 1086, x: 696, y: 218, w: 382, h: 421 };
let rejectedTicketSheets = 0;

/** Resource layout of the approved sets; the composition itself comes from `spriteSets`. */
const spriteFiles: { [K in SpriteCategory]: (index: number) => string } = {
  boxer: index => `boxer-${index}.webp`,
  worker: index => `worker-${index}.webp`,
  officer: index => `officer-${index}.webp`,
  officerLight: index => `officer-light-${index}.webp`,
  officerCrouchKick: index => `officer-crouch-kick-${index}.webp`,
  officerSweep: index => `officer-sweep-${index}.webp`,
  officerLeadKick: index => `officer-lead-kick-${index}.webp`,
  officerRearKick: index => `officer-rear-kick-${index}.webp`,
  officerCrouchPunch: index => `officer-crouch-punch-${index}.webp`,
  storyDummy: index => `story-dummy-${index}.webp`,
  animator: index => `animator-${index}.webp`,
  grandma: index => `grandma-${index}.webp`,
  grandmaNearPalm: index => `grandma-near-palm-${index}.webp`,
  grandmaFarPalm: index => `grandma-far-palm-${index}.webp`,
  grandmaDoublePalm: index => `grandma-double-palm-${index}.webp`,
  grandmaScuff: index => `grandma-scuff-${index}.webp`,
  grandmaBoot: index => `grandma-boot-${index}.webp`,
  grandmaLowPalm: index => `grandma-low-palm-${index}.webp`,
  grandmaLowNudge: index => `grandma-low-nudge-${index}.webp`,
  grandmaLowRise: index => `grandma-low-rise-${index}.webp`,
  grandmaLowSweep: index => `grandma-low-sweep-${index}.webp`,
  bandit: index => `bandit-${index}.webp`,
  angelika: index => `angelika-${index}.webp`,
  angelikaFarBackhand: index => `angelika-far-backhand-${index}.webp`,
  angelikaRehearsalKick: index => `angelika-rehearsal-kick-${index}.webp`,
  angelikaToeNudge: index => `angelika-toe-nudge-${index}.webp`,
  banditNearStraight: index => `bandit-near-straight-${index}.webp`,
  angelikaNearPalm: index => `angelika-near-palm-${index}.webp`,
  banditFarStraight: index => `bandit-far-straight-${index}.webp`,
  banditHeavyDrop: index => `bandit-heavy-drop-${index}.webp`,
  banditShoeNudge: index => `bandit-shoe-nudge-${index}.webp`,
  banditShoePress: index => `bandit-shoe-press-${index}.webp`,
  banditLowStraight: index => `bandit-low-straight-${index}.webp`,
  banditLowRising: index => `bandit-low-rising-${index}.webp`,
  banditLowShoe: index => `bandit-low-shoe-${index}.webp`,
  banditLowSweep: index => `bandit-low-sweep-${index}.webp`,
  banditBellyShove: index => `bandit-belly-shove-${index}.webp`,
  banditHeadlong: index => `bandit-headlong-${index}.webp`,
  banditGroundWave: index => `bandit-ground-wave-${index}.webp`,
  banditSkyBelly: index => `bandit-sky-belly-${index}.webp`,
  banditTumble: index => `bandit-tumble-${index}.webp`,
  angelikaCrouchShoo: index => `angelika-crouch-shoo-${index}.webp`,
  angelikaCrouchElbow: index => `angelika-crouch-elbow-${index}.webp`,
  angelikaCrouchSlipNudge: index => `angelika-crouch-slip-nudge-${index}.webp`,
  angelikaCrouchSweep: index => `angelika-crouch-sweep-${index}.webp`,
  angelikaShoulderBump: index => `angelika-shoulder-bump-${index}.webp`,
  angelikaHotSet: index => `angelika-hot-set-${index}.webp`,
  angelikaStartAgain: index => `angelika-start-again-${index}.webp`,
  angelikaOverheadCrack: index => `angelika-overhead-crack-${index}.webp`,
  angelikaLashBackhand: index => `angelika-lash-backhand-${index}.webp`,
  angelikaLastDance: index => `angelika-last-dance-${index}.webp`,
  slider: index => `slider-${index}.webp`,
  sliderJabs: index => `slider-jab-${index}.webp`,
  sliderEncore: index => `slider-encore-${index}.webp`,
  sliderScream: index => `slider-scream-${index}.webp`,
  sliderScreamCross: () => 'slider-scream-cross.webp',
  sliderCrouchJab: index => `slider-crouch-jab-${index}.webp`,
  sliderKneeSlide: index => `slider-knee-slide-${index}.webp`,
  sliderManeWindmill: index => `slider-mane-windmill-${index}.webp`,
  sliderHairWhirl: index => `slider-hair-whirl-${index}.webp`,
  sliderDoublePlunge: index => `slider-double-plunge-${index}.webp`,
  sliderStandingKnee: index => `slider-standing-knee-${index}.webp`,
  sliderJumpingKnee: index => `slider-jumping-knee-${index}.webp`,
  sliderHairWhirlHair: index => index === 0 ? 'slider-hair-whirl-lock.webp' : 'slider-hair-whirl-curl.webp',
  sliderHairWhirlSpin: index => `slider-hair-whirl-boxer-${index}.webp`,
  sliderJabReact: () => 'slider-jab-boxer-react.webp',
  animatorHighKick: index => `animator-high-kick-${index}.webp`,
  animatorAirWheel: index => `animator-air-wheel-${index}.webp`,
  animatorClawPounce: index => `animator-claw-pounce-${index}.webp`,
  animatorStandingBite: index => `animator-standing-bite-${index}.webp`,
  animatorCrouchingBite: index => `animator-crouching-bite-${index}.webp`,
  animatorHopDart: index => `animator-hop-dart-${index}.webp`,
  animatorHopRise: index => `animator-hop-rise-${index}.webp`,
  animatorBrickPocket: index => `animator-brick-pocket-${index}.webp`,
  animatorEdgeReturn: index => `animator-edge-return-${index}.webp`,
  animatorBrick: () => 'animator-brick.webp',
  dog: index => `dog-${index}.webp`,
  jab: index => `jab-hybrid/jab-${index}.webp`,
  cross: index => `cross-hybrid/cross-${index}.webp`,
  walk: index => `walk/walk-${index}.webp`,
  dirtClod: () => 'vfx/dirt-clod.webp',
  grandmaTicket: index => `grandma-ticket-${index}.webp`,
  grandmaQueue: index => `grandma-queue-${index}.webp`,
  grandmaStoolBackflip: index => `grandma-stool-backflip-${index}.webp`,
  grandmaLowTumble: index => `grandma-low-tumble-${index}.webp`,
  ticketProjectile: () => '../queue-ticket.webp',
  grandmaUmbrellaPop: index => `grandma-umbrella-pop-${index}.webp`,
  grandmaUmbrellaPoke: index => `grandma-umbrella-poke-${index}.webp`,
  grandmaUmbrellaBoomerang: index => `grandma-umbrella-boomerang-${index}.webp`,
  grandmaUmbrellaFlight: index => `grandma-umbrella-flight-${index}.webp`,
  umbrellaClosed: () => 'umbrella-closed.webp',
  umbrellaOpen: () => 'umbrella-open.webp',
  grandmaTrolleyRide: index => `grandma-trolley-ride-${index}.webp`,
  grandmaTrolleyWrap: index => `grandma-trolley-wrap-${index}.webp`,
  trolley: () => 'trolley.webp',
  stoolProjectile: () => 'vfx/stool.webp',
  banditWaveFx: () => 'vfx/bandit-wave.webp',
  banditDustFx: () => 'vfx/bandit-landing-dust.webp',
  banditFloorTile: index => `bandit-floor-tile-${index}.webp`,
  banditSideThrow: index => `bandit-side-throw-${index}.webp`,
  angelikaBackToMark: index => `angelika-back-to-mark-${index}.webp`,
  banditNineCan: index => `bandit-nine-can-${index}.webp`,
  angelikaStarlight: index => `angelika-starlight-${index}.webp`,
  banditNineCanLeft: index => `bandit-nine-can-left-${index}.webp`,
  banditFloorTileFx: index => index === 0 ? 'vfx/bandit-slab.webp' : index === 1 ? 'vfx/bandit-tile-crack.webp' : 'vfx/bandit-tile-chips.webp',
  angelikaHotSetSpikes: index => index === 0 ? 'vfx/angelika-hot-set-short.webp' : index === 1 ? 'vfx/angelika-hot-set-silver.webp' : 'vfx/angelika-hot-set-warm.webp',
};
/**
 * One batch of sibling resources: the first failed resource cancels the rest, so
 * a retry never races a stale batch, and the caller's own signal still cancels
 * everything it started.
 */
interface LoadBatch {
  signal: AbortSignal;
  load(url: string): Promise<HTMLImageElement>;
  release(): void;
}
function loadBatch(signal?: AbortSignal, onProgress?: () => void): LoadBatch {
  if (signal?.aborted) throw abortReason(signal);
  const controller = new AbortController();
  const forwardAbort = (): void => { controller.abort(abortReason(signal!)); };
  signal?.addEventListener('abort', forwardAbort, { once: true });
  return {
    signal: controller.signal,
    load: (url: string) => loadImage(url, controller.signal)
      .then((image) => { onProgress?.(); return image; })
      .catch((error: unknown) => { controller.abort(error); throw error; }),
    release: () => { signal?.removeEventListener('abort', forwardAbort); },
  };
}
function spriteRequests(categories: readonly SpriteCategory[]) {
  const slots = categories.flatMap(category => Array.from({ length: spriteSets[category].count }, (_, index) => {
    const source = reusedFrameSource(category, index) ?? { category, index };
    const file = banditProportionsFile(source.category, source.index) ?? spriteFiles[source.category](source.index);
    const retry = category === 'ticketProjectile' && rejectedTicketSheets ? `?retry=${rejectedTicketSheets}` : '';
    return { category, index, url: assetBase + file + retry };
  }));
  return { slots, uniqueUrls: [...new Set(slots.map(slot => slot.url))] };
}

/** The images of the requested categories, each validated against the manifest frame it was registered with. */
async function loadCategoryImages({ slots, uniqueUrls }: ReturnType<typeof spriteRequests>, manifest: SpriteManifest, batch: LoadBatch): Promise<Partial<SpriteImages>> {
  const loadedUnique = await Promise.all(uniqueUrls.map(url => batch.load(url)));
  const byUrl = new Map(uniqueUrls.map((url, position) => [url, loadedUnique[position]!] as const));
  const images: Partial<SpriteImages> = {};
  await Promise.all(slots.map(async ({ category, index, url }) => {
    const image = byUrl.get(url)!, frame = manifest[category][index]!;
    // The registry approves the decoded drawing itself; metadata is never a silent resize of another image.
    // The ticket is a window onto the approved queue illustration. Validate both the
    // sheet and its registered window, just as we validate a standalone frame.
    if (category === 'ticketProjectile' && (frame.width !== 410 || frame.height !== 452)) throw new AssetLoadError('hud:load.poses');
    const source = category === 'ticketProjectile' ? ticketSheet : frame;
    if (image.naturalWidth !== source.width || image.naturalHeight !== source.height) {
      // A valid but wrong drawing can stay decoded in the document even with
      // no-store. Only a subsequent load after rejection needs a fresh URL.
      if (category === 'ticketProjectile') rejectedTicketSheets++;
      throw new AssetLoadError('hud:load.poses');
    }
    (images[category] ??= [])[index] = await costumeImage(image, category, index);
    // Pre-warp calibrated segment bitmaps during asset load (few slice draws per bitmap, cached for reuse).
    const rawFrame = manifest[category][index]!;
    const warp = angelikaSpriteSegmentWarp(category, index, rawFrame);
    if (warp) {
      warmSpriteSegmentWarp(image, calibrateFighterFrame('angelika', rawFrame, category, index), warp);
    }
  }));
  if (batch.signal.aborted) throw abortReason(batch.signal);
  return images;
}
/** The categories a loaded asset set carries; a category nobody requested stays empty (#940). */
export function loadedSpriteCategories(assets: SpriteImages): readonly SpriteCategory[] {
  return spriteCategories.filter(category => assets[category].length > 0);
}
/**
 * More sprite sets for an already loaded presentation (#940): the pause guide
 * previews moves of fighters outside the match, so it fetches what its preview
 * draws on demand instead of holding the whole catalog in the fight load.
 */
export async function loadSpriteImages(
  categories: readonly SpriteCategory[], manifest: SpriteManifest, signal?: AbortSignal, onProgress?: (progress: ArtLoadProgress) => void,
): Promise<Partial<SpriteImages>> {
  const requests = spriteRequests(categories);
  const total = requests.uniqueUrls.length;
  let loaded = 0;
  const batch = loadBatch(signal, () => { onProgress?.({ loaded: ++loaded, total }); });
  try {
    try { bindReusedSpriteFrames(manifest, categories); }
    catch { throw new AssetLoadError('hud:load.poses'); }
    return await loadCategoryImages(requests, manifest, batch);
  } finally { batch.release(); }
}
export async function loadAssets(options: AssetLoadOptions = {}): Promise<Assets> {
  const arenas = options.arenas ?? ARENAS;
  const arenaEntry = arenas.resolve(options.arena);
  const arenaUrl = publicAssetUrl(arenaEntry.image);
  const categories = options.lineup ? lineupSpriteCategories(options.lineup, options.fighters ?? FIGHTERS) : spriteCategories;
  const requests = spriteRequests(categories);
  const total = requests.uniqueUrls.length + 2;
  let loaded = 0;
  const progress = () => { options.onProgress?.({ loaded: ++loaded, total }); };
  const batch = loadBatch(options.signal, progress);
  try {
    const response = await fetch(`${assetBase}manifest.json`, { cache: 'no-cache', signal: batch.signal });
    if (!response.ok) throw new AssetLoadError('hud:load.manifest');
    let manifest: SpriteManifest;
    try { manifest = fightArtManifest(await response.json(), categories); }
    catch { throw new AssetLoadError('hud:load.poses'); }
    progress();
    const [arena, scoped] = await Promise.all([batch.load(arenaUrl), loadCategoryImages(requests, manifest, batch)]);
    const images = Object.fromEntries(spriteCategories.map(category => [category, [] as HTMLImageElement[]])) as SpriteImages;
    return { arena, arenaEntry, ...images, ...scoped, manifest };
  } finally {
    batch.release();
  }
}
/** One presentation particle of the impact bursts the renderer owns. */
interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number }
/** One approved loose page of the Case Closed contact (#733): a small rotating sheet on its own clock. */
interface Paper { x: number; y: number; vx: number; vy: number; rotation: number; spin: number; life: number; max: number; fill: string }

/**
 * A spawned muzzle flash the renderer ages; `fresh` keeps its first draw a full
 * frame and `pending` counts the unshown steps after the spawn step (#667).
 */
interface ActiveFlash extends MuzzleFlashEffect { fresh: boolean; pending: number; pastSpawn: boolean }

/**
 * Unshown ageing a fresh flash survives. The hosts clamp one drawn frame to
 * 0.1 s of simulation, so a release anywhere inside that batch reaches the
 * draw; a replay that rebuilds thousands of steps without drawing drops it.
 */
const FRESH_FLASH_LIMIT = 0.12;

/**
 * The procedural stars of the opened robe (#1184): fixed positions inside the
 * registered lining, in uncalibrated handoff world pixels, each with its own
 * spin speed, size and brightness. The table is constant, so the field is the
 * same picture in every frame, replay and restored moment.
 */
const STARLIGHT_STARS: ReadonlyArray<{ readonly x: number; readonly y: number; readonly size: number; readonly speed: number; readonly alpha: number }> = [
  { x: -18, y: 96, size: 5, speed: 1.3, alpha: .95 }, { x: 4, y: 118, size: 3.4, speed: -1.7, alpha: .8 },
  { x: 22, y: 92, size: 4.2, speed: 2.1, alpha: .9 }, { x: -6, y: 148, size: 3, speed: -1.2, alpha: .75 },
  { x: 30, y: 140, size: 5.4, speed: 1.6, alpha: 1 }, { x: 12, y: 176, size: 3.2, speed: -2.2, alpha: .8 },
  { x: -20, y: 182, size: 4, speed: 1.1, alpha: .85 }, { x: 44, y: 196, size: 3.6, speed: -1.4, alpha: .8 },
  { x: 8, y: 208, size: 4.6, speed: 1.9, alpha: .95 }, { x: 36, y: 166, size: 2.8, speed: -2.4, alpha: .7 },
  { x: -26, y: 132, size: 2.6, speed: 2.3, alpha: .7 }, { x: 52, y: 214, size: 3, speed: 1.5, alpha: .8 },
  { x: 18, y: 224, size: 2.4, speed: -1.9, alpha: .7 }, { x: -10, y: 214, size: 3.4, speed: 1.7, alpha: .85 },
];
/** Forward reach of the drawn flash cone in runtime arena pixels: the registered flash volume, calibrated like the art. */
const STARLIGHT_FLASH_REACH = starlightWorldPoint([190, 0])[0];
/** Half-height of the flash cone at its far end, in runtime arena pixels. */
const STARLIGHT_FLASH_SPREAD = 96;

export function workerHasShovel(assets: Assets, match: Fight['match']): boolean {
  return assets.arenaEntry.id === 'courtyard' && (match.p1 === 'worker' || match.p2 === 'worker');
}

/** In the Worker scene the shovel leaves its spot by the door. Borrow matching
 * plaster, ledge and paving from the same courtyard, in plate coordinates. */
export function emptyShovelSpot(c: CanvasRenderingContext2D, plate: HTMLImageElement): void {
  c.save();
  c.beginPath();
  c.moveTo(1191, 362); c.lineTo(1254, 366); c.lineTo(1237, 441);
  c.lineTo(1190, 448); c.closePath(); c.clip();
  c.drawImage(plate, 1118, 362, 64, 86, 1190, 362, 64, 86);
  c.restore();
  c.save();
  c.beginPath();
  c.moveTo(1194, 435); c.lineTo(1234, 435); c.lineTo(1209, 614);
  c.lineTo(1165, 614); c.closePath(); c.clip();
  c.drawImage(plate, 1215, 435, 69, 179, 1165, 435, 69, 179);
  c.restore();
  c.save();
  c.beginPath();
  c.moveTo(1150, 601); c.lineTo(1194, 595); c.lineTo(1225, 607); c.lineTo(1223, 695);
  c.lineTo(1156, 696); c.lineTo(1139, 686); c.closePath(); c.clip();
  c.drawImage(plate, 324, 595, 86, 101, 1139, 595, 86, 101);
  c.restore();
}

export class FightRenderer {
  private ctx: CanvasRenderingContext2D;
  private particles: Particle[] = [];
  private papers: Paper[] = [];
  private flashes: ActiveFlash[] = [];
  /** The shared one-shot cue path (#640): every host that draws through this renderer gets its cues without a screen edit. */
  private readonly cues = new CueRegistry();
  private shake = 0;
  private flash = 0;
  private tags: { text: string; x: number; y: number; life: number; color: string }[] = [];
  private serial = 0;
  private visualTime = 0;
  private assets: Assets;
  private reducedMotion: boolean;
  private raster: RasterScale;
  /** Blob shadows under the fighters; the lighting lab turns them off and draws them itself under the lit sprites. */
  shadows = true;
  /** The animation viewer can flip the composited scene after this draw. */
  outputMirrored = false;
  /**
   * PvP host opt-in (#290): small P1/P2 plates that follow each seat's own
   * fighter around the arena. Solo, story, practice and DEV hosts keep them
   * off; identical mirrored lineups turn them on in the versus fight.
   */
  seatMarkers = false;
  private readonly catalog: () => MoveCatalog;
  /** The fight of the running `draw` call; the Last Dance loop reads its live latch (#1188). */
  private fightState: Fight | null = null;
  /** The descriptor registry every drawn seat resolves its occupant's art by (#517). */
  private readonly fighters: FighterRegistry;
  constructor(canvas: HTMLCanvasElement, assets: Assets, reducedMotion: boolean, catalog: () => MoveCatalog = () => moves, rasterScale: RasterScale = 1, fighters: FighterRegistry = FIGHTERS) {
    this.catalog = catalog;
    this.fighters = fighters;
    this.assets = assets; this.reducedMotion = reducedMotion;
    // Opt-in smaller backing store (browser tests that measure logic or input): a quarter of the
    // pixels per frame, the same logical coordinates, CSS size and input mapping.
    this.raster = supportedRasterScale(rasterScale);
    if (this.raster !== 1) {
      canvas.width = Math.round(logicalArena.width * this.raster);
      canvas.height = Math.round(logicalArena.height * this.raster);
    }
    const context = canvas.getContext('2d');
    if (!context) throw new AssetLoadError('hud:load.canvas');
    this.ctx = context;
    // The muzzle flash travels the shared cue path; its effect joins the renderer's own
    // list, which keeps owning the clock (`update`) and the reset (`clear`).
    this.cues.register(SHOT_RELEASE, muzzleFlashHandler({
      spawnFlash: flash => {
        // A second delivery of the same recorded release replaces the first, so a
        // restart or a repeated seek cannot stack a lasting flash (#727).
        if (flash.releaseStep !== undefined) {
          this.flashes = this.flashes.filter(existing =>
            existing.releaseStep !== flash.releaseStep || existing.x !== flash.x || existing.y !== flash.y
            || existing.dx !== flash.dx || existing.dy !== flash.dy);
        }
        this.flashes.push({ ...flash, fresh: true, pending: 0, pastSpawn: false });
      },
      reducedMotion: this.reducedMotion,
    }));
  }
  clear(): void { this.particles = []; this.papers = []; this.flashes = []; this.tags = []; this.shake = 0; this.flash = 0; this.visualTime = 0; }
  /** Есть ли временные эффекты, из-за которых кадр меняется без шага модели. */
  get animating(): boolean { return this.particles.length > 0 || this.papers.length > 0 || this.flashes.length > 0 || this.tags.length > 0 || this.shake > 0 || this.flash > 0; }
  events(events: readonly DeepReadonly<FightEvent>[], s: Fight, step?: number): void {
    for (const event of events) {
      const f = s[event.target];
      let y = combatData.arena.ground - event.y;
      const x = event.x;
      if (event.type === 'land' || event.type === 'jump') y = 817;
      else if (!event.attack) y = combatData.arena.ground - f.y - 350;
      const impact = event.type === 'hit' || event.type === 'break' || event.type === 'land' && f.hp === 0;
      if (impact) { this.shake = event.power >= 17 ? 10 : 5; this.flash = .07; }
      const color = event.type === 'block' ? '#c2c4e0' : event.type === 'land' || event.type === 'jump' ? '#ab8b82' : '#ffcd95';
      if (['hit', 'block', 'break', 'land', 'jump'].includes(event.type)) {
        for (let i = 0; i < (impact ? 14 : 7); i++) {
          const seed = ++this.serial;
          const angle = seed * 2.399963;
          const speed = impact ? 160 + seed % 190 : 65 + seed % 90;
          const life = .22 + (seed % 7) * .035;
          this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 65, life, max: life, color, size: impact ? 3 : 2 });
        }
      }
      if (event.type === 'hit') this.tags.push({ text: `−${event.power}`, x, y: y - 65, life: .65, color: '#ffb18a' });
      if (event.type === 'block') this.tags.push({ text: i18n.t('hud:canvas.block'), x, y: y - 50, life: .55, color: '#d3d4ed' });
      if (event.type === 'break') this.tags.push({ text: i18n.t('hud:canvas.guardBreak'), x, y: y - 50, life: .8, color: '#ffba85' });
      if (event.type === 'projectile') {
        if (event.projectile.trackId) {
          if (event.projectile.phase === 'contact') this.hotSetContact(event, event.projectile.outcome);
        } else {
          const feedback = dirtFeedback(event.projectile);
          if (feedback && feedback !== 'miss') this.dirtEvent(event, feedback, f.facing);
        }
      }
      // Case Closed (#733): the approved loose pages leave the folder at its physical
      // contact, lighter for a guard, and the ordinary hit/block feedback rides the
      // same event batch — the move reads with the sound off.
      if (event.type === 'folder' && event.folder?.phase === 'contact') {
        this.paperBurst(event.x, combatData.arena.ground - event.y, event.folder.outcome === 'blocked');
      }
      // The brick toss (#891): a short masonry chip burst at the physical contact,
      // lighter for a guard; the ordinary hit/block tags ride the same batch.
      if (event.type === 'brick' && event.brick?.phase === 'contact') {
        this.brickChips(event.x, combatData.arena.ground - event.y, event.brick.outcome === 'blocked');
      }
      const cue = cueFromEvent(event, s, step);
      if (cue) this.cues.dispatch(cue);
    }
  }
  /**
   * Restrained dirt VFX of the clod (#261): a small brown burst on contact, a lighter puff on the
   * release. Never a fireball, blood or glow; reduced motion keeps the outcome readable without
   * the extra particles, and the flying clod itself is drawn from state, not from these events.
   */
  private dirtEvent(event: FightEvent, feedback: Exclude<DirtFeedback, 'miss'>, facing: number): void {
    if (this.reducedMotion) return;
    const y = combatData.arena.ground - event.y, x = event.x;
    if (feedback === 'release') {
      for (let i = 0; i < 5; i++) {
        const seed = ++this.serial;
        this.particles.push({ x, y, vx: -facing * (40 + seed % 60), vy: 40 + seed % 70, life: .3, max: .3, color: '#b2967d', size: 2 });
      }
      return;
    }
    const face = feedback === 'face';
    const color = feedback === 'blocked' ? '#c2c4e0' : '#a98b6f';
    const count = face ? 10 : 7;
    for (let i = 0; i < count; i++) {
      const seed = ++this.serial;
      const angle = seed * 2.399963;
      const speed = 90 + seed % 110;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40, life: .3 + (seed % 5) * .03, max: .45, color, size: 2 });
    }
    if (feedback === 'face' || feedback === 'body') this.tags.push({ text: `−${event.power}`, x, y: y - 55, life: .6, color: face ? '#d8b28a' : '#ffb18a' });
    if (feedback === 'blocked') this.tags.push({ text: i18n.t('hud:canvas.block'), x, y: y - 50, life: .5, color: '#d3d4ed' });
  }
  /**
   * Per-spike Hot Set contact effect (#1180): a restrained burst at that spike's
   * own contact point, tinted by its registered silhouette, with the ordinary hit
   * or block tag. Reduced motion keeps the tag and hit feedback without particles.
   */
  private hotSetContact(event: FightEvent, outcome: string): void {
    if (outcome === 'suppressed') return;
    const x = event.x, y = combatData.arena.ground - event.y;
    if (!this.reducedMotion) {
      const track = HOT_SET_TRACKS.find(entry => entry.id === event.projectile?.trackId);
      const color = outcome === 'blocked' ? '#c2c4e0'
        : track?.variant === 'silver' ? '#ece7dc' : track?.variant === 'warm' ? '#d8b08d' : '#bdb7aa';
      for (let i = 0; i < 7; i++) {
        const seed = ++this.serial;
        const angle = seed * 2.399963;
        const speed = 95 + seed % 115;
        this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40, life: .26 + (seed % 5) * .03, max: .42, color, size: 2 });
      }
    }
    if (outcome === 'blocked') this.tags.push({ text: i18n.t('hud:canvas.block'), x, y: y - 48, life: .5, color: '#d3d4ed' });
    else this.tags.push({ text: `−${event.power}`, x, y: y - 52, life: .58, color: '#ffb18a' });
  }
  /**
   * The approved paper scatter of the Case Closed contact (#733): five loose
   * sheets leave the hit point along the specials-v1 directions on the renderer's
   * own clock. A guard scatters the same pages in the guard tone; the move never
   * depends on sound to read.
   */
  private paperBurst(x: number, y: number, blocked: boolean): void {
    if (this.reducedMotion) return;
    const fill = blocked ? FOLDER_PAPER.blockedFill : FOLDER_PAPER.fill;
    FOLDER_PAPER_BURST.velocity.forEach(([vx, vy], index) => {
      const life = FOLDER_PAPER_BURST.seconds;
      this.papers.push({ x, y, vx: vx * 1000, vy: vy * 1000, rotation: (22 + index * 68) * Math.PI / 180, spin: .56 * 1000 * Math.PI / 180, life, max: life, fill });
    });
  }
  /**
   * The brick toss's short visual response (#891): a small masonry chip burst
   * at the contact, in the guard tone for a blocked throw. Never a fireball or
   * glow; reduced motion keeps the outcome readable without the extra
   * particles, and the flying brick itself is drawn from state, not from
   * these events.
   */
  private brickChips(x: number, y: number, blocked: boolean): void {
    if (this.reducedMotion) return;
    const color = blocked ? '#c2c4e0' : '#a85832';
    for (let i = 0; i < 8; i++) {
      const seed = ++this.serial;
      const angle = seed * 2.399963;
      const speed = 90 + seed % 120;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 45, life: .28 + (seed % 4) * .03, max: .4, color, size: 2 });
    }
  }
  /** One approved folder drawing at a world point: the same polygons, palette and tumble as the handoff preview. */
  private folderProp(x: number, y: number, facing: 1 | -1, angle: number, foreshorten: number): void {
    const c = this.ctx;
    c.save();
    c.translate(x, y); c.scale(facing, 1); c.rotate(angle); c.scale(1, foreshorten);
    c.translate(-FOLDER_PROP.width / 2, -FOLDER_PROP.height / 2);
    for (const shape of FOLDER_SHAPES) {
      c.beginPath();
      shape.points.forEach(([px, py], index) => index ? c.lineTo(px, py) : c.moveTo(px, py));
      if (shape.kind === 'polygon') c.closePath();
      if (shape.fill) { c.fillStyle = shape.fill; c.fill(); }
      if (shape.stroke) { c.strokeStyle = shape.stroke; c.lineWidth = shape.width ?? 1; c.stroke(); }
    }
    c.restore();
  }
  /** One approved loose page in the world, rotated by its own age. */
  private paper(page: Paper): void {
    const c = this.ctx;
    c.save(); c.translate(page.x, page.y); c.rotate(page.rotation);
    c.globalAlpha = Math.min(1, page.life / page.max * 1.6);
    c.beginPath(); c.moveTo(1, 3); c.lineTo(16, 1); c.lineTo(18, 11); c.lineTo(4, 13); c.closePath();
    c.fillStyle = page.fill; c.fill(); c.strokeStyle = FOLDER_PAPER.ink; c.lineWidth = 1; c.stroke();
    c.beginPath(); c.moveTo(5, 6); c.lineTo(14, 4); c.moveTo(6, 9); c.lineTo(14, 7);
    c.strokeStyle = FOLDER_PAPER.line; c.stroke();
    c.restore();
  }
  update(dt: number): void {
    this.visualTime += dt;
    this.shake = Math.max(0, this.shake - dt * 65); this.flash = Math.max(0, this.flash - dt);
    for (const p of this.particles) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += dt * 500; }
    this.particles = this.particles.filter(p => p.life > 0);
    for (const page of this.papers) { page.life -= dt; page.x += page.vx * dt; page.y += page.vy * dt; page.vy += 2600 * dt; page.rotation += page.spin * dt; }
    this.papers = this.papers.filter(page => page.life > 0);
    // A flash that a multi-step frame spawned still gets its first full draw; only a
    // hidden replay without a draw for longer than a frame boundary loses it. The
    // spawn step's own update is not hidden time (#667): sequential playback draws
    // the release frame at full life and starts the fade with the next step.
    for (const flash of this.flashes) {
      // A recorded release is aged from its step in syncReplayFlashes. The live
      // clock must not expire it early or keep it past the shared interval.
      if (flash.releaseStep !== undefined) continue;
      if (flash.fresh) {
        if (flash.pastSpawn) flash.pending += dt;
        else flash.pastSpawn = true;
        if (flash.pending > FRESH_FLASH_LIMIT) flash.life = 0;
      } else flash.life -= dt;
    }
    this.flashes = this.flashes.filter(flash => flash.releaseStep !== undefined || flash.life > 0);
    for (const tag of this.tags) { tag.life -= dt; tag.y -= dt * 45; }
    this.tags = this.tags.filter(tag => tag.life > 0);
  }
  /**
   * Shows every recorded muzzle flash from one age at `step` (#727). A seek uses
   * that age directly. Playback may keep the first draw at full brightness only
   * while the step is still inside the same visibility interval; an expired
   * release stays gone and the boost never applies to a seek.
   */
  syncReplayFlashes(step: number, mode: 'playback' | 'seek'): void {
    for (const flash of this.flashes) {
      if (flash.releaseStep === undefined) continue;
      const life = muzzleFlashLifeAt(flash.releaseStep, step);
      const firstBatch = mode === 'playback' && flash.fresh && life > 0;
      flash.life = firstBatch ? flash.max : life;
      flash.pending = 0;
      if (!firstBatch) flash.fresh = false;
    }
    this.flashes = this.flashes.filter(flash => flash.releaseStep === undefined || flash.life > 0);
  }
  /** Screen-space camera shake for the current visual time; zero with reduced motion. */
  shakeOffset(): { x: number; y: number } {
    return this.reducedMotion ? { x: 0, y: 0 } : { x: Math.sin(this.visualTime * 91) * this.shake, y: Math.cos(this.visualTime * 73) * this.shake * .4 };
  }
  /**
   * Angelika's whip path of the live action (#1185): the handle from the closed
   * acting hand, the fixed-length lash along the authored path and the tip cue
   * on the crack beat, drawn in world space over the registered drawing. The
   * simulation owns the active contact geometry and timing; this only displays
   * the resolved path.
   */
  private angelikaWhip(f: Fighter): void {
    const action = f.action;
    if (!action) return;
    const clip = WHIP_CLIPS[action.kind];
    if (!clip) return;
    const { index, cel } = celAt(action.kind, action.time, this.catalog());
    const frame = this.assets.manifest[clip.set][cel.pose];
    const draw = frame ? whipDraw(action.kind, index, cel.pose, frame) : null;
    if (!draw) return;
    const c = this.ctx, ground = combatData.arena.ground;
    const at = (point: readonly [number, number]): readonly [number, number] =>
      [f.x + f.facing * point[0], ground - f.y - point[1]];
    c.save();
    c.lineCap = 'round'; c.lineJoin = 'round';
    const grip = at(draw.grip), handleEnd = at(draw.handleEnd);
    c.strokeStyle = '#4a3328'; c.lineWidth = 8;
    c.beginPath(); c.moveTo(grip[0], grip[1]); c.lineTo(handleEnd[0], handleEnd[1]); c.stroke();
    const latch = this.fightState?.lastDance?.live ?? null;
    const loop = latch && latch.stage !== 'released' && this.fightState?.[latch.owner] === f
      ? lastDanceLoopGeometry(this.fightState, latch.owner, this.assets.manifest, {
        reducedMotion: this.reducedMotion, catalog: this.catalog(), fighters: this.fighters,
      })
      : null;
    const lashPoints = loop ? loop.lash : draw.lash.map(at);
    if (lashPoints.length > 1) {
      c.strokeStyle = '#2a1b15'; c.lineWidth = 4.5;
      c.beginPath();
      const first = lashPoints[0]!;
      c.moveTo(first[0], first[1]);
      for (let i = 1; i < lashPoints.length; i++) {
        const point = lashPoints[i]!;
        c.lineTo(point[0], point[1]);
      }
      c.stroke();
    }
    if (draw.crack) {
      const tip = at(draw.tip);
      c.fillStyle = '#fff2d6';
      c.beginPath(); c.arc(tip[0], tip[1], 10, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#ffd28a'; c.lineWidth = 3;
      c.beginPath(); c.arc(tip[0], tip[1], 18, 0, Math.PI * 2); c.stroke();
    }
    c.restore();
  }
  /**
   * One half of the closed ankle loop of Last Dance (#1188, #1197, #1198). The
   * ring is anchored on the caught fighter's posed leading ankle and the free
   * lash is fitted to meet it; the caught seat draws the far half immediately
   * before its own sprite and the near half immediately after it, independent of
   * control family and of the caster's draw order, while the caster keeps only
   * the free lash. The visual attachment ends at the release boundary.
   */
  private lastDanceRing(owner: Fighter, half: 'back' | 'front'): void {
    const state = this.fightState;
    if (!state) return;
    const latch = state.lastDance?.live;
    if (!latch || latch.stage === 'released' || state[latch.owner] !== owner) return;
    const geom = lastDanceLoopGeometry(state, latch.owner, this.assets.manifest, {
      reducedMotion: this.reducedMotion, catalog: this.catalog(), fighters: this.fighters,
    });
    if (!geom || geom.ring.length < 2) return;
    const c = this.ctx;
    const cut = Math.ceil(geom.ring.length / 2);
    const points = half === 'back' ? geom.ring.slice(0, cut + 1) : geom.ring.slice(cut);
    if (points.length < 2) return;
    c.save();
    c.lineCap = 'round'; c.lineJoin = 'round';
    c.strokeStyle = '#2a1b15'; c.lineWidth = 4.5;
    c.beginPath();
    c.moveTo(points[0]![0], points[0]![1]);
    for (let i = 1; i < points.length; i++) {
      const point = points[i]!;
      c.lineTo(point[0], point[1]);
    }
    c.stroke();
    c.restore();
  }
  private fighter(f: Fighter, slot: ArenaSlot, worker: boolean, time: number, ending: Fight['ending'], changing = false, flight?: number, rise?: number, character: CharacterId = worker ? 'worker' : 'boxer', summonCel: number | null = null, boxerBodyJab = false, trolleyCatchPose: number | null = null, boomerangCatchPose: number | null = null): void {
    // The caught seat of Last Dance (#1198) carries the far half of the loop
    // immediately before its sprite and the near half immediately after it;
    // the caster's free lash stays attached to the caster's hand.
    const held = this.fightState ? lastDanceHeldVictim(this.fightState) : null;
    const loopOwner = held === slot ? this.fightState?.lastDance?.live?.owner ?? null : null;
    if (loopOwner) this.lastDanceRing(this.fightState![loopOwner], 'back');
    const c = this.ctx, sprites = fighterSprites(f, worker, this.assets.manifest, time, ending, this.reducedMotion, changing, flight, rise, this.catalog(), character, this.fighters, summonCel, boxerBodyJab, trolleyCatchPose, boomerangCatchPose);
    for (const s of sprites) drawSpriteDraw(c, s, this.assets, this.outputMirrored);
    if (loopOwner) this.lastDanceRing(this.fightState![loopOwner], 'front');
    if (f.hp === 0 || f.reaction === 'down' || f.reaction === 'getup') return;
    if (character === 'angelika') this.angelikaWhip(f);
    const ground = combatData.arena.ground, index = sprites[0].pose, drawing = sprites[0].index;
    if (f.action?.kind === 'heelSlide' && index === 20 && !this.reducedMotion) {
      c.save(); c.translate(f.x, combatData.arena.ground); c.scale(f.facing, 1); c.fillStyle = '#b2967d'; c.globalAlpha = .32;
      for (let i = 0; i < 7; i++) {
        const drift = (f.action.time * 60 + i) % 7;
        c.beginPath(); c.ellipse(-200 - i * 16, -4 - drift * 3, 10, 3, 0, 0, Math.PI * 2); c.fill();
      }
      c.restore();
    }
    // Underfoot sparks (#973): two distinct streams at the grounded knee pads.
    // Each trail follows the motion opposite the slide and continues across
    // the scraping cels, including a moving whiff. A pad that lifts, a blocked
    // stop or an interrupted action ends emission.
    if (f.action?.kind === 'sliderKneeSlide' && f.action.result !== 'block' && !this.reducedMotion
      && sprites[0].category === 'sliderKneeSlide') {
      const pads = drawing === 1
        ? [{ x: 28.56, y: 4.08 }, { x: 142.8, y: 8.16 }]
        : drawing === 2
          ? [{ x: 75.48, y: 3.06 }, { x: 169.32, y: 6.12 }]
          : [];
      if (pads.length) {
        c.save(); c.translate(f.x, combatData.arena.ground); c.scale(f.facing, 1); c.fillStyle = '#f0d7a4'; c.globalAlpha = .42;
        for (const pad of pads) {
          for (let i = 0; i < 6; i++) {
            const drift = (f.action.time * 70 + i * 1.3) % 6;
            c.beginPath(); c.ellipse(pad.x - 10 - i * 11, -pad.y - drift * 2.2, 7, 2.4, 0, 0, Math.PI * 2); c.fill();
          }
        }
        c.restore();
      }
    }
    if (f.action && !this.reducedMotion) {
      const m = this.catalog()[f.action.kind], t = f.action.time;
      const hit = boxerBodyJab ? BOXER_BODY_JAB_GEOMETRY.hit[0] : celAt(f.action.kind, t, this.catalog()).cel.hit[0];
      // A ranged active cel owns no strike zone (#261): its effect is the flying clod, not a melee swing arc.
      if (hit && strikeAt(f.action.kind, t, this.catalog()) >= 0 && f.action.kind !== 'banditSideThrow' && f.action.kind !== 'angelikaBackToMark') {
        c.save(); c.globalAlpha = .28 * (1 - (t - m.windup) / m.active);
        c.strokeStyle = '#ffd1aa'; c.lineWidth = worker ? 5 : 8;
        const kick = f.action.kind === 'leadKick' || f.action.kind === 'rearKick' || f.action.kind === 'doublePiston' || f.action.kind === 'heelSlide' || f.action.kind === 'crouchKick' || f.action.kind === 'crouchSweep';
        const level = strikeMove(f.action.kind, strikeAt(f.action.kind, t, this.catalog()), this.catalog()).level;
        const y = ground - f.y - (kick || boxerBodyJab ? (hit.bottom + hit.top) / 2 : level === 'low' ? 115 : 405);
        c.beginPath(); c.moveTo(f.x + f.facing * 90, y - 15);
        if (kick) c.quadraticCurveTo(f.x + f.facing * hit.right * .6, y, f.x + f.facing * hit.right, y);
        else if (f.action.kind === 'rising') c.quadraticCurveTo(f.x + f.facing * 115, ground - f.y - 430, f.x + f.facing * 126, ground - f.y - 520);
        else if (f.action.kind === 'overhand') c.quadraticCurveTo(f.x + f.facing * 200, y - 170, f.x + f.facing * m.range, y + 130);
        else c.quadraticCurveTo(f.x + f.facing * m.range * .8, y - (f.action.kind === 'backfist' ? 95 : 45), f.x + f.facing * m.range, y);
        c.stroke(); c.restore();
      }
    }
  }
  /**
   * Starlight Entrance (#1184): the procedural star layer of the opened robe,
   * the released forward flash and the blind orbit of a blinded fighter. Every
   * element is derived from live state, so pause, hitstop and a restored moment
   * draw exactly the same picture.
   */
  private starlight(s: Fight): void {
    for (const id of ['player', 'worker'] as const) {
      const f = s[id];
      if (f.hp <= 0) continue;
      if (f.action?.kind === 'angelikaStarlight') this.starlightRelease(f);
      if (f.blind > 0) this.blindOrbit(s, id);
    }
  }
  /**
   * The star layer of the open robe and the outward flash. The stars are a
   * separate layer clipped to the registered opaque lining, so the lining stays
   * visible on every open frame, and the flash stays local to the hit volume:
   * no full-screen whiteout and no repeated strobe.
   */
  private starlightRelease(f: Fighter): void {
    const c = this.ctx, reveal = starlightReveal(f.action!.time);
    if (!reveal.open || reveal.night <= 0) return;
    const lining = STARLIGHT_LINING.map(starlightWorldPoint);
    const [originX, originHeight] = starlightWorldPoint(STARLIGHT_FLASH_ORIGIN);
    c.save();
    c.translate(f.x, combatData.arena.ground - f.y);
    c.scale(f.facing, 1);
    c.beginPath();
    lining.forEach(([x, height], index) => index === 0 ? c.moveTo(x, -height) : c.lineTo(x, -height));
    c.closePath();
    c.clip();
    // Reveal through rotation and fade: the field spins up while the robe opens.
    const spin = f.action!.time * 2.6;
    const cx = lining.reduce((sum, point) => sum + point[0], 0) / lining.length;
    const cy = lining.reduce((sum, point) => sum - point[1], 0) / lining.length;
    const starScale = starlightWorldPoint([0, 100])[1] / 100;
    const stars = STARLIGHT_STARS.map(star => {
      const [x, height] = starlightWorldPoint([star.x, star.y]);
      return { x, y: -height, size: star.size * starScale, speed: star.speed, alpha: star.alpha };
    });
    c.fillStyle = '#fff3c4';
    for (const star of stars) {
      const dx = star.x - cx, dy = star.y - cy;
      const cos = Math.cos(spin * star.speed), sin = Math.sin(spin * star.speed);
      const x = cx + dx * cos - dy * sin, y = cy + dx * sin + dy * cos;
      c.globalAlpha = Math.min(1, reveal.night) * star.alpha;
      c.beginPath();
      c.moveTo(x, y - star.size); c.lineTo(x + star.size * .32, y); c.lineTo(x, y + star.size); c.lineTo(x - star.size * .32, y);
      c.closePath(); c.fill();
      c.fillRect(x - star.size * .9, y - star.size * .12, star.size * 1.8, star.size * .24);
    }
    c.restore();
    if (reveal.wave <= 0) return;
    // The one directional flash: a bounded forward cone that reaches the flash
    // volume and fades on its own contact beat.
    const reach = STARLIGHT_FLASH_REACH * Math.min(1.08, reveal.wave);
    const alpha = reveal.wave >= 1 ? Math.max(0, 1 - (reveal.wave - 1) / .08) * .55 : Math.min(.55, reveal.wave * .8);
    if (alpha <= 0) return;
    c.save();
    c.translate(f.x + f.facing * originX, combatData.arena.ground - f.y - originHeight);
    c.scale(f.facing, 1);
    const beam = c.createLinearGradient(0, 0, reach, 0);
    beam.addColorStop(0, `rgba(255,246,205,${alpha})`);
    beam.addColorStop(1, 'rgba(255,246,205,0)');
    c.fillStyle = beam;
    c.beginPath();
    c.moveTo(0, -18); c.lineTo(reach, -STARLIGHT_FLASH_SPREAD); c.lineTo(reach, STARLIGHT_FLASH_SPREAD); c.lineTo(0, 18);
    c.closePath(); c.fill();
    c.restore();
  }
  /**
   * The eye-level blindness cue (#1184): a small fading star orbit anchored to
   * the blinded fighter's own head envelope, so it follows the target through
   * movement, crouching and side changes and disappears when the status ends.
   */
  private blindOrbit(s: Fight, id: 'player' | 'worker'): void {
    const c = this.ctx, f = s[id], character = s.match[id === 'player' ? 'p1' : 'p2'];
    const hurt = fighterGeometry(f, fighterControlFamily(character, this.fighters) === 'worker', this.catalog(), character, this.fighters).hurt;
    if (!hurt.length) return;
    const head = hurt.reduce((best, box) => box.top > best.top ? box : best);
    const x = (head.left + head.right) / 2, y = combatData.arena.ground - (head.top - (head.top - head.bottom) * .32);
    const alpha = Math.min(1, f.blind / .35) * .9;
    const turn = this.reducedMotion ? 0 : s.time * 5.2;
    c.save();
    c.translate(x, y);
    c.fillStyle = '#fff3c4';
    for (let i = 0; i < 6; i++) {
      const angle = turn + i * Math.PI / 3;
      const sx = Math.cos(angle) * 46, sy = Math.sin(angle) * 15;
      c.globalAlpha = alpha * (.55 + .45 * Math.cos(angle));
      c.beginPath();
      c.moveTo(sx, sy - 7); c.lineTo(sx + 2.2, sy); c.lineTo(sx, sy + 7); c.lineTo(sx - 2.2, sy);
      c.closePath(); c.fill();
      c.fillRect(sx - 6, sy - .9, 12, 1.8);
    }
    c.restore();
  }
  private workerCue(f: Fighter): void {
    const a = f.action, c = this.ctx;
    if (!a || f.hp <= 0 || f.reaction) return;
    const { cel, index } = celAt(a.kind, a.time, this.catalog()), winding = cel.phase === 'windup';
    if (!['thrust', 'sweep', 'spin', 'overhead', 'shove', 'lowHigh'].includes(a.kind)) return;
    c.save(); c.translate(f.x, combatData.arena.ground - f.y); c.scale(f.facing, 1);
    const height = a.kind === 'sweep' || a.kind === 'lowHigh' && index < 3 ? -65
      : a.kind === 'overhead' || a.kind === 'lowHigh' ? -525 : -330;
    c.strokeStyle = winding ? '#ffe0a6' : '#edb892'; c.lineWidth = winding ? 4 : 3;
    if (a.kind === 'spin') {
      c.globalAlpha = winding ? .8 : .45;
      for (const y of [height, -15]) {
        c.beginPath(); c.ellipse(0, y, winding ? 150 : 270, winding ? 35 : 65, 0, .15, Math.PI * 1.8); c.stroke();
      }
    } else if (winding) {
      c.beginPath(); c.moveTo(80, height); c.lineTo(130, height); c.lineTo(116, height - 12); c.moveTo(130, height); c.lineTo(116, height + 12); c.stroke();
    }
    c.restore();
  }
  private guard(f: Fighter): void {
    if (!f.blocking && f.reaction !== 'guard') return;
    const c = this.ctx, height = f.crouch ? 150 : 365;
    c.save(); c.translate(f.x, combatData.arena.ground - f.y); c.scale(f.facing, 1);
    c.strokeStyle = '#9df1ff'; c.fillStyle = '#52b7dc24'; c.lineWidth = 5;
    c.beginPath(); c.ellipse(70, -height, 65, f.crouch ? 75 : 110, 0, -Math.PI / 2, Math.PI / 2);
    c.closePath(); c.fill(); c.stroke(); c.restore();
  }
  /**
   * Angelika's Hot Set spikes (#1180): the twelve registered spike silhouettes
   * protrude from the load-pose sockets during the readable reveal, then fly
   * from the release sockets with each track's fixed size, tilt and heading.
   * Everything reads the readonly state, so pause, hitstop and restored moments
   * draw the same spikes in the same places.
   */
  private hotSetSpikes(s: Fight): void {
    const c = this.ctx, images = this.assets.angelikaHotSetSpikes, manifest = this.assets.manifest.angelikaHotSetSpikes;
    if (!images?.length || !manifest?.length) return;
    const indexOf = (variant: string): number => variant === 'short' ? 0 : variant === 'silver' ? 1 : variant === 'warm' ? 2 : -1;
    for (const slot of ['player', 'worker'] as const) {
      const f = s[slot];
      const reveals = hotSetRevealTracks(f);
      for (const reveal of reveals) {
        const index = indexOf(reveal.track.variant), frame = manifest[index], image = images[index];
        if (!frame || !image) continue;
        const drawW = reveal.length, drawH = frame.height * frame.scale * (drawW / (frame.width * frame.scale));
        const shown = Math.max(0, Math.min(drawW, reveal.fraction * drawW));
        if (shown <= 0) continue;
        c.save();
        c.translate(f.x, combatData.arena.ground - f.y);
        c.scale(f.facing, 1);
        c.translate(reveal.socket.ahead, -reveal.socket.height);
        c.rotate(-reveal.track.angle * Math.PI / 180);
        c.beginPath(); c.rect(0, -drawH, shown + 1, drawH * 2); c.clip();
        c.drawImage(image, shown - drawW, -drawH / 2, drawW, drawH);
        c.restore();
      }
    }
    for (const owner of ['player', 'worker'] as const) {
      const group = s.hotSet.groups[owner];
      if (!group) continue;
      for (const spike of group.spikes) {
        const index = indexOf(spike.variant), frame = manifest[index], image = images[index];
        if (!frame || !image) continue;
        const mult = spike.length / (frame.width * frame.scale);
        c.save();
        c.translate(spike.x, combatData.arena.ground - spike.y);
        c.scale(group.facing, 1);
        c.rotate(-spike.angle * Math.PI / 180);
        c.scale(mult, mult);
        c.drawImage(image, -frame.anchorX, -frame.anchorY, frame.width, frame.height);
        c.restore();
      }
    }
  }
  /**
   * Grandma's shared tartan trolley (#1137): the standalone cart sprite follows
   * the live `grandmaTrolleyRide` cel at the staged gear offset ahead of the
   * rider root, from mount through ride and braking to the parked cart beside
   * the returned stance. An interrupted action clears the prop with the action.
   */
  private trolleys(s: Fight): void {
    const c = this.ctx;
    const registration = TROLLEY_PROPS.cart;
    const images = this.assets[registration.set];
    const frame = this.assets.manifest[registration.set][0];
    if (!images?.length || !frame) return;
    const draw = (x: number, facing: number): void => {
      c.save();
      c.translate(x, combatData.arena.ground);
      c.scale(facing, 1);
      c.scale(frame.scale, frame.scale);
      c.drawImage(images[0], -frame.anchorX, -frame.anchorY, frame.width, frame.height);
      c.restore();
    };
    for (const slot of ['player', 'worker'] as const) {
      const f = s[slot], route = s.trolley.wraps[slot];
      // The independent Trolley Wrap cart owns its world floor socket across
      // outbound, off-screen transit, return and catch. While a wrap action is
      // still in its push windup, the same cart is staged ahead of its owner
      // at the shared launch offset until the route takes over.
      if (route) { draw(route.x, route.facing); continue; }
      if (f.action?.kind === 'grandmaTrolleyWrap' && f.hp > 0) {
        draw(f.x + f.facing * combatData.projectile.trolleyWrap.launchAhead, f.facing);
        continue;
      }
      const prop = trolleyPropForFighter(f, this.catalog());
      if (!prop) continue;
      draw(f.x + f.facing * prop.offsetX, f.facing);
    }
  }
  /**
   * Grandma's shared umbrella prop (#1139): the closed/open sprites follow the
   * live `grandmaUmbrellaPop` cel around the same hand grip socket, proving the
   * handle stays put through the bloom and fold-away. An interrupted action
   * clears the prop with the action; a future away slot can hide it too.
   */
  private umbrellas(s: Fight): void {
    const c = this.ctx;
    for (const slot of ['player', 'worker'] as const) {
      const f = s[slot];
      const route = s.umbrellaBoomerang.routes[slot];
      // The independent boomerang prop is the shared closed umbrella at its
      // world center socket while outbound or inbound; the caught prop follows
      // the catch gesture cell through umbrellaPropForFighter below.
      if (route && route.phase !== 'catch') {
        const registration = UMBRELLA_PROPS.closed;
        const images = this.assets[registration.set];
        const frame = this.assets.manifest[registration.set][0];
        if (images?.length && frame) {
          const center = registration.sockets.center ?? registration.grip;
          c.save();
          c.translate(route.x, combatData.arena.ground - route.y);
          c.scale(route.facing, 1);
          c.rotate(-route.angle * Math.PI / 180);
          c.scale(frame.scale, frame.scale);
          c.drawImage(images[0], -center[0], -center[1], frame.width, frame.height);
          c.restore();
        }
        continue;
      }
      const prop = umbrellaPropForFighter(f, this.catalog(), route);
      if (!prop) continue;
      const registration = UMBRELLA_PROPS[prop.prop];
      const images = this.assets[registration.set];
      const frame = this.assets.manifest[registration.set][0];
      if (!images?.length || !frame) continue;
      const poseFrame = calibrateGrandmaFrame('grandma', this.assets.manifest[prop.clip][prop.pose]!);
      const gripX = (prop.grip[0] - poseFrame.anchorX) * poseFrame.scale;
      const gripY = (poseFrame.anchorY - prop.grip[1]) * poseFrame.scale;
      c.save();
      c.translate(f.x, combatData.arena.ground - f.y);
      c.scale(f.facing, 1);
      c.translate(gripX, -gripY);
      c.rotate(-prop.rotation * Math.PI / 180);
      c.scale(prop.bloom, 1);
      c.scale(frame.scale, frame.scale);
      c.drawImage(images[0], -frame.anchorX, -frame.anchorY, frame.width, frame.height);
      c.restore();
    }
  }
  /**
   * Case Closed (#733): the held folder during the approved windup and every flying
   * pass. Both read the readonly state, so pause, hitstop and a restored moment show
   * the prop exactly where the model keeps it.
   */
  private folders(s: Fight): void {
    for (const slot of ['player', 'worker'] as const) {
      const f = s[slot], action = f.action;
      if (action?.kind !== 'folder' || f.hp <= 0 || f.reaction) continue;
      const { cel, elapsed } = celAt('folder', action.time, this.catalog());
      if (cel.phase !== 'windup') continue;
      const held = folderHeldPose(elapsed / cel.duration);
      this.folderProp(f.x + f.facing * held.ahead, combatData.arena.ground - f.y - held.height, f.facing, held.angle, held.foreshorten);
    }
    for (const folder of s.folder.active) {
      const spin = folderSpin(folder.age / folderFlightSeconds);
      this.folderProp(folder.x, combatData.arena.ground - folder.y, folder.facing, spin.angle, spin.foreshorten);
    }
  }
  /**
   * The flying dirt clod (#261): the approved standalone VFX sprite at its world position, mirrored
   * by the launch facing and tilted along the current velocity. Drawn from the readonly state, so
   * pause and mid-flight moments show it exactly where the model keeps it.
   */
  /**
   * The queue barrier zone (#1037): a floor mark and a vertical barrier bar
   * at the barrier's world position. Drawn from the readonly state.
   */
  private queueBarrier(d: { x: number; age: number; resolved: boolean; resolvedAt: number | null }): void {
    const c = this.ctx;
    c.save();
    c.translate(d.x, combatData.arena.ground);
    // The visible phases (#1080): the floor mark stays through all of them —
    // warning, lit barrier, then a short fade after the contact resolved.
    const fade = d.resolved
      ? Math.max(0, 1 - (d.age - (d.resolvedAt ?? d.age)) / combatData.projectile.queue.fade)
      : 1;
    c.fillStyle = `rgba(180, 150, 120, ${0.35 * fade})`;
    c.beginPath();
    c.ellipse(0, 0, 50, 10, 0, 0, Math.PI * 2);
    c.fill();
    if (d.resolved) {
      const alpha = 0.7 * fade;
      if (alpha > 0.02) {
        c.fillStyle = `rgba(200, 170, 140, ${alpha})`;
        c.fillRect(-12, -160, 24, 160);
        c.strokeStyle = `rgba(180, 140, 100, ${0.9 * fade})`;
        c.strokeRect(-12, -160, 24, 160);
      }
    } else {
      c.fillStyle = 'rgba(200, 170, 140, 0.7)';
      c.fillRect(-12, -160, 24, 160);
      c.strokeStyle = 'rgba(180, 140, 100, 0.9)';
      c.strokeRect(-12, -160, 24, 160);
    }
    c.restore();
  }
  /**
   * The pending cast's floor warning (#1080): the floor mark shows at the
   * future barrier spot while the cast is still starting up, before any
   * contact can resolve.
   */
  private queuePending(d: { x: number }): void {
    const c = this.ctx;
    c.save();
    c.translate(d.x, combatData.arena.ground);
    c.fillStyle = 'rgba(180, 150, 120, 0.3)';
    c.beginPath();
    c.ellipse(0, 0, 50, 10, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }
  private clod(d: DeepReadonly<Fight['dirtFlick']['active'][number]>): void {
    const c = this.ctx, frame = this.assets.manifest.dirtClod[0];
    c.save();
    c.translate(d.x, combatData.arena.ground - d.y);
    c.scale(d.facing, 1);
    c.rotate(Math.atan2(-d.vy, d.vx * d.facing));
    c.scale(frame.scale, frame.scale);
    c.drawImage(this.assets.dirtClod[0], -frame.anchorX, -frame.anchorY, frame.width, frame.height);
    c.restore();
  }
  /** The direction moves the ticket, never the printed number. The slanted left
   * edge clears the thumb above the first 1 without cutting into its foot. */
  private ticket(d: DeepReadonly<Fight['ticket']['active'][number]>): void {
    const c = this.ctx, frame = this.assets.manifest.ticketProjectile[0];
    c.save();
    c.translate(d.x, combatData.arena.ground - d.y);
    c.scale(this.outputMirrored ? -frame.scale : frame.scale, frame.scale);
    c.translate(-frame.anchorX, -frame.anchorY);
    const { x, y, w, h } = ticketSheet;
    const scale = frame.width / w;
    c.scale(scale, scale);
    c.beginPath();
    c.moveTo(34, 0); c.lineTo(w - 6, 0); c.lineTo(w, 6);
    c.lineTo(w, h - 6); c.lineTo(w - 6, h); c.lineTo(5, h); c.lineTo(0, h - 5);
    c.lineTo(25, 115); c.closePath(); c.clip();
    c.drawImage(this.assets.ticketProjectile[0], x, y, w, h, 0, 0, w, h);
    c.restore();
  }

  /** The plate, its lettering and the light from the lamp stay in the same space. */
  private enterPlateSpace(): void {
    if (!this.outputMirrored) return;
    const c = this.ctx;
    c.save();
    c.translate(logicalArena.width, 0);
    c.scale(-1, 1);
  }

  private drawPlate(removeShovel = false): void {
    const c = this.ctx;
    this.enterPlateSpace();
    c.drawImage(this.assets.arena, 0, 0, logicalArena.width, logicalArena.height);
    if (removeShovel) emptyShovelSpot(c, this.assets.arena);
    if (this.outputMirrored) c.restore();
  }

  /**
   * Grandma's stool prop (#1142): one approved drawing at its registered center
   * socket anchor and constant world scale, rotated by its tumble angle around
   * that center. Drawn from readonly ground or flight state so pause, hitstop
   * and restored moments place it identically.
   */
  private stool(x: number, y: number, angle: number, facing: 1 | -1): void {
    const c = this.ctx, frame = this.assets.manifest.stoolProjectile[0];
    if (!frame || !this.assets.stoolProjectile[0]) return;
    c.save();
    c.translate(x, combatData.arena.ground - y);
    c.scale(facing, 1);
    c.rotate(angle);
    c.scale(frame.scale, frame.scale);
    c.drawImage(this.assets.stoolProjectile[0], -frame.anchorX, -frame.anchorY, frame.width, frame.height);
    c.restore();
  }
  /**
   * The flying brick (#891): the approved chipped masonry prop at its world
   * position, mirrored by the launch facing and spinning around its pinned
   * center anchor at one constant rate. Drawn from the readonly state, so
   * pause, hitstop and mid-flight moments show it exactly where the model
   * keeps it.
   */
  private brick(d: DeepReadonly<Fight['brickToss']['active'][number]>): void {
    const c = this.ctx, frame = this.assets.manifest.animatorBrick[0];
    c.save();
    c.translate(d.x, combatData.arena.ground - d.y);
    c.scale(d.facing, 1);
    c.rotate(d.age * 9.5);
    c.scale(frame.scale, frame.scale);
    c.drawImage(this.assets.animatorBrick[0], -frame.anchorX, -frame.anchorY, frame.width, frame.height);
    c.restore();
  }
  /**
   * The Normie Nightmare wave (#970): the three expanding crescents of one
   * release, formed entirely from the approved inverted crosses. Every cross
   * is a pure function of the wave's age, its committed facing and the release
   * root, so pause, hitstop, a restored moment and a replay all show the same
   * spread; the crosses keep their approved orientation in both facings and
   * only the direction mirrors. A cross draws at its layout factor against the
   * base cross the manifest scale carries.
   */
  /**
   * The Bandit's low floor shockwave layer (#1126): the approved wave drawing on the floor
   * plane at its committed position and facing, drawn from readonly state so pause, hitstop
   * and restored moments place it identically. Drawn in the low floor layer before fighters
   * so wave pixels never cover legs or knuckles.
   */
  /** Cosmetic Floor slab floor dressing (#1129): crack and pry chips on the floor plane before fighters.
   * Pure function of live cast action state; an interrupted cast leaves no mark and floor collision stays flat. */
  private banditTileFloorLayer(s: Fight): void {
    const c = this.ctx, fx = this.assets.banditFloorTileFx, manifest = this.assets.manifest.banditFloorTileFx;
    const crackImage = fx?.[1], chipsImage = fx?.[2];
    const crackFrame = manifest?.[1], chipsFrame = manifest?.[2];
    if (!crackImage || !chipsImage || !crackFrame || !chipsFrame) return;
    for (const mark of banditTileCracks(s)) {
      if (mark.alpha <= 0) continue;
      c.save();
      c.translate(mark.x, combatData.arena.ground);
      c.globalAlpha = mark.alpha;
      c.scale(crackFrame.scale, crackFrame.scale);
      c.drawImage(crackImage, -crackFrame.anchorX, -crackFrame.anchorY, crackFrame.width, crackFrame.height);
      c.restore();
    }
    for (const chips of banditTileGrabChips(s)) {
      if (chips.alpha <= 0) continue;
      c.save();
      c.translate(chips.x, combatData.arena.ground);
      c.globalAlpha = chips.alpha;
      c.scale(chipsFrame.scale, chipsFrame.scale);
      c.drawImage(chipsImage, -chipsFrame.anchorX, -chipsFrame.anchorY, chipsFrame.width, chipsFrame.height);
      c.restore();
    }
  }
  /** Independent Floor slab projectiles and their shatter chips (#1129): approved slab sprite at fixed
   * world scale and committed facing (no spin or zoom), drawn from readonly state so pause, hitstop,
   * restored moments and replays place the slab identically. */
  private banditSlabs(s: Fight): void {
    const images = this.assets.banditFloorTileFx, manifest = this.assets.manifest.banditFloorTileFx;
    const slabImage = images?.[0], chipsImage = images?.[2];
    const slabFrame = manifest?.[0], chipsFrame = manifest?.[2];
    if (!slabImage || !chipsImage || !slabFrame || !chipsFrame) return;
    const c = this.ctx, tuning = combatData.projectile.banditTile;
    for (const tile of s.banditTile.active) {
      if (!tile.resolved) {
        c.save();
        c.translate(tile.x, combatData.arena.ground - tile.y);
        c.scale(tile.facing, 1);
        c.scale(slabFrame.scale, slabFrame.scale);
        c.drawImage(slabImage, -slabFrame.anchorX, -slabFrame.anchorY, slabFrame.width, slabFrame.height);
        c.restore();
        continue;
      }
      const alpha = tile.resolvedAt !== null ? Math.max(0, 1 - (tile.age - tile.resolvedAt) / Math.max(tuning.fade, 1e-6)) : 0;
      if (alpha <= 0) continue;
      c.save();
      c.translate(tile.x, combatData.arena.ground - tile.y);
      c.globalAlpha = alpha;
      c.scale(chipsFrame.scale, chipsFrame.scale);
      c.drawImage(chipsImage, -chipsFrame.anchorX, -chipsFrame.anchorY, chipsFrame.width, chipsFrame.height);
      c.restore();
    }
  }
  private groundWaves(s: Fight): void {
    const images = this.assets.banditWaveFx, frame = this.assets.manifest.banditWaveFx?.[0];
    if (!images?.length || !frame) return;
    const c = this.ctx, tuning = combatData.projectile.banditWave;
    for (const wave of s.banditWave.active) {
      const alpha = wave.resolved && wave.resolvedAt !== null
        ? Math.max(0, 1 - (wave.age - wave.resolvedAt) / Math.max(tuning.fade, 1e-6)) : 1;
      if (alpha <= 0) continue;
      c.save();
      c.translate(wave.x, combatData.arena.ground);
      c.globalAlpha = alpha;
      c.scale(wave.facing, 1);
      c.scale(frame.scale, frame.scale);
      c.drawImage(images[0], -frame.anchorX, -frame.anchorY, frame.width, frame.height);
      c.restore();
    }
  }
  /** The Bandit's locked Sky Belly landing marker (#1127): drawn on the floor plane before fighters
   * from readonly action state, at the snapshotted landing X, until touchdown. */
  private skyBellyFloorMarkers(s: Fight): void {
    const c = this.ctx;
    for (const f of [s.player, s.worker]) {
      const marker = skyBellyMarker(f, this.catalog());
      if (!marker) continue;
      const rx = SKY_BELLY_MARKER_RADIUS, ry = rx * 0.21;
      c.save();
      c.translate(marker.x, combatData.arena.ground + 2);
      // Soft outer halo makes the locked area read on dark and warm floor textures alike.
      c.beginPath(); c.ellipse(0, 0, rx + 18, (rx + 18) * 0.21, 0, 0, Math.PI * 2);
      c.fillStyle = `rgba(255, 220, 120, ${0.1 + marker.progress * 0.12})`; c.fill();
      // Main locked danger ellipse: dark casing plus bright warm-gold core and readable fill.
      c.beginPath(); c.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      c.fillStyle = `rgba(255, 214, 110, ${0.24 + marker.progress * 0.12})`; c.fill();
      c.lineWidth = 9; c.strokeStyle = '#1b1216'; c.stroke();
      c.lineWidth = 4.5; c.strokeStyle = '#ffe08a'; c.stroke();
      // Side ticks outside the ellipse remain visible beside the target's boots.
      c.lineCap = 'round';
      for (const side of [-1, 1]) {
        c.beginPath(); c.moveTo(side * (rx + 10), -ry * 0.75); c.lineTo(side * (rx + 10), ry * 0.45);
        c.lineWidth = 7; c.strokeStyle = '#1b1216'; c.stroke();
        c.lineWidth = 3.5; c.strokeStyle = '#ffe08a'; c.stroke();
      }
      // Inner countdown ellipse tightens toward the locked point as touchdown approaches.
      const inner = Math.max(14, rx * (1 - marker.progress * 0.72));
      c.beginPath(); c.ellipse(0, 0, inner, inner * 0.21, 0, 0, Math.PI * 2);
      c.lineWidth = 2.5; c.strokeStyle = this.reducedMotion ? 'rgba(255, 243, 196, 0.9)' : `rgba(255, 243, 196, ${0.45 + marker.progress * 0.45})`;
      c.stroke();
      c.restore();
    }
  }
  /** The approved landing-dust layer of Sky Belly (#1127): visual-only puff tail from touchdown on the action clock. */
  private skyBellyDustLayer(s: Fight): void {
    const images = this.assets.banditDustFx, frame = this.assets.manifest.banditDustFx?.[0];
    if (!images?.length || !frame) return;
    const c = this.ctx;
    for (const f of [s.player, s.worker]) {
      const dust = skyBellyDust(f, this.catalog());
      if (!dust) continue;
      c.save();
      c.globalAlpha = Math.max(0, 1 - dust.age / SKY_BELLY_DUST_SECONDS);
      c.translate(dust.x, combatData.arena.ground + 4);
      c.scale(frame.scale, frame.scale);
      c.drawImage(images[0], -frame.anchorX, -frame.anchorY, frame.width, frame.height);
      c.restore();
    }
  }
  private screamWaves(s: Fight): void {
    const images = this.assets.sliderScreamCross, frame = this.assets.manifest.sliderScreamCross[0];
    if (!images?.length) return;
    const c = this.ctx;
    for (const wave of s.scream.waves) {
      for (const cross of screamWaveCrosses(wave)) {
        c.save();
        c.translate(cross.x, combatData.arena.ground - cross.height);
        c.globalAlpha = cross.alpha;
        c.scale(frame.scale * cross.size, frame.scale * cross.size);
        c.drawImage(images[0], -frame.anchorX, -frame.anchorY, frame.width, frame.height);
        c.restore();
      }
    }
    c.globalAlpha = 1;
  }
  /**
   * The Officer's muzzle flash (#643): the approved warm star with a bright core,
   * anchored at the registered muzzle and rotated to the fired line, so the
   * descending aim angles down with its slope and the facing mirrors it. The
   * host's clock fades it; reduced motion keeps the same shape smaller.
   */
  private muzzleFlash(flash: ActiveFlash): void {
    const c = this.ctx, fade = Math.max(0, flash.life / flash.max), grow = 1 + (1 - fade) * .25;
    c.save();
    c.translate(flash.x, flash.y);
    c.rotate(Math.atan2(flash.dy, flash.dx));
    c.scale(flash.size * grow, flash.size * grow);
    c.globalAlpha = fade;
    c.globalCompositeOperation = 'lighter';
    const halo = c.createRadialGradient(6, 0, 1, 6, 0, 30);
    halo.addColorStop(0, 'rgba(255,188,104,.8)');
    halo.addColorStop(.5, 'rgba(255,146,62,.34)');
    halo.addColorStop(1, 'rgba(255,120,40,0)');
    c.fillStyle = halo;
    c.beginPath(); c.arc(6, 0, 30, 0, Math.PI * 2); c.fill();
    // Tapered petals around the core: one long downrange spike and shorter side rays.
    c.fillStyle = '#ffd98f';
    for (const [angle, length, width] of [[0, 46, 9], [.52, 27, 7], [-.52, 27, 7], [1.06, 15, 5], [-1.06, 15, 5], [Math.PI, 9, 4]] as const) {
      c.save(); c.rotate(angle);
      c.beginPath(); c.moveTo(5, 0);
      c.quadraticCurveTo(length * .5, width, length, 0);
      c.quadraticCurveTo(length * .5, -width, 5, 0);
      c.fill(); c.restore();
    }
    c.fillStyle = '#fff1b8';
    for (const [angle, length, width] of [[0, 27, 5], [.5, 14, 4], [-.5, 14, 4]] as const) {
      c.save(); c.rotate(angle);
      c.beginPath(); c.moveTo(3, 0);
      c.quadraticCurveTo(length * .5, width, length, 0);
      c.quadraticCurveTo(length * .5, -width, 3, 0);
      c.fill(); c.restore();
    }
    const core = c.createRadialGradient(1, 0, 0, 1, 0, 11);
    core.addColorStop(0, '#fffdf3');
    core.addColorStop(.55, '#ffedb0');
    core.addColorStop(1, 'rgba(255,210,120,0)');
    c.fillStyle = core;
    c.beginPath(); c.arc(1, 0, 11, 0, Math.PI * 2); c.fill();
    c.restore();
  }
  /**
   * Released Officer shots (#732, #828): a compact light-core bullet with a dark
   * contrast rim and a short warm trail on its fixed launch line. Both are drawn
   * from readonly flight state; the trail never exceeds travelled path length.
   * Reduced motion keeps the same crisp head without the trail.
   */
  private shotTracers(s: Fight): void {
    if (!s.shot.active.length) return;
    const c = this.ctx;
    for (const shot of s.shot.active) {
      const x = shot.x, y = combatData.arena.ground - shot.y;
      const drop = shot.kind === 'shot' ? 0 : combatData.shot.down.slope;
      const norm = Math.hypot(1, drop);
      const dx = shot.facing / norm, dy = drop / norm;
      const trailLength = shotTrailLength(shot.distance, drop, this.reducedMotion);
      c.save();
      c.translate(x, y);
      c.rotate(Math.atan2(dy, dx));
      if (trailLength > 0) {
        const backing = c.createLinearGradient(-trailLength, 0, 0, 0);
        backing.addColorStop(0, 'rgba(61,31,24,0)');
        backing.addColorStop(.6, 'rgba(61,31,24,.45)');
        backing.addColorStop(1, 'rgba(61,31,24,.78)');
        c.fillStyle = backing;
        c.beginPath(); c.moveTo(-trailLength, 0); c.lineTo(0, -4); c.lineTo(0, 4); c.closePath(); c.fill();
        const trail = c.createLinearGradient(-trailLength, 0, 0, 0);
        trail.addColorStop(0, 'rgba(255,145,55,0)');
        trail.addColorStop(.55, 'rgba(255,177,80,.5)');
        trail.addColorStop(1, 'rgba(255,225,145,.95)');
        c.fillStyle = trail;
        c.beginPath(); c.moveTo(-trailLength, 0); c.lineTo(0, -1.8); c.lineTo(0, 1.8); c.closePath(); c.fill();
      }
      c.globalCompositeOperation = 'lighter';
      const halo = c.createRadialGradient(0, 0, 0, 0, 0, this.reducedMotion ? 6 : 10);
      halo.addColorStop(0, 'rgba(255,244,200,.9)');
      halo.addColorStop(.45, 'rgba(255,190,90,.55)');
      halo.addColorStop(1, 'rgba(255,150,60,0)');
      c.fillStyle = halo;
      c.beginPath(); c.arc(0, 0, this.reducedMotion ? 6 : 10, 0, Math.PI * 2); c.fill();
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = '#3b241f';
      c.beginPath(); c.arc(0, 0, 4.4, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#ffcc77';
      c.beginPath(); c.arc(0, 0, 3.2, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#fffdf0';
      c.beginPath(); c.arc(0, 0, 1.9, 0, Math.PI * 2); c.fill();
      c.restore();
    }
  }
  private boxes(s: Fight): void {
    const c = this.ctx;
    c.save(); c.lineWidth = 2;
    for (const f of [s.worker, s.player]) {
      const character = s.match[f === s.worker ? 'p2' : 'p1'], isWorker = character === 'worker';
      const boxerBodyJab = boxerBodyJabForSlot(s, f === s.worker ? 'worker' : 'player', this.catalog(), this.fighters);
      const geometry = fighterGeometry(f, isWorker, this.catalog(), character, this.fighters, boxerBodyJab);
      for (const kind of ['hurt', 'hit'] as const) {
        c.strokeStyle = kind === 'hit' ? '#ff4264' : '#42e8ef';
        c.fillStyle = kind === 'hit' ? '#ff426433' : '#42e8ef18';
        for (const b of geometry[kind]) {
          c.fillRect(b.left, combatData.arena.ground - b.top, b.right - b.left, b.top - b.bottom);
          c.strokeRect(b.left, combatData.arena.ground - b.top, b.right - b.left, b.top - b.bottom);
        }
      }
      // The clod's real target zones (#261): the same face boxes the contact check reads, mirrored with the fighter.
      c.strokeStyle = '#ffd166'; c.fillStyle = '#ffd16622';
      for (const b of fighterFaceZones(f, isWorker, this.catalog(), character, this.fighters)) {
        c.fillRect(b.left, combatData.arena.ground - b.top, b.right - b.left, b.top - b.bottom);
        c.strokeRect(b.left, combatData.arena.ground - b.top, b.right - b.left, b.top - b.bottom);
      }
    }
    // The projectile itself as one circle, mirrored or not: its radius is the contact radius of the model.
    c.strokeStyle = '#e0a370'; c.fillStyle = '#e0a37033';
    for (const clod of s.dirtFlick.active) {
      c.beginPath();
      c.arc(clod.x, combatData.arena.ground - clod.y, combatData.projectile.dirtFlick.radius, 0, Math.PI * 2);
      c.fill(); c.stroke();
    }
    // The folder's real contact disc (#733), the same radius its sweep reads.
    c.strokeStyle = '#d8b56a'; c.fillStyle = '#d8b56a22';
    for (const folder of s.folder.active) {
      c.beginPath();
      c.arc(folder.x, combatData.arena.ground - folder.y, combatData.folder.radius, 0, Math.PI * 2);
      c.fill(); c.stroke();
    }
    // The brick's real contact disc (#891), the same radius its sweep reads.
    c.strokeStyle = '#a85832'; c.fillStyle = '#a8583222';
    for (const brick of s.brickToss.active) {
      c.beginPath();
      c.arc(brick.x, combatData.arena.ground - brick.y, combatData.brickToss.radius, 0, Math.PI * 2);
      c.fill(); c.stroke();
    }
    c.font = 'bold 18px Arial'; c.textAlign = 'left';
    c.fillStyle = '#42e8ef'; c.fillText('ГОЛУБОЙ — УЯЗВИМОСТЬ', 48, 150);
    c.fillStyle = '#ff4264'; c.fillText('КРАСНЫЙ — УДАР', 48, 176);
    c.fillStyle = '#ffd166'; c.fillText('ЯНТАРНЫЙ — ЛИЦО', 48, 202);
    c.fillStyle = '#e0a370'; c.fillText('КОРИЧНЕВЫЙ — КОМОК', 48, 228);
    c.restore();
  }
  /**
   * PvP seat plates (#290): world-anchored under each seat's own fighter, drawn
   * inside the world transform so camera, shake and letterbox apply exactly as
   * to the scene, clamped into the visible window, and always static (reduced
   * motion adds nothing). Ink-bordered seat-color plates with the seat text —
   * the small version of the versus HUD badges; P1/P2 are the same marks in
   * every locale, so no i18n lookup joins the draw path. A viewport that would
   * shrink the text under the screen floor lifts the whole plate (#310).
   */
  private drawSeatMarkers(s: Fight, view: ViewTransform): void {
    const flight = s.transfer ? { victim: s.transfer.victim, progress: s.transfer.time / s.transfer.duration } : null;
    // CSS px per logical arena px from the live layout; 0 keeps the plain size.
    const cssWidth = this.ctx.canvas?.clientWidth ?? 0;
    const scale = seatMarkerCompensation(view.scale, cssWidth > 0 ? cssWidth / logicalArena.width : 0);
    const boxes = arenaSeatMarkers({
      p1: fighterAnchor(s.player, s.ending, flight?.victim === 'player' ? flight.progress : undefined),
      p2: fighterAnchor(s.worker, s.ending, flight?.victim === 'worker' ? flight.progress : undefined),
    }, seatMarkerViewport(view, logicalArena), scale);
    const c = this.ctx, ink = '#171416', skew = -.21, border = 4 * scale, inset = 3 * scale;
    for (const seat of ['p1', 'p2'] as const) {
      const box: SeatMarkerBox = boxes[seat];
      c.save();
      c.translate(box.left + box.width / 2, box.top + box.height / 2);
      c.transform(1, 0, skew, 1, 0, 0);
      c.fillStyle = seat === 'p1' ? '#e4a64c' : '#69a4ba';
      c.strokeStyle = ink; c.lineWidth = border;
      c.fillRect(-box.width / 2 + inset, -box.height / 2 + inset, box.width - inset * 2, box.height - inset * 2);
      c.strokeRect(-box.width / 2 + inset, -box.height / 2 + inset, box.width - inset * 2, box.height - inset * 2);
      c.font = `bold ${SEAT_MARKER.text * scale}px Arial`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = ink;
      c.fillText(seat.toUpperCase(), 0, 2 * scale);
      c.restore();
    }
  }
  draw(s: Fight, showBoxes = false, view: ViewTransform = identityView()): void {
    this.fightState = s;
    const c = this.ctx;
    const { x: shakeX, y: shakeY } = this.shakeOffset();
    c.setTransform(this.raster, 0, 0, this.raster, 0, 0);
    c.clearRect(0, 0, logicalArena.width, logicalArena.height); c.save();
    // Keep the backing plate stationary under both the HUD pan and impact shake.
    this.drawPlate();
    if (shakeX || shakeY) c.translate(shakeX, shakeY);
    c.save();
    c.translate(view.x, view.y); c.scale(view.scale, view.scale);
    this.drawPlate(workerHasShovel(this.assets, s.match));
    if (this.shadows) for (const f of [s.player, s.worker]) {
      if (skyBellyMarker(f, this.catalog())) continue; // The locked landing marker is the floor cue while the body is above it.
      const flying = f.action?.kind === 'grandmaUmbrellaFlight' && f.y > 0;
      const radius = flying ? 145 * Math.max(.55, 1 - f.y / 1400) : 145;
      c.save(); c.translate(f.x, 823); c.scale(1, .19);
      const shadow = c.createRadialGradient(0, 0, 5, 0, 0, radius);
      shadow.addColorStop(0, '#160e22b8'); shadow.addColorStop(1, '#160e2200');
      c.fillStyle = shadow; c.globalAlpha = flying ? Math.max(.28, 1 - f.y / 900) : Math.max(.3, 1 - f.y / 300); c.beginPath(); c.arc(0, 0, radius, 0, Math.PI * 2); c.fill(); c.restore();
    }
    const plan = arenaSlotPlan(s, this.fighters);
    const flight = s.transfer ? { victim: s.transfer.victim, progress: s.transfer.time / s.transfer.duration } : null;
    const dogs = dogSprites(s, this.assets.manifest, this.fighters, this.catalog());
    const hair = hairWhirlSprites(s, this.assets.manifest);
    // The shepherd's ground shadow stays under every depth layer, like the fighters'.
    for (const dog of dogs) {
      c.save(); c.translate(dog.draw.x, 823); c.scale(1, .17);
      const shadow = c.createRadialGradient(0, 0, 3, 0, 0, 120);
      shadow.addColorStop(0, '#160e22a8'); shadow.addColorStop(1, '#160e2200');
      c.fillStyle = shadow; c.beginPath(); c.arc(0, 0, 120, 0, Math.PI * 2); c.fill(); c.restore();
    }
    // The run-through stays behind the victim; the tug meets the shin in front of it.
    this.trolleys(s);
    for (const dog of dogs) if (!dog.front) drawSpriteDraw(c, dog.draw, this.assets);
    for (const lock of hair) if (!lock.front) drawSpriteDraw(c, lock.draw, this.assets);
    // Bandit's floor shockwave stays in the low floor layer beneath fighter silhouettes (#1126).
    this.groundWaves(s);
    this.banditTileFloorLayer(s);
    // Bandit's locked Sky Belly marker sits in the floor layer beneath both silhouettes (#1127).
    this.skyBellyFloorMarkers(s);
    // Placed floor stools sit under Grandma's boots on the seat (#1142).
    for (const owner of ['player', 'worker'] as const) {
      const ground = s.stool.ground[owner];
      if (ground) this.stool(ground.x, ground.y, 0, ground.facing);
    }
    if (s.phase === 'fighting') for (const slot of plan.cues) this.workerCue(s[slot]);
    for (const drawn of plan.order) {
      const progress = flight && flight.victim === drawn.slot ? flight.progress : undefined;
      const descriptor = this.fighters.descriptor(drawn.character);
      const caller = s[drawn.slot];
      const summonCel = descriptor.art.spriteSet === 'officer' && caller.hp > 0 && caller.stun <= 0 && !caller.reaction
        ? officerSummonCel(s.dogSummon, drawn.slot,
          dogCallTiming(s.difficulty, s.match.controllers[drawn.slot === 'player' ? 'p1' : 'p2'] === 'ai')) : null;
      const boxerBodyJab = boxerBodyJabForSlot(s, drawn.slot, this.catalog(), this.fighters);
      const catchPose = trolleyWrapCatchPose(caller, s.trolley.wraps[drawn.slot]);
      const boomerangCatch = umbrellaBoomerangCatchPose(caller, s.umbrellaBoomerang.routes[drawn.slot]);
      this.fighter(caller, drawn.slot, drawn.worker, s.time, s.ending, drawn.changing, progress, drawn.rise, drawn.character, summonCel, boxerBodyJab, catchPose, boomerangCatch);
    }
    this.hotSetSpikes(s);
    for (const dog of dogs) if (dog.front) drawSpriteDraw(c, dog.draw, this.assets);
    for (const lock of hair) if (lock.front) drawSpriteDraw(c, lock.draw, this.assets);
    if (s.phase === 'fighting') { this.guard(s.worker); this.guard(s.player); }
    this.starlight(s);
    for (const clod of s.dirtFlick.active) this.clod(clod);
    for (const ticket of s.ticket.active) this.ticket(ticket);
    for (const flight of s.stool.active) this.stool(flight.x, flight.y, flight.angle, flight.facing);
    for (const owner of ['player', 'worker'] as const) {
      const pending = s.queue.pending[owner];
      if (pending) this.queuePending({ x: s[owner].x + s[owner].facing * combatData.projectile.queue.launchAhead });
    }
    for (const barrier of s.queue.active) this.queueBarrier(barrier);
    for (const brick of s.brickToss.active) this.brick(brick);
    this.banditSlabs(s);
    this.folders(s);
    this.umbrellas(s);
    this.skyBellyDustLayer(s);
    this.screamWaves(s);
    this.shotTracers(s);
    for (const flash of this.flashes) { this.muzzleFlash(flash); flash.fresh = false; flash.pending = 0; flash.pastSpawn = false; }
    const stageExtras = this.assets.arenaEntry.extras ?? [];
    this.enterPlateSpace();
    if (stageExtras.includes('warm-glow')) {
      const glow = c.createRadialGradient(1295, 145, 10, 1295, 145, 160);
      glow.addColorStop(0, '#ffbc6c15'); glow.addColorStop(1, '#ffbc6c00');
      c.fillStyle = glow; c.fillRect(1120, 0, 350, 330);
    }
    if (stageExtras.includes('motes')) {
      c.save(); c.globalAlpha = .24;
      for (let i = 0; i < 22; i++) {
        const x = 850 + (i * 113 + s.time * (5 + i % 4)) % 600;
        const y = 190 + (i * 79 - s.time * 8) % 500;
        c.fillStyle = '#ffd1a4'; c.fillRect(x, y, 1.5, 1.5);
      }
      c.restore();
    }
    if (this.outputMirrored) c.restore();
    for (const p of this.particles) {
      c.globalAlpha = p.life / p.max; c.fillStyle = p.color;
      c.fillRect(p.x, p.y, p.size * 2, p.size); c.globalAlpha = 1;
    }
    for (const page of this.papers) this.paper(page);
    c.textAlign = 'center'; c.font = 'bold italic 24px Arial'; c.lineWidth = 4;
    const sign = this.outputMirrored ? -1 : 1;
    if (this.outputMirrored) { c.save(); c.scale(-1, 1); }
    for (const tag of this.tags) {
      c.globalAlpha = Math.min(1, tag.life * 4); c.strokeStyle = '#301c2a'; c.strokeText(tag.text, sign * tag.x, tag.y);
      c.fillStyle = tag.color; c.fillText(tag.text, sign * tag.x, tag.y);
    }
    // Pure-state Red '9' can heal cue (#1130): derives from serialized heal state on the unfrozen fight clock.
    for (const owner of ['player', 'worker'] as const) {
      const cue = banditNineCanHealCue(s, owner);
      if (!cue || cue.alpha <= 0) continue;
      const cy = combatData.arena.ground - s[owner].y - cue.y;
      c.globalAlpha = cue.alpha; c.strokeStyle = '#1e3024'; c.strokeText(cue.text, sign * cue.x, cy);
      c.fillStyle = '#a8f0b2'; c.fillText(cue.text, sign * cue.x, cy);
    }
    if (this.outputMirrored) c.restore();
    c.globalAlpha = 1;
    if (this.seatMarkers) this.drawSeatMarkers(s, view);
    c.restore();
    const vignette = c.createRadialGradient(800, 430, 340, 800, 430, 1000);
    vignette.addColorStop(0, '#100d1900'); vignette.addColorStop(1, '#160f2266'); c.fillStyle = vignette; c.fillRect(0, 0, logicalArena.width, logicalArena.height);
    if (this.flash > 0 && !this.reducedMotion) { c.fillStyle = `rgba(255,195,145,${this.flash * .8})`; c.fillRect(0, 0, logicalArena.width, logicalArena.height); }
    if (showBoxes) {
      c.save(); c.translate(shakeX, shakeY); c.translate(view.x, view.y); c.scale(view.scale, view.scale);
      this.boxes(s); c.restore();
    }
    c.restore();
  }
}

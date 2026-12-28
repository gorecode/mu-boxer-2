import { combatData } from './combat-data.ts';
import { FIGHTERS, fighterControlFamily, type FighterRegistry } from './fighters.ts';
import { moves as baselineMoves, type MoveCatalog } from './moves.ts';
import { registeredPose } from './pose-registration.ts';
import type { ViewTransform } from './render.ts';
import { screamWaveCrosses } from './scream-wave.ts';
import { boxerBodyJabForSlot } from './matchup-calibration.ts';
import { calibrateGrandmaFrame } from './fighter-scale.ts';
import { UMBRELLA_PROPS, umbrellaPropForFighter } from './umbrella.ts';
import { fighterSprites, spriteDrawBounds, type SpriteManifest } from './sprite.ts';
import type { CharacterId, FightView } from './types.ts';

/** The camera frames the catalog arena: the same view size and fighter bounds. */
export const ARENA = {
  width: combatData.arena.width, height: combatData.arena.height,
  left: combatData.arena.minX, right: combatData.arena.maxX, ground: combatData.arena.ground,
} as const;
const MARGIN = 16;
const STANDING_HALF = 340;
const STANDING_HEIGHT = 640;
const DOWN_HALF = 520;
const DOWN_HEIGHT = 440;
const GROUND_EXTENT = ARENA.ground + 52;

export interface CameraSettings { maxZoom: number; inertia: number }
export interface CameraState { scale: number; left: number; top: number }
export interface Extent { left: number; right: number; top: number; bottom: number }
/** The whole draw fits the canvas, with an additional HUD limit for active silhouettes and cues. */
interface FramingExtent extends Extent { hudTop?: number }
/** Live host framing: drawn envelopes plus the HUD band in logical canvas pixels. */
export interface CameraFraming {
  hudInset: number;
  player: Extent | null;
  worker: Extent | null;
  /** Highest grounded idle drawing in the lineup, independent of the current cel. */
  standingTop?: number;
  cues?: readonly Extent[];
}
const HUD_MARGIN = 8;
const TRACKING_MARGIN = 32;
const FOOT_ROOM = 40;
/** Read-only fighter fields the camera needs; both `Fight` and the host's live view satisfy it. */
export interface CameraFighter { readonly x: number; readonly y: number; readonly hp: number; readonly reaction: string | null; readonly action?: { readonly kind: string; readonly time: number } | null }
export interface CameraFight { readonly player: CameraFighter; readonly worker: CameraFighter }

export const defaultCameraSettings = (): CameraSettings => ({ maxZoom: 1.16, inertia: .18 });

const clamp = (n: number, a: number, b: number): number => Math.max(a, Math.min(b, n));

/**
 * The shared edge/visibility convention (#896): a fighter whose off-screen
 * edge-return flight is live stays out of the framed fight view. The combat
 * camera keeps framing the opponent during the brief hidden interval, so the
 * rendered viewport never chases the departing body and never feeds the
 * viewport state back into gameplay — the convention reads only the simulated
 * action, and the flight's own corridor was validated at the request itself.
 */
function edgeFlightOff(f: CameraFighter): boolean {
  return f.action?.kind === 'animatorEdgeReturn' && f.y > 0;
}

/** Sky Belly (#1127) also leaves the framed view while airborne above the floor so the camera stays on the arena. */
function skyBellyOff(f: CameraFighter): boolean {
  return f.action?.kind === 'banditSkyBelly' && f.y > 0;
}

function offscreenFlightOff(f: CameraFighter): boolean {
  return edgeFlightOff(f) || skyBellyOff(f);
}

function rawExtent(f: CameraFighter): Extent {
  const down = f.hp === 0 || f.reaction === 'down';
  const half = down ? DOWN_HALF : STANDING_HALF;
  const height = down ? DOWN_HEIGHT : STANDING_HEIGHT;
  return { left: f.x - half - MARGIN, right: f.x + half + MARGIN, top: ARENA.ground - f.y - height - MARGIN, bottom: GROUND_EXTENT };
}

function fighterExtent(f: CameraFighter): Extent | null {
  return offscreenFlightOff(f) ? null : rawExtent(f);
}

function mergeExtents(a: Extent, b: Extent): Extent {
  return {
    left: Math.min(a.left, b.left), right: Math.max(a.right, b.right),
    top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom),
  };
}

function fightExtent(s: CameraFight): Extent {
  const a = fighterExtent(s.player), b = fighterExtent(s.worker);
  // Both seats can be inside their own edge-return flight in a mirror match:
  // the framed view falls back to the full pair rather than an empty extent.
  if (a === null && b === null) return mergeExtents(rawExtent({ ...s.player, y: skyBellyOff(s.player) ? 0 : s.player.y }), rawExtent({ ...s.worker, y: skyBellyOff(s.worker) ? 0 : s.worker.y }));
  if (a === null) return b!;
  if (b === null) return a!;
  return mergeExtents(a, b);
}

function framedFighterExtent(f: CameraFighter, drawn: Extent | null | undefined): Extent | null {
  if (offscreenFlightOff(f)) return null;
  if (!drawn) return rawExtent(f);
  return {
    left: drawn.left - MARGIN, right: drawn.right + MARGIN,
    top: drawn.top, bottom: drawn.bottom,
  };
}

function framingExtent(s: CameraFight, framing: CameraFraming): FramingExtent {
  const a = framedFighterExtent(s.player, framing.player);
  const b = framedFighterExtent(s.worker, framing.worker);
  let extent: Extent;
  if (a === null && b === null) {
    extent = mergeExtents(
      framedFighterExtent({ ...s.player, action: null, y: skyBellyOff(s.player) ? 0 : s.player.y }, framing.player)!,
      framedFighterExtent({ ...s.worker, action: null, y: skyBellyOff(s.worker) ? 0 : s.worker.y }, framing.worker)!,
    );
  } else if (a === null) extent = b!;
  else if (b === null) extent = a;
  else extent = mergeExtents(a, b);
  // A launched victim still fits the whole canvas. Its flight does not pull
  // the active fighters and their cues down when it passes behind the HUD.
  let hudTop = Math.min(
    a && !(s.player.reaction === 'down' && s.player.y > 0) ? a.top : ARENA.ground,
    b && !(s.worker.reaction === 'down' && s.worker.y > 0) ? b.top : ARENA.ground,
  );
  for (const cue of framing.cues ?? []) {
    extent = mergeExtents(extent, cue);
    hudTop = Math.min(hudTop, cue.top);
  }
  return { ...extent, hudTop };
}

function activeExtent(fight: CameraFight, framing?: CameraFraming): FramingExtent {
  return framing ? framingExtent(fight, framing) : fightExtent(fight);
}

export function cameraExtent(fight: CameraFight, framing?: CameraFraming): Extent {
  return activeExtent(fight, framing);
}

function mergeBounds(into: Extent | null, next: Extent): Extent {
  return into ? mergeExtents(into, next) : next;
}

/** World bounds of the shared held umbrella prop of a live umbrella action (#1139/#1143). */
function umbrellaBounds(
  fight: FightView, slot: 'player' | 'worker', manifest: SpriteManifest, catalog: MoveCatalog,
): Extent | null {
  const f = fight[slot];
  const prop = umbrellaPropForFighter(f, catalog);
  if (!prop) return null;
  const registration = UMBRELLA_PROPS[prop.prop];
  const frame = manifest[registration.set]?.[0];
  const poseFrame = manifest[prop.clip]?.[prop.pose];
  if (!frame || !poseFrame) return null;
  const calibratedPose = calibrateGrandmaFrame('grandma', poseFrame);
  const gripX = (prop.grip[0] - calibratedPose.anchorX) * calibratedPose.scale;
  const gripY = (calibratedPose.anchorY - prop.grip[1]) * calibratedPose.scale;
  const angle = -prop.rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const ix of [-frame.anchorX, frame.width - frame.anchorX]) {
    for (const iy of [-frame.anchorY, frame.height - frame.anchorY]) {
      const px = ix * frame.scale * prop.bloom, py = iy * frame.scale;
      const rx = px * cos - py * sin, ry = px * sin + py * cos;
      const wx = f.x + f.facing * (gripX + rx);
      const wy = combatData.arena.ground - f.y - gripY + ry;
      left = Math.min(left, wx); right = Math.max(right, wx);
      top = Math.min(top, wy); bottom = Math.max(bottom, wy);
    }
  }
  return { left, right, top, bottom };
}

function seatEnvelope(
  fight: FightView, slot: 'player' | 'worker', manifest: SpriteManifest,
  reducedMotion: boolean, catalog: MoveCatalog, fighters: FighterRegistry,
): Extent | null {
  const fighter = fight[slot];
  if (offscreenFlightOff(fighter)) return null;
  const character: CharacterId = fight.match[slot === 'player' ? 'p1' : 'p2'];
  const worker = fighterControlFamily(character, fighters) === 'worker';
  const ending = fight.ending;
  const rise = fight.getup.state?.phase === 'getup' ? fight.getup.state.progress : undefined;
  const flight = fight.transfer?.victim === slot ? Math.min(1, fight.transfer.time / fight.transfer.duration) : undefined;
  let bounds: Extent | null = null;
  const boxerBodyJab = boxerBodyJabForSlot(fight, slot, catalog, fighters);
  for (const draw of fighterSprites(fighter, worker, manifest, fight.time, ending, reducedMotion, false, flight, rise, catalog, character, fighters, null, boxerBodyJab)) {
    bounds = mergeBounds(bounds, spriteDrawBounds(draw));
  }
  const prop = umbrellaBounds(fight, slot, manifest, catalog);
  if (prop) bounds = mergeBounds(bounds, prop);
  return bounds;
}

function standingTop(fight: FightView, manifest: SpriteManifest, fighters: FighterRegistry): number {
  let top = ARENA.ground;
  for (const [slot, character] of [['player', fight.match.p1], ['worker', fight.match.p2]] as const) {
    if (offscreenFlightOff(fight[slot])) continue;
    const art = fighters.descriptor(character).art;
    for (const pose of art.idle.poses) {
      const binding = art.poses ? registeredPose(art.poses, pose) : null;
      const frame = manifest[binding?.set ?? art.spriteSet]?.[binding?.frame ?? pose];
      if (frame) top = Math.min(top, ARENA.ground + ((frame.visibleBounds?.[1] ?? 0) - frame.anchorY) * frame.scale);
    }
  }
  return top;
}

/** Drawn fighter envelopes and live scream-wave cues for the real fight host. */
export function fightCameraFraming(
  fight: FightView, manifest: SpriteManifest, hudInset: number,
  reducedMotion = false, catalog: MoveCatalog = baselineMoves, fighters: FighterRegistry = FIGHTERS,
): CameraFraming {
  const cues: Extent[] = [];
  // The bounded Umbrella Flight (#1143) keeps its full canopy and floor shadow in frame.
  for (const slot of ['player', 'worker'] as const) {
    const f = fight[slot];
    if (f.action?.kind === 'grandmaUmbrellaFlight' && f.y > 0) {
      cues.push({ left: f.x - 150, right: f.x + 150, top: ARENA.ground, bottom: ARENA.ground + 32 });
    }
  }
  const cross = manifest.sliderScreamCross?.[0];
  for (const wave of fight.scream.waves) {
    for (const mark of screamWaveCrosses(wave)) {
      const half = cross ? Math.max(cross.width, cross.height) * cross.scale * mark.size / 2 : 24;
      const y = ARENA.ground - mark.height;
      cues.push({ left: mark.x - half, right: mark.x + half, top: y - half, bottom: y + half });
    }
  }
  return {
    hudInset: Number.isFinite(hudInset) ? Math.max(0, hudInset) : 0,
    player: seatEnvelope(fight, 'player', manifest, reducedMotion, catalog, fighters),
    worker: seatEnvelope(fight, 'worker', manifest, reducedMotion, catalog, fighters),
    standingTop: standingTop(fight, manifest, fighters),
    cues,
  };
}

/** HUD occupancy of the fight canvas, in logical arena pixels from the canvas top. */
export function hudCanvasInset(canvas: Element, hud: Element | null): number {
  if (!hud) return 0;
  const canvasBox = canvas.getBoundingClientRect();
  const hudBox = hud.getBoundingClientRect();
  if (!(canvasBox.height > 0) || hudBox.height <= 0) return 0;
  return Math.max(0, (hudBox.bottom - canvasBox.top) / canvasBox.height * ARENA.height);
}

function axis(start: number, size: number, limit: number, minExtent: number, maxExtent: number): number {
  let value = start;
  if (maxExtent - minExtent <= size) {
    value = Math.min(value, minExtent);
    value = Math.max(value, maxExtent - size);
  }
  return clamp(value, 0, Math.max(0, limit - size));
}

function hudSafeTop(framing?: CameraFraming): number {
  const inset = framing && Number.isFinite(framing.hudInset) ? Math.max(0, framing.hudInset) : 0;
  return inset > 0 ? inset + HUD_MARGIN : 0;
}

function fitScale(extent: FramingExtent, maxZoom: number, framing?: CameraFraming): number {
  const zoom = Number.isFinite(maxZoom) ? Math.max(1, maxZoom) : 1;
  const width = Math.max(1, extent.right - extent.left), height = Math.max(1, extent.bottom - extent.top);
  const safeTop = hudSafeTop(framing);
  if (safeTop <= 0) {
    return clamp(Math.min(zoom, ARENA.width / width, ARENA.height / height), 1, zoom);
  }
  const hudTop = extent.hudTop ?? extent.top;
  if (hudTop < 0 || extent.bottom > ARENA.height) return 1;
  const hudHeight = Math.max(1, extent.bottom - hudTop);
  // The portion of the window above the plate can only enter the HUD band.
  const topLimit = extent.top < 0 ? safeTop / -extent.top : Infinity;
  return clamp(Math.min(zoom, ARENA.width / width, ARENA.height / height, (ARENA.height - safeTop) / hudHeight, topLimit), 1, zoom);
}

function placeTop(candidate: number, scale: number, extent: FramingExtent, framing?: CameraFraming): number {
  const spanY = ARENA.height / scale;
  const safeTop = hudSafeTop(framing);
  if (safeTop <= 0) return axis(candidate, spanY, ARENA.height, extent.top, extent.bottom);
  const earliest = -safeTop / scale;
  const latest = ARENA.height - spanY;
  const feetTop = clamp(extent.bottom - spanY, earliest, latest);
  const headTop = clamp(Math.min(extent.top, (extent.hudTop ?? extent.top) - safeTop / scale), earliest, latest);
  // When the limits cross, no window can fit the full pose. The interval
  // between them has the same total overflow, so retain the nearest pan.
  return clamp(candidate, Math.min(feetTop, headTop), Math.max(feetTop, headTop));
}

function constrainToExtent(candidate: CameraState, extent: FramingExtent, maxZoom: number, framing?: CameraFraming): CameraState {
  const scale = clamp(candidate.scale, 1, fitScale(extent, maxZoom, framing));
  const spanX = ARENA.width / scale;
  return {
    scale,
    left: axis(candidate.left, spanX, ARENA.width, extent.left, extent.right),
    top: placeTop(candidate.top, scale, extent, framing),
  };
}

export function constrainCamera(candidate: CameraState, fight: CameraFight, maxZoom = defaultCameraSettings().maxZoom, framing?: CameraFraming): CameraState {
  return constrainToExtent(candidate, activeExtent(fight, framing), maxZoom, framing);
}

function trackingTarget(extent: FramingExtent, maxZoom: number, framing?: CameraFraming): CameraState {
  const hud = hudSafeTop(framing) > 0;
  const idleTop = framing?.standingTop ?? extent.top;
  // Tall silhouettes need more room for their next drawing. Scale the extra
  // reserve by standing height so it doesn't consume the zoom of shorter fighters.
  const reserve = clamp((ARENA.ground - idleTop - (STANDING_HEIGHT - MARGIN)) / MARGIN, 0, 1);
  const hudTop = Math.min(extent.hudTop ?? extent.top, idleTop);
  const composition = hud ? {
    ...extent,
    left: extent.left - reserve * TRACKING_MARGIN,
    right: extent.right + reserve * TRACKING_MARGIN,
    // A tall fighter can rise more than one sprite margin in a single cel,
    // e.g. during the transition out of the Slider’s knee slide.
    hudTop: hudTop - reserve * TRACKING_MARGIN,
    bottom: Math.max(extent.bottom, ARENA.ground + reserve * FOOT_ROOM),
  } : extent;
  const scale = fitScale(composition, maxZoom, framing);
  const centerX = (composition.left + composition.right) / 2;
  const centerY = (composition.top + composition.bottom) / 2;
  return {
    scale,
    left: axis(centerX - ARENA.width / scale / 2, ARENA.width / scale, ARENA.width, composition.left, composition.right),
    top: placeTop(hud ? 0 : centerY - ARENA.height / scale / 2, scale, composition, framing),
  };
}

export function fitCamera(fight: CameraFight, maxZoom = defaultCameraSettings().maxZoom, framing?: CameraFraming): CameraState {
  const extent = activeExtent(fight, framing);
  return constrainToExtent(trackingTarget(extent, maxZoom, framing), extent, maxZoom, framing);
}

export const identityCamera = (): CameraState => ({ scale: 1, left: 0, top: 0 });

export function updateCamera(state: CameraState, fight: CameraFight, settings: CameraSettings, dt: number, reducedMotion = false, framing?: CameraFraming): CameraState {
  if (reducedMotion) return identityCamera();
  const extent = activeExtent(fight, framing);
  if (!Number.isFinite(settings.inertia) || settings.inertia <= 0) {
    return constrainToExtent(trackingTarget(extent, settings.maxZoom, framing), extent, settings.maxZoom, framing);
  }
  if (!Number.isFinite(dt) || dt <= 0) return constrainToExtent(state, extent, settings.maxZoom, framing);
  const target = trackingTarget(extent, settings.maxZoom, framing);
  const alpha = 1 - Math.exp(-dt / settings.inertia);
  return constrainToExtent({
    // The catalog-only camera lab fits zoom immediately so it can compare raw bounds.
    scale: framing ? state.scale + (target.scale - state.scale) * alpha : target.scale,
    left: state.left + (target.left - state.left) * alpha,
    top: state.top + (target.top - state.top) * alpha,
  }, extent, settings.maxZoom, framing);
}

export function cameraView(state: CameraState): ViewTransform {
  return { scale: state.scale, x: -state.left * state.scale, y: -state.top * state.scale };
}

export function worldToScreen(view: ViewTransform, x: number, y: number): { x: number; y: number } {
  return { x: x * view.scale + view.x, y: y * view.scale + view.y };
}

export function screenToWorld(view: ViewTransform, x: number, y: number): { x: number; y: number } {
  return { x: (x - view.x) / view.scale, y: (y - view.y) / view.scale };
}

export function visibleWorld(state: CameraState): { left: number; top: number; right: number; bottom: number } {
  return { left: state.left, top: state.top, right: state.left + ARENA.width / state.scale, bottom: state.top + ARENA.height / state.scale };
}

export interface FightCameraOptions {
  /** Host option; missing means the follow camera is on. */
  enabled?: boolean;
  /** Existing prototype rule: no following or zoom. */
  reducedMotion?: boolean;
  /** Technical baseline view for the DEV editor and step previews; overrides `enabled`. */
  baseline?: boolean;
}

/**
 * Presentation-only camera for a fight host. It reads the live fight and never
 * writes it; `update` runs on the same fixed simulation ticks as the renderer.
 */
export class FightCamera {
  private readonly enabled: boolean;
  private readonly reducedMotion: boolean;
  private readonly settings: CameraSettings;
  private baseline: boolean;
  private framing: CameraFraming | undefined;
  private state: CameraState = identityCamera();

  constructor(options: FightCameraOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.reducedMotion = options.reducedMotion ?? false;
    this.baseline = options.baseline ?? false;
    this.settings = defaultCameraSettings();
  }

  get active(): boolean { return this.enabled && !this.reducedMotion && !this.baseline; }
  get snapshot(): CameraState { return this.state; }

  setBaseline(baseline: boolean): void { this.baseline = baseline; }

  /** Host supplies drawn envelopes and the live HUD inset; omitted framing keeps the catalog proxy. */
  setFraming(framing: CameraFraming | undefined): void { this.framing = framing; }

  /** Starts a new session from a fresh fit instead of inheriting the previous frame. */
  reset(fight: CameraFight): void {
    this.state = this.active ? fitCamera(fight, this.settings.maxZoom, this.framing) : identityCamera();
  }

  update(fight: CameraFight, dt: number): void {
    if (!this.active) { this.state = identityCamera(); return; }
    this.state = updateCamera(this.state, fight, this.settings, dt, false, this.framing);
  }

  view(): ViewTransform {
    return this.active ? cameraView(this.state) : { scale: 1, x: 0, y: 0 };
  }
}

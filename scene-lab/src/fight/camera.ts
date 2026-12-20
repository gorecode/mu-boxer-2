import { combatData } from './combat-data.ts';
import { FIGHTERS, fighterControlFamily, type FighterRegistry } from './fighters.ts';
import { moves as baselineMoves, type MoveCatalog } from './moves.ts';
import type { ViewTransform } from './render.ts';
import { screamWaveCrosses } from './scream-wave.ts';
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
/** Live host framing: drawn envelopes plus the HUD band in logical canvas pixels. */
export interface CameraFraming {
  hudInset: number;
  player: Extent | null;
  worker: Extent | null;
  cues?: readonly Extent[];
}
const HUD_MARGIN = 8;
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

function rawExtent(f: CameraFighter): Extent {
  const down = f.hp === 0 || f.reaction === 'down';
  const half = down ? DOWN_HALF : STANDING_HALF;
  const height = down ? DOWN_HEIGHT : STANDING_HEIGHT;
  return { left: f.x - half - MARGIN, right: f.x + half + MARGIN, top: ARENA.ground - f.y - height - MARGIN, bottom: GROUND_EXTENT };
}

function fighterExtent(f: CameraFighter): Extent | null {
  return edgeFlightOff(f) ? null : rawExtent(f);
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
  if (a === null && b === null) return mergeExtents(rawExtent(s.player), rawExtent(s.worker));
  if (a === null) return b!;
  if (b === null) return a!;
  return mergeExtents(a, b);
}

function framedFighterExtent(f: CameraFighter, drawn: Extent | null | undefined): Extent | null {
  if (edgeFlightOff(f)) return null;
  if (!drawn) return rawExtent(f);
  return {
    left: drawn.left - MARGIN, right: drawn.right + MARGIN,
    top: drawn.top, bottom: drawn.bottom,
  };
}

function framingExtent(s: CameraFight, framing: CameraFraming): Extent {
  const a = framedFighterExtent(s.player, framing.player);
  const b = framedFighterExtent(s.worker, framing.worker);
  let extent: Extent;
  if (a === null && b === null) {
    extent = mergeExtents(
      framedFighterExtent({ ...s.player, action: null }, framing.player)!,
      framedFighterExtent({ ...s.worker, action: null }, framing.worker)!,
    );
  } else if (a === null) extent = b!;
  else if (b === null) extent = a;
  else extent = mergeExtents(a, b);
  for (const cue of framing.cues ?? []) extent = mergeExtents(extent, cue);
  return extent;
}

function activeExtent(fight: CameraFight, framing?: CameraFraming): Extent {
  return framing ? framingExtent(fight, framing) : fightExtent(fight);
}

export function cameraExtent(fight: CameraFight, framing?: CameraFraming): Extent {
  return activeExtent(fight, framing);
}

function mergeBounds(into: Extent | null, next: Extent): Extent {
  return into ? mergeExtents(into, next) : next;
}

function seatEnvelope(
  fight: FightView, slot: 'player' | 'worker', manifest: SpriteManifest,
  reducedMotion: boolean, catalog: MoveCatalog, fighters: FighterRegistry,
): Extent | null {
  const fighter = fight[slot];
  if (fighter.action?.kind === 'animatorEdgeReturn' && fighter.y > 0) return null;
  const character: CharacterId = fight.match[slot === 'player' ? 'p1' : 'p2'];
  const worker = fighterControlFamily(character, fighters) === 'worker';
  const ending = fight.ending;
  const rise = fight.getup.state?.phase === 'getup' ? fight.getup.state.progress : undefined;
  const flight = fight.transfer?.victim === slot ? Math.min(1, fight.transfer.time / fight.transfer.duration) : undefined;
  let bounds: Extent | null = null;
  for (const draw of fighterSprites(fighter, worker, manifest, fight.time, ending, reducedMotion, false, flight, rise, catalog, character, fighters)) {
    bounds = mergeBounds(bounds, spriteDrawBounds(draw));
  }
  return bounds;
}

/** Drawn fighter envelopes and live scream-wave cues for the real fight host. */
export function fightCameraFraming(
  fight: FightView, manifest: SpriteManifest, hudInset: number,
  reducedMotion = false, catalog: MoveCatalog = baselineMoves, fighters: FighterRegistry = FIGHTERS,
): CameraFraming {
  const cues: Extent[] = [];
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

function hudTopRange(extent: Extent, scale: number, safeTop: number): { minTop: number; maxTop: number } | null {
  const spanY = ARENA.height / scale;
  // Keep grounded feet inside the window. A downward pan may enter the HUD band.
  const minTop = Math.max(extent.bottom - spanY, -safeTop / scale);
  const maxTop = Math.min(extent.top - safeTop / scale, Math.max(0, ARENA.height - spanY));
  return minTop <= maxTop + 1e-9 ? { minTop, maxTop } : null;
}

function fitScale(extent: Extent, maxZoom: number, framing?: CameraFraming): number {
  const zoom = Number.isFinite(maxZoom) ? Math.max(1, maxZoom) : 1;
  const width = Math.max(1, extent.right - extent.left), height = Math.max(1, extent.bottom - extent.top);
  const safeTop = hudSafeTop(framing);
  if (safeTop <= 0) {
    return clamp(Math.min(zoom, ARENA.width / width, ARENA.height / height), 1, zoom);
  }
  // Choose the largest zoom whose vertical pan can keep drawn heads below the
  // HUD while grounded feet stay in frame.
  const cap = clamp(Math.min(zoom, ARENA.width / width), 1, zoom);
  for (let milli = Math.round(cap * 1000); milli >= 1000; milli -= 1) {
    const scale = milli / 1000;
    if (hudTopRange(extent, scale, safeTop)) return scale;
  }
  return 1;
}

function placeTop(candidate: number, scale: number, extent: Extent, framing?: CameraFraming): number {
  const spanY = ARENA.height / scale;
  const safeTop = hudSafeTop(framing);
  if (safeTop <= 0) return axis(candidate, spanY, ARENA.height, extent.top, extent.bottom);
  const range = hudTopRange(extent, scale, safeTop);
  if (!range) {
    const minTop = Math.max(extent.bottom - spanY, -safeTop / scale);
    return clamp(Math.min(0, extent.top - safeTop / scale), minTop, Math.max(minTop, 0));
  }
  // Prefer the unpanned top when it already clears the HUD and keeps the feet.
  return clamp(0, range.minTop, range.maxTop);
}

export function constrainCamera(candidate: CameraState, fight: CameraFight, maxZoom = defaultCameraSettings().maxZoom, framing?: CameraFraming): CameraState {
  const extent = activeExtent(fight, framing);
  const scale = framing
    ? clamp(candidate.scale, 1, fitScale(extent, maxZoom, framing))
    : clamp(candidate.scale, 1, Math.max(1, Math.min(Number.isFinite(maxZoom) ? maxZoom : 1, Math.min(ARENA.width / Math.max(1, extent.right - extent.left), ARENA.height / Math.max(1, extent.bottom - extent.top)))));
  const spanX = ARENA.width / scale;
  return {
    scale,
    left: axis(candidate.left, spanX, ARENA.width, extent.left, extent.right),
    top: placeTop(candidate.top, scale, extent, framing),
  };
}

export function fitCamera(fight: CameraFight, maxZoom = defaultCameraSettings().maxZoom, framing?: CameraFraming): CameraState {
  const extent = activeExtent(fight, framing);
  const scale = fitScale(extent, maxZoom, framing);
  const spanX = ARENA.width / scale, spanY = ARENA.height / scale;
  const centerX = (extent.left + extent.right) / 2, centerY = (extent.top + extent.bottom) / 2;
  return {
    scale,
    left: axis(centerX - spanX / 2, spanX, ARENA.width, extent.left, extent.right),
    top: placeTop(centerY - spanY / 2, scale, extent, framing),
  };
}

export const identityCamera = (): CameraState => ({ scale: 1, left: 0, top: 0 });

export function updateCamera(state: CameraState, fight: CameraFight, settings: CameraSettings, dt: number, reducedMotion = false, framing?: CameraFraming): CameraState {
  if (reducedMotion) return identityCamera();
  const target = fitCamera(fight, settings.maxZoom, framing);
  if (!Number.isFinite(settings.inertia) || settings.inertia <= 0) return target;
  if (!Number.isFinite(dt) || dt <= 0) return constrainCamera(state, fight, settings.maxZoom, framing);
  const alpha = 1 - Math.exp(-dt / settings.inertia);
  return constrainCamera({
    scale: target.scale,
    left: state.left + (target.left - state.left) * alpha,
    top: state.top + (target.top - state.top) * alpha,
  }, fight, settings.maxZoom, framing);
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

import { combatData } from './combat-data.ts';
import type { ViewTransform } from './render.ts';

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
interface Extent { left: number; right: number; top: number; bottom: number }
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

export function cameraExtent(fight: CameraFight): Extent {
  return fightExtent(fight);
}

function axis(start: number, size: number, limit: number, minExtent: number, maxExtent: number): number {
  let value = start;
  if (maxExtent - minExtent <= size) {
    value = Math.min(value, minExtent);
    value = Math.max(value, maxExtent - size);
  }
  return clamp(value, 0, Math.max(0, limit - size));
}

export function constrainCamera(candidate: CameraState, fight: CameraFight, maxZoom = defaultCameraSettings().maxZoom): CameraState {
  const extent = fightExtent(fight);
  const width = Math.max(1, extent.right - extent.left), height = Math.max(1, extent.bottom - extent.top);
  const required = Math.min(ARENA.width / width, ARENA.height / height);
  const scale = clamp(candidate.scale, 1, Math.max(1, Math.min(Number.isFinite(maxZoom) ? maxZoom : 1, required)));
  const spanX = ARENA.width / scale, spanY = ARENA.height / scale;
  return {
    scale,
    left: axis(candidate.left, spanX, ARENA.width, extent.left, extent.right),
    top: axis(candidate.top, spanY, ARENA.height, extent.top, extent.bottom),
  };
}

export function fitCamera(fight: CameraFight, maxZoom = defaultCameraSettings().maxZoom): CameraState {
  const extent = fightExtent(fight);
  const zoom = Number.isFinite(maxZoom) ? Math.max(1, maxZoom) : 1;
  const scale = clamp(Math.min(zoom, ARENA.width / Math.max(1, extent.right - extent.left), ARENA.height / Math.max(1, extent.bottom - extent.top)), 1, zoom);
  const spanX = ARENA.width / scale, spanY = ARENA.height / scale;
  const centerX = (extent.left + extent.right) / 2, centerY = (extent.top + extent.bottom) / 2;
  return {
    scale,
    left: axis(centerX - spanX / 2, spanX, ARENA.width, extent.left, extent.right),
    top: axis(centerY - spanY / 2, spanY, ARENA.height, extent.top, extent.bottom),
  };
}

export const identityCamera = (): CameraState => ({ scale: 1, left: 0, top: 0 });

export function updateCamera(state: CameraState, fight: CameraFight, settings: CameraSettings, dt: number, reducedMotion = false): CameraState {
  if (reducedMotion) return identityCamera();
  const target = fitCamera(fight, settings.maxZoom);
  if (!Number.isFinite(settings.inertia) || settings.inertia <= 0) return target;
  if (!Number.isFinite(dt) || dt <= 0) return constrainCamera(state, fight, settings.maxZoom);
  const alpha = 1 - Math.exp(-dt / settings.inertia);
  return constrainCamera({
    scale: target.scale,
    left: state.left + (target.left - state.left) * alpha,
    top: state.top + (target.top - state.top) * alpha,
  }, fight, settings.maxZoom);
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

  /** Starts a new session from a fresh fit instead of inheriting the previous frame. */
  reset(fight: CameraFight): void {
    this.state = this.active ? fitCamera(fight, this.settings.maxZoom) : identityCamera();
  }

  update(fight: CameraFight, dt: number): void {
    if (!this.active) { this.state = identityCamera(); return; }
    this.state = updateCamera(this.state, fight, this.settings, dt, false);
  }

  view(): ViewTransform {
    return this.active ? cameraView(this.state) : { scale: 1, x: 0, y: 0 };
  }
}

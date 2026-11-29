import type { FightEvent } from '../fight/model.ts';
import { ARENA, MAX_DEPTH, FIGHTER_DEPTH, mix3, normalize, type Surface, type Vec3 } from './world.ts';

export interface PointLight { x: number; height: number; depth: number; intensity: number; radius: number; warmth: number }
export interface DirectionalLight { azimuth: number; elevation: number; intensity: number; warmth: number }
export type LightPreset = 'off' | 'moderate' | 'strong';
export interface LightSettings {
  preset: LightPreset | 'custom';
  enabled: boolean;
  ambient: number;
  minLight: number;
  maxLight: number;
  normalStrength: number;
  point: PointLight;
  directional: DirectionalLight;
  moving: boolean;
  contact: boolean;
}
export interface ResolvedPoint { position: Vec3; color: Vec3; intensity: number; radius: number }
export interface ResolvedLights {
  ambient: Vec3; minLight: number; maxLight: number; normalStrength: number;
  points: ResolvedPoint[]; direction: Vec3; directionalColor: Vec3;
}

export const MAX_POINT_LIGHTS = 3;
/** Half-lambert wrap for sprites: soft terminators on flat inked drawings. */
export const SPRITE_WRAP = .35;
export const LIGHT_LIMITS = {
  ambient: [0, 1], minLight: [0, 1], maxLight: [0, 2], normalStrength: [0, 1.5],
  'point.x': [0, ARENA.width], 'point.height': [0, ARENA.height], 'point.depth': [0, 1], 'point.intensity': [0, 4], 'point.radius': [50, 2000], 'point.warmth': [0, 1],
  'directional.azimuth': [-180, 180], 'directional.elevation': [0, 90], 'directional.intensity': [0, 2], 'directional.warmth': [0, 1],
} as const;
/** Seconds for one sweep of the moving source along the yard. */
export const MOVING_PERIOD = 7;

/** The lamp painted above the door doubles as the practical source. */
const lamp: PointLight = { x: 1300, height: 380, depth: 0, intensity: .9, radius: 760, warmth: 1 };
const cool: DirectionalLight = { azimuth: 160, elevation: 45, intensity: .3, warmth: .1 };
export const lightPresets: Record<LightPreset, LightSettings> = {
  off: { preset: 'off', enabled: false, ambient: 1, minLight: 1, maxLight: 1, normalStrength: 0,
    point: { ...lamp, intensity: 0 }, directional: { ...cool, intensity: 0 }, moving: false, contact: false },
  moderate: { preset: 'moderate', enabled: true, ambient: .8, minLight: .55, maxLight: 1.1, normalStrength: .55,
    point: { ...lamp }, directional: { ...cool }, moving: false, contact: true },
  strong: { preset: 'strong', enabled: true, ambient: .42, minLight: .22, maxLight: 1.25, normalStrength: 1,
    point: { ...lamp, intensity: 1.1, radius: 720 }, directional: { azimuth: 175, elevation: 28, intensity: .75, warmth: 0 }, moving: true, contact: true },
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
function checked(value: unknown, path: string, [min, max]: readonly [number, number]): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new RangeError(`Недопустимые параметры света: ${path}.`);
  return value;
}
function flag(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') throw new RangeError(`Недопустимые параметры света: ${path}.`);
  return value;
}
/** Rejects anything outside the slider ranges; nothing is applied partially. */
export function validateLightSettings(value: unknown): LightSettings {
  if (!isRecord(value) || !isRecord(value.point) || !isRecord(value.directional)) throw new RangeError('Недопустимые параметры света.');
  const { point: p, directional: d } = value;
  if (value.preset !== 'custom' && !(typeof value.preset === 'string' && Object.hasOwn(lightPresets, value.preset))) throw new RangeError('Недопустимые параметры света: preset.');
  const result: LightSettings = {
    preset: value.preset as LightSettings['preset'], enabled: flag(value.enabled, 'enabled'),
    ambient: checked(value.ambient, 'ambient', LIGHT_LIMITS.ambient), minLight: checked(value.minLight, 'minLight', LIGHT_LIMITS.minLight),
    maxLight: checked(value.maxLight, 'maxLight', LIGHT_LIMITS.maxLight), normalStrength: checked(value.normalStrength, 'normalStrength', LIGHT_LIMITS.normalStrength),
    point: {
      x: checked(p.x, 'point.x', LIGHT_LIMITS['point.x']), height: checked(p.height, 'point.height', LIGHT_LIMITS['point.height']),
      depth: checked(p.depth, 'point.depth', LIGHT_LIMITS['point.depth']), intensity: checked(p.intensity, 'point.intensity', LIGHT_LIMITS['point.intensity']),
      radius: checked(p.radius, 'point.radius', LIGHT_LIMITS['point.radius']), warmth: checked(p.warmth, 'point.warmth', LIGHT_LIMITS['point.warmth']),
    },
    directional: {
      azimuth: checked(d.azimuth, 'directional.azimuth', LIGHT_LIMITS['directional.azimuth']), elevation: checked(d.elevation, 'directional.elevation', LIGHT_LIMITS['directional.elevation']),
      intensity: checked(d.intensity, 'directional.intensity', LIGHT_LIMITS['directional.intensity']), warmth: checked(d.warmth, 'directional.warmth', LIGHT_LIMITS['directional.warmth']),
    },
    moving: flag(value.moving, 'moving'), contact: flag(value.contact, 'contact'),
  };
  if (result.minLight > result.maxLight) throw new RangeError('Недопустимые параметры света: minLight выше maxLight.');
  return result;
}
const leaves = (s: LightSettings): (number | boolean)[] => [s.enabled, s.ambient, s.minLight, s.maxLight, s.normalStrength,
  ...Object.values(s.point), ...Object.values(s.directional), s.moving, s.contact];
/**
 * A patch naming a known preset starts from that preset; any other values in the patch override it.
 * The result keeps a preset label only while every value still equals it.
 */
export function withLightChange(settings: LightSettings, patch: Partial<LightSettings>): LightSettings {
  const base = typeof patch.preset === 'string' && patch.preset !== 'custom' && Object.hasOwn(lightPresets, patch.preset) ? lightPresets[patch.preset as LightPreset] : settings;
  const next = validateLightSettings({ ...base, ...patch, preset: 'custom' });
  const preset = (Object.keys(lightPresets) as LightPreset[]).find(id => leaves(lightPresets[id]).every((value, i) => value === leaves(next)[i]));
  return preset ? { ...next, preset } : next;
}

export function lightColor(warmth: number): Vec3 {
  return [.7 + .3 * warmth, .8 + .02 * warmth, 1 - .42 * warmth];
}
/** Unit vector towards a directional source: azimuth 0 from the right, 90 from the camera, 180 from the left; elevation above the horizon. */
export function directionalVector({ azimuth, elevation }: Pick<DirectionalLight, 'azimuth' | 'elevation'>): Vec3 {
  const az = azimuth * Math.PI / 180, el = elevation * Math.PI / 180;
  return [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)];
}
/** The moving source sweeps along the yard; the sweep follows the fight clock, so pause freezes it. */
export function movingPoint(point: PointLight, time: number): PointLight {
  return { ...point, x: ARENA.width / 2 + 620 * Math.sin(time * 2 * Math.PI / MOVING_PERIOD - Math.PI / 2) };
}

export function resolveLights(settings: LightSettings, time: number, contact: PointLight | null): ResolvedLights {
  const points: ResolvedPoint[] = [];
  if (settings.enabled && settings.point.intensity > 0) {
    const p = settings.moving ? movingPoint(settings.point, time) : settings.point;
    points.push({ position: [p.x, p.height, p.depth * MAX_DEPTH], color: lightColor(p.warmth), intensity: p.intensity, radius: p.radius });
  }
  if (settings.enabled && contact) points.push({ position: [contact.x, contact.height, contact.depth * MAX_DEPTH], color: lightColor(contact.warmth), intensity: contact.intensity, radius: contact.radius });
  const dir = lightColor(settings.directional.warmth), intensity = settings.directional.intensity;
  return {
    ambient: [settings.ambient, settings.ambient, settings.ambient], minLight: settings.minLight, maxLight: settings.maxLight, normalStrength: settings.normalStrength,
    points, direction: directionalVector(settings.directional), directionalColor: [dir[0] * intensity, dir[1] * intensity, dir[2] * intensity],
  };
}

/** Quadratic window: bounded like a practical lamp, no singularity at the source. */
export function windowLight(r: number): number {
  const q = Math.max(0, Math.min(1, r)), s = 1 - q * q;
  return s * s;
}
function diffuse(n: Vec3, l: Vec3, wrap: number): number {
  return Math.max(0, Math.min(1, (n[0] * l[0] + n[1] * l[1] + n[2] * l[2] + wrap) / (1 + wrap)));
}
/** CPU reference of the shader's `lighting()`: the linear-light factor for one surface point. */
export function shade(lights: ResolvedLights, surface: Surface, strength: number, wrap: number): Vec3 {
  const n = normalize(mix3([0, 0, 1], surface.normal, strength));
  const sun = diffuse(n, lights.direction, wrap);
  let r = lights.ambient[0] + lights.directionalColor[0] * sun;
  let g = lights.ambient[1] + lights.directionalColor[1] * sun;
  let b = lights.ambient[2] + lights.directionalColor[2] * sun;
  for (const p of lights.points) {
    const dx = p.position[0] - surface.position[0], dy = p.position[1] - surface.position[1], dz = p.position[2] - surface.position[2];
    const dist = Math.hypot(dx, dy, dz), d = diffuse(n, [dx / Math.max(dist, 1e-4), dy / Math.max(dist, 1e-4), dz / Math.max(dist, 1e-4)], wrap), att = p.intensity * windowLight(dist / p.radius) * d;
    r += p.color[0] * att; g += p.color[1] * att; b += p.color[2] * att;
  }
  const cl = (v: number): number => Math.max(lights.minLight, Math.min(lights.maxLight, v));
  return [cl(r), cl(g), cl(b)];
}

const CONTACT = { hit: 1, break: 1.2, block: .45 } as const;
/** Short point flash at the real contact point of hit, guard-break and block events; decays within a few frames. */
export class ContactLight {
  level = 0;
  /** Highest level since the last reset; a decaying flash is easy to miss by sampling frames. */
  peak = 0;
  x = 0;
  y = 0;
  private readonly intensity: number;
  private readonly radius: number;
  private readonly decay: number;
  constructor(intensity = .9, radius = 220, decay = .12) { this.intensity = intensity; this.radius = radius; this.decay = decay; }
  events(events: FightEvent[], allowed: boolean): void {
    if (!allowed) return;
    for (const event of events) {
      const level = CONTACT[event.type as keyof typeof CONTACT];
      if (level === undefined) continue;
      this.level = Math.max(this.level, level); this.peak = Math.max(this.peak, this.level); this.x = event.x; this.y = event.y;
    }
  }
  update(dt: number): void { this.level = Math.max(0, this.level - dt / this.decay); }
  reset(): void { this.level = 0; this.peak = 0; }
  light(): PointLight | null {
    return this.level > 0 ? { x: this.x, height: this.y, depth: FIGHTER_DEPTH / MAX_DEPTH, intensity: this.intensity * this.level, radius: this.radius, warmth: .9 } : null;
  }
}

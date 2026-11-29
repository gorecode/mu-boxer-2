import { boxerPose, crossFrame, jabFrame, walkFrame } from './boxer-animation.ts';
import { celAt, strikeAt } from './moves.ts';
import { endingTiming, moves, type Fighter, type Fight } from './model.ts';

export interface SpriteFrame { width: number; height: number; anchorX: number; anchorY: number; scale: number }
export type SpriteCategory = 'boxer' | 'worker' | 'jab' | 'cross' | 'walk';
export type SpriteManifest = Record<SpriteCategory, SpriteFrame[]>;

/** One fighter sprite in arena pixels. The transform ops apply in the listed order, exactly as `FightRenderer` does with Canvas 2D. */
export interface SpriteDraw {
  category: SpriteCategory;
  /** Selected drawing; for the boxer it may come from the `jab`, `cross` or `walk` sets. */
  index: number;
  /** Pose of the base set, even when another category is drawn. */
  pose: number;
  /** Feet point. */
  x: number; y: number;
  /** Horizontal sign: `facing` for the boxer, `-facing` for the worker. */
  facing: number;
  /** Extra horizontal scale of the worker's spin; 1 otherwise. */
  squash: number;
  /** Shift and tilt around the pivot `(offsetX, -220)`; zero without motion or outside reactions. */
  offsetX: number; rotation: number;
  frame: SpriteFrame;
  /** Vertical shift inside the frame (worker breathing). */
  breath: number;
  alpha: number;
  /** Brightness/sepia flash while taking a hit. */
  hurt: boolean;
}

export function workerPose(f: Fighter): number {
  if (f.hp === 0) return 11;
  if (f.reaction === 'guard') return 5;
  if (f.reaction === 'down') return 11;
  if (f.reaction || f.hurt > 0) return 6;
  if (f.action) {
    if (f.action.kind === 'spin') {
      const t = (f.action.time - moves.spin.windup) / moves.spin.active;
      if (t >= 0 && t < 1) return strikeAt('spin', f.action.time) >= 0 ? celAt('spin', f.action.time).cel.pose : 1;
    }
    return celAt(f.action.kind, f.action.time).cel.pose;
  }
  if (f.dodge > 0) return 7;
  if (f.blocking) return 5;
  if (f.crouch) return 7;
  if (f.y > 0) return 7;
  if (Math.abs(f.velocity) > 1) return Math.floor(f.travel / 67) % 2 ? 1 : 10;
  return 0;
}

function base(worker: boolean, category: SpriteCategory, index: number, pose: number, frame: SpriteFrame, x: number, y: number, facing: number, hurt: boolean): SpriteDraw {
  return { category, index, pose, frame, x, y, facing, squash: 1, offsetX: 0, rotation: 0, breath: 0, alpha: 1, hurt };
}

/** Sprites of one fighter in draw order: the defeated blend, otherwise the current drawing with its motion transform. */
export function fighterSprites(f: Fighter, worker: boolean, manifest: SpriteManifest, time: number, ending: Fight['ending'], reducedMotion: boolean, changing = false): SpriteDraw[] {
  const facing = worker ? -f.facing : f.facing, hurt = f.hurt > .2, key: SpriteCategory = worker ? 'worker' : 'boxer';
  if (f.hp === 0 || f.reaction === 'down') {
    const progress = ending?.stage === 'fall' ? Math.min(1, ending.elapsed / endingTiming.fall)
      : f.hp > 0 && f.y > 0 ? Math.max(0, Math.min(1, (300 - f.vy) / 600)) : 1;
    const x = f.x + (Math.max(350, Math.min(1250, f.x)) - f.x) * progress;
    const blend = f.y === 0 ? 1 : reducedMotion ? 0 : Math.max(0, Math.min(1, (70 - f.y) / 70)) * Math.max(0, Math.min(1, -f.vy / 450));
    const tilt = reducedMotion ? 0 : Math.min(1, progress * 1.3) * 1.05 * (worker ? 1 : -1);
    const sprites: SpriteDraw[] = [];
    for (const [index, alpha, angle] of [[6, 1 - blend, tilt], [11, blend, 0]]) {
      if (alpha > 0) sprites.push({ ...base(worker, key, index, index, manifest[key][index], x, 820 - f.y, facing, hurt), rotation: angle, alpha });
    }
    return sprites;
  }
  const pose = changing && !f.reaction ? 5 : worker ? workerPose(f) : boxerPose(f);
  const clip = worker ? null : jabFrame(f), cross = worker ? null : crossFrame(f), step = worker ? null : walkFrame(f);
  const category: SpriteCategory = clip !== null ? 'jab' : cross !== null ? 'cross' : step !== null ? 'walk' : key;
  const index = clip ?? cross ?? step ?? pose;
  const idle = !f.action && !f.reaction && f.stun <= 0 && f.y === 0 && !f.crouch;
  const breath = reducedMotion || !worker ? 0 : idle ? Math.sin(time * 3.7 + (worker ? 2 : 0)) * 2 : 0;
  let squash = 1;
  if (worker && f.action?.kind === 'spin' && !reducedMotion) {
    const t = (f.action.time - moves.spin.windup) / moves.spin.active;
    if (t >= 0 && t < 1) { const turn = Math.cos((t - .25) * Math.PI * 4); squash = Math.sign(turn) * Math.max(.25, Math.abs(turn)); }
  }
  let offsetX = 0, rotation = 0;
  if (!reducedMotion) {
    if (worker && f.action && f.action.kind !== 'shove' && f.action.kind !== 'lowHigh') {
      const m = moves[f.action.kind], t = f.action.time;
      offsetX = t < m.windup ? -8 * Math.sin(t / m.windup * Math.PI / 2) : 10 * Math.max(0, 1 - (t - m.windup) / (m.active + m.recovery));
      rotation = offsetX * .002;
    } else if (f.reaction) {
      rotation = f.reaction === 'heavy' ? -.13 : f.reaction === 'launch' ? -.22 : f.reaction === 'guard' ? -.035 : -.06;
      offsetX = -Math.min(10, f.stun * 24);
    }
    offsetX *= worker ? -1 : 1; rotation *= worker ? -1 : 1;
  }
  return [{ ...base(worker, category, index, pose, manifest[category][index], f.x, 820 - f.y, facing, hurt), squash, offsetX, rotation, breath }];
}

/** Column-major affine 3×3 matrix for a WebGL `mat3`: `[a, b, 0, c, d, 0, e, f, 1]`, `x' = a·x + c·y + e`, `y' = b·x + d·y + f`. */
export type Mat3 = number[];
export const translation = (x: number, y: number): Mat3 => [1, 0, 0, 0, 1, 0, x, y, 1];
export const scaling = (x: number, y: number): Mat3 => [x, 0, 0, 0, y, 0, 0, 0, 1];
export const rotation = (angle: number): Mat3 => [Math.cos(angle), Math.sin(angle), 0, -Math.sin(angle), Math.cos(angle), 0, 0, 0, 1];
/** `m` applied after `n`, like successive Canvas 2D calls. */
export function multiply(m: Mat3, n: Mat3): Mat3 {
  const [a, b, , c, d, , e, f] = m, [p, q, , r, s, , u, v] = n;
  return [a * p + c * q, b * p + d * q, 0, a * r + c * s, b * r + d * s, 0, a * u + c * v + e, b * u + d * v + f, 1];
}
export function apply(m: Mat3, x: number, y: number): [number, number] {
  return [m[0] * x + m[3] * y + m[6], m[1] * x + m[4] * y + m[7]];
}
/** Source pixels of the drawing → arena pixels. */
export function spriteMatrix(draw: SpriteDraw): Mat3 {
  let m = translation(draw.x, draw.y);
  m = multiply(m, scaling(draw.facing * draw.squash, 1));
  m = multiply(m, translation(draw.offsetX, -220));
  m = multiply(m, rotation(draw.rotation));
  m = multiply(m, translation(0, 220));
  m = multiply(m, scaling(draw.frame.scale, draw.frame.scale));
  return multiply(m, translation(-draw.frame.anchorX, -draw.frame.anchorY + draw.breath));
}

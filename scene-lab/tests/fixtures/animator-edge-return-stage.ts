import '../../src/fight/style.css';
import { loadAssets, FightRenderer } from '../../src/fight/render.ts';
import { FightSession, type Fight, type Fighter } from '../../src/fight/model.ts';
import { createFightState } from '../../src/fight/state.ts';
import { FIGHTERS } from '../../src/fight/fighters.ts';
import { combatData } from '../../src/fight/combat-data.ts';
import { registeredDraw } from '../../src/fight/boxer-animation.ts';
import { apply, spriteMatrix, type SpriteDraw } from '../../src/fight/sprite.ts';
import { drawSpriteDraw } from '../../src/fight/presentation.ts';
import type { Assets } from '../../src/fight/render.ts';

/**
 * The #895 edge-return staging host: a scoped fixture that draws the approved
 * five-cel set through the real render path — the shipped manifest and lossless
 * WebP assets, the shared pose registration resolver and the real `FightRenderer`
 * over the real Shopfront arena at normal scale, in both facings. The staging
 * positions come from the pinned v3 preview beats (the preview projects x as
 * `1600 - x`, so the GIF-faithful staging mirrors them around the arena centre
 * and keeps the unmirrored left-facing source). Production grants, input, the
 * trajectory and the command route are the companion task #896 and are
 * deliberately absent here.
 */

const ground = combatData.arena.ground;
const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const log = document.getElementById('host-log')!;

const assets: Assets = await loadAssets({ arena: 'shopfront' });
// Stills: reduced motion keeps the strike-arc cue and shake out of the captures.
const renderer = new FightRenderer(canvas, assets, true);
const state = createFightState('street', true, { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
new FightSession('street', true, state, undefined, undefined, FIGHTERS);
state.phase = 'fighting';
state.countdown = 0;
state.time = 0;

/**
 * The pinned v3 preview staging, in game arena coordinates: the Animator
 * departs toward one edge from the standing or already-crouched stance,
 * reenters from the opposite edge facing the target with both paws held back,
 * strikes once, and lands through the recoil into the crouch and the stance.
 * Each beat carries the staged root, its elevation above the floor and the
 * staged action time that selects the cel.
 */
const ANIMATOR_START = 1600 - 1265;
const OPPONENT_X = 1600 - 834;
const BEATS = {
  standing: { x: ANIMATOR_START, elevation: 0, actionTime: null, crouch: false },
  crouchStart: { x: ANIMATOR_START, elevation: 0, actionTime: null, crouch: true },
  takeoff: { x: 1600 - 1322, elevation: 820 - 667, actionTime: 0.01, crouch: false },
  hiddenDeparture: { x: 1600 - 1766, elevation: 820 - 399, actionTime: 0.25, crouch: false },
  returnWindup: { x: 1600 - 333, elevation: 820 - 541, actionTime: 0.56, crouch: false },
  strike: { x: 1600 - 457, elevation: 820 - 633, actionTime: 0.65, crouch: false },
  landingWhiff: { x: 1600 - 498, elevation: 820 - 820, actionTime: 0.66, crouch: false },
  recoil: { x: 1600 - 465, elevation: 820 - 701, actionTime: 0.72, crouch: false },
  landingCrouch: { x: 1600 - 434, elevation: 820 - 820, actionTime: 0.86, crouch: false },
  recoveryStance: { x: 1600 - 434, elevation: 820 - 820, actionTime: 1.0, crouch: false },
} as const;

type BeatId = keyof typeof BEATS;
const mirror = (x: number, facing: number): number => facing < 0 ? x : combatData.arena.width - x;

function place(beat: (typeof BEATS)[BeatId], facing: 1 | -1): void {
  const me = state.player as Fighter, other = state.worker;
  me.x = mirror(beat.x, facing);
  me.y = beat.elevation;
  me.facing = facing;
  me.crouch = beat.crouch;
  me.blocking = false;
  me.stun = 0;
  me.hurt = 0;
  me.reaction = null;
  me.walk = null;
  me.stop = 0;
  me.action = beat.actionTime === null ? null
    : { kind: 'animatorEdgeReturn', time: beat.actionTime, connected: false };
  other.x = mirror(OPPONENT_X, facing);
  other.y = 0;
  other.facing = -facing as 1 | -1;
  other.crouch = false;
  other.blocking = false;
  other.reaction = null;
  other.stun = 0;
  other.hurt = 0;
  other.walk = null;
  other.stop = 0;
  other.action = null;
}

/** The exact SpriteDraw the renderer builds for the staged Animator, plus its resolver's contact facts. */
function animatorDraw(me: Fighter) {
  const drawn = registeredDraw('animator', me, state.time, FIGHTERS)!;
  const draw: SpriteDraw = {
    category: drawn.category, index: drawn.index, pose: drawn.pose,
    x: me.x, y: ground - me.y, facing: -me.facing,
    squash: 1, offsetX: 0, rotation: 0,
    frame: assets.manifest[drawn.category]![drawn.index]!, breath: 0, alpha: 1, hurt: false,
  };
  return { draw, hurt: drawn.hurt, hit: drawn.hit };
}

function stage(beat: BeatId, facing: 1 | -1 = -1): Record<string, unknown> {
  const beatDefinition = BEATS[beat];
  place(beatDefinition, facing);
  renderer.draw(state as Fight);
  const me = state.player;
  const { draw, hurt, hit } = animatorDraw(me);
  const frame = assets.manifest[draw.category]![draw.index]!;
  log.textContent = `${log.textContent ? `${log.textContent}\n` : ''}${beat}@${facing} staged`;
  return {
    beat,
    facing,
    root: { x: me.x, y: me.y },
    drawn: { category: draw.category, index: draw.index, pose: draw.pose },
    frame: { anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale, width: frame.width, height: frame.height },
    hurt,
    hit,
    opponent: { x: state.worker.x, facing: state.worker.facing },
    ground,
  };
}

/**
 * The decoded registered canvas capture of one beat: the drawing rendered
 * alone through the exact shared transform, with the pinned v3 landmarks
 * projected through the same matrix and their decoded alpha sampled. The
 * nose-to-eye screen distance is the stature check the spec compares against
 * the idle reference — stable landmarks, never the full alpha-box height.
 */
function landmarks(beat: BeatId, facing: 1 | -1 = -1): Record<string, unknown> {
  const beatDefinition = BEATS[beat];
  place(beatDefinition, facing);
  const me = state.player;
  const { draw } = animatorDraw(me);
  const matrix = spriteMatrix(draw);
  const offscreen = document.createElement('canvas');
  offscreen.width = canvas.width;
  offscreen.height = canvas.height;
  const offctx = offscreen.getContext('2d', { willReadFrequently: true })!;
  drawSpriteDraw(offctx, draw, assets);
  const probe = (name: 'nose' | 'nearEye', source: number[]): { point: number[]; alpha: number } => {
    const [x, y] = apply(matrix, source[0]!, source[1]!);
    const alpha = offctx.getImageData(Math.round(x), Math.round(y), 1, 1).data[3]!;
    return { point: [Math.round(x * 10) / 10, Math.round(y * 10) / 10], alpha };
  };
  const pose = draw.category === 'animator'
    ? (draw.index === 0 ? 'idle' : draw.index === 2 ? 'crouch' : `animator-${draw.index}`)
    : (['idle', 'crouch', 'exit', 'windup', 'strike'] as const)[draw.index]!;
  const points = POSE_POINTS[pose];
  const nose = probe('nose', points.nose);
  const nearEye = probe('nearEye', points.nearEye);
  return {
    beat,
    facing,
    drawn: { category: draw.category, index: draw.index, pose: draw.pose },
    nose, nearEye,
    headDistance: Math.hypot(nose.point[0]! - nearEye.point[0]!, nose.point[1]! - nearEye.point[1]!),
    root: { x: me.x, y: me.y },
  };
}

/** The pinned v3 handoff landmarks, in unmirrored source pixels per pose. */
const POSE_POINTS: Record<string, { nose: number[]; nearEye: number[] }> = {
  idle: { nose: [294, 449], nearEye: [377, 412] },
  crouch: { nose: [368, 575], nearEye: [447, 534] },
  exit: { nose: [127, 253], nearEye: [194, 216] },
  windup: { nose: [216, 278], nearEye: [284, 244] },
  strike: { nose: [302, 297], nearEye: [370, 263] },
};

function dataUrl(): string {
  return canvas.toDataURL('image/png');
}

function clear(): void {
  log.textContent = '';
}

const api = { stage, landmarks, dataUrl, clear };
(window as unknown as { animatorEdgeReturnStage: typeof api }).animatorEdgeReturnStage = api;

// The opening staging doubles as the load signal for the browser specs.
stage('standing');

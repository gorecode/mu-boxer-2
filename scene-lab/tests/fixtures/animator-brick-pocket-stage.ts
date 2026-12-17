import '../../src/fight/style.css';
import { loadAssets, FightRenderer } from '../../src/fight/render.ts';
import { FightSession, type Fight, type Fighter } from '../../src/fight/model.ts';
import { createFightState } from '../../src/fight/state.ts';
import { FIGHTERS } from '../../src/fight/fighters.ts';
import { combatData } from '../../src/fight/combat-data.ts';
import { registeredDraw } from '../../src/fight/boxer-animation.ts';

/**
 * The #890 brick toss staging host: a scoped fixture that draws the approved
 * six-cel set and the independent brick prop through the real render path —
 * the shipped manifest and lossless WebP assets, the shared pose registration
 * resolver and the real `FightRenderer` over the real Shopfront arena at
 * normal scale. Production grants, input and the runtime launcher are the
 * companion release task #891, so nothing here spawns a model projectile: the
 * release and settle brick beats overlay the approved prop sprite at the
 * registered launch origin (`brickToss.launch`) and at the pinned preview's
 * flight sample, as staging evidence only.
 */

const ground = combatData.arena.ground;
const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const log = document.getElementById('host-log')!;

const assets = await loadAssets({ arena: 'shopfront' });
// Stills: reduced motion keeps the strike-arc cue and shake out of the captures.
const renderer = new FightRenderer(canvas, assets, true);
const state = createFightState('street', true, { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
new FightSession('street', true, state, undefined, undefined, FIGHTERS);
state.phase = 'fighting';
state.countdown = 0;

/**
 * The approved beats at the pinned preview staging: the preview stages the
 * left-facing thrower at `rabbitX` 1298 attacking right-to-left toward the
 * standing Boxer at 405, so the preview-faithful facing is `-1`; the mirrored
 * run reflects the world around the arena centre. The root stays planted —
 * both boots carry the sole line through every cel.
 */
const ROOT_X = 1298;
const OPPONENT_X = 405;
/** The pinned preview flight sample the settle brick beat shows (progress 0.4). */
const PINNED_FLIGHT_SAMPLE = { x: 780.378, height: 288.276 } as const;

const beats = {
  idle: { actionTime: null, brick: null },
  search: { actionTime: 0.18, brick: null },
  reveal: { actionTime: 0.32, brick: null },
  windup: { actionTime: 0.46, brick: null },
  release: { actionTime: 0.62, brick: null },
  releaseBrick: { actionTime: 0.62, brick: 'launch' },
  settle: { actionTime: 0.82, brick: null },
  settleBrick: { actionTime: 0.82, brick: 'flight' },
} as const;

type BeatId = keyof typeof beats;
const mirror = (x: number, facing: number): number => facing < 0 ? x : combatData.arena.width - x;

function drawBrick(worldX: number, height: number, facing: 1 | -1): void {
  const frame = assets.manifest.animatorBrick[0]!;
  const c = canvas.getContext('2d')!;
  c.save();
  c.translate(worldX, ground - height);
  c.scale(facing, 1);
  c.scale(frame.scale, frame.scale);
  c.drawImage(assets.animatorBrick[0]!, -frame.anchorX, -frame.anchorY, frame.width, frame.height);
  c.restore();
}

function place(beat: (typeof beats)[BeatId], facing: 1 | -1): void {
  const me = state.player as Fighter, other = state.worker;
  me.x = mirror(ROOT_X, facing);
  me.y = 0;
  me.facing = facing;
  me.crouch = false;
  me.blocking = false;
  me.stun = 0;
  me.hurt = 0;
  me.reaction = null;
  me.walk = null;
  me.stop = 0;
  me.action = beat.actionTime === null ? null
    : { kind: 'animatorBrickPocket', time: beat.actionTime, connected: false };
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

function stage(beat: BeatId, facing: 1 | -1 = -1): Record<string, unknown> {
  const beatDefinition = beats[beat];
  place(beatDefinition, facing);
  renderer.draw(state as Fight);
  let brick: { x: number; height: number } | null = null;
  if (beatDefinition.brick === 'launch') {
    const origin = combatData.brickToss.launch;
    brick = { x: mirror(ROOT_X, facing) + facing * origin.ahead, height: origin.height };
    drawBrick(brick.x, brick.height, facing);
  } else if (beatDefinition.brick === 'flight') {
    brick = { x: mirror(PINNED_FLIGHT_SAMPLE.x, facing), height: PINNED_FLIGHT_SAMPLE.height };
    drawBrick(brick.x, brick.height, facing);
  }
  const me = state.player;
  const drawn = registeredDraw('animator', me, state.time, FIGHTERS);
  const frame = drawn ? assets.manifest[drawn.category]![drawn.index]! : null;
  log.textContent = `${log.textContent ? `${log.textContent}\n` : ''}${beat}@${facing} staged`;
  return {
    beat,
    facing,
    root: { x: me.x, y: me.y },
    drawn: drawn ? { category: drawn.category, index: drawn.index, pose: drawn.pose } : null,
    frame: frame ? { anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale, width: frame.width, height: frame.height } : null,
    hurt: drawn ? drawn.hurt : null,
    hit: drawn ? drawn.hit : null,
    brick,
    opponent: { x: state.worker.x, facing: state.worker.facing },
    ground,
  };
}

function dataUrl(): string {
  return canvas.toDataURL('image/png');
}

function clear(): void {
  log.textContent = '';
}

const api = { stage, dataUrl, clear };
(window as unknown as { animatorBrickPocketStage: typeof api }).animatorBrickPocketStage = api;

// The opening staging doubles as the load signal for the browser specs.
stage('idle');

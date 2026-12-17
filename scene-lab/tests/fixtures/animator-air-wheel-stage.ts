import '../../src/fight/style.css';
import { loadAssets, FightRenderer } from '../../src/fight/render.ts';
import { FightSession, type Fight, type Fighter } from '../../src/fight/model.ts';
import { createFightState } from '../../src/fight/state.ts';
import { FIGHTERS } from '../../src/fight/fighters.ts';
import { combatData } from '../../src/fight/combat-data.ts';
import { registeredDraw } from '../../src/fight/boxer-animation.ts';

/**
 * The #884 Air Wheel staging host: a scoped fixture that draws the approved
 * six-cel set through the real render path — the shipped manifest and lossless
 * WebP assets, the shared pose registration resolver and the real
 * `FightRenderer` over the real Shopfront arena at normal scale. The production
 * flight is the companion release task #885, so the root positions here are the
 * pinned preview's frameSchedule converted through the runtime anchors: the
 * same conversion the exporter certifies. Nothing here stages production input.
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
 * The approved beats at the pinned preview staging, converted to the runtime
 * root convention: `height` is the fighter root's height above the floor, the
 * support point that leaves the floor at takeoff and returns to it at the
 * landing. The preview stages the left-facing actor attacking right-to-left,
 * so the preview-faithful facing is `-1`; the mirrored run reflects the world
 * around the arena centre.
 */
const beats = {
  loadedCrouch: { x: 1250, height: 0, opponentX: 647, crouch: true, actionTime: null },
  takeoff: { x: 1202, height: 80.1, opponentX: 647, crouch: false, actionTime: 0.03 },
  firstBoot: { x: 940, height: 240.5, opponentX: 647, crouch: false, actionTime: 0.22 },
  exchange: { x: 897, height: 214.6, opponentX: 614, crouch: false, actionTime: 0.34 },
  secondBoot: { x: 851, height: 159.8, opponentX: 608, crouch: false, actionTime: 0.45 },
  landing: { x: 813, height: 0, opponentX: 550, crouch: false, actionTime: 0.7 },
  idle: { x: 1150, height: 0, opponentX: 647, crouch: false, actionTime: null },
} as const;

type BeatId = keyof typeof beats;
const mirror = (x: number, facing: number): number => facing < 0 ? x : combatData.arena.width - x;

function place(beat: (typeof beats)[BeatId], facing: 1 | -1): void {
  const me = state.player as Fighter, other = state.worker;
  me.x = mirror(beat.x, facing);
  me.y = beat.height;
  me.facing = facing;
  me.crouch = beat.crouch;
  me.blocking = false;
  me.stun = 0;
  me.hurt = 0;
  me.reaction = null;
  me.walk = null;
  me.stop = 0;
  me.action = beat.actionTime === null ? null
    : { kind: 'animatorAirWheel', time: beat.actionTime, connected: false };
  other.x = mirror(beat.opponentX, facing);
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
  place(beats[beat], facing);
  renderer.draw(state as Fight);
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
(window as unknown as { animatorAirWheelStage: typeof api }).animatorAirWheelStage = api;

// The opening staging doubles as the load signal for the browser specs.
stage('loadedCrouch');


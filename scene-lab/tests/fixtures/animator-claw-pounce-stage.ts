import { idleFightInput, type FightInput } from '../../src/fight/control-input.ts';
import { idleFallbackSprite } from '../../src/fight/boxer-animation.ts';
import { combatData } from '../../src/fight/combat-data.ts';
import { FIGHTERS } from '../../src/fight/fighters.ts';
import { createPvPRound, type PvPRound } from '../../src/fight/pvp.ts';
import { FightRenderer, identityView, loadAssets, type Assets } from '../../src/fight/render.ts';
import { directionFrame, idleInput } from '../../src/fight/state.ts';
import type { Fight, FightEvent } from '../../src/fight/types.ts';

/**
 * Scoped #887 runtime stage: production PvPRound, production moves and the
 * real Shopfront FightRenderer. Positions are legal arena placements and every
 * press goes through the ordinary FightInput path; the fixture only steps the
 * fixed clock to a named frame so the Chromium evidence can capture the
 * ascent contact, descent contact, full arc and empty landing deterministically.
 */
type CaptureKind = 'ascent-contact' | 'descent-contact' | 'mirrored-contact' | 'flight-apex' | 'empty-landing';

interface CaptureInfo {
  kind: CaptureKind;
  seat: 'p1' | 'p2';
  x: number;
  y: number;
  startX: number;
  facing: 1 | -1;
  action: string;
  time: number;
  pose: number;
  category: string;
  index: number;
  hp: number;
  targetHp: number;
  events: string[];
}

const neutral = () => directionFrame(idleInput());
const frame = (held: Partial<ReturnType<typeof neutral>> = {}, events: FightInput['events'] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events: [...events], jump: false, dodge: false });
const pounce = (): FightInput => frame({ up: true }, [{ type: 'press', button: 'light' }]);

const canvas = document.getElementById('stage-canvas') as HTMLCanvasElement;
const status = document.getElementById('stage-status')!;
let assets: Assets | undefined;
let renderer: FightRenderer | undefined;

function setPositions(round: PvPRound, seat: 'p1' | 'p2', animatorX: number, gap: number): { facing: 1 | -1; startX: number } {
  const s = round.state as unknown as Fight;
  const facing: 1 | -1 = seat === 'p1' ? 1 : -1;
  const otherX = animatorX + facing * gap;
  if (otherX < combatData.arena.minX || otherX > combatData.arena.maxX) throw new Error('illegal staged gap');
  const animator = seat === 'p1' ? s.player : s.worker;
  const target = seat === 'p1' ? s.worker : s.player;
  animator.x = animatorX; animator.facing = facing; animator.y = 0;
  target.x = otherX; target.facing = facing === 1 ? -1 : 1; target.y = 0;
  return { facing, startX: animator.x };
}

function sample(round: PvPRound, seat: 'p1' | 'p2', input: FightInput): FightEvent[] {
  round.stepFrame(seat === 'p1' ? { p1: input, p2: idleFightInput() } : { p1: idleFightInput(), p2: input });
  return [...(round.state.events as FightEvent[])];
}

function capture(request: { kind: CaptureKind }): CaptureInfo {
  if (!assets || !renderer) throw new Error('assets are not ready');
  const seat: 'p1' | 'p2' = request.kind === 'mirrored-contact' ? 'p2' : 'p1';
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'animator', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'animator', p2Controller: 'human' });
  round.start();
  for (let i = 0; i < 400 && (round.state as unknown as Fight).phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  const placement = request.kind === 'ascent-contact' || request.kind === 'mirrored-contact'
    ? { animatorX: seat === 'p1' ? 520 : 1110, gap: 520 }
    : request.kind === 'descent-contact'
      ? { animatorX: 340, gap: 740 }
      : { animatorX: seat === 'p1' ? 215 : 1385, gap: 1105 };
  const { facing, startX } = setPositions(round, seat, placement.animatorX, placement.gap);
  const s = round.state as unknown as Fight;
  const me = seat === 'p1' ? s.player : s.worker;
  const target = seat === 'p1' ? s.worker : s.player;
  const events: string[] = [];
  sample(round, seat, pounce());
  for (let i = 0; i < 260; i++) {
    const stepEvents = sample(round, seat, idleFightInput());
    events.push(...stepEvents.filter(event => ['hit', 'block', 'miss', 'jump', 'land'].includes(event.type)).map(event => `${event.type}:${event.attack ?? ''}`));
    if (request.kind === 'ascent-contact' || request.kind === 'descent-contact' || request.kind === 'mirrored-contact') {
      if (stepEvents.some(event => event.type === 'hit')) break;
    } else if (request.kind === 'flight-apex') {
      if (me.action && me.action.time >= 0.5) break;
    } else if (request.kind === 'empty-landing') {
      if (me.action && me.y < 1e-6 && me.action.time >= 0.85) break;
    }
  }
  renderer.draw(round.state, false, identityView());
  const drawn = idleFallbackSprite('animator', me, s.time, FIGHTERS);
  const info: CaptureInfo = {
    kind: request.kind, seat, x: me.x, y: me.y, startX, facing,
    action: me.action?.kind ?? '', time: me.action?.time ?? 0,
    pose: idleFallbackSprite('animator', me, s.time, FIGHTERS).index,
    category: drawn.category, index: drawn.index,
    hp: me.hp, targetHp: target.hp, events,
  };
  round.dispose();
  return info;
}

const api = {
  ready: (): boolean => renderer !== undefined,
  capture,
  canvasDataUrl: (): string => canvas.toDataURL('image/png'),
};
(window as unknown as { clawPounceStage: typeof api }).clawPounceStage = api;

loadAssets({ arena: 'shopfront' }).then(loaded => {
  assets = loaded;
  renderer = new FightRenderer(canvas, loaded, true);
  status.textContent = 'ready';
  capture({ kind: 'ascent-contact' });
}).catch((error: unknown) => {
  status.textContent = `error ${error instanceof Error ? error.message : String(error)}`;
});

import { combatData } from '../../src/fight/combat-data.ts';
import { FIGHTERS } from '../../src/fight/fighters.ts';
import { moves, type Attack, type Cel, type Move, type MoveCatalog } from '../../src/fight/moves.ts';
import { ANIMATOR_POSE_REGISTRATION, registeredClipPose } from '../../src/fight/pose-registration.ts';
import { FightRenderer, identityView, loadAssets, type Assets } from '../../src/fight/render.ts';
import { createFightState } from '../../src/fight/state.ts';
import { apply, fighterSprites, spriteMatrix } from '../../src/fight/sprite.ts';
import type { MatchConfig } from '../../src/fight/types.ts';

/**
 * Scoped #886 preview of the approved two-paw claw pounce poses through the
 * real FightRenderer on the Shopfront platform (#886). The production catalog
 * has no pounce action until the companion release #887; this fixture adds a
 * preview-only cel table so the registered animatorClawPounce clip draws the
 * exact windup and slash poses, plus the reused idle and crouch, at the v3
 * handoff's staged positions and facings.
 */
const POSES = ['idle', 'crouch', 'windup', 'slash'] as const;
type PoseName = typeof POSES[number];
const PREVIEW_KIND = 'animatorClawPounce';

const previewMove: Move = {
  damage: 0, level: 'mid', push: 0, hitstun: 0, stop: [0, 0], reaction: 'light', lift: 0,
  windup: 3, active: 1, recovery: 0, range: 0,
  cels: POSES.map((_, pose): Cel => ({
    phase: pose === 3 ? 'active' : 'windup',
    duration: 1,
    pose,
    hurt: [...combatData.geometry.animatorClawPounce[pose]!],
    hit: [],
  })),
};
const catalog = { ...moves, [PREVIEW_KIND]: previewMove } as unknown as MoveCatalog;

const canvas = document.getElementById('preview-canvas') as HTMLCanvasElement;
const status = document.getElementById('preview-status')!;
let assets: Assets | undefined;
let renderer: FightRenderer | undefined;

interface StageRequest {
  pose: PoseName;
  x: number;
  elevation?: number;
  opponentX?: number;
  seat?: 'p1' | 'p2';
}

interface StageInfo {
  pose: PoseName;
  frameIndex: number;
  frame: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  binding: ReturnType<typeof registeredClipPose>;
  draw: { category: string; index: number; x: number; y: number; facing: number };
  anchor: [number, number];
}

function stage(request: StageRequest): StageInfo {
  if (!assets || !renderer) throw new Error('assets are not ready');
  const seat = request.seat ?? 'p2';
  const match: MatchConfig = seat === 'p2'
    ? { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'human' } }
    : { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } };
  const s = createFightState('street', false, match, FIGHTERS);
  s.phase = 'fighting';
  s.countdown = 0;
  s.time = 0;
  const frameIndex = POSES.indexOf(request.pose);
  const animator = seat === 'p1' ? s.player : s.worker;
  const opponent = seat === 'p1' ? s.worker : s.player;
  animator.x = request.x;
  animator.y = request.elevation ?? 0;
  animator.facing = seat === 'p1' ? 1 : -1;
  animator.action = { kind: PREVIEW_KIND as Attack, time: frameIndex + 0.5, connected: false };
  opponent.x = request.opponentX ?? (seat === 'p2' ? request.x - 300 : request.x + 300);
  opponent.y = 0;
  opponent.facing = seat === 'p1' ? -1 : 1;
  opponent.action = null;
  renderer.draw(s, false, identityView());
  const draws = fighterSprites(animator, true, assets.manifest, 0, null, true, false, undefined, undefined, catalog, 'animator', FIGHTERS);
  const draw = draws.find(entry => entry.category === 'animatorClawPounce') ?? draws[0]!;
  const anchor = apply(spriteMatrix(draw), draw.frame.anchorX, draw.frame.anchorY);
  return {
    pose: request.pose,
    frameIndex,
    frame: assets.manifest.animatorClawPounce[frameIndex]!,
    binding: registeredClipPose(ANIMATOR_POSE_REGISTRATION, PREVIEW_KIND, frameIndex),
    draw: { category: draw.category, index: draw.index, x: draw.x, y: draw.y, facing: draw.facing },
    anchor: [anchor[0], anchor[1]],
  };
}

const api = {
  ready: (): boolean => renderer !== undefined,
  stage,
  canvasDataUrl: (): string => canvas.toDataURL('image/png'),
  manifest: (): Assets['manifest']['animatorClawPounce'] | null => assets?.manifest.animatorClawPounce ?? null,
};
(window as unknown as { clawPouncePreview: typeof api }).clawPouncePreview = api;

loadAssets({ arena: 'shopfront' }).then(loaded => {
  assets = loaded;
  renderer = new FightRenderer(canvas, loaded, true, () => catalog, 1, FIGHTERS);
  status.textContent = 'ready';
  stage({ pose: 'windup', x: 1070, elevation: 420, opponentX: 390 });
}).catch((error: unknown) => {
  status.textContent = `error ${error instanceof Error ? error.message : String(error)}`;
});

import { combatData } from '../../src/fight/combat-data.ts';
import { FIGHTERS } from '../../src/fight/fighters.ts';
import { moves, type Attack, type Cel, type Move, type MoveCatalog } from '../../src/fight/moves.ts';
import { ANIMATOR_POSE_REGISTRATION, poseContactBoxes, registeredClipPose } from '../../src/fight/pose-registration.ts';
import { drawSpriteDraw } from '../../src/fight/presentation.ts';
import { FightRenderer, identityView, loadAssets, type Assets } from '../../src/fight/render.ts';
import { createFightState } from '../../src/fight/state.ts';
import { apply, fighterSprites, spriteMatrix, type SpriteDraw } from '../../src/fight/sprite.ts';
import type { MatchConfig } from '../../src/fight/types.ts';

/**
 * Scoped #907 preview of the approved standing and crouching Light bite poses
 * through the real FightRenderer on the Shopfront arena. The production catalog
 * has no bite action until the companion release #908; this fixture adds
 * preview-only cel tables so the two registered bite clips draw their exact
 * open and snapped poses, plus the reused idle and crouch, on one unchanged
 * camera. `measure` redraws the same resolved sprite alone and reads the visible
 * fangs back from real Canvas pixels, so the jaw contact bounds are established
 * in both facings from the shipped assets.
 */
const CHAINS = {
  animatorStandingBite: ['idle', 'standingOpen', 'standingBite'],
  animatorCrouchingBite: ['crouch', 'crouchingOpen', 'crouchingBite'],
} as const;
type ChainId = keyof typeof CHAINS;
type PoseName = (typeof CHAINS)[ChainId][number];
type StagedFighter = ReturnType<typeof createFightState>['worker'];

/** The visible fangs: the same pale-ivory rule the exporter measures the pinned cels with. */
const TEETH_MIN = 175;
const TEETH_SATURATION = 60;
const TEETH_MIN_PIXELS = 40;

const previewMoves = Object.fromEntries(Object.entries(CHAINS).map(([kind, poses]): [string, Move] => [kind, {
  damage: 0, level: 'mid', push: 0, hitstun: 0, stop: [0, 0], reaction: 'light', lift: 0,
  windup: 2, active: 1, recovery: 0, range: 0,
  cels: poses.map((_, pose): Cel => ({
    phase: pose === 2 ? 'active' : 'windup',
    duration: 1,
    pose,
    hurt: [...combatData.geometry[kind as ChainId][pose]!],
    hit: [],
  })),
}])) as Record<ChainId, Move>;
const catalog = { ...moves, ...previewMoves } as unknown as MoveCatalog;

const canvas = document.getElementById('preview-canvas') as HTMLCanvasElement;
const status = document.getElementById('preview-status')!;
let assets: Assets | undefined;
let renderer: FightRenderer | undefined;

interface StageRequest {
  chain: ChainId;
  pose: number;
  x: number;
  opponentX?: number;
  seat?: 'p1' | 'p2';
  /** Source-pixel window `[left, top, right, bottom]` the fangs are measured inside. */
  window?: number[];
}

interface StageInfo {
  chain: ChainId;
  poseName: PoseName;
  frameIndex: number;
  frame: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  binding: ReturnType<typeof registeredClipPose>;
  draw: { category: string; index: number; x: number; y: number; facing: number };
  anchor: [number, number];
  hurt: readonly { left: number; bottom: number; right: number; top: number }[];
}

interface JawMeasurement {
  draw: { category: string; index: number; x: number; y: number; facing: number };
  pixels: number;
  forwardMin: number;
  forwardMax: number;
  bottom: number;
  top: number;
  canvas: { left: number; top: number; right: number; bottom: number };
}

function place(request: StageRequest): { animator: StagedFighter; state: ReturnType<typeof createFightState> } {
  const seat = request.seat ?? 'p2';
  const match: MatchConfig = seat === 'p2'
    ? { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'human' } }
    : { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } };
  const state = createFightState('street', false, match, FIGHTERS);
  state.phase = 'fighting';
  state.countdown = 0;
  state.time = 0;
  const animator = seat === 'p1' ? state.player : state.worker;
  const opponent = seat === 'p1' ? state.worker : state.player;
  animator.x = request.x;
  animator.y = 0;
  animator.facing = seat === 'p1' ? 1 : -1;
  animator.action = { kind: request.chain as Attack, time: request.pose + 0.5, connected: false };
  opponent.x = request.opponentX ?? (seat === 'p2' ? request.x - 300 : request.x + 300);
  opponent.y = 0;
  opponent.facing = seat === 'p1' ? -1 : 1;
  opponent.action = null;
  return { animator, state };
}

function resolveDraw(request: StageRequest, animator: StagedFighter): { draw: SpriteDraw; info: StageInfo } {
  if (!assets) throw new Error('assets are not ready');
  const draws = fighterSprites(animator, true, assets.manifest, 0, null, true, false, undefined, undefined, catalog, 'animator', FIGHTERS);
  const draw = draws.find(entry => entry.category === request.chain) ?? draws[0]!;
  const anchor = apply(spriteMatrix(draw), draw.frame.anchorX, draw.frame.anchorY);
  const binding = registeredClipPose(ANIMATOR_POSE_REGISTRATION, request.chain, request.pose);
  return {
    draw,
    info: {
      chain: request.chain,
      poseName: CHAINS[request.chain][request.pose]!,
      frameIndex: request.pose,
      frame: assets.manifest[request.chain][request.pose]!,
      binding,
      draw: { category: draw.category, index: draw.index, x: draw.x, y: draw.y, facing: draw.facing },
      anchor: [anchor[0], anchor[1]],
      hurt: poseContactBoxes(binding.contact),
    },
  };
}

function stage(request: StageRequest): StageInfo {
  if (!assets || !renderer) throw new Error('assets are not ready');
  const { animator, state } = place(request);
  renderer.draw(state, false, identityView());
  return resolveDraw(request, animator).info;
}

/**
 * Redraws the resolved sprite alone and measures its visible fangs in the shared
 * root convention: the same pale-ivory rule and manual head window the pinned
 * cels are measured with, read back from real Canvas pixels. A rendered group
 * keeps the source's minimum area, so resampling specks stay out of the bounds.
 */
function measure(request: StageRequest): JawMeasurement {
  if (!assets) throw new Error('assets are not ready');
  const window = request.window;
  if (!window) throw new Error('the fang window is required');
  const { animator } = place(request);
  const { draw } = resolveDraw(request, animator);
  if (draw.rotation !== 0 || draw.offsetX !== 0 || draw.squash !== 1 || draw.breath !== 0) {
    throw new Error('the staged draw carries a transform the fang measurement does not invert');
  }
  const offscreen = document.createElement('canvas');
  offscreen.width = canvas.width;
  offscreen.height = canvas.height;
  const context = offscreen.getContext('2d', { willReadFrequently: true })!;
  drawSpriteDraw(context, draw, assets);
  const { width, height } = offscreen;
  const data = context.getImageData(0, 0, width, height).data;
  const scale = draw.frame.scale;
  const minGroup = Math.max(1, Math.round(TEETH_MIN_PIXELS * scale * scale));
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      if (data[offset + 3]! < 128) continue;
      const r = data[offset]!, g = data[offset + 1]!, b = data[offset + 2]!;
      if (Math.min(r, g, b) < TEETH_MIN || Math.max(r, g, b) - Math.min(r, g, b) > TEETH_SATURATION) continue;
      // The same manual head window the pinned cels are measured in, inverted through the draw.
      const sourceX = (x - draw.x) / (draw.facing * scale) + draw.frame.anchorX;
      const sourceY = (y - draw.y) / scale + draw.frame.anchorY;
      if (sourceX < window[0]! || sourceX >= window[2]! || sourceY < window[1]! || sourceY >= window[3]!) continue;
      mask[y * width + x] = 1;
    }
  }
  let pixels = 0, left = width, top = height, right = 0, bottom = 0;
  let forwardMin = Infinity, forwardMax = -Infinity, low = Infinity, high = -Infinity;
  const queue: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue;
    const group: number[] = [];
    queue.push(start);
    mask[start] = 2;
    while (queue.length) {
      const index = queue.pop()!;
      group.push(index);
      const x = index % width, y = Math.floor(index / width);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const neighbour = ny * width + nx;
          if (mask[neighbour] !== 1) continue;
          mask[neighbour] = 2;
          queue.push(neighbour);
        }
      }
    }
    if (group.length < minGroup) continue;
    for (const index of group) {
      const x = index % width, y = Math.floor(index / width);
      pixels++;
      if (x < left) left = x;
      if (y < top) top = y;
      if (x + 1 > right) right = x + 1;
      if (y + 1 > bottom) bottom = y + 1;
      // Forward is left in the source, so the drawn sign flips it for the mirrored facing.
      const forward = (draw.x - x) * draw.facing;
      const elevation = draw.y - y;
      if (forward < forwardMin) forwardMin = forward;
      if (forward > forwardMax) forwardMax = forward;
      if (elevation < low) low = elevation;
      if (elevation > high) high = elevation;
    }
  }
  return {
    draw: { category: draw.category, index: draw.index, x: draw.x, y: draw.y, facing: draw.facing },
    pixels,
    forwardMin: pixels ? forwardMin : 0,
    forwardMax: pixels ? forwardMax : 0,
    bottom: pixels ? low : 0,
    top: pixels ? high : 0,
    canvas: { left: pixels ? left : 0, top: pixels ? top : 0, right, bottom },
  };
}

const api = {
  ready: (): boolean => renderer !== undefined,
  stage,
  measure,
  canvasDataUrl: (): string => canvas.toDataURL('image/png'),
  manifest: (): Assets['manifest'] | null => assets?.manifest ?? null,
};
(window as unknown as { animatorGroundBitesPreview: typeof api }).animatorGroundBitesPreview = api;

loadAssets({ arena: 'shopfront' }).then(loaded => {
  assets = loaded;
  renderer = new FightRenderer(canvas, loaded, true, () => catalog, 1, FIGHTERS);
  status.textContent = 'ready';
  stage({ chain: 'animatorStandingBite', pose: 2, x: 1150, opponentX: 850 });
}).catch((error: unknown) => {
  status.textContent = `error ${error instanceof Error ? error.message : String(error)}`;
});

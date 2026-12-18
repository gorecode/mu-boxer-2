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
 * Scoped #916 staging host for the approved crouch-jump bite poses: the two
 * registered four-cel hop-bite chains draw through the real FightRenderer on
 * the Shopfront arena. The pinned preview schedule arrives from the export
 * ledger, so the fixture stages the exact beat choreography the approved GIF
 * comparison shows — the canonical crouch, the open jaws, the two closed-jaw
 * contacts and the shared recovery tuck — on one unchanged camera, in both
 * facings, and reads the visible fangs back from real Canvas pixels. The
 * production grants, input and CPU selection are the companion task #917 and
 * are deliberately absent here.
 */
const TEETH_MIN = 175;
const TEETH_SATURATION = 40;
const TEETH_MIN_PIXELS = 40;
const GROUND = combatData.arena.ground;
const ARENA_WIDTH = combatData.arena.width;
const POSE_INDEX = { crouch: 0, dartOpen: 1, dartBite: 2, tuck: 3, riseOpen: 1, riseBite: 2 } as const;

export interface Beat { pose: string; x: number; y: number; contact: boolean; ms: number }
interface ChainInit {
  kind: 'animatorHopDart' | 'animatorHopRise';
  poses: string[];
  beats: Beat[];
  cue: [number, number];
  impact: number;
}
interface InitRequest { chains: ChainInit[] }

type ChainKind = 'animatorHopDart' | 'animatorHopRise';
type StagedFighter = ReturnType<typeof createFightState>['player'];

interface ChainState { kind: ChainKind; poses: string[]; beats: Beat[]; cue: [number, number]; impact: number; move: Move }
const chains: Partial<Record<ChainKind, ChainState>> = {};

let assets: Assets | undefined;
let renderer: FightRenderer | undefined;
const canvas = document.getElementById('preview-canvas') as HTMLCanvasElement;
const status = document.getElementById('preview-status')!;

function buildCels(chain: ChainInit): Cel[] {
  return chain.beats.map((beat, index): Cel => ({
    phase: beat.contact ? 'active' : index < chain.impact ? 'windup' : 'recovery',
    duration: beat.ms / 1000,
    pose: POSE_INDEX[beat.pose as keyof typeof POSE_INDEX],
    hurt: [...combatData.geometry[chain.kind][POSE_INDEX[beat.pose as keyof typeof POSE_INDEX]]!],
    hit: [],
  }));
}

/** The staged action time of one beat: its own cel midpoint over the pinned schedule. */
function beatTime(chain: ChainState, beat: number): number {
  let elapsed = 0;
  for (let index = 0; index < beat; index++) elapsed += chain.beats[index]!.ms / 1000;
  return elapsed + chain.beats[beat]!.ms / 2000;
}

function init(request: InitRequest): void {
  if (!assets) throw new Error('assets are not ready');
  for (const chain of request.chains) {
    const move: Move = {
      damage: 0, level: 'mid', push: 0, hitstun: 0, stop: [0, 0], reaction: 'light', lift: 0,
      windup: 2, active: 1, recovery: 0, range: 0,
      cels: buildCels(chain),
    };
    chains[chain.kind] = { ...chain, move };
  }
  const catalog = { ...moves, ...Object.fromEntries(Object.values(chains).map(state => [state!.kind, state!.move])) } as unknown as MoveCatalog;
  renderer = new FightRenderer(canvas, assets, true, () => catalog, 1, FIGHTERS);
}

function place(request: { kind: ChainKind; beat: number; facing: 1 | -1 }): { me: StagedFighter; state: ReturnType<typeof createFightState> } {
  const chain = chains[request.kind]!;
  const match: MatchConfig = { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } };
  const state = createFightState('street', false, match, FIGHTERS);
  state.phase = 'fighting';
  state.countdown = 0;
  state.time = 0;
  const me = state.player as StagedFighter;
  const other = state.worker;
  const mirrored = request.facing > 0;
  const beat = chain.beats[request.beat]!;
  me.x = mirrored ? ARENA_WIDTH - beat.x : beat.x;
  me.y = GROUND - beat.y;
  me.facing = request.facing;
  me.crouch = false;
  me.blocking = false;
  me.stun = 0;
  me.hurt = 0;
  me.reaction = null;
  me.walk = null;
  me.stop = 0;
  me.action = { kind: chain.kind as Attack, time: beatTime(chain, request.beat), connected: false };
  other.x = mirrored ? ARENA_WIDTH - chain.cue[0] : chain.cue[0];
  other.y = 0;
  other.facing = -request.facing as 1 | -1;
  other.crouch = false;
  other.blocking = false;
  other.reaction = null;
  other.stun = 0;
  other.hurt = 0;
  other.walk = null;
  other.stop = 0;
  other.action = null;
  return { me, state };
}

interface StageInfo {
  kind: ChainKind;
  poseName: string;
  beat: number;
  facing: 1 | -1;
  celPose: number;
  root: { x: number; elevation: number };
  screenRoot: { x: number; y: number };
  drawn: { category: string; index: number };
  frame: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  anchor: [number, number];
  hurt: readonly { left: number; bottom: number; right: number; top: number }[];
  pose: string;
}

function resolveDraw(request: { kind: ChainKind; beat: number; facing: 1 | -1 }, me: StagedFighter): { draw: SpriteDraw; info: StageInfo } {
  if (!assets) throw new Error('assets are not ready');
  const chain = chains[request.kind]!;
  const catalog = { ...moves, ...Object.fromEntries(Object.values(chains).map(state => [state!.kind, state!.move])) } as unknown as MoveCatalog;
  const draws = fighterSprites(me, false, assets.manifest, 0, null, true, false, undefined, undefined, catalog, 'animator', FIGHTERS);
  const draw = draws.find(entry => entry.category === request.kind) ?? draws[0]!;
  const anchor = apply(spriteMatrix(draw), draw.frame.anchorX, draw.frame.anchorY);
  const binding = registeredClipPose(ANIMATOR_POSE_REGISTRATION, request.kind, draw.index);
  const beat = chain.beats[request.beat]!;
  return {
    draw,
    info: {
      kind: request.kind,
      poseName: chain.poses[draw.index]!,
      beat: request.beat,
      facing: request.facing,
      celPose: draw.index,
      root: { x: me.x, elevation: me.y },
      screenRoot: { x: draw.x, y: draw.y },
      drawn: { category: draw.category, index: draw.index },
      frame: { ...draw.frame },
      anchor: [anchor[0], anchor[1]],
      hurt: poseContactBoxes(binding.contact),
      pose: beat.pose,
    },
  };
}

function stage(request: { kind: ChainKind; beat: number; facing?: 1 | -1 }): StageInfo {
  if (!assets || !renderer) throw new Error('assets are not ready');
  const facing = request.facing ?? -1;
  const { me, state } = place({ kind: request.kind, beat: request.beat, facing });
  renderer.draw(state, false, identityView());
  return resolveDraw({ kind: request.kind, beat: request.beat, facing }, me).info;
}

interface JawMeasurement {
  drawn: { category: string; index: number };
  facing: 1 | -1;
  pixels: number;
  forwardMin: number;
  forwardMax: number;
  bottom: number;
  top: number;
  canvas: { left: number; top: number; right: number; bottom: number };
}

/**
 * Redraws the resolved sprite alone and measures its visible fangs in the
 * shared root convention: the same pale-ivory rule the pinned cels are
 * measured with, read back from real Canvas pixels inside the recorded
 * source window. A rendered group keeps the source's minimum area, so
 * resampling specks stay out of the bounds.
 */
function measure(request: { kind: ChainKind; beat: number; facing?: 1 | -1; window: number[] }): JawMeasurement {
  if (!assets) throw new Error('assets are not ready');
  const facing = request.facing ?? -1;
  const { me } = place({ kind: request.kind, beat: request.beat, facing });
  const { draw } = resolveDraw({ kind: request.kind, beat: request.beat, facing }, me);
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
      // The recorded source window, inverted through the draw.
      const sourceX = (x - draw.x) / (draw.facing * scale) + draw.frame.anchorX;
      const sourceY = (y - draw.y) / scale + draw.frame.anchorY;
      if (sourceX < request.window[0]! || sourceX >= request.window[2]! || sourceY < request.window[1]! || sourceY >= request.window[3]!) continue;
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
      if (elevation > high) high = high === -Infinity ? elevation : Math.max(high, elevation);
    }
  }
  return {
    drawn: { category: draw.category, index: draw.index },
    facing,
    pixels,
    forwardMin: pixels ? forwardMin : 0,
    forwardMax: pixels ? forwardMax : 0,
    bottom: pixels ? low : 0,
    top: pixels ? high : 0,
    canvas: { left: pixels ? left : 0, top: pixels ? top : 0, right, bottom },
  };
}

/**
 * The pinned fixed-scale comparison, rebuilt on Canvas: variant A staged at
 * its beat on the left half, variant B at the same beat on the right half,
 * both at the unchanged world scale and floor. Returns the composed data URL.
 */
function comparison(beat: number): string {
  if (!assets || !renderer) throw new Error('assets are not ready');
  const layers: HTMLCanvasElement[] = [];
  for (const kind of ['animatorHopDart', 'animatorHopRise'] as const) {
    const { me, state } = place({ kind, beat, facing: -1 });
    renderer.draw(state, false, identityView());
    resolveDraw({ kind, beat, facing: -1 }, me);
    const layer = document.createElement('canvas');
    layer.width = canvas.width;
    layer.height = canvas.height;
    layer.getContext('2d')!.drawImage(canvas, 0, 0);
    layers.push(layer);
  }
  const composed = document.createElement('canvas');
  composed.width = canvas.width * 2;
  composed.height = canvas.height;
  const context = composed.getContext('2d')!;
  context.drawImage(layers[0]!, 0, 0);
  context.drawImage(layers[1]!, canvas.width, 0);
  return composed.toDataURL('image/png');
}

const api = {
  ready: (): boolean => assets !== undefined,
  init,
  stage,
  measure,
  comparison,
  canvasDataUrl: (): string => canvas.toDataURL('image/png'),
  manifest: (): Assets['manifest'] | null => assets?.manifest ?? null,
};
(window as unknown as { animatorHopBitesStage: typeof api }).animatorHopBitesStage = api;

loadAssets({ arena: 'shopfront' }).then(loaded => {
  assets = loaded;
  status.textContent = 'ready';
}).catch((error: unknown) => {
  status.textContent = `error ${error instanceof Error ? error.message : String(error)}`;
});

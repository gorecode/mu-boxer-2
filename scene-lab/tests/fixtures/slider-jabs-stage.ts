import { combatData } from '../../src/fight/combat-data.ts';
import { FIGHTERS } from '../../src/fight/fighters.ts';
import { moves, type Attack, type Cel, type Move, type MoveCatalog } from '../../src/fight/moves.ts';
import { SLIDER_POSE_REGISTRATION, poseContactBoxes, registeredClipPose } from '../../src/fight/pose-registration.ts';
import { drawSpriteDraw } from '../../src/fight/presentation.ts';
import { FightRenderer, identityView, loadAssets, type Assets } from '../../src/fight/render.ts';
import { createFightState } from '../../src/fight/state.ts';
import { apply, fighterSprites, spriteMatrix, type SpriteDraw } from '../../src/fight/sprite.ts';
import type { MatchConfig } from '../../src/fight/types.ts';

/**
 * Scoped #947 staging host for the approved rock-horns jab media: the two
 * registered clips, the double-horns finish and the Boxer comic recoil draw
 * through the shipped manifest, the shared pose registration resolver and the
 * real Underpass renderer on one unchanged camera — the same floor the staged
 * fight and the approved concept use. The pinned preview schedule arrives from
 * the export ledger, so the fixture stages the exact beat choreography the
 * approved GIF shows: the two distinct preps, both fingertip contacts at the
 * real Boxer's face height in both facings, the comic recoil at each contact
 * and the deadpan coda. The production grants, input and CPU selection are the
 * companion tasks #948/#949 and are deliberately absent here.
 */
const GROUND = combatData.arena.ground;
const ARENA_WIDTH = combatData.arena.width;
const POSE_INDEX = { 'left-prep': 0, 'left-hit': 1, 'right-prep': 2, 'right-hit': 3, coda: 4 } as const;
type PoseName = keyof typeof POSE_INDEX;
/** The pair gap that puts the calibrated fingertip reach on the defender's registered face: the face rides 10..50 forward of his root, so the touch band [210.1, 215.1] meets it at a 242 root gap. */
const PAIR_GAP = 242;
/** The calibrated fingertip zones of the two hit cels; the spec proves these equal the export ledger's records. */
const CONTACT_ZONES: Record<string, { left: number; right: number; bottom: number; top: number }> = {
  'left-hit': { left: 210.1, right: 215.1, bottom: 509.8, top: 541.4 },
  'right-hit': { left: 208.6, right: 213.0, bottom: 505.4, top: 541.4 },
};

export interface Beat { pose: PoseName; ms: number; impact: boolean; recoil: boolean; label: string }
interface ClipInit { kind: string; poses: PoseName[]; beats: Beat[] }
interface InitRequest { clips: ClipInit[] }

type StagedFighter = ReturnType<typeof createFightState>['player'];

interface ClipState { kind: string; poses: PoseName[]; beats: Beat[]; move: Move }
const clips: Partial<Record<string, ClipState>> = {};

let assets: Assets | undefined;
let renderer: FightRenderer | undefined;
let refused: string | null = null;
const canvas = document.getElementById('preview-canvas') as HTMLCanvasElement;
const status = document.getElementById('preview-status')!;

function buildCels(clip: ClipInit): Cel[] {
  const impact = clip.beats.findIndex(beat => beat.impact);
  return clip.beats.map((beat, index): Cel => ({
    phase: beat.impact ? 'active' : impact >= 0 && index < impact ? 'windup' : 'recovery',
    duration: beat.ms / 1000,
    // The staged pose identity is clip-local, exactly how the registration binds the cel.
    pose: clip.poses.indexOf(beat.pose),
    hurt: [...combatData.geometry.sliderJabs[POSE_INDEX[beat.pose]]!],
    hit: [],
  }));
}

function init(request: InitRequest): void {
  if (!assets) throw new Error('assets are not ready');
  for (const clip of request.clips) {
    const move: Move = {
      damage: 0, level: 'mid', push: 0, hitstun: 0, stop: [0, 0], reaction: 'light', lift: 0,
      windup: 2, active: 1, recovery: 0, range: 0,
      cels: buildCels(clip),
    };
    clips[clip.kind] = { ...clip, move };
  }
  const catalog = { ...moves, ...Object.fromEntries(Object.values(clips).map(state => [state!.kind, state!.move])) } as unknown as MoveCatalog;
  renderer = new FightRenderer(canvas, assets, true, () => catalog, 1, FIGHTERS);
}

/** The staged action time of one beat: its own cel midpoint over the pinned schedule. */
function beatTime(clip: ClipState, beat: number): number {
  let elapsed = 0;
  for (let index = 0; index < beat; index++) elapsed += clip.beats[index]!.ms / 1000;
  return elapsed + clip.beats[beat]!.ms / 2000;
}

interface PlaceRequest { kind: string; beat: number; facing: 1 | -1; recoil: boolean }

function place(request: PlaceRequest): { me: StagedFighter; state: ReturnType<typeof createFightState> } {
  const clip = clips[request.kind]!;
  const match: MatchConfig = { p1: 'slider', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } };
  const state = createFightState('street', false, match, FIGHTERS);
  state.phase = 'fighting';
  state.countdown = 0;
  state.time = 0;
  const me = state.player as StagedFighter;
  const other = state.worker;
  // Facing +1 stages the attack toward screen right; the mirrored arrangement
  // reflects both roots around the arena centre on the same floor and camera.
  const centre = ARENA_WIDTH / 2;
  const mirrored = request.facing < 0;
  me.x = mirrored ? centre + PAIR_GAP / 2 : centre - PAIR_GAP / 2;
  me.y = 0;
  me.facing = request.facing;
  me.crouch = false;
  me.blocking = false;
  me.stun = 0;
  me.hurt = 0;
  me.reaction = null;
  me.walk = null;
  me.stop = 0;
  me.action = { kind: clip.kind as Attack, time: beatTime(clip, request.beat), connected: false };
  other.x = mirrored ? centre - PAIR_GAP / 2 : centre + PAIR_GAP / 2;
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
  kind: string;
  poseName: PoseName;
  predictedFrame: number;
  beat: number;
  facing: 1 | -1;
  celPose: number;
  celPoseLocal: number;
  recoil: boolean;
  root: { x: number; elevation: number };
  screenRoot: { x: number; y: number };
  drawn: { category: string; index: number };
  frame: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  anchor: [number, number];
  contact: readonly { left: number; bottom: number; right: number; top: number }[];
  contactWorld: { left: number; right: number; bottom: number; top: number } | null;
  faceWorld: { left: number; right: number; bottom: number; top: number };
  contactOnFace: boolean;
  defender: { x: number; facing: number };
}

function drawOf(me: StagedFighter): SpriteDraw {
  if (!assets) throw new Error('assets are not ready');
  const catalog = { ...moves, ...Object.fromEntries(Object.values(clips).map(state => [state!.kind, state!.move])) } as unknown as MoveCatalog;
  const resolved = fighterSprites(me, false, assets.manifest, 0, null, true, false, undefined, undefined, catalog, 'slider', FIGHTERS);
  return resolved.find(entry => entry.category === 'sliderJabs') ?? resolved[0]!;
}

function stage(request: PlaceRequest): StageInfo {
  if (!assets || !renderer) throw new Error('assets are not ready');
  const clip = clips[request.kind]!;
  const beat = clip.beats[request.beat]!;
  const { me, state } = place(request);
  const defenderX = state.worker.x;
  const defenderFacing = state.worker.facing;
  // The recoil beat replaces the standing defender with the comic recoil
  // drawing at his own mark: the defender steps out of frame and the approved
  // cel draws exactly where he stood.
  const recoil = beat.recoil && request.recoil;
  if (recoil) state.worker.x = ARENA_WIDTH + 600;
  renderer.draw(state, false, identityView());
  if (recoil) {
    state.worker.x = defenderX;
    drawRecoil(defenderFacing, defenderX);
  }
  const draw = drawOf(me);
  const anchor = apply(spriteMatrix(draw), draw.frame.anchorX, draw.frame.anchorY);
  const stagedPose = clip.beats[request.beat]!.pose;
  const binding = registeredClipPose(SLIDER_POSE_REGISTRATION, clip.kind, clip.poses.indexOf(stagedPose));
  const zone = CONTACT_ZONES[stagedPose];
  const contactWorld = zone
    ? (request.facing === 1
      ? { left: me.x + zone.left, right: me.x + zone.right, bottom: zone.bottom, top: zone.top }
      : { left: me.x - zone.right, right: me.x - zone.left, bottom: zone.bottom, top: zone.top })
    : null;
  const faceWorld = defenderFacing === 1
    ? { left: defenderX + 10, right: defenderX + 50, bottom: 500, top: 555 }
    : { left: defenderX - 50, right: defenderX - 10, bottom: 500, top: 555 };
  const contactOnFace = contactWorld !== null && contactWorld.right >= faceWorld.left && contactWorld.left <= faceWorld.right &&
    contactWorld.top >= faceWorld.bottom && contactWorld.bottom <= faceWorld.top;
  return {
    kind: clip.kind,
    poseName: stagedPose,
    predictedFrame: POSE_INDEX[stagedPose],
    beat: request.beat,
    facing: request.facing,
    celPose: draw.index,
    celPoseLocal: draw.pose,
    recoil,
    root: { x: me.x, elevation: me.y },
    screenRoot: { x: draw.x, y: draw.y },
    drawn: { category: draw.category, index: draw.index },
    frame: { ...draw.frame },
    anchor: [anchor[0], anchor[1]],
    contact: poseContactBoxes(binding.contact),
    contactWorld,
    faceWorld,
    contactOnFace,
    defender: { x: defenderX, facing: defenderFacing },
  };
}

/** Draws the approved comic recoil cel at the defender's mark with the real Boxer frame. */
function drawRecoil(defenderFacing: number, defenderX: number): void {
  if (!assets) throw new Error('assets are not ready');
  const frame = assets.manifest.sliderJabReact[0]!;
  const draw: SpriteDraw = {
    category: 'sliderJabReact', index: 0, pose: 0, frame,
    // The recoil cel draws left-facing; the defender facing right mirrors it,
    // so the lean falls away from the attacker exactly like the concept.
    x: defenderX, y: GROUND,
    facing: -defenderFacing as 1 | -1,
    squash: 1, offsetX: 0, rotation: 0, breath: 0, alpha: 1, hurt: false,
  };
  drawSpriteDraw(canvas.getContext('2d')!, draw, assets);
}

/**
 * Redraws the resolved attacker sprite alone and measures its alpha bounds in
 * the shared root convention, plus the drawn fingertip pixels inside the
 * recorded source window: the same clean-alpha and contact read-back the
 * registered zone was measured with, from real Canvas pixels.
 */
function measure(request: PlaceRequest): {
  drawn: { category: string; index: number };
  facing: 1 | -1;
  pixels: number;
  forwardMin: number;
  forwardMax: number;
  bottom: number;
  top: number;
  fingertip: { forwardMin: number; forwardMax: number; bottom: number; top: number; pixels: number };
} {
  if (!assets || !renderer) throw new Error('assets are not ready');
  const { me } = place(request);
  const draw = drawOf(me);
  if (draw.rotation !== 0 || draw.offsetX !== 0 || draw.squash !== 1 || draw.breath !== 0) {
    throw new Error('the staged draw carries a transform the measurement does not invert');
  }
  const offscreen = document.createElement('canvas');
  offscreen.width = canvas.width;
  offscreen.height = canvas.height;
  const context = offscreen.getContext('2d', { willReadFrequently: true })!;
  drawSpriteDraw(context, draw, assets);
  const { width, height } = offscreen;
  const data = context.getImageData(0, 0, width, height).data;
  const scale = draw.frame.scale;
  // The recorded fingertip window of the staged cel, in the drawing's own
  // source coordinates (the kit draws right-facing, forward = +source-x): the
  // mirror happens at draw time and does not move the source window.
  const stagedPose = clips[request.kind]!.beats[request.beat]!.pose;
  const zone = CONTACT_ZONES[stagedPose];
  if (!zone) throw new Error(`the staged pose ${stagedPose} carries no fingertip zone`);
  const window = {
    x0: draw.frame.anchorX + zone.left / scale,
    x1: draw.frame.anchorX + zone.right / scale,
  };
  const y0 = draw.frame.anchorY - zone.top / scale, y1 = draw.frame.anchorY - zone.bottom / scale;
  let pixels = 0, forwardMin = Infinity, forwardMax = -Infinity, low = Infinity, high = -Infinity;
  let tipPixels = 0, tipForwardMin = Infinity, tipForwardMax = -Infinity, tipLow = Infinity, tipHigh = -Infinity;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      if (data[offset + 3]! < 128) continue;
      pixels++;
      // Forward is the screen direction the model faces: the right-facing kit
      // drawn unmirrored fronts +x, the mirrored draw fronts -x.
      const forward = (x - draw.x) * me.facing;
      const elevation = draw.y - y;
      if (forward < forwardMin) forwardMin = forward;
      if (forward > forwardMax) forwardMax = forward;
      if (elevation < low) low = elevation;
      if (elevation > high) high = Math.max(high, elevation);
      const sourceX = (x - draw.x) / (draw.facing * scale) + draw.frame.anchorX;
      const sourceY = (y - draw.y) / scale + draw.frame.anchorY;
      if (sourceX < window.x0 || sourceX >= window.x1 || sourceY < y0 || sourceY >= y1) continue;
      tipPixels++;
      if (forward < tipForwardMin) tipForwardMin = forward;
      if (forward > tipForwardMax) tipForwardMax = forward;
      if (elevation < tipLow) tipLow = elevation;
      if (elevation > tipHigh) tipHigh = Math.max(tipHigh, elevation);
    }
  }
  return {
    drawn: { category: draw.category, index: draw.index },
    facing: request.facing,
    pixels,
    forwardMin: pixels ? forwardMin : 0,
    forwardMax: pixels ? forwardMax : 0,
    bottom: pixels ? low : 0,
    top: pixels ? high : 0,
    // The drawn fingertip band, in the shared forward/up convention: the
    // calibrated reach and height the registered zone predicts.
    fingertip: {
      forwardMin: tipPixels ? tipForwardMin : 0,
      forwardMax: tipPixels ? tipForwardMax : 0,
      bottom: tipPixels ? tipLow : 0,
      top: tipPixels ? tipHigh : 0,
      pixels: tipPixels,
    },
  };
}

/**
 * The pinned fixed-scale contact sheet, rebuilt on Canvas: each approved
 * contact staged against the real standing Boxer on the same Underpass floor
 * and camera — left then right, each in both facings. Returns the composed
 * data URL.
 */
function contactSheet(): string {
  const beats: Array<{ kind: string; beat: number; facing: 1 | -1 }> = [
    { kind: 'sliderJabLeft', beat: 2, facing: -1 },
    { kind: 'sliderJabRight', beat: 2, facing: -1 },
    { kind: 'sliderJabLeft', beat: 2, facing: 1 },
    { kind: 'sliderJabRight', beat: 2, facing: 1 },
  ];
  const layers: HTMLCanvasElement[] = [];
  for (const request of beats) {
    if (!assets || !renderer) throw new Error('assets are not ready');
    const { state } = place({ ...request, recoil: false });
    renderer.draw(state, false, identityView());
    const layer = document.createElement('canvas');
    layer.width = canvas.width;
    layer.height = canvas.height;
    layer.getContext('2d')!.drawImage(canvas, 0, 0);
    layers.push(layer);
  }
  const composed = document.createElement('canvas');
  composed.width = canvas.width * 2;
  composed.height = canvas.height * 2;
  const context = composed.getContext('2d')!;
  layers.forEach((layer, index) => {
    context.drawImage(layer, (index % 2) * canvas.width, Math.floor(index / 2) * canvas.height);
  });
  return composed.toDataURL('image/png');
}

const api = {
  ready: (): boolean => assets !== undefined,
  init,
  stage,
  measure,
  contactSheet,
  canvasDataUrl: (): string => canvas.toDataURL('image/png'),
  manifest: (): Assets['manifest'] | null => assets?.manifest ?? null,
  refused: (): string | null => refused,
  schedule: (): Record<string, { poses: string[]; beats: Array<{ pose: string; ms: number; impact: boolean; recoil: boolean; label: string }> }> =>
    structuredClone(EMBEDDED_SCHEDULE),
  contacts: (): Record<string, { left: number; right: number; bottom: number; top: number }> => structuredClone(CONTACT_ZONES),
  /** Opaque-pixel count of one screen rect: a drawn figure fills its own marks. */
  regionPixels: (rect: { left: number; top: number; right: number; bottom: number }): number => {
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    const x = Math.max(0, Math.floor(rect.left)), y = Math.max(0, Math.floor(rect.top));
    const width = Math.max(0, Math.min(canvas.width, Math.ceil(rect.right)) - x);
    const height = Math.max(0, Math.min(canvas.height, Math.ceil(rect.bottom)) - y);
    if (!width || !height) return 0;
    const data = context.getImageData(x, y, width, height).data;
    let pixels = 0;
    for (let index = 3; index < data.length; index += 4) {
      if (data[index]! >= 128) pixels++;
    }
    return pixels;
  },
  /** Content digest of one screen rect: two different drawings of the same mark disagree. */
  regionDigest: (rect: { left: number; top: number; right: number; bottom: number }): string => {
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    const x = Math.max(0, Math.floor(rect.left)), y = Math.max(0, Math.floor(rect.top));
    const width = Math.max(0, Math.min(canvas.width, Math.ceil(rect.right)) - x);
    const height = Math.max(0, Math.min(canvas.height, Math.ceil(rect.bottom)) - y);
    if (!width || !height) return 'empty';
    const data = context.getImageData(x, y, width, height).data;
    let hash = 0x811c9dc5;
    for (let index = 0; index < data.length; index += 16) {
      hash = (hash ^ data[index]!) * 0x01000193 >>> 0;
    }
    return hash.toString(16);
  },
};
(window as unknown as { sliderJabsStage: typeof api }).sliderJabsStage = api;

const corrupt = new URLSearchParams(location.search).has('corrupt');
const load = corrupt
  ? loadAssets({ arena: 'underpass' }).then(loaded => new Promise<Assets>((resolve, reject) => {
      // The asset loader approves the decoded drawing itself; a preview file
      // that arrives wrong must be refused, not resized.
      const image = new Image();
      image.onload = () => {
        const frame = loaded.manifest.sliderJabReact[0]!;
        if (image.naturalWidth !== frame.width || image.naturalHeight !== frame.height) {
          reject(new Error('preview drawing refused by asset validation'));
          return;
        }
        resolve(loaded);
      };
      image.onerror = () => reject(new Error('preview drawing refused by asset validation'));
      image.src = 'data:image/webp,bogus';
    }))
  : loadAssets({ arena: 'underpass' });

load.then(loaded => {
  assets = loaded;
  status.textContent = 'ready';
  runFromQuery();
}).catch((error: unknown) => {
  refused = error instanceof Error ? error.message : String(error);
  status.textContent = `refused ${refused}`;
});

/**
 * Direct-link inspection: `?clip=left|right|coda` and `?pair=left-right|right-left`
 * stage that clip's pinned beats on a timer with the drawn cel and beat published
 * on the canvas dataset, so each clip is addressable by its own URL. The beat
 * table embeds the approved presentation schedule; the spec proves it matches
 * the export ledger's preview timeline, so the two cannot drift apart.
 */
const EMBEDDED_SCHEDULE: Record<string, { poses: PoseName[]; beats: Beat[] }> = {
  sliderJabLeft: {
    poses: ['left-prep', 'left-hit'],
    beats: [
      { pose: 'left-prep', ms: 80, impact: false, recoil: false, label: 'Левый джеб' },
      { pose: 'left-hit', ms: 40, impact: true, recoil: false, label: 'Левый джеб' },
      { pose: 'left-hit', ms: 50, impact: false, recoil: true, label: 'Левый джеб' },
      { pose: 'left-prep', ms: 70, impact: false, recoil: false, label: 'Левый джеб' },
    ],
  },
  sliderJabRight: {
    poses: ['right-prep', 'right-hit'],
    beats: [
      { pose: 'right-prep', ms: 80, impact: false, recoil: false, label: 'Правый джеб' },
      { pose: 'right-hit', ms: 40, impact: true, recoil: false, label: 'Правый джеб' },
      { pose: 'right-hit', ms: 50, impact: false, recoil: true, label: 'Правый джеб' },
      { pose: 'right-prep', ms: 70, impact: false, recoil: false, label: 'Правый джеб' },
    ],
  },
  sliderJabPairLR: {
    poses: ['left-prep', 'left-hit', 'right-prep', 'right-hit', 'coda'],
    beats: [
      { pose: 'left-prep', ms: 80, impact: false, recoil: false, label: 'Связка · левая → правая' },
      { pose: 'left-hit', ms: 40, impact: true, recoil: false, label: 'Связка · левая → правая' },
      { pose: 'left-hit', ms: 50, impact: false, recoil: true, label: 'Связка · левая → правая' },
      { pose: 'right-prep', ms: 70, impact: false, recoil: false, label: 'Связка · левая → правая' },
      { pose: 'right-hit', ms: 40, impact: true, recoil: false, label: 'Связка · левая → правая' },
      { pose: 'right-hit', ms: 60, impact: false, recoil: true, label: 'Связка · левая → правая' },
      { pose: 'coda', ms: 310, impact: false, recoil: false, label: 'Связка · левая → правая' },
    ],
  },
  sliderJabPairRL: {
    poses: ['right-prep', 'right-hit', 'left-prep', 'left-hit', 'coda'],
    beats: [
      { pose: 'right-prep', ms: 80, impact: false, recoil: false, label: 'Связка · правая → левая' },
      { pose: 'right-hit', ms: 40, impact: true, recoil: false, label: 'Связка · правая → левая' },
      { pose: 'right-hit', ms: 50, impact: false, recoil: true, label: 'Связка · правая → левая' },
      { pose: 'left-prep', ms: 70, impact: false, recoil: false, label: 'Связка · правая → левая' },
      { pose: 'left-hit', ms: 40, impact: true, recoil: false, label: 'Связка · правая → левая' },
      { pose: 'left-hit', ms: 60, impact: false, recoil: true, label: 'Связка · правая → левая' },
      { pose: 'coda', ms: 310, impact: false, recoil: false, label: 'Связка · правая → левая' },
    ],
  },
  sliderJabCoda: {
    poses: ['coda'],
    beats: [
      { pose: 'coda', ms: 310, impact: false, recoil: false, label: 'Двойные рога' },
    ],
  },
};

function runFromQuery(): void {
  const params = new URLSearchParams(location.search);
  const name = params.get('clip') ?? params.get('pair');
  if (!name) return;
  const kind = name === 'left' ? 'sliderJabLeft'
    : name === 'right' ? 'sliderJabRight'
    : name === 'coda' ? 'sliderJabCoda'
    : name === 'left-right' ? 'sliderJabPairLR'
    : name === 'right-left' ? 'sliderJabPairRL' : null;
  if (!kind) return;
  const segment = EMBEDDED_SCHEDULE[kind]!;
  init({ clips: [{ kind, poses: [...segment.poses], beats: segment.beats.map(beat => ({ ...beat })) }] });
  const facing: 1 | -1 = params.get('facing') === '1' ? 1 : -1;
  let beat = 0;
  const tick = (): void => {
    const info = stage({ kind, beat, facing, recoil: true });
    canvas.dataset.clip = kind;
    canvas.dataset.beat = String(beat);
    canvas.dataset.pose = info.poseName;
    canvas.dataset.sprite = `${info.drawn.category}-${info.drawn.index}`;
    beat = (beat + 1) % segment.beats.length;
  };
  tick();
  window.setInterval(tick, 420);
}

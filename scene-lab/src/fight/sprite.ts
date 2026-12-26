import { combatData } from './combat-data.ts';
import { celAt, moves as baselineMoves, type MoveCatalog } from './moves.ts';
import { HAIR_WHIRL_SPIN } from './hair-whirl.ts';
import { idleFallbackSprite, boxerPose, spriteSelection, workerPose } from './boxer-animation.ts';
import { dashPhase, dashProgress } from './dash.ts';
import { FIGHTERS, fighterArtFacesLeft, fighterControlFamily, type FighterRegistry } from './fighters.ts';
import { dogCel, dogDrawShift, dogInFront } from './dog-animation.ts';
import { angelikaSpriteSegmentWarp, calibrateFighterFrame, type SpriteSegmentWarp } from './fighter-scale.ts';
import { backToMarkDrawFacing } from './angelika-back-to-mark.ts';
import { stoolBackflipAnchorDx, stoolBackflipAnchorLift, stoolBackflipRotation } from './grandma-stool.ts';
import { lowTumbleAnchorDx, lowTumbleAnchorLift, lowTumbleRotation } from './grandma-tumble.ts';
import { tumbleAnchorDx, tumbleAnchorLift, tumbleRotation } from './bandit-tumble.ts';
import type { SpriteCategory, SpriteFrame, SpriteManifest } from './sprite-sets.ts';
import { endingTiming } from './state.ts';
import type { CharacterId, FighterView as Fighter, FightView as Fight, FightView } from './types.ts';

export type { SpriteCategory, SpriteFrame, SpriteManifest } from './sprite-sets.ts';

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
  /** Present when the drawn bitmap is the segment-calibrated warp of the source image (`frame` is its bitmap registration). */
  warp?: SpriteSegmentWarp;
  /** Vertical shift inside the frame (worker breathing). */
  breath: number;
  alpha: number;
  /** Brightness/sepia flash while taking a hit. */
  hurt: boolean;
}

/** Axis-aligned world box of one drawing after the same transform `drawSpriteDraw` applies. */
export interface SpriteWorldBounds { left: number; right: number; top: number; bottom: number }

/**
 * World envelope of one drawn sprite. Registered `visibleBounds` hug the opaque
 * silhouette; otherwise the full frame is used. Camera framing reads this box
 * so a tall pose is not approximated by the standing 640 px proxy.
 */
export function spriteDrawBounds(s: SpriteDraw): SpriteWorldBounds {
  const frame = s.frame;
  const box = frame.visibleBounds ?? [0, 0, frame.width, frame.height];
  const corners: Array<readonly [number, number]> = [
    [box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]],
  ];
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  const cos = Math.cos(s.rotation), sin = Math.sin(s.rotation);
  for (const [ix, iy] of corners) {
    let x = (ix - frame.anchorX) * frame.scale;
    let y = (iy - frame.anchorY + s.breath) * frame.scale;
    y += 220;
    const rx = x * cos - y * sin, ry = x * sin + y * cos;
    x = (rx + s.offsetX) * s.facing * s.squash;
    y = ry - 220;
    x += s.x; y += s.y;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  return { left, right, top, bottom };
}

function base(worker: boolean, category: SpriteCategory, index: number, pose: number, frame: SpriteFrame, x: number, y: number, facing: number, hurt: boolean): SpriteDraw {
  return { category, index, pose, frame, x, y, facing, squash: 1, offsetX: 0, rotation: 0, breath: 0, alpha: 1, hurt };
}

/** Calibrated frame and optional bitmap-warp descriptor for one fighter sprite slot. */
function calibratedSlot(character: string, category: SpriteCategory, index: number, rawFrame: SpriteFrame): { frame: SpriteFrame; warp?: SpriteSegmentWarp } {
  const frame = calibrateFighterFrame(character, rawFrame, category, index);
  const warp = character === 'angelika' ? angelikaSpriteSegmentWarp(category, index, rawFrame) : undefined;
  return warp ? { frame, warp } : { frame };
}

/** The rise after a knockdown (`rise` 0 → 1): the fall's own drawings in reverse — lying → hit pose untilting — dissolving into the stance. */
function risingSprites(f: Fighter, worker: boolean, manifest: SpriteManifest, facing: number, hurt: boolean, rise: number, reducedMotion: boolean): SpriteDraw[] {
  const key: SpriteCategory = worker ? 'worker' : 'boxer';
  const x = fighterAnchor(f, null, undefined, rise).x;
  const tilt = reducedMotion ? 0 : 1.05 * (worker ? 1 : -1) * Math.max(0, 1 - 2 * rise);
  const hit = 1 - Math.abs(2 * rise - 1), stance = Math.max(0, 2 * rise - 1);
  const sprites: SpriteDraw[] = [];
  for (const [index, alpha, angle] of [[11, 1 - 2 * rise, 0], [6, hit, tilt], [0, stance, 0]]) {
    if (alpha > 0) sprites.push({ ...base(worker, key, index!, index!, manifest[key][index!], x, combatData.arena.ground - f.y, facing, hurt), rotation: angle, alpha });
  }
  return sprites;
}

/**
 * World point under the drawn fighter: the fall and rise slides are part of the
 * silhouette, so an under-foot overlay (the PvP seat markers #290) follows this
 * anchor instead of the raw model position.
 */
export function fighterAnchor(f: Fighter, ending: Fight['ending'], flight?: number, rise?: number): { x: number; y: number } {
  const y = combatData.arena.ground - f.y;
  if (f.hp === 0 || f.reaction === 'down' || f.reaction === 'getup') {
    const progress = f.reaction === 'getup' ? 1 - Math.max(0, Math.min(1, rise ?? 0))
      : flight ?? (ending?.stage === 'fall' ? Math.min(1, ending.elapsed / endingTiming.fall)
        : f.hp > 0 && f.y > 0 ? Math.max(0, Math.min(1, (300 - f.vy) / 600)) : 1);
    return { x: flight !== undefined ? f.x : f.x + (Math.max(350, Math.min(1250, f.x)) - f.x) * progress, y };
  }
  return { x: f.x, y };
}

/**
 * The shared fall tip of a fighter that declares no dedicated fall and ground
 * cels (#791): the declared hit drawing rotates around its boot line while the
 * silhouette foreshortens, so a knockdown and a grounded KO stay readable
 * without inventing drawings and the fallen body keeps the composition band.
 */
const FALL_TIP = 1.45;
const FALL_TIP_SQUASH = 0.45;

/**
 * The renderer's impact and landing shake translate the scene by up to 10 px;
 * registered silhouettes keep that same margin from either arena edge so the
 * complete picture stays inside the canvas through the shake too.
 */
const VISIBLE_BOUND_MARGIN = 10;

/**
 * Horizontal placement of one drawing with its registered visible bounds:
 * mirrored with the real sprite transform, then clamped so the whole visible
 * silhouette stays inside the arena. Frames without registered bounds and
 * drawings already inside the range keep their exact anchor.
 */
export function fitVisibleX(frame: SpriteFrame, facing: number, x: number): number {
  const bounds = frame.visibleBounds;
  if (!bounds) return x;
  const left = (bounds[0] - frame.anchorX) * frame.scale;
  const right = (bounds[2] - frame.anchorX) * frame.scale;
  const min = (facing > 0 ? -left : right) + VISIBLE_BOUND_MARGIN;
  const max = (facing > 0 ? combatData.arena.width - right : combatData.arena.width + left) - VISIBLE_BOUND_MARGIN;
  return min > max ? (min + max) / 2 : Math.max(min, Math.min(max, x));
}

/**
 * Sprites of one fighter in draw order: the defeated blend, otherwise the current drawing with its motion transform.
 */
export function fighterSprites(f: Fighter, worker: boolean, manifest: SpriteManifest, time: number, ending: Fight['ending'], reducedMotion: boolean, changing = false, flight?: number, rise?: number, catalog: MoveCatalog = baselineMoves, character: CharacterId = worker ? 'worker' : 'boxer', fighters: FighterRegistry = FIGHTERS, summonCel: number | null = null, boxerBodyJab = false, trolleyCatchPose: number | null = null, boomerangCatchPose: number | null = null): SpriteDraw[] {
  // The draw family is the character's, resolved through the registry: the
  // mirrored worker-family path and the pose resolver follow the seat's
  // occupant, never the slot name. The `worker` flag only picks the default
  // character and stays for the established call sites. The mirror follows
  // the art's own declared facing (#947): left-facing kits (the worker
  // family's convention) mirror when the model faces right, right-facing kits
  // (the Slider) mirror when he faces left.
  const family = fighterControlFamily(character, fighters) === 'worker';
  const facesLeft = fighterArtFacesLeft(character, fighters);
  const facing = facesLeft ? -f.facing : f.facing, hurt = f.hurt > .2;
  const key: SpriteCategory = family ? 'worker' : 'boxer';
  // An idle-fallback fighter (the campaign Officer, or any descriptor declared
  // `art.reactions: 'idle'`) owns his approved idle cels, his declared walk
  // clip and his declared state poses. A live walk cycle picks the clip's cel;
  // the declared stance and reaction poses follow the live state (#599, #600),
  // while position, hurt flash and the ordinary KO/result paths keep running.
  // A downed body keeps the composition band the renderer holds every fallen
  // fighter inside, and the approved falling and grounded canvases keep their
  // full width around the shared anchor, so the drawn fall-back stays whole.
  if (fighters.descriptor(character).art.reactions === 'idle') {
    const descriptor = fighters.descriptor(character);
    const summon = summonCel !== null
      ? { category: descriptor.art.spriteSet, index: summonCel }
      : null;
    const downed = f.hp === 0 || f.reaction === 'down' || f.reaction === 'getup';
    const states = descriptor.art.states;
    // A fighter without declared fall and ground cels keeps the shared
    // fall/ground rendering with its own art as the source: the resolved hit
    // drawing tips over around its boot line on the same fall clock, anchor
    // slide and reduced-motion fallbacks every fighter uses, foreshortening as
    // it lies down so the fallen body stays composed on the stage.
    if (downed && !summon && states?.falling === undefined && states?.down === undefined) {
      const { category, index } = idleFallbackSprite(character, f, time, fighters, catalog);
      const progress = flight ?? (ending?.stage === 'fall' ? Math.min(1, ending.elapsed / endingTiming.fall)
        : f.hp > 0 && f.y > 0 ? Math.max(0, Math.min(1, (300 - f.vy) / 600)) : 1);
      const eased = reducedMotion ? (f.y > 0 ? 0 : 1) : Math.min(1, progress * 1.3);
      const tip = eased * FALL_TIP * (facesLeft ? 1 : -1);
      const squash = 1 - (1 - FALL_TIP_SQUASH) * eased;
      // The draw pivot sits 220 px above the feet; the feet point compensates,
      // so the boot anchor stays on its ground line while the body rotates.
      const x = fighterAnchor(f, ending, flight).x + facing * squash * 220 * Math.sin(tip);
      const y = combatData.arena.ground - f.y + 220 * (1 - Math.cos(tip));
      const slot = calibratedSlot(character, category, index, manifest[category][index]!);
      return [{ ...base(worker, category, index, 0, slot.frame, x, y, facing, hurt), ...(slot.warp ? { warp: slot.warp } : {}), squash, rotation: tip }];
    }
    // The live walk drawing resolves as a sprite set and index together (#543):
    // the declared walk clip's set while a cycle is live, the declared base set
    // for every stationary and passive drawing. The registered summon call
    // (#569) is a base-set cel and owns the drawing while the call runs.
    const spin = hairWhirlSpinDraw(character, f);
    const trolleyCatch = trolleyCatchPose !== null && character === 'grandma' ? { category: 'grandmaTrolleyWrap' as const, index: trolleyCatchPose } : null;
    const boomerangCatch = boomerangCatchPose !== null && character === 'grandma' ? { category: 'grandmaUmbrellaBoomerang' as const, index: boomerangCatchPose } : null;
    const selected = spin ?? summon ?? trolleyCatch ?? boomerangCatch ?? idleFallbackSprite(character, f, time, fighters, catalog);
    const slot = calibratedSlot(character, selected.category, selected.index, manifest[selected.category][selected.index]!);
    const frame = slot.frame;
    const anchoredX = downed ? fighterAnchor(f, ending, flight).x : f.x;
    // `banditNineCanLeft` drawings already face left (`drawFaces: 'left'`): draw them unmirrored
    // (canvas scaleX = 1) so the body faces left and the white 9 is never mirrored (#1130).
    // Mark turn-back, release and point cels are authored left-facing (`nativeFacing: -1`): honor each
    // slot's source orientation so the drawn body faces `f.facing` through the turn, release and recovery.
    const drawFacing = selected.category === 'angelikaBackToMark'
      ? backToMarkDrawFacing(selected.index, f.facing)
      : selected.category === 'banditNineCanLeft' ? 1 : facing;
    const x = fitVisibleX(frame, drawFacing, anchoredX);
    const draw: SpriteDraw = { ...base(worker, selected.category, selected.index, 0, frame, x, combatData.arena.ground - f.y, drawFacing, hurt), ...(slot.warp ? { warp: slot.warp } : {}) };
    // Stool Backflip (#1142) draws each beat cel at its own rigid backward-turn angle
    // around the same registered anchor. Because `SpriteDraw` rotates around the
    // engine pivot 220 px above `(draw.x, draw.y)`, the draw origin compensates for
    // that pivot so the source anchor lands at the exact model root X and anchor
    // height used by `fighterGeometry` — drawn silhouette and hurt boxes coincide
    // at every instant in both facings, with cel scale never warped.
    if (f.action?.kind === 'grandmaStoolBackflip') {
      const { cel } = celAt('grandmaStoolBackflip', f.action.time, catalog);
      const a = stoolBackflipRotation(cel.pose);
      const dx = stoolBackflipAnchorDx(cel.pose), lift = stoolBackflipAnchorLift(cel.pose);
      draw.offsetX = 0; draw.squash = 1; draw.rotation = a;
      draw.x = f.x + draw.facing * (dx + 220 * Math.sin(a));
      draw.y = (combatData.arena.ground - (f.y + lift)) - 220 * (Math.cos(a) - 1);
      return [draw];
    }
    // Low Tumble (#1144) draws each beat cel at its rigid forward-somersault angle
    // around the registered anchor, with the same 220 px pivot compensation so
    // the drawn anchor and `fighterGeometry` coincide at every pose in both facings.
    if (f.action?.kind === 'grandmaLowTumble') {
      const { cel } = celAt('grandmaLowTumble', f.action.time, catalog);
      const a = lowTumbleRotation(cel.pose);
      const dx = lowTumbleAnchorDx(cel.pose), lift = lowTumbleAnchorLift(cel.pose);
      draw.offsetX = 0; draw.squash = 1; draw.rotation = a;
      draw.x = f.x + draw.facing * (dx + 220 * Math.sin(a));
      draw.y = (combatData.arena.ground - (f.y + lift)) - 220 * (Math.cos(a) - 1);
      return [draw];
    }
    // Bandit's Tumble (#1128) draws each roll beat at its rigid forward-somersault
    // angle around the registered source anchor with the same 220 px pivot
    // compensation, at unchanged source scale (`squash` 1, world scale fixed),
    // so the drawn silhouette and its pre-rotated `banditTumble` hurt envelope
    // coincide at every pose and in both facings. Recovery slots 6..7 carry 0°
    // and zero anchor offset and draw the plain base `crouch` at root `f.x`.
    if (f.action?.kind === 'banditTumble') {
      const { cel } = celAt('banditTumble', f.action.time, catalog);
      const a = tumbleRotation(cel.pose);
      const dx = tumbleAnchorDx(cel.pose), lift = tumbleAnchorLift(cel.pose);
      draw.offsetX = 0; draw.squash = 1; draw.rotation = a;
      draw.x = f.x + draw.facing * (dx + 220 * Math.sin(a));
      draw.y = (combatData.arena.ground - (f.y + lift)) - 220 * (Math.cos(a) - 1);
      return [draw];
    }
    if (!spin && f.hairWhirlSpin > 0 && !reducedMotion) draw.squash = hairWhirlSpinSquash(f.hairWhirlSpin);
    return [draw];
  }
  if (f.hp === 0 || f.reaction === 'down' || f.reaction === 'getup') {
    if (f.reaction === 'getup') return risingSprites(f, family, manifest, facing, hurt, Math.max(0, Math.min(1, rise ?? 0)), reducedMotion);
    const progress = flight ?? (ending?.stage === 'fall' ? Math.min(1, ending.elapsed / endingTiming.fall)
      : f.hp > 0 && f.y > 0 ? Math.max(0, Math.min(1, (300 - f.vy) / 600)) : 1);
    const x = fighterAnchor(f, ending, flight, rise).x;
    const blend = flight !== undefined ? Math.max(0, Math.min(1, (flight - .9) / .1))
      : f.y === 0 ? 1 : reducedMotion ? 0 : Math.max(0, Math.min(1, (70 - f.y) / 70)) * Math.max(0, Math.min(1, -f.vy / 450));
    const tilt = reducedMotion ? 0 : Math.min(1, progress * 1.3) * 1.05 * (facesLeft ? 1 : -1);
    const sprites: SpriteDraw[] = [];
    for (const [index, alpha, angle] of [[6, 1 - blend, tilt], [11, blend, 0]]) {
      if (alpha > 0) sprites.push({ ...base(worker, key, index, index, manifest[key][index], x, combatData.arena.ground - f.y, facing, hurt), rotation: angle, alpha });
    }
    return sprites;
  }
  // The drawing comes from the selection shared with the animation viewer; only the placement lives here.
  let { category, index } = spriteSelection(f, family, changing, catalog, boxerBodyJab);
  // Confirmed Slider jab contacts (#948) swap the Boxer onto the pinned comic
  // recoil. The drawing faces left, so the live facing is the opposite of the
  // Boxer's own right-facing convention.
  const sliderReact = character === 'boxer' && f.sliderJabReact && (f.reaction || f.hurt > 0) && f.hp > 0;
  if (sliderReact) { category = 'sliderJabReact'; index = 0; }
  const whirlSpin = hairWhirlSpinDraw(character, f);
  if (whirlSpin) { category = whirlSpin.category; index = whirlSpin.index; }
  const pose = sliderReact ? 0 : changing && !f.reaction ? 5 : family ? workerPose(f, catalog) : boxerPose(f, catalog, boxerBodyJab);
  const drawFacing = sliderReact ? -f.facing : facing;
  const idle = !f.action && !f.reaction && f.stun <= 0 && f.y === 0 && !f.crouch;
  const breath = reducedMotion || !family ? 0 : idle ? Math.sin(time * 3.7 + (family ? 2 : 0)) * 2 : 0;
  let squash = 1;
  if (family && f.action?.kind === 'spin' && !reducedMotion) {
    const t = (f.action.time - catalog.spin.windup) / catalog.spin.active;
    if (t >= 0 && t < 1) { const turn = Math.cos((t - .25) * Math.PI * 4); squash = Math.sign(turn) * Math.max(.25, Math.abs(turn)); }
  }
  if (!whirlSpin && f.hairWhirlSpin > 0 && !reducedMotion) squash = hairWhirlSpinSquash(f.hairWhirlSpin);
  let offsetX = 0, rotation = 0;
  if (!reducedMotion) {
    if (f.dash) {
      // The dash reads on existing frames: a coil lean in the startup, a turn lean that
      // settles while the recovery stands on the new side.
      const phase = dashPhase(f.dash), progress = dashProgress(f.dash);
      if (phase === 'startup') { offsetX = -14 * progress; rotation = offsetX * .002; }
      else if (phase === 'recovery') rotation = -.09 * (1 - progress);
    } else if (family && f.action && f.action.kind !== 'shove' && f.action.kind !== 'lowHigh' && f.action.kind !== 'thrust') {
      const m = catalog[f.action.kind], t = f.action.time;
      offsetX = t < m.windup ? -8 * Math.sin(t / m.windup * Math.PI / 2) : 10 * Math.max(0, 1 - (t - m.windup) / (m.active + m.recovery));
      rotation = offsetX * .002;
    } else if (f.reaction) {
      rotation = f.reaction === 'heavy' ? -.13 : f.reaction === 'launch' ? -.22 : f.reaction === 'guard' ? -.035 : -.06;
      offsetX = -Math.min(10, f.stun * 24);
    }
    if (offsetX) offsetX *= facesLeft ? -1 : 1;
    if (rotation) rotation *= facesLeft ? -1 : 1;
  }
  return [{ ...base(worker, category, index, pose, manifest[category][index], f.x, combatData.arena.ground - f.y, drawFacing, hurt), squash, offsetX, rotation, breath }];
}

/** One shepherd draw and its depth relative to the fighters: the tug is in front, the run-through behind. */
export interface DogSpriteDraw { draw: SpriteDraw; front: boolean }
/**
 * The approved shepherd of every live summon (#569): the pinned cel of the model
 * phase at one scale, the registered mouth aligned to the victim's grip and the
 * tug drawn in front of the victim while the run-through stays behind it. The
 * projection is pure state; pause, hitstop and a restored moment show exactly
 * the same drawing.
 */
export function dogSprites(s: FightView, manifest: SpriteManifest, fighters: FighterRegistry = FIGHTERS, catalog: MoveCatalog = baselineMoves): DogSpriteDraw[] {
  const draws: DogSpriteDraw[] = [];
  for (const slot of ['player', 'worker'] as const) {
    const dog = s.dogSummon.active[slot];
    if (!dog) continue;
    const index = dogCel(dog);
    if (index === null) continue;
    const victimSlot = dog.target;
    const victim = s[victimSlot];
    const victimCharacter = s.match[victimSlot === 'player' ? 'p1' : 'p2'];
    const victimDraw = fighterSprites(victim, fighterControlFamily(victimCharacter, fighters) === 'worker', manifest, s.time, s.ending,
      false, false, undefined, undefined, catalog, victimCharacter, fighters)[0]!;
    const shift = dogDrawShift(dog, {
      character: victimCharacter, frame: victimDraw.frame,
      hitPose: victimCharacter === 'boxer' && !!(victim.reaction || victim.hurt > 0),
    });
    const frame = manifest.dog[index]!;
    const draw = base(false, 'dog', index, index, frame,
      dog.x + shift, combatData.arena.ground, -dog.facing, false);
    draws.push({ draw, front: dogInFront(dog) });
  }
  return draws;
}

function hairWhirlSpinSquash(remaining: number): number {
  const elapsed = Math.max(0, HAIR_WHIRL_SPIN - remaining);
  const turn = Math.cos(elapsed * Math.PI * 8);
  return Math.sign(turn || 1) * Math.max(.28, Math.abs(turn));
}

function hairWhirlSpinDraw(character: CharacterId, f: Fighter): { category: SpriteCategory; index: number } | null {
  if (!(f.hairWhirlSpin > 0) || f.hp <= 0) return null;
  if (character !== 'boxer') return null;
  const elapsed = Math.max(0, HAIR_WHIRL_SPIN - f.hairWhirlSpin);
  return { category: 'sliderHairWhirlSpin', index: Math.floor(elapsed / .08) % 2 };
}

/** Distal Hair Whirl lock behind the defender and the closing curl in front (#975). */
export function hairWhirlSprites(s: FightView, manifest: SpriteManifest): DogSpriteDraw[] {
  const draws: DogSpriteDraw[] = [];
  const live = s.hairWhirl.live;
  const owner = live?.owner
    ?? (s.player.action?.kind === 'sliderHairWhirl' ? 'player' : s.worker.action?.kind === 'sliderHairWhirl' ? 'worker' : null);
  if (!owner) return draws;
  const attacker = s[owner];
  if (attacker.hp <= 0 || !manifest.sliderHairWhirlHair?.[0] || !manifest.sliderHairWhirlHair?.[1]) return draws;
  const action = attacker.action?.kind === 'sliderHairWhirl' ? attacker.action : null;
  let extend = 0;
  if (live) {
    extend = live.phase === 'pull' ? 1 : Math.max(0, 1 - live.time / .16);
  } else if (action) {
    const { cel } = celAt('sliderHairWhirl', action.time);
    if (cel.pose === 1) extend = Math.min(1, Math.max(.2, action.time / .22));
    else if (cel.pose === 2) extend = .85;
    else if (cel.pose === 3) extend = Math.max(0, .4 - action.time);
  }
  if (extend <= .02) return draws;
  const facing = attacker.facing;
  const lock = { ...base(false, 'sliderHairWhirlHair', 0, 0, manifest.sliderHairWhirlHair[0], attacker.x, combatData.arena.ground, facing, false), squash: extend };
  draws.push({ draw: lock, front: false });
  if (extend > .55) {
    const curlX = live ? s[live.target].x : attacker.x + facing * 220 * extend;
    const curl = { ...base(false, 'sliderHairWhirlHair', 1, 1, manifest.sliderHairWhirlHair[1], curlX, combatData.arena.ground, facing, false), squash: Math.min(1, extend) };
    draws.push({ draw: curl, front: true });
  }
  return draws;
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

import { combatData, type DogSummonTuning } from './combat-data.ts';
import {
  dogLanding, dogLunge, dogRunCount, dogTugBase, dogTugCount, officerSummonBase,
  type SpriteFrame, type SpriteManifest,
} from './sprite-sets.ts';
import type { CharacterId, DogSummon, DogSummonState } from './types.ts';

/**
 * Presentation of the approved shepherd summon (#569). The model owns the call,
 * run, snap, hold and leave clocks; this module maps those clocks onto the pinned
 * drawing table only, so the art is never redrawn and one scale carries the whole
 * move. The B sprint uses the registered 310 ms cycle; the tug uses the registered
 * 20 ms frames and head angles; the registered mouths place the dog against the
 * victim's grip, so the pinned gesture and grip stay readable at the approved
 * 64 cm withers.
 */
export const dogRunCycleMs = 310;
/** Registered start of every B sprint drawing inside the cycle (`registration.json`). */
export const dogRunStartsMs = [0, 35, 60, 110, 137, 160, 185, 211, 241, 275] as const;
/** Registered tug head angles: the five approved grips carry these in turn. */
export const dogTugAngles = [0, -6, -12, -6, 0, 7, 3, 0] as const;
export const dogTugFrameMs = 20;
/** The contact window of the snap: the lunge leads it, the planted landing closes it. */
const snapLungeMs = 60;
/** The bite opens on the planted landing, then holds the tug sequence. */
const holdLandingMs = 40;
/** Muzzle registrations of the pinned art, in source pixels. */
const lungeMouth = { x: 116, y: 214 };
const tugMouth = { x: 161, y: 227 };
const dogAnchorX = 270;
/** The approved one scale of the whole move, certified by the pinned registration. */
export const dogScale = 1.189;
/** The approved Boxer fallback grip: the shin point of boxer-6 at its manifest frame. */
const boxerGrip = { anchorX: 158, gripX: 243 };
/** Guard arc front edge of the renderer (`guard()` ellipse at x = 70). */
const guardAhead = 70;

/** The B sprint drawing at the run phase's clock. */
export function dogRunCel(seconds: number): number {
  const phase = ((Math.max(0, seconds) * 1000) % dogRunCycleMs + dogRunCycleMs) % dogRunCycleMs;
  let index = 0;
  for (let i = 0; i < dogRunStartsMs.length; i++) if (phase >= dogRunStartsMs[i]!) index = i;
  return index;
}

/** The tug grip at the hold clock: the registered head-angle sequence over the five approved drawings. */
export function dogTugCel(seconds: number): number {
  const angle = dogTugAngles[Math.floor(Math.max(0, seconds) * 1000 / dogTugFrameMs) % dogTugAngles.length]!;
  if (angle <= -9) return dogTugBase + 3;
  if (angle < 0) return dogTugBase + 4;
  if (angle === 0) return dogTugBase;
  if (angle >= 6) return dogTugBase + 2;
  return dogTugBase + 1;
}

/** The drawing of a live summon; `null` while the dog is not yet on screen. */
export function dogCel(dog: DogSummon): number | null {
  if (dog.phase === 'call') return null;
  if (dog.phase === 'run' || dog.phase === 'leave') return dogRunCel(dog.time);
  if (dog.phase === 'snap') return dog.time * 1000 < snapLungeMs ? dogLunge : dogLanding;
  if (dog.time * 1000 < holdLandingMs) return dogLanding;
  return dogTugCel((dog.time * 1000 - holdLandingMs) / 1000);
}

/** Whether the dog shares the victim's depth: the tug is in front, the run-through stays behind. */
export function dogInFront(dog: DogSummon): boolean {
  return dog.phase === 'hold' && dog.time * 1000 >= holdLandingMs;
}

/** The victim frame the grip is measured on and whether it is the approved Boxer fallback. */
export interface DogGripTarget { readonly character: CharacterId; readonly frame: SpriteFrame; readonly hitPose: boolean }

/**
 * The visual shift of the dog from its model x, in arena pixels along the world
 * x: the registered mouth of the current cel meets the victim's registered grip
 * (or the guard's front edge on a snap) while the model keeps its own contact
 * distance. The run uses the bite alignment, so the visible mouth arrives
 * exactly when the model resolves the contact.
 */
export function dogDrawShift(dog: DogSummon, victim: DogGripTarget): number {
  if (dog.phase === 'call' || dog.phase === 'leave') return 0;
  const scale = dogScale;
  const lunge = dog.phase === 'snap' && dog.time * 1000 < snapLungeMs;
  const mouthAhead = (dogAnchorX - (lunge ? lungeMouth : tugMouth).x) * scale;
  const snap = dog.phase === 'snap';
  const gripAhead = snap ? guardAhead
    : victim.character === 'boxer' && victim.hitPose ? (boxerGrip.gripX - boxerGrip.anchorX) * victim.frame.scale
      : victim.frame.width * victim.frame.scale * 0.28;
  // Away from the victim, i.e. opposite the dog's own facing: the draw anchor
  // shifts so the cel's registered mouth meets the grip instead of the model's
  // contact anchor.
  return -dog.facing * (gripAhead + mouthAhead - combatData.dogSummon.reach);
}

/** The shared dog registration, or `undefined` before the manifest is read. */
export function dogFrameOf(manifest: SpriteManifest): SpriteFrame { return manifest.dog[0]!; }

/**
 * The officer's registered call drawing: turn, whistle (160 ms) and the turn
 * back (80 ms) on the unfrozen fight clock, read from the caller's own timeline
 * (#713). A caller in a passive reaction keeps the ordinary idle fallback; the
 * spent call itself never re-renders.
 */
export function officerSummonCel(dogs: DogSummonState, seat: 'player' | 'worker',
  tuning: DogSummonTuning = combatData.dogSummon): number | null {
  const dog = dogs.active[seat];
  if (!dog || dog.owner !== seat) return null;
  const end = tuning.turn + tuning.whistle + tuning.return;
  if (dog.callTime < tuning.turn) return officerSummonBase;
  if (dog.callTime < tuning.turn + tuning.whistle) return officerSummonBase + 1;
  if (dog.callTime < end) return officerSummonBase;
  return null;
}

/** Approved set indices, exported for tests, the guide and the animation viewer. */
export const dogSummonCels = { run: dogRunCount, landing: dogLanding, lunge: dogLunge, tug: dogTugBase, tugCount: dogTugCount } as const;

import { combatData } from './combat-data.ts';
import { STEP_SECONDS } from './time.ts';
import type { DeepReadonly, FightEvent, FightView, ProjectileEvent } from './types.ts';

/**
 * One-shot gameplay cues (#640): the shared path from a combat event to its
 * presentation. A cue is a name plus the context captured when it fired —
 * position, facing and aim — and the handler resolves how it looks from that
 * context alone. The registry keeps no cue state: a dispatch is consumed by
 * its handler at once, so the host's own effect list, clock and reset stay the
 * only boundaries, and a host that draws through the shared renderer needs no
 * edit of its own to show a new cue.
 *
 * Wiring a new cue:
 * 1. add its name and captured payload to the `Cue` union below;
 * 2. map the event that fires it in `cueFromEvent` — one cue per occurrence,
 *    none for anything that never happened;
 * 3. register its handler where the effects live (`FightRenderer`), not in a
 *    fight screen.
 */
export const SHOT_RELEASE = 'officer.shot.release';

export type DirtFeedback = 'release' | 'miss' | 'face' | 'body' | 'blocked';

export function dirtFeedback(event: Readonly<ProjectileEvent>): DirtFeedback | null {
  switch (event.phase) {
    case 'spawn': return 'release';
    case 'expire': return 'miss';
    case 'contact': return event.outcome === 'suppressed' ? null : event.outcome;
  }
}

/** The aim one release fired along (#522): level for B, descending for the down shot. */
export interface CueAim {
  readonly kind: 'shot' | 'shotDown';
  /** Forward share of the fired line's unit direction; never mirrored. */
  readonly run: number;
  /** Downward share of the fired line's unit direction; zero for the level aim. */
  readonly fall: number;
}

interface CueContext {
  /** World position where the cue fired. */
  readonly x: number;
  readonly y: number;
  readonly facing: 1 | -1;
}

/**
 * The released muzzle of one Officer shot: where it fired, which way the shooter faced and along
 * which line. `step`, when the host is a recording, is the runner step that owns the release.
 */
export interface ShotReleaseCue extends CueContext {
  readonly name: typeof SHOT_RELEASE;
  readonly aim: CueAim;
  /** Recording step of this release. Live combat omits it and ages the flash on the host clock. */
  readonly step?: number;
}

export type Cue = ShotReleaseCue;
export type CueName = Cue['name'];
export type CueHandlers = { [C in Cue as C['name']]: (cue: C) => void };

/** Exact-name one-shot cue registry: at most one handler per name, one run per dispatch. */
export class CueRegistry {
  private readonly handlers = new Map<CueName, (cue: Cue) => void>();

  /** Binds one handler to one exact name; a second handler for the same name is a wiring error. */
  register<K extends CueName>(name: K, handler: CueHandlers[K]): void {
    if (this.handlers.has(name)) throw new RangeError(`Cue already registered: ${name}`);
    this.handlers.set(name, handler as (cue: Cue) => void);
  }

  /** Dispatches one cue to the handler of its own exact name; a name nobody registered presents nothing. */
  dispatch(cue: Cue): boolean {
    const handler = this.handlers.get(cue.name);
    if (!handler) return false;
    handler(cue);
    return true;
  }
}

/**
 * The cue one event carries, or `null`. A shot release maps to exactly one cue
 * with the released muzzle position, the shooter's facing and the fired aim;
 * every other event — including an interrupted windup that never released —
 * carries none.
 */
export function cueFromEvent(event: DeepReadonly<FightEvent>, _view: FightView, step?: number): Cue | null {
  const shot = event.shot;
  if (event.type !== 'shot' || shot?.phase !== 'release') return null;
  const down = shot.kind === 'shotDown';
  const norm = down ? Math.hypot(1, combatData.shot.down.slope) : 1;
  return {
    name: SHOT_RELEASE,
    x: event.x,
    y: event.y,
    facing: shot.facing,
    aim: { kind: shot.kind, run: 1 / norm, fall: down ? combatData.shot.down.slope / norm : 0 },
    ...(step !== undefined ? { step } : {}),
  };
}

/** Visual duration of the flash (#643): the 50 ms the approved previews hold it for. */
export const MUZZLE_FLASH_SECONDS = 0.05;

/**
 * Steps a 50 ms flash stays up at the simulation rate (#727): the release step
 * through five later steps. The next step, release+6 at 120 Hz, is already 50 ms
 * and the flash is gone. Playback, a grouped batch and a seek all read this.
 */
export const MUZZLE_FLASH_VISIBLE_STEPS = Math.round(MUZZLE_FLASH_SECONDS / STEP_SECONDS);

/** Remaining life at `targetStep`, or 0 when the release is not yet due or has expired. */
export function muzzleFlashLifeAt(releaseStep: number, targetStep: number): number {
  const age = targetStep - releaseStep;
  if (age < 0 || age >= MUZZLE_FLASH_VISIBLE_STEPS) return 0;
  return MUZZLE_FLASH_SECONDS - age * STEP_SECONDS;
}

/**
 * One muzzle flash effect the cue handler emits into the host's own effect list:
 * the registered muzzle in canvas coordinates, the unit direction of the fired
 * line with the shooter's facing already applied, and the lifetime the host
 * ages on its own clock.
 */
export interface MuzzleFlashEffect {
  /** Canvas position of the registered muzzle. */
  x: number;
  y: number;
  /** Downrange unit x of the fired line; level for B, descending for the down shot. */
  dx: number;
  /** Downward unit y of the fired line in canvas coordinates; zero for the level aim. */
  dy: number;
  /** Seconds left before the host drops the flash. */
  life: number;
  /** Lifetime the flash spawned with. */
  max: number;
  /** Size multiplier: the approved flash, smaller in reduced motion. */
  size: number;
  /**
   * Recording step that owns the release (#727). Absent for live combat, which keeps
   * aging this effect on the host clock. A recorded flash is shown from this step
   * and the current runner step, not from later actor state.
   */
  releaseStep?: number;
}

export interface MuzzleFlashOptions {
  /** Where the flash goes: the host's own effect list, which owns the clock and the reset. */
  readonly spawnFlash: (flash: MuzzleFlashEffect) => void;
  /** Reduced motion keeps a smaller flash instead of the full burst. */
  readonly reducedMotion: boolean;
}

/**
 * The Officer's muzzle flash (#521, #522, #643): one warm star with a bright
 * core at the registered muzzle, angled along the fired aim's own line — level
 * for B, descending for the down shot — and mirrored with the shooter's facing
 * exactly like the art and the hitscan. The resolved hit, block or miss
 * feedback then arrives on the ordinary contact events.
 */
export function muzzleFlashHandler(options: MuzzleFlashOptions): CueHandlers[typeof SHOT_RELEASE] {
  return cue => {
    options.spawnFlash({
      x: cue.x,
      y: combatData.arena.ground - cue.y,
      dx: cue.facing * cue.aim.run,
      dy: cue.aim.fall,
      life: MUZZLE_FLASH_SECONDS,
      max: MUZZLE_FLASH_SECONDS,
      size: options.reducedMotion ? .55 : 1,
      ...(cue.step !== undefined ? { releaseStep: cue.step } : {}),
    });
  };
}

import { combatData } from './combat-data.ts';
import type { DeepReadonly, FightEvent, FightView } from './types.ts';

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

/** The released muzzle of one Officer shot: where it fired, which way the shooter faced and along which line. */
export interface ShotReleaseCue extends CueContext {
  readonly name: typeof SHOT_RELEASE;
  readonly aim: CueAim;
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
export function cueFromEvent(event: DeepReadonly<FightEvent>, s: FightView): Cue | null {
  const shot = event.shot;
  if (event.type !== 'shot' || shot?.phase !== 'release') return null;
  const down = shot.kind === 'shotDown';
  const norm = down ? Math.hypot(1, combatData.shot.down.slope) : 1;
  return {
    name: SHOT_RELEASE,
    x: event.x,
    y: event.y,
    facing: s[event.target].facing,
    aim: { kind: shot.kind, run: 1 / norm, fall: down ? combatData.shot.down.slope / norm : 0 },
  };
}

/** One presentation particle: the burst shape a cue handler emits into the host's own effect list. */
export interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number }

export interface MuzzleFlashOptions {
  /** The host's deterministic seed counter, shared with its other bursts. */
  readonly seed: () => number;
  /** Where the burst goes: the host's own particle list, which owns the clock and the reset. */
  readonly spawn: (particle: Particle) => void;
  /** Reduced motion keeps the outcome readable through the ordinary contact tags alone. */
  readonly reducedMotion: boolean;
}

/**
 * Restrained muzzle flash of the Officer shot release (#521, #522): a short warm
 * burst biased downrange from the registered muzzle along the fired aim's own
 * line — level for B, descending for the down shot — mirrored with the
 * shooter's facing exactly like the art and the hitscan. No fireball, no
 * smoke and no blood. The resolved hit, block or miss feedback then arrives on
 * the ordinary contact events.
 */
export function muzzleFlashHandler(options: MuzzleFlashOptions): CueHandlers[typeof SHOT_RELEASE] {
  return cue => {
    if (options.reducedMotion) return;
    const { run, fall } = cue.aim;
    const down = cue.aim.kind === 'shotDown';
    const x = cue.x, y = combatData.arena.ground - cue.y;
    for (let i = 0; i < 9; i++) {
      const seed = options.seed();
      const angle = (seed % 5 - 2) * .3;
      const speed = 120 + seed % 140;
      const life = .16 + (seed % 4) * .03;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      options.spawn({
        x, y,
        vx: cue.facing * (cos * run - sin * fall) * speed,
        vy: (cos * fall + sin * run) * speed - 30 * (down ? 0 : 1),
        life, max: life, color: seed % 3 ? '#ffd27a' : '#ffcd95', size: 2,
      });
    }
  };
}

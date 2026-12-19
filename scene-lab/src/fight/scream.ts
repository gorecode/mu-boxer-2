import { SCREAM_MOUTH, SCREAM_WAVE_SECONDS } from './scream-wave.ts';
import type { CombatContext } from './context.ts';
import type { Fight, ScreamState, ScreamWave, Seat } from './types.ts';

/**
 * The Slider's standing Normie Nightmare scream (#970): the release record of
 * the wave special. A started `sliderScream` action releases exactly once, at
 * the clip's windup→active boundary — the same catalog boundary the sole
 * strike zone opens on. The release spawns the three crescents' visual record
 * (`Fight.scream`, drawn from the readonly state) and emits the one `scream`
 * event the fight audio voices; an interrupted windup, a replaced action or a
 * cleared sample spawns nothing and no second cue ever replays for one
 * execution. The waves ride the unfrozen fight clock — pause and hitstop hold
 * them — and age out on their own; a round restart clears the state.
 */
const OWNERS = ['player', 'worker'] as const;
const EPS = 1e-9;
/** At most this many released waves stay in the state list; the oldest drops. */
export const MAX_SCREAM_WAVES = 6;

export function initialScreamState(): ScreamState {
  return { waves: [], seq: 0 };
}

/** Removes every released wave; the explicit practice round reset reads this. */
export function resetScreamState(s: Fight): void {
  s.scream.waves.length = 0;
  s.scream.seq = 0;
}

/** The DTO slot of a seat; the legacy names carry places, not characters. */
const slotOf = (seat: Seat): 'player' | 'worker' => seat === 'p1' ? 'player' : 'worker';
/** The released waves of one seat, oldest first. */
export function screamWavesOf(s: Fight, seat: Seat): readonly ScreamWave[] {
  const id = slotOf(seat);
  return s.scream.waves.filter(wave => wave.owner === id);
}

export class Screams {
  private readonly context: CombatContext;
  constructor(context: CombatContext) {
    this.context = context;
    // Restored ids never repeat: the session's next wave continues the file's own numbering.
    this.context.state.scream.seq = Math.max(this.context.state.scream.seq,
      ...this.context.state.scream.waves.map(wave => wave.id), 0);
  }
  /**
   * One step of the wave record: releases due on this step spawn their wave
   * and voice, and every live wave ages. `dt` is the unfrozen fight step —
   * pause and hitstop pass 0, so a held release waits for the thaw and the
   * expansion freezes with the world.
   */
  step(dt: number): void {
    const s = this.context.state;
    const move = this.context.moves.sliderScream;
    for (const id of OWNERS) {
      const f = s[id], action = f.action;
      if (!action || action.kind !== 'sliderScream' || action.exec === undefined) continue;
      if (s.scream.waves.some(wave => wave.exec === action.exec)) continue;
      if (action.time < move.windup - EPS) continue;
      const wave: ScreamWave = {
        id: ++s.scream.seq, owner: id, exec: action.exec,
        facing: f.facing, x: f.x, age: 0,
      };
      while (s.scream.waves.length >= MAX_SCREAM_WAVES) s.scream.waves.shift();
      s.scream.waves.push(wave);
      s.events.push({ type: 'scream', target: id, x: f.x + f.facing * SCREAM_MOUTH.ahead, y: SCREAM_MOUTH.height, power: 0 });
    }
    for (const wave of s.scream.waves) wave.age += dt;
    for (let index = s.scream.waves.length - 1; index >= 0; index--) {
      if (s.scream.waves[index]!.age >= SCREAM_WAVE_SECONDS) s.scream.waves.splice(index, 1);
    }
  }
  /** Round end is explicit: no wave survives the result (#970). */
  clearForRound(): void {
    this.context.state.scream.waves.length = 0;
  }
}

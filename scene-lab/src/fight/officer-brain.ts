import type { CombatContext } from './context.ts';
/** The narrow policy contract every CPU character implements; the session owns the step order. */
export interface CpuPolicy {
  step(dt: number): void;
}

/**
 * Campaign policy of the District Officer (#497). His voluntary ability set is
 * intentionally empty, so the shared gate answers with no available action at every
 * range and every reaction; the passive components still process damage, hitstop,
 * displacement, HP and the round result on the ordinary path.
 */
export class OfficerBrain implements CpuPolicy {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }
  step(): void {
    // Read-only decision input, like every other policy: today it is always empty.
    this.context.abilities.available(this.context.state, 'p2');
  }
}

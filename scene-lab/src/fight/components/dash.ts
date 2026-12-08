import { combatData } from '../combat-data.ts';
import type { Fighter } from '../types.ts';
import type { MotionComponent } from './motion.ts';

/**
 * Advances one fighter's side-change dash (#441). The body moves only inside the committed
 * travel window, at the catalog speed, through the arena clamp of the ordinary motion
 * component; the startup and the recovery stand still and stay vulnerable.
 */
export class DashComponent {
  private readonly state: Fighter;
  private readonly motion: MotionComponent;
  constructor(state: Fighter, motion: MotionComponent) { this.state = state; this.motion = motion; }

  /** Drops the dash in flight; the fighter keeps its actual position. */
  cancel(): void { this.state.dash = null; }

  advance(dt: number): void {
    const f = this.state, tuning = combatData.dash;
    if (f.dashCooldown > 0) f.dashCooldown = Math.max(0, f.dashCooldown - dt);
    const dash = f.dash;
    if (!dash) return;
    const before = dash.time, travelEnd = tuning.startup + dash.travel;
    dash.time = before + dt;
    const from = Math.max(before, tuning.startup), to = Math.min(dash.time, travelEnd);
    if (to > from) this.motion.move(dash.direction * tuning.speed, to - from);
    else f.velocity = 0;
    if (dash.time >= travelEnd + tuning.recovery - 1e-9) { f.dash = null; f.velocity = 0; }
  }
}

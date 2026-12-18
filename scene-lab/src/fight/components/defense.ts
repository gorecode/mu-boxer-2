import type { Fighter } from '../types.ts';
import { clamp } from '../math.ts';

export class DefenseComponent {
  private readonly state: Fighter;
  constructor(state: Fighter) { this.state = state; }
  advance(dt: number): void {
    const f = this.state;
    f.guardDelay = Math.max(0, f.guardDelay - dt);
    if (f.guardDelay === 0 && !f.blocking && f.stun <= 0) f.guard = clamp(f.guard + dt * 27, 0, 100);
  }
  block(damage: number): boolean {
    return this.blockWithCost(damage + 13);
  }
  blockWithCost(cost: number): boolean {
    const f = this.state;
    f.guard = Math.max(0, f.guard - cost); f.guardDelay = .65;
    if (f.guard === 0) { this.breakGuard(); return false; }
    f.stun = .12; f.reaction = 'guard'; return true;
  }
  private breakGuard(): void {
    const f = this.state;
    f.guard = 0; f.guardDelay = .65;
    f.blocking = false; f.stun = .8; f.action = null; f.dash = null; f.hurt = .35; f.lowHurt = false; f.sliderJabReact = false; f.reaction = 'heavy';
  }
  restore(): void { this.state.guard = 100; this.state.guardDelay = 0; }
}

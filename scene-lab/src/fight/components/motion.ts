import { combatData } from '../combat-data.ts';
import type { Fighter } from '../types.ts';
import { celAt, heelSlideOffset, type MoveCatalog } from '../moves.ts';
import { clamp } from '../math.ts';

export class MotionComponent {
  private readonly state: Fighter;
  private readonly catalog: () => MoveCatalog;
  private get moves(): MoveCatalog { return this.catalog(); }
  constructor(state: Fighter, catalog: () => MoveCatalog) { this.state = state; this.catalog = catalog; }
  move(velocity: number, dt: number): void {
    const f = this.state;
    f.velocity = velocity;
    const before = f.x; f.x = clamp(f.x + velocity * dt, combatData.arena.minX, combatData.arena.maxX); f.travel += Math.abs(f.x - before);
  }
  flight(dt: number): boolean {
    const f = this.state;
    if (f.action?.kind === 'rising' || f.action?.kind === 'animatorClawPounce' || f.action?.kind === 'animatorAirWheel' || !(f.y > 0 || f.vy > 0)) return false;
    f.vy -= 1750 * dt; f.y = Math.max(0, f.y + f.vy * dt);
    if (f.y !== 0) return false;
    f.vy = 0; return true;
  }
  knockback(dt: number): void {
    const f = this.state;
    if (!f.knockback) return;
    this.move(f.knockback, dt); f.knockback *= Math.exp(-dt * 12);
    if (Math.abs(f.knockback) < 1) f.knockback = 0;
  }
  slide(dt: number): void {
    const f = this.state, time = f.action!.time;
    f.crouch = celAt('heelSlide', time, this.moves).cel.pose !== 0;
    this.move(f.facing * (heelSlideOffset(time, this.moves) - heelSlideOffset(Math.max(0, time - dt), this.moves)) / dt, dt);
  }
}

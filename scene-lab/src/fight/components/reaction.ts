import type { Fighter } from '../types.ts';
import type { MoveDefinition } from '../moves.ts';

export class ReactionComponent {
  private readonly state: Fighter;
  constructor(state: Fighter) { this.state = state; }
  frozen(dt: number): boolean {
    const f = this.state;
    if (f.stop <= 0) return false;
    f.stop = Math.max(0, f.stop - dt); return true;
  }
  advance(dt: number): void {
    const f = this.state;
    f.stun = Math.max(0, f.stun - dt); f.invulnerable = Math.max(0, f.invulnerable - dt); f.hurt = Math.max(0, f.hurt - dt);
  }
  dodge(dt: number): void {
    const f = this.state;
    f.dodge = Math.max(0, f.dodge - dt); f.dodgeCooldown = Math.max(0, f.dodgeCooldown - dt);
  }
  settle(gettingUp: boolean): void {
    const f = this.state;
    if (f.stun <= 0 && f.y === 0 && !gettingUp) f.reaction = null;
  }
  hit(move: MoveDefinition, direction: number, invulnerable: number): void {
    const f = this.state;
    f.stun = move.hitstun; f.dodge = 0; f.hurt = .28; f.invulnerable = invulnerable;
    f.action = null; f.dash = null; f.blocking = false; f.crouch = false;
    f.reaction = move.reaction; f.knockback = direction * move.push * 12;
    if (move.lift) { f.vy = move.lift; f.y = Math.max(.1, f.y); }
  }
}

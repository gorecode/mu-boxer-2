import type { Fighter } from '../types.ts';
import type { MoveDefinition } from '../moves.ts';
import { combatData } from '../combat-data.ts';
import { clamp } from '../math.ts';

/** Authored contact data the terminal knockdown keeps: stun, push and the hurt flash. */
export interface TerminalHit { stun: number; push: number; hurt?: number }

export class ReactionComponent {
  private readonly state: Fighter;
  constructor(state: Fighter) { this.state = state; }
  frozen(dt: number): boolean {
    const f = this.state;
    if (f.stop <= 0) return false;
    f.stop = Math.max(0, f.stop - dt);
    if (!f.stop) delete f.interruptedKickPose;
    return true;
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
    if (f.stun <= 0 && f.y === 0 && !gettingUp) {
      f.reaction = null;
      // The reaction ended: its pose-selection context clears with it (#833).
      f.lowHurt = false;
      f.sliderJabReact = false;
    }
  }
  /**
   * The off-screen edge return (#896) that a contact interrupts never stays
   * past the world edges: the shared convention mirrors a body beyond an edge
   * to the opposite side and clamps it into the walls, so the interrupted fall
   * returns inside the arena without snapping onto the opponent.
   */
  private returnFromEdge(): void {
    const f = this.state;
    if (f.action?.kind !== 'animatorEdgeReturn') return;
    if (f.x < 0 || f.x > combatData.arena.width) f.x = combatData.arena.width - f.x;
    f.x = clamp(f.x, combatData.arena.minX, combatData.arena.maxX);
  }
  /** `liftScale` carries the defender-side diminishing stages of one sequence (#818); the authored lift stays untouched at 1. */
  hit(move: MoveDefinition, direction: number, invulnerable: number, liftScale = 1): void {
    const f = this.state;
    // The posture at impact (#833): an ordinary grounded hurt reaction that began
    // against a crouched defender may resolve the dedicated low hurt drawing. The
    // flag is pose-selection context only; the established crouch reset below and
    // every launch, knockdown and KO priority keep running unchanged.
    f.lowHurt = f.crouch && f.y === 0 && (move.reaction === 'light' || move.reaction === 'heavy');
    f.sliderJabReact = false;
    delete f.interruptedKickPose;
    this.returnFromEdge();
    f.stun = move.hitstun; f.dodge = 0; f.hurt = .28; f.invulnerable = invulnerable;
    f.action = null; f.dash = null; f.blocking = false; f.crouch = false;
    f.reaction = move.reaction; f.knockback = direction * move.push * 12;
    if (move.lift) { const lift = move.lift * liftScale; if (lift > 0) { f.vy = lift; f.y = Math.max(.1, f.y); } }
  }
  /**
   * The terminal knockdown of an exhausted sequence (#818): the contact's normal
   * stun, push and hurt flash route the defender into the shared down state with
   * no new upward launch — a falling body keeps descending, a grounded one stays.
   */
  terminal(hit: TerminalHit, direction: number, invulnerable: number): void {
    const f = this.state;
    f.stun = hit.stun; f.dodge = 0; f.hurt = hit.hurt ?? .28; f.invulnerable = invulnerable;
    this.returnFromEdge();
    f.action = null; f.dash = null; f.blocking = false; f.crouch = false;
    f.lowHurt = false;
    f.sliderJabReact = false;
    delete f.interruptedKickPose;
    f.reaction = 'down'; f.knockback = direction * hit.push * 12;
  }
}

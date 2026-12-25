import type { Fighter } from '../types.ts';
export class VitalityComponent {
  private readonly state: Fighter;
  constructor(state: Fighter) { this.state = state; }
  damage(amount: number, training: boolean): void { this.state.hp = Math.max(training ? 1 : 0, this.state.hp - amount); }
  heal(amount: number): void { if (amount > 0) this.state.hp = Math.min(this.state.maxHp, this.state.hp + amount); }
  restore(): void { this.state.hp = this.state.maxHp; }
}

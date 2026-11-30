import type { CombatContext, FighterId } from './context.ts';
import type { Fighter } from './types.ts';
import { MotionComponent } from './components/motion.ts';
import { ActionComponent } from './components/action.ts';
import { DefenseComponent } from './components/defense.ts';
import { ReactionComponent } from './components/reaction.ts';
import { VitalityComponent } from './components/vitality.ts';

export class FighterEntity {
  readonly id: FighterId;
  readonly state: Fighter;
  readonly motion: MotionComponent;
  readonly action: ActionComponent;
  readonly defense: DefenseComponent;
  readonly reaction: ReactionComponent;
  readonly vitality: VitalityComponent;
  private readonly context: CombatContext;
  constructor(id: FighterId, state: Fighter, context: CombatContext) {
    this.id = id; this.state = state; this.context = context;
    this.motion = new MotionComponent(state, () => context.moves); this.action = new ActionComponent(state, () => context.moves);
    this.defense = new DefenseComponent(state); this.reaction = new ReactionComponent(state); this.vitality = new VitalityComponent(state);
  }
  step(dt: number): boolean {
    const s = this.context.state;
    if (this.reaction.frozen(dt)) return false;
    if (s.transfer?.victim === this.id) { this.context.contacts.advanceTransfer(dt); return true; }
    this.reaction.advance(dt); this.defense.advance(dt); this.reaction.dodge(dt);
    if (this.motion.flight(dt)) {
      this.context.emit('land', this.id);
      const getup = s.getup.state;
      if (this.id === 'player' && getup?.phase === 'airborne') { getup.phase = 'down'; getup.landing = s.time; }
    }
    this.motion.knockback(dt);
    this.reaction.settle(this.id === 'player' && !!s.getup.state);
    this.action.advance(dt, type => this.context.emit(type, this.id));
    return true;
  }
}

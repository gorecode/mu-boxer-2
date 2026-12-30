import type { CombatContext, FighterId } from './context.ts';
import type { Fighter } from './types.ts';
import { MotionComponent } from './components/motion.ts';
import { ActionComponent } from './components/action.ts';
import { DefenseComponent } from './components/defense.ts';
import { ReactionComponent } from './components/reaction.ts';
import { VitalityComponent } from './components/vitality.ts';
import { DashComponent } from './components/dash.ts';
import { seatRuntime } from './state.ts';
import { advanceUmbrellaFlight, armUmbrellaFlight } from './umbrella-flight.ts';
import { advanceSkyBelly } from './sky-belly.ts';

export class FighterEntity {
  readonly id: FighterId;
  readonly state: Fighter;
  readonly motion: MotionComponent;
  readonly action: ActionComponent;
  readonly defense: DefenseComponent;
  readonly reaction: ReactionComponent;
  readonly vitality: VitalityComponent;
  readonly dash: DashComponent;
  private readonly context: CombatContext;
  constructor(id: FighterId, state: Fighter, context: CombatContext) {
    this.id = id; this.state = state; this.context = context;
    this.motion = new MotionComponent(state, () => context.moves);
    this.action = new ActionComponent(state, () => context.moves, startedAt => context.projectiles.launchForAction(this.id, startedAt),
      (startedAt, exec) => context.shots.arm(this.id, startedAt, exec),
      (startedAt, exec) => context.folders.arm(this.id, startedAt, exec),
      (startedAt, exec) => context.bricks.arm(this.id, startedAt, exec),
      startedAt => context.projectiles.launchTicketForAction(this.id, startedAt),
      startedAt => context.projectiles.launchQueueForAction(this.id, startedAt),
      (startedAt, exec) => context.projectiles.launchStoolForAction(this.id, startedAt, exec),
      () => armUmbrellaFlight(context.state, this.id),
      () => ++context.state.actionSeq);
    this.defense = new DefenseComponent(state); this.reaction = new ReactionComponent(state); this.vitality = new VitalityComponent(state);
    this.dash = new DashComponent(state, this.motion);
  }
  private get seatGetup() { return seatRuntime(this.context.state, this.id === 'player' ? 'p1' : 'p2').getup; }
  step(dt: number, holdingBlock = false): boolean {
    const s = this.context.state;
    // The held victim of Bandit's Close grab and side throw (#1124) is aligned
    // to the attacker's hand socket by the side-throw component and takes no
    // own step until the release arc turns into the shared transfer.
    if (s.sideThrow?.live && !s.sideThrow.live.released && s.sideThrow.live.target === this.id) return false;
    // The linked rival of Back to Your Mark (#1178) rides the committed pivot
    // path and takes no own step until the release hands control back.
    if (s.backToMark?.live && !s.backToMark.live.released && s.backToMark.live.target === this.id) return false;
    // The latched rival of Last Dance (#1188) rides the authored rope and takes
    // no own step until the release hands it into the ordinary knockdown.
    if (s.lastDance?.live && s.lastDance.live.stage !== 'released' && s.lastDance.live.target === this.id) return false;
    if (this.reaction.frozen(dt)) return false;
    if (s.transfer?.victim === this.id) { this.context.contacts.advanceTransfer(dt); return true; }
    this.reaction.advance(dt); this.defense.advance(dt, holdingBlock); this.reaction.dodge(dt); this.dash.advance(dt);
    if (this.motion.flight(dt)) {
      this.context.emit('land', this.id);
      const getup = this.seatGetup.state;
      if (getup?.phase === 'airborne') { getup.phase = 'down'; getup.landing = s.time; }
    }
    this.motion.knockback(dt);
    this.reaction.settle(!!this.seatGetup.state);
    this.action.advance(dt, type => this.context.emit(type, this.id), s.banditWave.lastExec[this.id]);
    advanceUmbrellaFlight(this.context, this.id, dt);
    advanceSkyBelly(this.context, this.id, dt);
    return true;
  }
}

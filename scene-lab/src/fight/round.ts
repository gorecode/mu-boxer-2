import type { CombatContext } from './context.ts';
import { endingTiming, idleInput } from './state.ts';
import { freshSequence } from './sequence.ts';
import { advanceWorkerTravel } from './worker-motion.ts';
import { resetUmbrellaState } from './umbrella.ts';
import { resetUmbrellaFlightState } from './umbrella-flight.ts';
import { resetUmbrellaBoomerangState } from './umbrella-boomerang.ts';
import { resetHotSetState } from './hot-set.ts';
import { resetTrolleyState } from './trolley.ts';
import { clearBanditNineCanPending } from './bandit-nine-can.ts';
import { resetBackToMarkState } from './angelika-back-to-mark.ts';
import { clearBlindness } from './angelika-starlight.ts';
import { resetLastDanceState } from './angelika-last-dance.ts';
export class RoundLifecycle {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }
  finish(): void {
    const s = this.context.state;
    const p = s.player, w = s.worker;
    if (s.training.enabled || p.hp > 0 && w.hp > 0 && s.remaining > 0) return;
    const delta = p.hp / p.maxHp - w.hp / w.maxHp;
    // `result` stays relative to seat p1 ('win' = p1); hosts map it onto seats.
    s.ending = { result: delta > 0 ? 'win' : delta < 0 ? 'loss' : 'draw', reason: p.hp === 0 || w.hp === 0 ? 'ko' : 'time', stage: 'fall', elapsed: 0 };
    s.phase = 'ending';
    for (const [name, f] of [['player', p], ['worker', w]] as const) {
      delete f.interruptedKickPose;
      f.blocking = false; f.velocity = 0; f.crouch = false; f.lowHurt = false; f.sliderJabReact = false; f.dodge = 0; f.dash = null;
      if (f.hp === 0) {
        f.action = null; f.reaction = 'down';
        if (s.transfer?.victim !== name) { f.y = Math.max(.1, f.y); f.vy = Math.max(420, f.vy); }
      }
    }
    s.comboQueue = []; s.buffered = null; s.held = idleInput(); s.series = []; s.linkDelay = 0; s.getup.state = null;
    s.p2.comboQueue = []; s.p2.buffered = null; s.p2.held = idleInput(); s.p2.series = []; s.p2.linkDelay = 0; s.p2.getup.state = null;
    // The defender-side sequence state is a round-scoped budget: an actual round reset starts both seats fresh (#818).
    s.sequence = freshSequence(); s.p2.sequence = freshSequence();
    // Round end is explicit: no further clod contacts or damage, no surviving stun confirmation.
    this.context.projectiles.clearForRound();
    // No further shot releases either; both magazines stay as the round spent them (#520).
    this.context.shots.clearForRound();
    // No further folder pass survives the result (#733).
    this.context.folders.clearForRound();
    // No further brick survives the result (#891).
    this.context.bricks.clearForRound();
    // No released scream wave survives the result (#970).
    this.context.screams.clearForRound();
    // The dog leaves at round end; the next round restores the call (#568).
    this.context.dogs.clearForRound();
    this.context.hairWhirl.clearForRound();
    this.context.sideThrow.clearForRound();
    resetBackToMarkState(s);
    // Starlight blindness (#1184) never survives a round transition.
    clearBlindness(s);
    // No latch, tug or release survives the round (#1188).
    resetLastDanceState(s);
    // Both umbrella slots return to hand at round end (#1139).
    resetUmbrellaState(s);
    resetUmbrellaFlightState(s);
    resetUmbrellaBoomerangState(s);
    resetHotSetState(s);
    // Both trolley slots return to ready at round end (#1137).
    resetTrolleyState(s);
    // No pending can heal survives KO or round end (#1130); spent charges stay spent for the round.
    clearBanditNineCanPending(s);
  }
  stepEnding(dt: number): void {
    const s = this.context.state;
    const ending = s.ending!;
    const stopped = s.player.stop > 0 || s.worker.stop > 0;
    for (const [name, f] of [['player', s.player], ['worker', s.worker]] as const) {
      const ready = this.context.fighter(name).step(dt);
      if (ready && f.action?.kind === 'heelSlide') this.context.fighter(name).motion.slide(dt);
      if (ready && (f.action?.kind === 'sliderKneeSlide' || f.action?.kind === 'sliderDoublePlunge')) advanceWorkerTravel(this.context, name, dt);
      if (f.hp === 0) f.reaction = 'down';
    }
    s.hitstop = Math.max(s.player.stop, s.worker.stop);
    if (stopped) return;
    ending.elapsed += dt;
    if (ending.stage === 'fall') {
      if (ending.elapsed < endingTiming.fall - 1e-9 || s.player.y > 0 || s.worker.y > 0) return;
      ending.stage = 'ko'; ending.elapsed = 0;
      this.context.emit('finish', ending.result === 'win' ? 'worker' : 'player');
    } else if (ending.stage === 'ko' && ending.elapsed >= endingTiming.ko - 1e-9) {
      ending.stage = 'fade'; ending.elapsed = 0;
    } else if (ending.stage === 'fade' && ending.elapsed >= endingTiming.fade - 1e-9) {
      ending.elapsed = endingTiming.fade; s.phase = ending.result;
      for (const f of [s.player, s.worker]) {
        f.action = null; f.velocity = 0; f.stop = 0; f.knockback = 0; f.reaction = f.hp === 0 ? 'down' : null; f.lowHurt = false; f.sliderJabReact = false;
      }
      s.hitstop = 0;
    }
  }
}

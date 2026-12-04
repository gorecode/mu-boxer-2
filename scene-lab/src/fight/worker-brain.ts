import type { CombatContext } from './context.ts';
import type { Attack } from './moves.ts';
import { difficultyProfiles } from './difficulty.ts';
import { clamp } from './math.ts';
export class WorkerBrain {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }
  step(dt: number): void {
    const s = this.context.state, moves = this.context.moves;
    const w = s.worker, p = s.player, brain = s.brain;
    const profile = difficultyProfiles[s.difficulty];
    if (w.reaction !== 'guard' || w.stun <= 0) { w.blocking = false; w.crouch = false; }
    w.velocity = 0;
    if (!s.training.enabled || s.training.dummy === 'cpu') {
      brain.timer -= dt;
      if (brain.timer <= 0) {
        const interval = profile.decideEvery;
        brain.timer = interval; brain.decisions++;
        const distance = brain.observedDistance, recovering = brain.recovering;
        const accumulate = (value: number, condition: boolean) => clamp(value + (condition ? interval : -interval * 2), 0, 2);
        brain.pressure = accumulate(brain.pressure, brain.observedClosing && distance > 250 && distance < 650);
        brain.crouching = accumulate(brain.crouching, brain.observedCrouch && distance <= 430);
        brain.waiting = accumulate(brain.waiting, brain.observedIdle && distance > 320);
        brain.response = brain.crouching >= .5 ? 'sweep' : brain.pressure >= .35 ? 'thrust' : brain.waiting >= 1 ? 'spin' : null;
        const mistake = brain.decisions % profile.mistakeEvery === 0;
        const threatened = brain.observedAttack && distance <= moves[brain.observedAttack].range + 60;
        brain.intent = threatened && !recovering && !mistake ? 'guard'
          : recovering && !mistake && brain.recoverStreak >= profile.punishAfter ? 'punish' : distance < 210 ? 'retreat' : distance > 320 ? 'wait' : 'attack';
        brain.low = !!brain.observedAttack && moves[brain.observedAttack].level === 'low';
        const action = p.action;
        brain.observedDistance = Math.abs(p.x - w.x);
        brain.observedAttack = action && action.time >= .06 ? action.kind : null;
        brain.recovering = !!action && action.time > moves[action.kind].windup + moves[action.kind].active;
        brain.jabStreak = brain.observedAttack === 'jab' ? Math.min(brain.jabStreak + 1, 99) : 0;
        brain.recoverStreak = brain.recovering ? Math.min(brain.recoverStreak + 1, 99) : 0;
        brain.observedCrouch = p.crouch;
        brain.observedClosing = !p.reaction && p.stun <= 0 && p.velocity * Math.sign(w.x - p.x) > 50;
        // Passivity is stationary waiting at range whatever the guard pose is:
        // alternating stand/crouch blocks must not erase the waiting memory.
        // Real movement, an attack or a hurt reaction still reset it.
        brain.observedIdle = Math.abs(p.velocity) < 20 && !p.action && !p.reaction && p.stun <= 0
          && (profile.passivePoseWaiting || !p.crouch);
      }
    }
    if (w.action) {
      if (w.action.kind === 'thrust') {
        const t = w.action.time, end = moves.thrust.windup;
        const travelTime = Math.max(0, Math.min(t, end) - Math.max(t - dt, end - .22));
        if (travelTime > 0) this.context.fighter('worker').motion.move(w.facing * 500, travelTime);
      }
      if (w.action.kind === 'spin') {
        const t = w.action.time, m = moves.spin;
        const travelTime = Math.max(0, Math.min(t, m.windup + m.active) - Math.max(t - dt, m.windup));
        if (travelTime > 0) this.context.fighter('worker').motion.move(w.facing * 720, travelTime);
      }
      return;
    }
    if (brain.stageTime > 0) { brain.stageTime = Math.max(0, brain.stageTime - dt); return; }
    if (w.stun > 0 || w.reaction || w.y > 0) return;
    if (s.training.enabled && s.training.dummy !== 'cpu') {
      w.blocking = s.training.dummy === 'guard' || s.training.dummy === 'after-hit' && s.training.firstHit;
      w.crouch = w.blocking && !!p.action && moves[p.action.kind].level === 'low';
      return;
    }
    s.aiWait -= dt;
    const stage = w.hp <= w.maxHp / 3 ? 3 : w.hp <= w.maxHp * 2 / 3 ? 2 : 1;
    if (stage > brain.stage) {
      brain.stage = stage; brain.stageTime = 1; brain.response = null;
      brain.pressure = 0; brain.crouching = 0; brain.waiting = 0;
      s.aiWait = .35; return;
    }
    const distance = Math.abs(p.x - w.x), sign = Math.sign(p.x - w.x);
    if (s.time >= brain.defendUntil) brain.counter = false;
    if (brain.counter && distance <= 320) {
      const kind = distance <= moves.shove.range ? 'shove' : 'poke';
      this.context.fighter('worker').action.begin(kind, kind === 'shove' ? .08 : 0);
      brain.counter = false; s.aiWait = profile.counterDelay; return;
    }
    if (s.time < brain.defendUntil) brain.intent = 'guard';
    const response = brain.response;
    const responseInRange = response === 'spin' ? distance > 320 && distance <= 800
      : response === 'thrust' ? distance > 240 && distance <= 520 : response === 'sweep' && distance <= 345;
    if (s.aiWait <= 0 && response && responseInRange) {
      this.context.fighter('worker').action.begin(response); brain.response = null; brain.pressure = 0; brain.crouching = 0; brain.waiting = 0;
      s.aiTurn++; s.aiWait = profile.actDelay[brain.stage - 1];
      return;
    }
    if (brain.intent === 'retreat' && distance < 210) this.context.fighter('worker').motion.move(-sign * 190, dt);
    else if (brain.intent === 'guard') { w.blocking = true; w.crouch = brain.low; }
    if (!w.blocking && s.aiWait <= 0 && brain.decisions >= 4) {
      const answer = brain.jabStreak >= profile.jabPatience
        ? distance <= moves.shove.range ? 'shove' : distance <= 345 ? 'sweep' : distance <= 800 ? 'spin' : null
        : null;
      if (answer) { this.context.fighter('worker').action.begin(answer); brain.jabStreak = 0; }
      else if (distance <= moves.shove.range) this.context.fighter('worker').action.begin('shove');
      else if (distance <= 320) {
        const pattern: Attack[] = brain.stage === 2 ? ['poke', 'lowHigh', 'poke', 'sweep', 'lowHigh'] : ['poke', 'lowHigh', 'overhead', 'sweep'];
        this.context.fighter('worker').action.begin(brain.intent === 'punish' ? 'poke' : pattern[s.aiTurn % pattern.length]);
      } else if (profile.approachSpeed > 0 && brain.intent !== 'guard') this.context.fighter('worker').motion.move(sign * profile.approachSpeed, dt);
      if (w.action) {
        s.aiTurn++; s.aiWait = profile.actDelay[brain.stage - 1];
      }
    }
  }
}

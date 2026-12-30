import { answerPressure, resetDistance } from './cpu-tactics.ts';
import type { CombatContext } from './context.ts';
import { actionDeadline, type Attack } from './moves.ts';
import type { Fight } from './types.ts';
import { difficultyProfiles, type DifficultyProfile } from './difficulty.ts';
import { decideDirtFlick, type DirtFlickObservation } from './dirt-flick-policy.ts';
import { decideDash, initialDashMemory, type DashObservation } from './dash-policy.ts';
import { startDash } from './dash.ts';
import type { VoluntaryAbility } from './abilities.ts';
import { hitBaseCommand, HIT_MEMORY_BACKSTEP, HIT_MEMORY_REACH_MARGIN, inboundDirtThreat, observePreparedStance } from './hit-memory.ts';
import { combatData } from './combat-data.ts';
import { clamp } from './math.ts';
import { advanceWorkerTravel } from './worker-motion.ts';
import { seatRuntime } from './state.ts';

/**
 * The voluntary abilities the Worker's combat AI can request for its p2 seat:
 * the existing movement, guard, escape and strike paths. The tied-round rule
 * intersects this declaration with the fighter's grants (#626).
 */
export const WORKER_POLICY_ABILITIES: readonly VoluntaryAbility[] = [
  'walk', 'dash', 'block', 'poke', 'sweep', 'thrust', 'spin', 'overhead', 'shove', 'lowHigh', 'dirtFlick',
];
/**
 * The Worker policy's request paths: every ability starts from neutral, so each
 * is its own one-entry path and no other grant is a prerequisite (#709).
 */
export const WORKER_POLICY_PATHS: readonly (readonly VoluntaryAbility[])[] = WORKER_POLICY_ABILITIES.map(ability => [ability]);
export class WorkerBrain {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }
  /** Every voluntary start of this seat passes the shared grant/eligibility gate. */
  private request(s: Fight, ability: VoluntaryAbility, activate: () => void): boolean {
    return this.context.abilities.request(s, 'p2', ability, activate);
  }
  step(dt: number): void {
    const s = this.context.state, moves = this.context.moves;
    const w = s.worker, p = s.player, brain = s.brain;
    // An escape decision lives for exactly one step (#441): a poll that could not act drops it.
    brain.dash.intent = false;
    const profile = difficultyProfiles[s.difficulty];
    if (w.reaction !== 'guard' || w.stun <= 0) { w.blocking = false; w.crouch = false; }
    // The prepared window (#407) waits out everything the Worker may not act through —
    // stun, hurt reactions, air time, his own move and the HP-phase pause — so its short
    // deadline counts from the first frame he holds agency again. While the ranged threat
    // is physically live (#413) — the visible windup of a repeat throw or an approaching
    // clod — the threat is present, not gone: the window stays alive until the clod
    // contacts, passes or the windup dies.
    if (brain.prepared) {
      const inbound = brain.prepared.kind === 'dirtFlick' && inboundDirtThreat(s);
      if (s.time >= brain.prepared.until && !inbound) brain.prepared = null;
      else if (s.time >= brain.prepared.until) brain.prepared.until = s.time + profile.hitMemory.window;
      else if (w.action || brain.stageTime > 0 || w.stun > 0 || w.reaction !== null || w.y > 0)
        brain.prepared.until = s.time + profile.hitMemory.window;
    }
    w.velocity = 0;
    if (brain.thrustCooldown > 0) brain.thrustCooldown = Math.max(0, brain.thrustCooldown - dt);
    // The brain is combat AI only (#513): the session never steps it for a
    // training dummy seat, so every run below is a real CPU exchange.
    brain.timer -= dt;
    if (brain.timer <= 0) {
      const interval = profile.decideEvery, thrust = profile.thrust;
      brain.timer = interval; brain.decisions++;
      // The prepared dirt-flick policy (#260) runs first, on the same previous-only observations,
      // and its non-defer intents override this interval's legacy answer below.
      this.decideDirt(profile);
      const distance = brain.observedDistance, recovering = brain.recovering;
      const mid = distance > thrust.minGap && distance <= thrust.maxGap;
      const accumulate = (value: number, condition: boolean) => clamp(value + (condition ? interval : -interval * 2), 0, 2);
      brain.pressure = accumulate(brain.pressure, brain.observedClosing && distance > thrust.closeMin && distance <= thrust.closeMax);
      brain.crouching = accumulate(brain.crouching, brain.observedCrouch && distance <= 430);
      brain.waiting = accumulate(brain.waiting, brain.observedIdle && distance > 320);
      brain.retreatMemory = accumulate(brain.retreatMemory, brain.observedRetreat && mid);
      const mistake = brain.decisions % profile.mistakeEvery === 0;
      this.decideEscape(profile, mistake);
      const threatened = !!(brain.observedAttack && distance <= moves[brain.observedAttack].range + 60);
      // A jab string keeps the existing anti-jab answer; the thrust does not replace it.
      const thrustDue = brain.thrustCooldown <= 0 && mid && brain.jabStreak === 0 && brain.observedAttack !== 'jab'
        && !(threatened && !recovering) && (
        brain.pressure >= thrust.pressure
        || (recovering && brain.recoverStreak >= thrust.recoverAfter)
        || brain.retreatMemory >= thrust.retreat
      );
      brain.response = brain.crouching >= .5 && !p.blocking ? 'sweep'
        : thrustDue || (mid && brain.waiting >= .55 && s.tactics.p2.plan % 3 === 1 && brain.thrustCooldown <= 0)
          ? 'thrust' : brain.waiting >= 1 ? 'spin' : null;
      brain.intent = threatened && !recovering && !mistake ? 'guard'
        : recovering && !mistake && brain.recoverStreak >= profile.punishAfter ? 'punish' : distance < 210 ? 'retreat' : distance > 320 ? 'wait' : 'attack';
      brain.low = !!brain.observedAttack && moves[brain.observedAttack].level === 'low';
      const action = p.action;
      const away = Math.sign(w.x - p.x);
      brain.observedDistance = Math.abs(p.x - w.x);
      brain.observedAttack = action && action.time >= .06 ? action.kind : null;
      brain.observedOutcome = action && action.time >= .06 ? action.result ?? null : null;
      // The observed attack is one specific execution (#446): its id travels with the observation,
      // so the armed window can only be spent on the execution it actually saw.
      brain.observedExec = action && action.time >= .06 ? action.exec ?? null : null;
      brain.recovering = !!action && action.time > moves[action.kind].windup + moves[action.kind].active;
      // The whiff punish (#412) rides the exact observed execution (#428): it arms only on a
      // contactless recovering observation and dies at that execution's own model-time end,
      // so a next strike begun after the poll never inherits the stale opening. The reaction
      // keeps its delay — nothing here reads the live action between observations. This poll
      // runs after the step clock and the action timer have both advanced this step, so the
      // remaining life is `total - action.time` with no extra dt: the deadline is the true
      // end, every brain step where the execution is still live may answer — the last
      // recovery step included — and the first step after the end cannot (#438).
      const punished = brain.recovering && brain.observedAttack && !brain.observedOutcome ? moves[brain.observedAttack] : null;
      brain.punishUntil = punished && action ? s.time + actionDeadline(punished, action.result) - action.time : 0;
      // The visible phase of the observed execution refines the armed window's stance (#411):
      // the nearest contact the familiar move can still deliver decides the block level.
      if (action && action.time >= .06) observePreparedStance(s, action.kind, action.time, moves);
      brain.jabStreak = brain.observedAttack === 'jab' ? Math.min(brain.jabStreak + 1, 99) : 0;
      brain.recoverStreak = brain.recovering ? Math.min(brain.recoverStreak + 1, 99) : 0;
      brain.observedCrouch = p.crouch;
      brain.observedClosing = !p.reaction && p.stun <= 0 && p.velocity * away > 50;
      brain.observedRetreat = !p.reaction && p.stun <= 0 && p.velocity * away < -thrust.retreatSpeed;
      // Passivity is stationary waiting at range whatever the guard pose is:
      // alternating stand/crouch blocks must not erase the waiting memory.
      // Real movement, an attack or a hurt reaction still reset it.
      brain.observedIdle = Math.abs(p.velocity) < 20 && !p.action && !p.reaction && p.stun <= 0
        && (profile.passivePoseWaiting || !p.crouch);
    }
    if (w.action) {
      advanceWorkerTravel(this.context, 'worker', dt);
      return;
    }
    if (brain.stageTime > 0) { brain.stageTime = Math.max(0, brain.stageTime - dt); return; }
    if (w.stun > 0 || w.reaction || w.y > 0) {
      // A jab's knockback leaves the follow-up cross just past the shovel. Close that gap while the hit is still on the defend clock.
      const gap = Math.abs(p.x - w.x);
      if (s.time < brain.defendUntil && !w.action && gap > 280 && gap <= 380) this.context.fighter('worker').motion.move(Math.sign(p.x - w.x) * 200, dt);
      return;
    }
    // The AI seat's link pause ticks in its own control step, like the hero's does in act().
    const rt = seatRuntime(s, 'p2');
    rt.linkDelay = Math.max(0, rt.linkDelay - dt);
    s.aiWait -= dt;
    const stage = w.hp <= w.maxHp / 3 ? 3 : w.hp <= w.maxHp * 2 / 3 ? 2 : 1;
    if (stage > brain.stage) {
      brain.stage = stage; brain.stageTime = 1; brain.response = null;
      brain.pressure = 0; brain.crouching = 0; brain.waiting = 0; brain.retreatMemory = 0;
      s.aiWait = .35; return;
    }
    const distance = Math.abs(p.x - w.x), sign = Math.sign(p.x - w.x);
    // While a dash is in flight (#447) it owns the body through all three phases, like the
    // human seat's controller: no guard, no step, no strike and no repeat of the escape until
    // the recovery is over — or a taken hit cancels the dash and the ordinary answers resume.
    if (w.dash) return;
    // An escape decision of the last poll (#441) is tried once, here: the attempt starts now
    // or it is dropped, exactly like the human command. A started dash owns the step.
    if (brain.dash.intent) {
      brain.dash.intent = false;
      if (this.request(s, 'dash', () => { startDash(s, 'p2'); })) { brain.dash.clamp = 0; s.aiWait = profile.actDelay[brain.stage - 1]; return; }
    }
    // The prepared defense (#407) owns the step against any regular answer. In reach it
    // holds the stance the familiar threat requires — or, with room behind at the reach
    // edge, breaks the rhythm with a normal step back; against the wall the stance wins.
    // For a clod the reach is physical (#413): the visible windup of the repeat throw and
    // the approaching clod itself both hold the stance. The threat leaving, a whiff of a
    // familiar melee move or the window deadline hand the step back to the existing
    // answers at the real distance; a still-flying clod is never a whiff.
    if (brain.prepared && p.stun <= 0 && !p.reaction) {
      const prepared = brain.prepared, ranged = prepared.kind === 'dirtFlick';
      const inReach = ranged ? inboundDirtThreat(s) : distance <= moves[prepared.kind].range + HIT_MEMORY_REACH_MARGIN;
      // Recovery is still live only when the session still holds the observed execution
      // past its active phase (#769). The armed punishUntil stays a recorded deadline for
      // the poll, not a veto: s.time and the action timer accumulate apart, so the
      // deadline can sit an epsilon behind a whiff the session has not cleaned up, or an
      // epsilon ahead after that cleanup (#442).
      const live = p.action;
      const liveRecovery = live !== null && brain.observedExec !== null && live.exec === brain.observedExec
        && live.time > moves[live.kind].windup + moves[live.kind].active;
      if (!inReach) brain.prepared = null;
      // The familiar move whiffed past — the observed execution connected nothing (#412):
      // the existing answers take over at the real distance. Recovery after a hit or a
      // block keeps the window; a successful block answers through the regular counter.
      // The counter may start only for that same execution while the session still holds
      // it in recovery (#428, #769). A fresh move on the completion step is another
      // execution and keeps the prepared defense (#446). An execution with no id can
      // never be answered — identity, not resemblance, opens the window.
      else if (!ranged && brain.recovering && brain.observedAttack && !brain.observedOutcome
        && hitBaseCommand(brain.observedAttack) === hitBaseCommand(prepared.kind)
        && liveRecovery) {
        brain.prepared = null;
        if (distance <= 320) {
          const kind = distance <= moves.shove.range ? 'shove' : 'poke';
          if (this.request(s, kind, () => { this.context.fighter('worker').action.begin(kind); })) s.aiWait = profile.counterDelay;
          return;
        }
        if (brain.thrustCooldown <= 0 && distance > profile.thrust.minGap && distance <= profile.thrust.maxGap) brain.response = 'thrust';
      } else if (ranged) { this.request(s, 'block', () => { w.blocking = true; }); w.crouch = prepared.level === 'low'; return; }
      else {
        const atWall = (sign > 0 && w.x >= combatData.arena.maxX - 4) || (sign < 0 && w.x <= combatData.arena.minX + 4);
        if (distance > moves[prepared.kind].range && !atWall) this.request(s, 'walk', () => { this.context.fighter('worker').motion.move(-sign * HIT_MEMORY_BACKSTEP, dt); });
        else this.request(s, 'block', () => { w.blocking = true; w.crouch = prepared.level === 'low'; });
        return;
      }
    }
    if (this.dirtAct(profile, distance, sign, dt)) return;
    if (answerPressure(this.context, 'p2', dt, gap => {
      const kind = gap <= moves.shove.range ? 'shove' : 'poke';
      return gap <= moves[kind].range && this.request(s, kind, () => {
        this.context.fighter('worker').action.begin(kind);
        s.aiWait = profile.counterDelay;
        brain.counter = false;
      });
    })) return;
    if (!brain.counter && s.tactics.p2.turn >= 6 && s.aiWait > 0 && s.time >= brain.defendUntil && resetDistance(this.context, 'p2', 'worker', dt)) return;
    if (s.time >= brain.defendUntil) brain.counter = false;
    if (brain.counter && distance <= 320) {
      const kind = distance <= moves.shove.range ? 'shove' : 'poke';
      if (this.request(s, kind, () => { this.context.fighter('worker').action.begin(kind, kind === 'shove' ? .08 : 0); })) s.aiWait = profile.counterDelay;
      brain.counter = false; return;
    }
    if (s.time < brain.defendUntil) brain.intent = 'guard';
    const response = brain.response, band = profile.thrust;
    const responseInRange = response === 'spin' ? distance > 320 && distance <= 800
      : response === 'thrust' ? distance > band.minGap && distance <= band.maxGap : response === 'sweep' && distance <= 345;
    // A dash that has already left the band, or a jab that is already out, must not spend the stored thrust.
    if (response === 'thrust' && (!responseInRange || p.action?.kind === 'jab')) brain.response = null;
    else if (s.aiWait <= 0 && response && responseInRange && !(response === 'thrust' && brain.intent === 'guard')) {
      const started = this.request(s, response, () => { this.context.fighter('worker').action.begin(response); });
      brain.response = null;
      if (started) {
        brain.pressure = 0; brain.crouching = 0; brain.waiting = 0; brain.retreatMemory = 0;
        if (response === 'thrust') brain.thrustCooldown = band.cooldown;
        s.aiTurn++; s.aiWait = profile.actDelay[brain.stage - 1];
      }
      return;
    }
    if (brain.intent === 'retreat' && distance < 210) this.request(s, 'walk', () => { this.context.fighter('worker').motion.move(-sign * 190, dt); });
    else if (brain.intent === 'guard') this.request(s, 'block', () => { w.blocking = true; w.crouch = brain.low; });
    if (!w.blocking && s.aiWait <= 0 && brain.decisions >= 4) {
      const answer = brain.jabStreak >= profile.jabPatience
        ? distance <= moves.shove.range ? 'shove' : distance <= 345 ? 'sweep' : distance <= 800 ? 'spin' : null
        : null;
      if (answer) { if (this.request(s, answer, () => { this.context.fighter('worker').action.begin(answer); })) brain.jabStreak = 0; }
      else if (distance <= moves.shove.range) this.request(s, 'shove', () => { this.context.fighter('worker').action.begin('shove'); });
      else if (distance <= 320) {
        const pattern: Attack[] = brain.stage === 2 ? ['poke', 'lowHigh', 'poke', 'sweep', 'lowHigh'] : ['poke', 'lowHigh', 'overhead', 'sweep'];
        // The rotation walks only the moves the seat's fighter owns (#634): the counter
        // advances on a started move alone, so an ungranted opener would pin it and a
        // later granted move would never be requested. The full arsenal keeps the stock
        // order, and the punish poke stays the punish poke while the fighter owns it.
        const granted = this.context.abilities.granted(s.match.p2);
        const rotation = pattern.filter(kind => granted.includes(kind));
        const kind = brain.observedCrouch && p.blocking && rotation.includes('overhead') && s.tactics.p2.last !== 'overhead'
          ? 'overhead' : brain.intent === 'punish' && rotation.includes('poke') ? 'poke'
          : rotation.length > 0 ? rotation[s.aiTurn % rotation.length] : null;
        if (kind) this.request(s, kind, () => { this.context.fighter('worker').action.begin(kind); });
      } else if (profile.approachSpeed > 0 && brain.intent !== 'guard') this.request(s, 'walk', () => { this.context.fighter('worker').motion.move(sign * profile.approachSpeed, dt); });
      if (w.action) {
        s.aiTurn++; s.aiWait = profile.actDelay[brain.stage - 1];
      }
    }
  }
  /**
   * One escape decision per brain decision (#441), built from the previous observation step,
   * the pair's position, the Worker's own defend clock and its hit history. The memory rides
   * on the DTO, so moments and replays keep the pinned meter.
   */
  private decideEscape(profile: DifficultyProfile, mistake: boolean): void {
    const s = this.context.state, brain = s.brain, p = s.player, w = s.worker;
    const sign = Math.sign(p.x - w.x) || 1;
    // The space-gain check of the medium-range option (#481): where the committed travel
    // would land and how much room each side of the body leaves behind it. Before the dash
    // "behind" is the wall away from the player; after the crossing the Worker faces back,
    // so its behind is the opposite wall from the landing spot `clearance` past the player.
    const landing = p.x + sign * combatData.dash.clearance;
    const behindBefore = sign > 0 ? w.x - combatData.arena.minX : combatData.arena.maxX - w.x;
    const behindAfter = sign > 0 ? combatData.arena.maxX - landing : landing - combatData.arena.minX;
    // The whiff window rides the previous observation (#481). The metered close-band and wall
    // escapes keep that poll's own recovering verdict (#500): the window that filled the meter
    // is the window the attempt spends. Only the medium-range option verifies the very
    // observed execution on the decision step (#487): the live action must still carry the
    // observed id, carry no contact and hold a recovery-phase clock. A completed heavy and a
    // fresh move begun on its completion step open nothing and spend no cooldown; a poll
    // inside the live recovery answers while the window is real.
    const moves = this.context.moves;
    const live = p.action;
    const observedWhiff = brain.recovering && !!brain.observedAttack && !brain.observedOutcome;
    const liveWhiff = !!brain.observedAttack && !brain.observedOutcome
      && live !== null && brain.observedExec !== null && live.exec === brain.observedExec
      && !live.result
      && live.time > moves[brain.observedAttack].windup + moves[brain.observedAttack].active;
    const observation: DashObservation = {
      time: s.time,
      distance: Math.abs(p.x - w.x),
      atWall: (sign > 0 && w.x >= combatData.arena.maxX - 4) || (sign < 0 && w.x <= combatData.arena.minX + 4),
      selfCanAct: w.hp > 0 && !w.action && !w.reaction && w.stun <= 0 && w.y === 0 && !w.dash,
      available: this.context.abilities.available(s, 'p2').includes('dash'),
      whiffWindow: observedWhiff,
      liveWhiffWindow: liveWhiff,
      defendWindow: s.time < brain.defendUntil,
      repeatConfirmed: brain.prepared !== null,
      historyHits: brain.history.length,
      opponentAttacking: !!brain.observedAttack && !brain.recovering,
      positionalGain: behindAfter > behindBefore,
      mistake,
    };
    brain.dash = decideDash(profile.dash, observation, brain.dash ?? initialDashMemory()).memory;
  }
  /**
   * One dirt-flick decision per brain decision, built only from the previous observation step
   * plus the face-stun source in state (#259) — never from the player's current input or future
   * state. The returned memory is stored on the DTO, so moments and replays keep the cooldown
   * and the consumed outcome marker.
   */
  private decideDirt(profile: DifficultyProfile): void {
    const s = this.context.state, brain = s.brain, p = s.player, w = s.worker, moves = this.context.moves;
    const sign = Math.sign(p.x - w.x) || 1;
    const stage = w.hp <= w.maxHp / 3 ? 3 : w.hp <= w.maxHp * 2 / 3 ? 2 : 1;
    const selfStun = s.dirtFlick.faceStun.player;
    const otherStun = s.dirtFlick.faceStun.worker;
    const outcome = selfStun && selfStun.owner === 'worker' && selfStun.remaining > 0
      ? { id: String(selfStun.projectileId), owner: 'self' as const, kind: 'face' as const, remaining: selfStun.remaining }
      : otherStun && otherStun.remaining > 0
        ? { id: String(otherStun.projectileId), owner: 'other' as const, kind: 'face' as const, remaining: otherStun.remaining }
        : null;
    const observation: DirtFlickObservation = {
      time: s.time,
      distance: brain.observedDistance,
      facingSign: sign as 1 | -1,
      opponentWaiting: brain.observedIdle,
      opponentRetreating: !p.action && !p.reaction && p.stun <= 0 && p.velocity * sign > 50,
      selfCanAct: w.hp > 0 && w.stun <= 0 && !w.reaction && !w.action && w.y === 0,
      ownProjectileAlive: s.dirtFlick.pending.worker !== null || s.dirtFlick.active.some(clod => clod.owner === 'worker'),
      phase: s.phase === 'countdown' ? 'countdown' : s.phase === 'fighting' ? 'fight'
        : s.phase === 'paused' ? 'pause' : s.phase === 'ending' || s.phase === 'win' || s.phase === 'loss' || s.phase === 'draw' ? 'ending' : 'transition',
      hpPhase: stage as 1 | 2 | 3,
      threatened: !!brain.observedAttack && brain.observedDistance <= moves[brain.observedAttack].range + 60,
      wallBlocksApproach: (sign > 0 && w.x >= combatData.arena.maxX - 4) || (sign < 0 && w.x <= combatData.arena.minX + 4),
      targetVisible: p.hp > 0 && s.phase === 'fighting',
      outcome,
    };
    const opener = s.difficulty === 'street' && s.tactics.p2.plan % 3 === 2 && s.tactics.p2.turn === 0;
    const params = opener ? { ...profile.dirtFlick, throwEvery: 1 } : profile.dirtFlick;
    const decision = decideDirtFlick(params, observation, brain.dirt.memory);
    brain.dirt = {
      memory: decision.memory,
      intent: decision.intent,
      approachSpeed: decision.approachSpeed,
      pendingAction: decision.intent === 'throw' ? 'dirtFlick' : decision.intent === 'attack' ? 'strike' : null,
    };
  }
  /**
   * The acting half of the dirt-flick policy: a throw opens the real `dirtFlick` action (whose
   * release window rides the action itself), an awaited clod keeps the brain quiet, and a
   * confirmed face outcome turns into approach with one attempt of an existing strike.
   * True means this step belongs to the policy; `defer` hands the brain back to its legacy answers.
   */
  private dirtAct(profile: DifficultyProfile, distance: number, sign: number, dt: number): boolean {
    const s = this.context.state, brain = s.brain, w = s.worker;
    const dirt = brain.dirt, params = profile.dirtFlick;
    const wallBlocked = (sign > 0 && w.x >= combatData.arena.maxX - 4) || (sign < 0 && w.x <= combatData.arena.minX + 4);
    if (dirt.memory.mode === 'awaiting') {
      if (dirt.pendingAction === 'dirtFlick') {
        dirt.pendingAction = null;
        if (this.request(s, 'dirtFlick', () => { this.context.fighter('worker').action.begin('dirtFlick'); })) {
          s.aiTurn++; s.aiWait = profile.actDelay[brain.stage - 1];
        }
      }
      return true;
    }
    if (dirt.memory.mode === 'pursue') {
      const stun = s.dirtFlick.faceStun.player;
      if (!stun || stun.owner !== 'worker' || stun.remaining <= 0) return false;
      if (distance > params.engageRange) {
        if (!wallBlocked) this.request(s, 'walk', () => { this.context.fighter('worker').motion.move(sign * dirt.approachSpeed, dt); });
        return true;
      }
      if (dirt.pendingAction === 'strike') {
        dirt.pendingAction = null;
        const kind = distance <= this.context.moves.shove.range ? 'shove' : 'poke';
        if (this.request(s, kind, () => { this.context.fighter('worker').action.begin(kind); })) {
          s.aiTurn++; s.aiWait = profile.actDelay[brain.stage - 1];
        }
      }
      return true;
    }
    return false;
  }
}

import type { VoluntaryAbility } from './abilities.ts';
import { requestMelee } from './abilities.ts';
import { characterWalkSpeed } from './character.ts';
import { combatData } from './combat-data.ts';
import { comboWindup, continuesRecipe, maxChain, meleeRoute } from './commands.ts';
import { answerPressure, resetDistance } from './cpu-tactics.ts';
import type { CombatContext } from './context.ts';
import type { CpuPolicy } from './cpu-policy.ts';
import { startDogSummon } from './dog.ts';
import { startFolder } from './folder.ts';
import type { Attack } from './moves.ts';
import {
  isAttackAbility, officerPath, officerReach, officerView, OFFICER_ROUTES,
  type OfficerView,
} from './officer-routes.ts';
import { startShot } from './shot.ts';
import { opponentSeat, seatRuntime, seatSlot } from './state.ts';
import type { Seat } from './types.ts';
import { advanceWorkerTravel } from './worker-motion.ts';

export {
  officerApproachAbove, officerRetreatBelow, officerFolderOpportunity,
  officerShotDownOpportunity, officerShotOpportunity,
  OFFICER_POLICY_ABILITIES, OFFICER_POLICY_PATHS,
} from './officer-routes.ts';

/**
 * Campaign policy of the District Officer (#497/#504/#521/#522/#695/#696/#720).
 * The installed route set is the one source for selection and for the
 * tied-round score reachability: every candidate declares its static path
 * (held crouch, landed starter, real grants and art) and its live tactical
 * window. The step filters incomplete candidates before priority choice, so a
 * band whose move the seated fighter does not own never blocks a granted move
 * further down the kit. Each start passes the shared gate and the shared start
 * bookkeeping; a crouched route traverses the explicit held-crouch transition
 * first. The gun, the call, the folder and the wide approach/retreat band keep
 * their shipped precedences.
 */
export class OfficerBrain implements CpuPolicy {
  private readonly context: CombatContext;
  readonly seat: Seat;
  constructor(context: CombatContext, seat: Seat) { this.context = context; this.seat = seat; }

  /** Every grant on the request's static path is owned, including the stance entry and the link starter. */
  private complete(ability: VoluntaryAbility): boolean {
    const granted = this.context.abilities.granted(this.context.state.match[this.seat]);
    return officerPath(ability).every(prerequisite => granted.includes(prerequisite));
  }

  /** Whether the live state lets this exact request start now. */
  private live(ability: VoluntaryAbility, view: OfficerView): boolean {
    const s = this.context.state;
    if (!isAttackAbility(ability)) return this.context.abilities.eligible(s, this.seat, ability);
    const stance = meleeRoute(ability)?.stance;
    if (stance === 'crouched' && !s[seatSlot[this.seat]].crouch) {
      return view.canCrouch && this.context.abilities.eligible(s, this.seat, 'crouch');
    }
    return this.context.abilities.eligible(s, this.seat, ability);
  }

  /**
   * Starts one chosen melee move through the one authorized route start (#716):
   * the shared gate revalidates the grant, the route's stance and entry and the
   * live state at the request itself, and the shared bookkeeping — the light
   * alternation, the launcher's rise out of the held crouch (#675) and the
   * series — performs exactly this kind.
   */
  private start(kind: Attack, chain: number): boolean {
    const lead = chain > 0 ? comboWindup(kind) : undefined;
    const time = lead === undefined ? 0 : Math.max(0, this.context.moves[kind].windup - lead);
    return requestMelee(this.context, this.seat, kind, { chain, time });
  }

  /** Enters the held crouch through the shared gate: one visible stance step before the crouching clip. */
  private enterCrouch(dt: number): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot];
    if (!this.context.abilities.request(s, this.seat, 'crouch', () => { me.crouch = true; })) return false;
    this.context.fighter(slot).motion.move(0, dt);
    return true;
  }

  private plant(dt: number): void {
    this.context.fighter(seatSlot[this.seat]).motion.move(0, dt);
  }

  /**
   * The genuine linked follow-up of a landed single, inside the shared
   * hit-confirm window. The candidates come from the same installed route set:
   * any complete route whose kind continues the landed recipe prefix and still
   * reaches. A lone follow-up is not selected outside this hit-confirmed step.
   */
  private followUp(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    const a = me.action;
    if (!a || a.result !== 'hit' || (a.chain ?? 0) >= maxChain) return false;
    const rt = seatRuntime(s, this.seat), move = this.context.moves[a.kind];
    if (rt.linkDelay > 0 || a.time > move.windup + move.active + combatData.commands.cancelWindow) return false;
    if (p.hp <= 0 || p.y !== 0 || p.reaction === 'down' || p.reaction === 'getup') return false;
    for (const route of OFFICER_ROUTES) {
      if (route.start !== 'melee') continue;
      for (const ability of route.abilities) {
        if (!isAttackAbility(ability)) continue;
        if (!continuesRecipe(rt.series, ability)) continue;
        if (gap > officerReach(this.context, ability)) continue;
        if (!this.complete(ability)) continue;
        if (this.start(ability, (a.chain ?? 0) + 1)) return true;
      }
    }
    return false;
  }

  step(dt: number): void {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], p = s[seatSlot[opponentSeat(this.seat)]];
    const rt = seatRuntime(s, this.seat);
    rt.linkDelay = Math.max(0, rt.linkDelay - dt);
    // The held high guard is this step's choice; the guard reaction keeps its pose until stun ends.
    if (me.reaction !== 'guard' || me.stun <= 0) me.blocking = false;
    // A live action owns the body: a scripted or restored light still travels on
    // the same motion rule, and the landed single may continue through its own
    // link window while the policy starts nothing else.
    if (me.action) {
      if (this.followUp(Math.abs(p.x - me.x))) return;
      advanceWorkerTravel(this.context, slot, dt);
      return;
    }
    rt.series = [];
    if (answerPressure(this.context, this.seat, dt, gap =>
      gap <= officerReach(this.context, 'lightLeft') && this.start('lightLeft', 0))) return;
    const view = officerView(this.context, this.seat);
    const read = s.tactics[this.seat];
    const afterShot = read.last === 'shot' || read.last === 'shotDown';
    if (afterShot && read.turn >= 2 && me.hp < me.maxHp && !p.blocking && resetDistance(this.context, this.seat, 'officer', dt)) return;
    if (afterShot && read.turn >= 2 && me.hp < me.maxHp && !p.blocking && view.canStand && !view.incomingHighAttack && view.targetStanding) {
      if (view.folderOpportunity && startFolder(this.context, this.seat)) return;
      if (view.gap <= officerReach(this.context, 'batonLunge') && this.start('batonLunge', 0)) return;
    }
    // The installed route set, in priority order. Candidates are filtered for
    // the whole static path and live eligibility before the first one is taken:
    // an incomplete or currently illegal higher route cannot mask a lower one.
    for (const route of OFFICER_ROUTES) {
      const candidates = route.candidates(view)
        .filter(ability => route.abilities.includes(ability) && this.complete(ability))
        .filter(ability => route.start !== 'melee' || this.live(ability, view));
      const ability = candidates[0];
      if (ability === undefined) continue;
      if (route.start === 'dog') {
        // A dog window owns the step even when the shared gate refuses the call;
        // the next decision reads the world again.
        if (startDogSummon(this.context, this.seat)) return;
        if (route.terminal) { this.plant(dt); return; }
        continue;
      }
      if (route.start === 'shot') {
        if (startShot(this.context, this.seat, ability === 'shotDown' ? 'shotDown' : 'shot')) return;
        continue;
      }
      if (route.start === 'folder') {
        if (startFolder(this.context, this.seat)) return;
        continue;
      }
      if (route.start === 'block') {
        if (this.context.abilities.request(s, this.seat, 'block', () => { me.blocking = true; me.crouch = false; })) return;
        continue;
      }
      if (route.start === 'melee') {
        if (!isAttackAbility(ability)) continue;
        // The declared stance is the route contract: a crouched candidate needs
        // the real held-crouch transition before its clip can start (#696, #716).
        if (meleeRoute(ability)?.stance === 'crouched' && !me.crouch) {
          if (this.enterCrouch(dt)) return;
          this.plant(dt);
          return;
        }
        if (this.start(ability, 0)) return;
        this.plant(dt);
        return;
      }
      if (route.start === 'walk') {
        // The held crouch belongs to its situation: when no crouching route owns
        // the step, the seat releases Down exactly like a human.
        if (me.crouch) me.crouch = false;
        const walk = view.walkDirection * characterWalkSpeed(s.match[this.seat], this.context.fighters);
        if (walk !== 0 && this.context.abilities.request(s, this.seat, 'walk',
          () => this.context.fighter(slot).motion.move(walk, dt))) return;
      }
    }
    if (me.crouch) me.crouch = false;
    this.plant(dt);
  }
}

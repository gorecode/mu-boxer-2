import type { VoluntaryAbility } from './abilities.ts';
import { requestMelee } from './abilities.ts';
import { characterWalkSpeed } from './character.ts';
import { combatData, RANGED_ATTACK_IDS } from './combat-data.ts';
import { comboWindup, continuesRecipe, lightKindOf, maxChain, meleeRoute } from './commands.ts';
import type { CombatContext } from './context.ts';
import type { CpuPolicy, PolicyPath } from './cpu-policy.ts';
import { difficultyProfiles, type Difficulty } from './difficulty.ts';
import { hairWhirlCanGrab } from './hair-whirl.ts';
import type { Attack } from './moves.ts';
import { opponentSeat, seatRuntime, seatSlot } from './state.ts';
import type { Seat, SliderPolicyMemory } from './types.ts';
import { advanceWorkerTravel } from './worker-motion.ts';

/**
 * The named CPU policy of the staged Slider (#949, #962, #965, #974, #971, #976, #980, #978). It
 * drives either CPU seat through the shared gate with the approved rock-horns
 * jab pair, the standing double-palm Encore, the crouching rock-horns jab, the
 * Underfoot knee slide, the standing Normie Nightmare scream, the Hair Whirl
 * capture, the airborne Double Plunge, the standing Mane Windmill and the
 * already staged walk, crouch and block. The seat walks into
 * genuine jab reach, starts the shared hand resolver's current standing single,
 * and sometimes spends the legal second-jab window after a confirmed first hit.
 * After a standing jab the next close-range opportunity enters the held crouch
 * through the gate and starts the registered crouch jab; an already crouched
 * seat uses that same clip as its close answer. The opener stays a standing
 * jab, so the standing left/right progression remains available. From the
 * Encore's own reach band it commits the heavy occasionally: the reuse pause
 * charges on every finished Encore and its committed step always ends the
 * burst, so the jab variety, the bounded bursts and the player's answer windows
 * stay. Underfoot closes from beyond that Encore band, punishes a recovering
 * target outside jab reach, and later competes with the other authored answers
 * after an exchange or a successful crossover. The scream is the occasional
 * standing wave (#971): its long windup catches a grounded advance into the
 * band and a recovering standing mistake inside the genuine wave reach is a
 * punish, while a downed or crouched defender, a spent grant, the reuse pause
 * charged on every finished scream, or a gap past genuine contact refuses the
 * start — the jab, Encore and Underfoot answers keep their turns and the
 * player's legal windows. Hair Whirl is the situational mid-range capture
 * (#976): it starts through the shared melee request on a recovery or approach
 * opening inside the measured hair reach, respects the shared capture gate and
 * the defender re-grab lock, and yields while the scream still owns a live
 * advance. Double Plunge (#980) is the situational arc-entry: it starts through
 * the shared melee request on a recovering or retreating opening inside the
 * measured airborne corridor, past the grounded specials, and refuses a
 * crouched, advancing, idle or out-of-corridor target so the descending
 * thrust can still meet and the scream keeps its walk-in. The standing
 * knee (#981) is the occasional close answer: on the shared pair
 * cadence the next closest opener starts the registered knee instead of the
 * jab variety, while the crouch-jab preference, the reuse pauses and the
 * burst budget keep their authored turns. The jumping knee (#982) is the
 * occasional airborne answer in its own corridor: past the Encore band and
 * inside the measured contact, a recovering standing mistake or the shared
 * pair-cadence opening starts the registered jump while the attack pause and
 * the burst budget keep their authored turns and the grounded landing leaves
 * the player's response window open. Mane Windmill (#978) is the situational
 * close-range series: a recovering grounded opening inside the measured mane
 * reach starts the same three-swing action human input starts, charged as one
 * committed CPU action. The close jab punish, the idle jab and Encore openers
 * and the other specials keep their turns, and a finished series charges the
 * reuse pause so the player's answer window stays open.
 * A blocked or whiffed first never chains. Repeat attempts
 * leave a visible recovery interval, a repeatedly guarded route yields, and a
 * recovering mistake in reach may be punished. Difficulty only changes those
 * readable timings.
 */

const THREAT_MARGIN = 60;
/**
 * Catalog `range` adds a start pad past the active hit. A standing jab still
 * lands a few pixels inside that pad and whiffs at the catalog edge, so the
 * walk and the start both use this genuine contact reach.
 */
const CONTACT_SLACK = 18;
/**
 * Measured clean Underfoot contact still lands through 528 px after the longer
 * lead-in and glide (#1005); 529 px already whiffs. The policy keeps the shared
 * slack inside that genuine reach.
 */
export const SLIDER_SLIDE_CONTACT_GAP = 526;
/**
 * Measured clean scream contact still lands through this staged gap; 536 px
 * already whiffs (#971). The policy keeps the shared slack inside that genuine
 * wave reach.
 */
export const SLIDER_SCREAM_CONTACT_GAP = 534;
/**
 * Measured clean Hair Whirl contact still lands through this staged gap; 707 px
 * already misses (#976). The policy keeps the shared slack inside that genuine
 * hair reach. Contact also needs a standing gap past the lock's inner dead
 * zone, so the close jab opener stays the first answer.
 */
export const SLIDER_HAIR_WHIRL_CONTACT_GAP = 706;
/**
 * Measured clean jumping-knee contact still lands through this staged gap;
 * 311 px already whiffs (#982). The policy keeps the shared slack inside that
 * genuine airborne reach.
 */
export const SLIDER_JUMP_CONTACT_GAP = 310;
/**
 * Measured clean Double Plunge contact still lands through this staged gap; 980 px
 * already misses (#980). Catalog range omits the committed arc, so the policy
 * keeps the shared slack inside this genuine horizontal and vertical corridor.
 */
export const SLIDER_DOUBLE_PLUNGE_CONTACT_GAP = 978;
/**
 * Measured clean Mane Windmill contact still lands through this staged gap;
 * 475 px already misses (#978). The policy keeps the shared slack inside that
 * genuine mane reach.
 */
export const SLIDER_MANE_WINDMILL_CONTACT_GAP = 474;
const JABS = ['sliderJabLeft', 'sliderJabRight'] as const;
export type SliderJabKind = (typeof JABS)[number];

export const SLIDER_POLICY_PATHS: readonly PolicyPath[] = [
  ['walk'],
  ['block'],
  ['crouch'],
  ['sliderJabLeft'],
  ['sliderJabRight'],
  ['sliderEncore'],
  ['sliderScream'],
  ['crouch', 'sliderCrouchJab'],
  ['sliderKneeSlide'],
  ['sliderKnee'],
  ['sliderKneeJump'],
  ['sliderHairWhirl'],
  ['sliderDoublePlunge'],
  ['sliderManeWindmill'],
  ['sliderJabLeft', 'sliderJabRight'],
  ['sliderJabRight', 'sliderJabLeft'],
];

export const SLIDER_POLICY_ABILITIES: readonly VoluntaryAbility[] = [...new Set(SLIDER_POLICY_PATHS.flat())];

export interface SliderPacingProfile {
  readonly neutralGap: number;
  readonly burstMax: number;
  readonly burstYield: number;
  readonly pairEvery: number;
  readonly guardYieldAfter: number;
  /** Seconds one committed Encore charges before the policy may start it again (#962). */
  readonly encoreYield: number;
  /** Seconds one finished scream charges before the policy may start it again (#971). */
  readonly screamYield: number;
  /** Seconds one finished Hair Whirl charges before the policy may start it again (#976). */
  readonly whirlYield: number;
  /** Seconds one finished Double Plunge charges before the policy may start it again (#980). */
  readonly plungeYield: number;
  /** Seconds one finished Mane Windmill charges before the policy may start it again (#978). */
  readonly windmillYield: number;
}

const PACING: Readonly<Record<Difficulty, SliderPacingProfile>> = {
  warmup: { neutralGap: 0.42, burstMax: 2, burstYield: 0.55, pairEvery: 5, guardYieldAfter: 2, encoreYield: 2.4, screamYield: 3.0, whirlYield: 3.0, plungeYield: 3.0, windmillYield: 3.0 },
  street: { neutralGap: 0.24, burstMax: 3, burstYield: 0.32, pairEvery: 3, guardYieldAfter: 2, encoreYield: 1.8, screamYield: 2.2, whirlYield: 2.2, plungeYield: 2.2, windmillYield: 2.2 },
};

export function sliderPacing(difficulty: Difficulty): SliderPacingProfile {
  return PACING[difficulty];
}

export function sliderSlideReach(): number {
  return SLIDER_SLIDE_CONTACT_GAP - CONTACT_SLACK;
}

export function sliderScreamReach(): number {
  return SLIDER_SCREAM_CONTACT_GAP - CONTACT_SLACK;
}

export function sliderHairWhirlReach(): number {
  return SLIDER_HAIR_WHIRL_CONTACT_GAP - CONTACT_SLACK;
}

export function sliderDoublePlungeReach(): number {
  return SLIDER_DOUBLE_PLUNGE_CONTACT_GAP - CONTACT_SLACK;
}

export function sliderManeWindmillReach(): number {
  return SLIDER_MANE_WINDMILL_CONTACT_GAP - CONTACT_SLACK;
}

export function isSliderJab(kind: string): kind is SliderJabKind {
  return (JABS as readonly string[]).includes(kind);
}

function incomingThreat(context: CombatContext, seat: Seat): boolean {
  const s = context.state, me = s[seatSlot[seat]], p = s[seatSlot[opponentSeat(seat)]], action = p.action;
  if (!action || me.hp <= 0 || p.hp <= 0) return false;
  if (RANGED_ATTACK_IDS.includes(action.kind)) return false;
  const move = context.moves[action.kind];
  if (action.time > move.windup + move.active + 1e-9) return false;
  if (action.connected && !move.strikes) return false;
  return Math.abs(p.x - me.x) <= move.range + THREAT_MARGIN;
}

function targetRecovering(context: CombatContext, seat: Seat, reach: number): boolean {
  const s = context.state, me = s[seatSlot[seat]], p = s[seatSlot[opponentSeat(seat)]], action = p.action;
  if (!action || me.hp <= 0 || p.hp <= 0) return false;
  if (RANGED_ATTACK_IDS.includes(action.kind)) return false;
  const move = context.moves[action.kind];
  if (action.time <= move.windup + move.active + 1e-9) return false;
  return Math.abs(p.x - me.x) <= reach;
}

export class SliderBrain implements CpuPolicy {
  private readonly context: CombatContext;
  readonly seat: Seat;
  constructor(context: CombatContext, seat: Seat) { this.context = context; this.seat = seat; }

  private get memory(): SliderPolicyMemory { return this.context.state.slider[this.seat]; }

  private complete(ability: VoluntaryAbility): boolean {
    return this.context.abilities.granted(this.context.state.match[this.seat]).includes(ability);
  }

  private jabReach(): number {
    return Math.min(this.context.moves.sliderJabLeft.range, this.context.moves.sliderJabRight.range) - CONTACT_SLACK;
  }

  /** The genuine Encore contact reach from the seat's current root (#962). */
  private encoreReach(): number {
    return this.context.moves.sliderEncore.range - CONTACT_SLACK;
  }

  /** The genuine crouch-jab contact reach from the seat's current root (#965). */
  private crouchJabReach(): number {
    return this.context.moves.sliderCrouchJab.range - CONTACT_SLACK;
  }

  /** The genuine Underfoot contact reach, including the committed slide (#974). */
  private slideReach(): number {
    return sliderSlideReach();
  }

  /** The genuine scream wave contact reach from the seat's current root (#971). */
  private screamReach(): number {
    return sliderScreamReach();
  }

  /** The genuine standing-knee contact reach from the seat's current root (#981). */
  private kneeReach(): number {
    return this.context.moves.sliderKnee.range - CONTACT_SLACK;
  }

  /** The genuine jumping-knee contact reach, including the committed arc (#982). */
  private jumpReach(): number {
    return SLIDER_JUMP_CONTACT_GAP - CONTACT_SLACK;
  }

  /** The jumping knee may start now: granted and the registered standing route (#982). */
  private jumpReady(): boolean {
    return this.complete('sliderKneeJump') && meleeRoute('sliderKneeJump')?.stance === 'standing';
  }

  /** The standing knee may start now: granted and the registered standing route (#981). */
  private kneeReady(): boolean {
    return this.complete('sliderKnee') && meleeRoute('sliderKnee')?.stance === 'standing';
  }

  /** The genuine Hair Whirl lock contact reach from the seat's current root (#976). */
  private hairWhirlReach(): number {
    return sliderHairWhirlReach();
  }

  /** The genuine Double Plunge arc contact reach, including the committed travel (#980). */
  private plungeReach(): number {
    return sliderDoublePlungeReach();
  }

  /** The genuine Mane Windmill contact reach from the seat's current root (#978). */
  private windmillReach(): number {
    return sliderManeWindmillReach();
  }

  /** The scream may start now: granted, standing route and outside its reuse pause (#971). */
  private screamReady(): boolean {
    return this.memory.screamPause <= 0 && this.complete('sliderScream')
      && meleeRoute('sliderScream')?.stance === 'standing';
  }

  /**
   * The target walks toward this seat right now (#971): a live walk phase whose
   * velocity points at this seat. The wave's long standing windup is sized to
   * catch that grounded advance inside the band.
   */
  private targetAdvancing(): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    return p.walk !== null && Math.abs(p.velocity) > 1
      && Math.sign(p.velocity) === Math.sign(me.x - p.x);
  }

  /** The target walks away from this seat right now (#980). */
  private targetRetreating(): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    if (p.hp <= 0 || p.y !== 0 || p.reaction === 'down' || p.reaction === 'getup') return false;
    const away = Math.sign(p.x - me.x);
    return away !== 0 && Math.abs(p.velocity) > 1 && Math.sign(p.velocity) === away;
  }

  /** The crouch jab may start: both the stance grant and the registered clip are owned. */
  private crouchJabReady(): boolean {
    return this.complete('crouch') && this.complete('sliderCrouchJab')
      && meleeRoute('sliderCrouchJab')?.stance === 'crouched';
  }

  /** Underfoot may start now: granted, standing route and outside its reuse pause. */
  private slideReady(): boolean {
    return this.memory.slidePause <= 0 && this.complete('sliderKneeSlide')
      && meleeRoute('sliderKneeSlide')?.stance === 'standing';
  }

  /** Hair Whirl may start now: granted, standing route and outside its reuse pause (#976). */
  private whirlReady(): boolean {
    return this.memory.whirlPause <= 0 && this.complete('sliderHairWhirl')
      && meleeRoute('sliderHairWhirl')?.stance === 'standing';
  }

  /** Double Plunge may start now: granted, standing route and outside its reuse pause (#980). */
  private plungeReady(): boolean {
    return this.memory.plungePause <= 0 && this.complete('sliderDoublePlunge')
      && meleeRoute('sliderDoublePlunge')?.stance === 'standing';
  }

  /** Mane Windmill may start now: granted, standing route and outside its reuse pause (#978). */
  private windmillReady(): boolean {
    return this.memory.windmillPause <= 0 && this.complete('sliderManeWindmill')
      && meleeRoute('sliderManeWindmill')?.stance === 'standing';
  }

  /** The shared capture gate still allows a standing grab of the current defender. */
  private whirlCanGrab(): boolean {
    return hairWhirlCanGrab(this.context.state, seatSlot[this.seat], seatSlot[opponentSeat(this.seat)]);
  }

  /** The defender is still inside the bounded capture, spin or re-grab lock. */
  private defenderCaptured(): boolean {
    const s = this.context.state, target = seatSlot[opponentSeat(this.seat)];
    return s.hairWhirl.live !== null || s[target].hairWhirlSpin > 0 || s.hairWhirl.locked[target];
  }

  /** Enters the held crouch through the shared gate: one visible stance step before the clip. */
  private enterCrouch(dt: number): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot];
    if (!this.context.abilities.request(s, this.seat, 'crouch', () => { me.crouch = true; })) return false;
    this.context.fighter(slot).motion.move(0, dt);
    return true;
  }

  /** The Encore may start now: granted, standing route and inside its reuse pause. */
  private encoreReady(): boolean {
    return this.memory.encorePause <= 0 && this.complete('sliderEncore')
      && meleeRoute('sliderEncore')?.stance === 'standing';
  }

  private plant(dt: number): void {
    this.context.fighter(seatSlot[this.seat]).motion.move(0, dt);
  }

  private start(kind: Attack, chain: number): boolean {
    const lead = chain > 0 ? comboWindup(kind) : undefined;
    const time = lead === undefined ? 0 : Math.max(0, this.context.moves[kind].windup - lead);
    if (!requestMelee(this.context, this.seat, kind, { chain, time })) return false;
    const started = this.context.state[seatSlot[this.seat]].action;
    const memory = this.memory;
    memory.lastKind = isSliderJab(kind) || kind === 'sliderEncore' || kind === 'sliderCrouchJab' || kind === 'sliderKneeSlide' || kind === 'sliderScream' || kind === 'sliderHairWhirl' || kind === 'sliderKnee' || kind === 'sliderKneeJump' || kind === 'sliderDoublePlunge' || kind === 'sliderManeWindmill' ? kind : memory.lastKind;
    memory.lastResult = null;
    memory.liveExec = started?.exec ?? 0;
    memory.liveChain = started?.chain ?? chain;
    if (chain === 0) memory.burstUsed += 1;
    return true;
  }

  /**
   * The genuine linked follow-up of a landed single, inside the shared
   * hit-confirm window. A block, a whiff or a recovered first never chains.
   */
  private followUp(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    const a = me.action;
    if (!a || a.result !== 'hit' || (a.chain ?? 0) >= maxChain) return false;
    const rt = seatRuntime(s, this.seat), move = this.context.moves[a.kind];
    if (rt.linkDelay > 0 || a.time > move.windup + move.active + combatData.commands.cancelWindow) return false;
    if (p.hp <= 0 || p.y !== 0 || p.reaction === 'down' || p.reaction === 'getup') return false;
    const pacing = sliderPacing(s.difficulty);
    if (this.memory.confirmedHits % pacing.pairEvery !== 0) return false;
    const next = lightKindOf(rt.lightHand, false, true);
    if (!isSliderJab(next) || !continuesRecipe(rt.series, next) || !this.complete(next)) return false;
    if (gap > this.jabReach()) return false;
    return this.start(next, (a.chain ?? 0) + 1);
  }

  /** Records the live jab's or Encore's contact and, once it ends, charges the readable pause. */
  private observeAction(): boolean {
    const me = this.context.state[seatSlot[this.seat]], memory = this.memory, action = me.action;
    if (action && (isSliderJab(action.kind) || action.kind === 'sliderEncore' || action.kind === 'sliderCrouchJab' || action.kind === 'sliderKneeSlide' || action.kind === 'sliderScream' || action.kind === 'sliderHairWhirl' || action.kind === 'sliderKnee' || action.kind === 'sliderKneeJump' || action.kind === 'sliderDoublePlunge' || action.kind === 'sliderManeWindmill')) {
      memory.liveExec = action.exec ?? memory.liveExec;
      memory.liveChain = action.kind === 'sliderEncore' || action.kind === 'sliderCrouchJab' || action.kind === 'sliderKneeSlide' || action.kind === 'sliderScream' || action.kind === 'sliderHairWhirl' || action.kind === 'sliderKnee' || action.kind === 'sliderKneeJump' || action.kind === 'sliderDoublePlunge' || action.kind === 'sliderManeWindmill' ? 0 : action.chain ?? 0;
      memory.lastKind = action.kind;
      if (action.result === 'hit' || action.result === 'block') memory.lastResult = action.result;
      if (action.kind === 'sliderKneeSlide' && action.result === 'hit') memory.slideCrossed = true;
      if (isSliderJab(action.kind) && action.result === 'hit' && (action.chain ?? 0) === 0
        && memory.countedExec !== (action.exec ?? 0)) {
        memory.confirmedHits += 1;
        memory.countedExec = action.exec ?? 0;
      }
      return false;
    }
    if (memory.liveExec === 0) return false;
    const pacing = sliderPacing(this.context.state.difficulty);
    const outcome = memory.lastResult ?? 'whiff';
    if (outcome === 'block') memory.guardedStreak += 1;
    else memory.guardedStreak = 0;
    if (memory.lastKind === 'sliderEncore' || memory.lastKind === 'sliderKneeSlide' || memory.lastKind === 'sliderScream' || memory.lastKind === 'sliderHairWhirl' || memory.lastKind === 'sliderDoublePlunge' || memory.lastKind === 'sliderManeWindmill') {
      // The committed heavy, slide, scream, Hair Whirl, Double Plunge or Mane
      // Windmill ends its own burst: the readable recovery charges the reuse
      // pause and the plain pause alike, so the player's answer window stays
      // open and the special cannot repeat right away. The memory rides
      // restored moments, so a session continued from a file charges the same
      // pause the uninterrupted fight would have.
      if (memory.lastKind === 'sliderEncore') memory.encorePause = pacing.encoreYield;
      else if (memory.lastKind === 'sliderKneeSlide') memory.slidePause = pacing.encoreYield;
      else if (memory.lastKind === 'sliderScream') memory.screamPause = pacing.screamYield;
      else if (memory.lastKind === 'sliderHairWhirl') memory.whirlPause = pacing.whirlYield;
      else if (memory.lastKind === 'sliderDoublePlunge') memory.plungePause = pacing.plungeYield;
      else memory.windmillPause = pacing.windmillYield;
      memory.attackPause = memory.lastKind === 'sliderScream' ? pacing.screamYield
        : memory.lastKind === 'sliderHairWhirl' ? pacing.whirlYield
        : memory.lastKind === 'sliderDoublePlunge' ? pacing.plungeYield
        : memory.lastKind === 'sliderManeWindmill' ? pacing.windmillYield
        : pacing.encoreYield;
      memory.burstUsed = 0;
    } else {
      const yielded = memory.burstUsed >= pacing.burstMax || memory.guardedStreak >= pacing.guardYieldAfter;
      memory.attackPause = yielded ? pacing.burstYield : pacing.neutralGap;
      if (yielded) memory.burstUsed = 0;
    }
    memory.liveExec = 0;
    memory.liveChain = 0;
    memory.lastResult = outcome;
    return true;
  }

  step(dt: number): void {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], p = s[seatSlot[opponentSeat(this.seat)]];
    const rt = seatRuntime(s, this.seat);
    rt.linkDelay = Math.max(0, rt.linkDelay - dt);
    this.memory.encorePause = Math.max(0, this.memory.encorePause - dt);
    this.memory.slidePause = Math.max(0, this.memory.slidePause - dt);
    this.memory.screamPause = Math.max(0, this.memory.screamPause - dt);
    this.memory.whirlPause = Math.max(0, this.memory.whirlPause - dt);
    this.memory.plungePause = Math.max(0, this.memory.plungePause - dt);
    this.memory.windmillPause = Math.max(0, this.memory.windmillPause - dt);
    if (me.reaction !== 'guard' || me.stun <= 0) me.blocking = false;
    const charged = this.observeAction();
    if (me.action) {
      if (this.followUp(Math.abs(p.x - me.x))) return;
      advanceWorkerTravel(this.context, slot, dt);
      return;
    }
    rt.series = [];
    // The finishing step charges the pause; later idle steps spend it, so the
    // readable recovery interval keeps the full declared length.
    if (!charged && this.memory.attackPause > 0) this.memory.attackPause = Math.max(0, this.memory.attackPause - dt);
    if (this.defenderCaptured()) {
      this.plant(dt);
      return;
    }
    const gap = Math.abs(p.x - me.x);
    const reach = this.jabReach();
    const standing = p.hp > 0 && p.y === 0 && !p.crouch && p.reaction !== 'down' && p.reaction !== 'getup';
    if (incomingThreat(this.context, this.seat) && this.complete('block')
      && this.context.abilities.request(s, this.seat, 'block', () => { me.blocking = true; me.crouch = false; })) return;
    const encore = this.encoreReady();
    const attackReach = encore ? Math.max(reach, this.encoreReach()) : reach;
    const punish = standing && targetRecovering(this.context, this.seat, attackReach)
      && this.memory.attackPause <= difficultyProfiles[s.difficulty].decideEvery;
    const canStart = this.memory.attackPause <= 0 || punish;
    const pacing = sliderPacing(s.difficulty);
    const crouchJab = this.crouchJabReady();
    const crouchReach = this.crouchJabReach();
    // An already crouched seat answers a close standing target with the
    // registered clip. After that clip recovers, ordinary stance selection
    // stands the seat back up so the next opener can be a standing jab.
    if (me.crouch) {
      if (canStart && standing && crouchJab && gap <= crouchReach
        && this.memory.lastKind !== 'sliderCrouchJab' && this.start('sliderCrouchJab', 0)) return;
      me.crouch = false;
    }
    // A recovering mistake stays a standing punish: the crouch jab is a close
    // variety after a standing jab, not a slower answer inside the punish window.
    if (punish && standing && gap <= reach) {
      const kind = lightKindOf(rt.lightHand, false, true);
      if (isSliderJab(kind) && this.complete(kind) && meleeRoute(kind)?.stance === 'standing' && this.start(kind, 0)) return;
    }
    // Mane Windmill (#978): the situational close-range series claims a
    // recovering grounded opening inside the measured mane reach. The close
    // jab punish above keeps its turn, the idle jab and Encore openers stay,
    // and a crouched, downed, spent or out-of-reach target refuses the start.
    // The three swings stay one committed action; a finished series charges
    // the reuse pause so the player's answer window stays open.
    const windmillReach = this.windmillReach();
    const facingForWindmill = (p.x - me.x) * me.facing > 0;
    const windmillPunish = standing && gap <= windmillReach
      && targetRecovering(this.context, this.seat, windmillReach);
    if ((canStart || windmillPunish) && standing && facingForWindmill && this.windmillReady()
      && gap <= windmillReach && windmillPunish
      && this.start('sliderManeWindmill', 0)) return;
    // Normie Nightmare (#971): the occasional standing wave claims its two
    // triggers while the reuse pause is clear — the long windup catches a
    // grounded advance into the band, and a recovering standing mistake inside
    // the genuine wave reach is a punish. The pause charged on every finished
    // scream bounds the option, so it cannot repeat every turn; while it runs
    // the Encore, Underfoot and jab answers below keep their turns and the
    // player's legal windows stay open. A downed or crouched defender, a spent
    // grant, a target behind the seat, or a gap past genuine contact refuses
    // the start.
    const screamReach = this.screamReach();
    const facingTarget = (p.x - me.x) * me.facing > 0;
    const screamPunish = standing && targetRecovering(this.context, this.seat, screamReach);
    if ((canStart || screamPunish) && standing && facingTarget && this.screamReady()
      && gap > reach && gap <= screamReach
      && (screamPunish || this.targetAdvancing())
      && this.start('sliderScream', 0)) return;
    // After a crouch jab, Encore, or a missed/blocked slide, Underfoot competes
    // outside jab reach. A successful crossover still lets the jab variety
    // answer first; the later return slide may then start from the close band.
    const groundedTarget = p.hp > 0 && p.y === 0 && p.reaction !== 'down' && p.reaction !== 'getup';
    const slideReach = this.slideReach();
    const slideCompete = this.memory.lastKind === 'sliderCrouchJab' || this.memory.lastKind === 'sliderEncore'
      || (this.memory.lastKind === 'sliderKneeSlide' && this.memory.lastResult !== 'hit');
    const closeReturn = this.memory.slideCrossed && gap <= reach;
    if (canStart && groundedTarget && facingTarget && this.slideReady() && gap <= slideReach && slideCompete
      && (gap > reach || closeReturn)
      && this.start('sliderKneeSlide', 0)) return;
    if (canStart && standing && gap <= reach) {
      // The standing knee (#981) is the occasional closest answer: on the same
      // pair cadence the follow-up links spend, the next closest opener starts
      // the registered knee instead of the jab variety. After the knee — or an
      // unarmed cadence — the authored crouch-jab preference and the jab
      // progression keep their turns, and the burst budget still bounds the
      // whole exchange.
      const kneeCadence = isSliderJab(this.memory.lastKind ?? '')
        && this.memory.confirmedHits > 0 && this.memory.confirmedHits % pacing.pairEvery === 0;
      if (kneeCadence && gap <= this.kneeReach() && this.kneeReady() && this.start('sliderKnee', 0)) return;
      const favorCrouchJab = isSliderJab(this.memory.lastKind ?? '') && crouchJab && gap <= crouchReach;
      if (favorCrouchJab && this.enterCrouch(dt)) return;
      const kind = lightKindOf(rt.lightHand, false, true);
      if (isSliderJab(kind) && this.complete(kind) && meleeRoute(kind)?.stance === 'standing' && this.start(kind, 0)) return;
    }
    // The committed double-palm Encore (#962): from its own reach band — the
    // extra reach past both jabs — the occasional heavy closes the drawn step
    // itself. Close range keeps the jab variety, the reuse pause and the burst
    // budget bound it, and the punish window may spend it on a recovering
    // target.
    if (canStart && standing && encore && gap > reach && gap <= this.encoreReach() && this.start('sliderEncore', 0)) return;
    // The jumping knee (#982): past the jab band and inside the measured
    // airborne contact, a recovering standing mistake or the shared pair
    // cadence starts the registered jump while the attack pause and the burst
    // budget keep their authored turns. A downed or crouched defender, a
    // behind target or a gap past genuine contact refuses the start, and the
    // grounded landing leaves the player's response window open.
    const jumpReach = this.jumpReach();
    const jumpPunish = standing && gap > reach && gap <= jumpReach
      && targetRecovering(this.context, this.seat, jumpReach);
    const jumpCadence = isSliderJab(this.memory.lastKind ?? '')
      && this.memory.confirmedHits > 0 && this.memory.confirmedHits % pacing.pairEvery === 0;
    if ((canStart || jumpPunish) && standing && facingTarget && this.jumpReady()
      && gap > reach && gap <= jumpReach && (jumpPunish || jumpCadence)
      && this.start('sliderKneeJump', 0)) return;
    // Underfoot (#974): close from beyond the Encore band, or punish a
    // recovering target outside jab reach. A downed defender, a spent grant, a
    // reuse pause or a gap past genuine contact refuses the start.
    const slidePunish = groundedTarget && gap > reach && gap <= slideReach
      && targetRecovering(this.context, this.seat, slideReach);
    const slideCloser = gap > this.encoreReach() && gap <= slideReach;
    if ((canStart || slidePunish) && groundedTarget && facingTarget && this.slideReady()
      && gap <= slideReach && (slideCloser || slidePunish)
      && this.start('sliderKneeSlide', 0)) return;
    // Hair Whirl (#976): the situational mid-range capture claims a recovering
    // standing mistake or an approach opening inside the measured hair reach.
    // The close jab band stays the opener, the scream keeps a live advance
    // while that wave is ready, and the shared capture gate refuses a crouched,
    // downed, already grabbed or re-grab-locked defender. A finished grab
    // charges the reuse pause so the defender's returned turn stays open.
    const hairReach = this.hairWhirlReach();
    const whirlPunish = standing && gap > reach && gap <= hairReach
      && targetRecovering(this.context, this.seat, hairReach);
    const screamOwnsAdvance = this.screamReady() && this.targetAdvancing();
    const whirlApproach = this.targetAdvancing() && !screamOwnsAdvance;
    if ((canStart || whirlPunish) && standing && facingTarget && this.whirlReady() && this.whirlCanGrab()
      && gap > reach && gap <= hairReach && (whirlPunish || whirlApproach)
      && this.start('sliderHairWhirl', 0)) return;
    // Double Plunge (#980): the situational arc-entry closes a far standing
    // opening inside the measured corridor. Grounded specials keep the closer
    // bands, a crouched defender ducks the descending mid thrust, and a
    // closing or idle target keeps the ordinary walk-in, so those openings
    // refuse the leap. The start claims a recovering mistake or a retreat
    // that stays inside the measured corridor. A finished arc charges the
    // reuse pause so the defender's returned turn stays open.
    const plungeReach = this.plungeReach();
    const plungePunish = standing && gap > hairReach && gap <= plungeReach
      && targetRecovering(this.context, this.seat, plungeReach);
    const plungeRetreat = standing && gap > hairReach && gap <= plungeReach
      && this.targetRetreating();
    if ((plungePunish || (canStart && plungeRetreat)) && standing && facingTarget && this.plungeReady()
      && gap > hairReach && gap <= plungeReach
      && this.start('sliderDoublePlunge', 0)) return;
    if (gap > reach && this.complete('walk')) {
      const direction = Math.sign(p.x - me.x) || me.facing;
      const walk = direction * characterWalkSpeed(s.match[this.seat], this.context.fighters);
      if (this.context.abilities.request(s, this.seat, 'walk', () => this.context.fighter(slot).motion.move(walk, dt))) return;
    }
    this.plant(dt);
  }
}

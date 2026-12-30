import type { VoluntaryAbility } from './abilities.ts';
import { requestMelee } from './abilities.ts';
import { characterWalkSpeed } from './character.ts';
import { RANGED_ATTACK_IDS, combatData } from './combat-data.ts';
import { lightHandOf, lightKindOf, meleeRoute } from './commands.ts';
import { answerPressure, resetDistance } from './cpu-tactics.ts';
import type { CombatContext } from './context.ts';
import type { CpuPolicy, PolicyPath } from './cpu-policy.ts';
import type { Difficulty } from './difficulty.ts';
import { opponentSeat, seatRuntime, seatSlot } from './state.ts';
import type { BanditPolicyMemory, Fighter, Seat } from './types.ts';
import { advanceWorkerTravel } from './worker-motion.ts';
import { legalSkyLandingX } from './sky-belly.ts';
import { tumbleCastSwapHasValue, tumbleCastSwapSlots } from './bandit-tumble.ts';

/**
 * The named CPU policy of the released Bandit (#1050, #1042, #1123–#1130, #1131).
 * It drives either CPU seat through the shared gate with the nine grounded normals
 * and all eight registered specials: Belly Shove on close crowding or repeated light
 * pressure, Side Throw on close observed guard or pause, Running Headbutt on observed
 * retreat, Ground Wave from sustained mid/far standoff, Sky Belly on a visible mid-range
 * lull (or stationary pattern on Street), Tumble on observed roll-crossing swap value,
 * Floor slab from long-range separation, and Red '9' can below its HP share with charge.
 *
 * Reach, stance and target state choose the attack family. A standing target
 * faces the standing kit; a crouching target or a held high guard opens the
 * crouching low kit, and the core normals stay in the draw inside their measured
 * bands. The seat walks into genuine reach on foot, gathers on foot toward an
 * airborne target's landing line (while still guarding a live strike cue), and
 * answers a repeated observed jump pattern inside its window with a granted
 * in-reach normal — earlier and more readily on Street, later on Warmup.
 *
 * Approach, projectile, transfer and landing specials share one pressure/reuse
 * budget (`specialUses` / `specialBudget` / `specialYield`) on top of their own
 * cooldowns, response windows and the Tumble/Headlong approach budget; once spent,
 * special corridors stop holding Bandit and ordinary foot approach and normals take
 * over. Belly Shove stays an immediate close-pressure space reset that pays its own
 * post-shove `shoveResponse` window, Tumble never bypasses `attackPause`, and every
 * post-special `*Response` window plants Bandit unguarded until it elapses.
 * Replayable per-seat memory (`Fight.bandit`) rides copies, saved moments and
 * live replays.
 */

export const BANDIT_ATTACKS = [
  'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress',
  'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep',
] as const;
export type BanditAttack = (typeof BANDIT_ATTACKS)[number];
export const BANDIT_STANDING_ATTACKS: readonly BanditAttack[] = ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress'];
export const BANDIT_CROUCH_ATTACKS: readonly BanditAttack[] = ['banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep'];
export const BANDIT_LOW_ATTACKS: readonly BanditAttack[] = ['banditLowShoe', 'banditLowSweep'];

export type BanditChoice = BanditAttack | 'banditBellyShove' | 'banditHeadlong' | 'banditGroundWave' | 'banditSkyBelly' | 'banditTumble' | 'banditFloorTile' | 'banditNineCan' | 'banditSideThrow';
/** Red '9' can (#1130) policy commitment band: real interruptible separation above Sky Belly's 410 max; overlaps the lower edge of Headlong's band, where observed player retreat still runs Headlong first. Too close prefers ordinary neutral tools. */
export const BANDIT_CAN_MIN_GAP = 420;
export const BANDIT_CAN_MAX_GAP = 470;
/** Offensive special kinds sharing the four-role (approach/projectile/transfer/landing) pressure budget (#1131). */
export const BANDIT_BUDGET_SPECIALS = [
  'banditHeadlong', 'banditGroundWave', 'banditFloorTile', 'banditTumble', 'banditSideThrow', 'banditSkyBelly',
] as const;
export type BanditBudgetSpecial = (typeof BANDIT_BUDGET_SPECIALS)[number];
const BUDGET_SPECIAL_SET: ReadonlySet<string> = new Set<string>(BANDIT_BUDGET_SPECIALS);
/** Foot gathering toward an airborne target stops inside the near straight's contact reach so a landing meets ready normals. */
const AIRBORNE_GATHER_GAP = 175;
/** Close grab and side throw (#1124) policy close band: starts only genuinely close to the target. */
export const BANDIT_THROW_MAX_GAP = 235;
/** Floor slab (#1129) policy long-range commitment band: disjoint above Ground Wave's 860 max so the two specials never loop on one hold. */
export const BANDIT_TILE_MIN_GAP = 880;
export const BANDIT_TILE_MAX_GAP = 1000;
/** Tumble (#1128) cast-start gap band where the shared roll curve crosses neutral space and its mid body hit meets a target. */
export const BANDIT_TUMBLE_MIN_GAP = 290;
export const BANDIT_TUMBLE_MAX_GAP = 460;
/** Own back-wall clearance within which swapping sides relieves Bandit's corner pressure. */
export const BANDIT_TUMBLE_WALL_PRESSURE_GAP = 260;
/** Sky Belly (#1127) policy mid-range band: disjoint from close Belly Shove (`<= 205`) and Ground Wave (`>= 430`). */
export const BANDIT_SKY_MIN_GAP = 255;
export const BANDIT_SKY_MAX_GAP = 410;
/** Ground Wave (#1126) policy mid/far standoff band: disjoint from close shove and headlong run bands. */
export const BANDIT_WAVE_MIN_GAP = 430;
export const BANDIT_WAVE_MAX_GAP = 860;
/** Running Headbutt (#1125) policy start-gap band: the calibrated run budget ends inside the forehead's connecting reach. */
export const BANDIT_HEADLONG_MIN_GAP = 454;
export const BANDIT_HEADLONG_MAX_GAP = 522;
/** Observed retreat credit decays at this rate once the player stops backing away without advancing. */
const HEADLONG_RETREAT_DECAY = 0.45;
/** Wall clearance left at the end of a committed run route for the policy to call it available. */
const HEADLONG_ROUTE_WALL_MARGIN = 10;
/** Belly Shove (#1123) is only selected inside this genuinely close gap band, never as a far approach. */
export const BANDIT_SHOVE_MAX_GAP = 205;
/** Close spacing in which a free, standing opponent builds the crowding read. */
const SHOVE_CROWD_GAP = 188;
/** Stepping out beyond this gap clears the crowding read. */
const SHOVE_CROWD_RESET_GAP = 225;
/** Close spacing in which repeated player light presses after an exchange are observed. */
const SHOVE_PRESS_OBSERVE_GAP = 215;
/** Seconds a close light-exchange window stays open after an observed light or straight contact. */
const SHOVE_EXCHANGE_WINDOW = 1.8;

export const BANDIT_POLICY_PATHS: readonly PolicyPath[] = [
  ['walk'], ['block'], ['crouch'],
  ['banditNearStraight'], ['banditFarStraight'], ['banditHeavyDrop'], ['banditShoeNudge'], ['banditShoePress'],
  ['crouch', 'banditLowStraight'], ['crouch', 'banditLowRising'], ['crouch', 'banditLowShoe'], ['crouch', 'banditLowSweep'],
  ['banditBellyShove'],
  ['banditHeadlong'],
  ['banditGroundWave'],
  ['banditSkyBelly'],
  ['banditTumble'],
  ['banditFloorTile'],
  ['banditNineCan'],
  ['banditSideThrow'],
];
export const BANDIT_POLICY_ABILITIES: readonly VoluntaryAbility[] = [...new Set(BANDIT_POLICY_PATHS.flat())];

/** Reach margin inside which a live or spent enemy action reads as a threat (the shared Worker/Officer margin). */
const THREAT_MARGIN = 60;
const DUCK_COUNTER_CUE = 0.4;
const DUCK_BLOCK_YIELD = 0.15;
/** Safety margin kept inside the catalog's measured contact reach, including each move's declared advance. */
export const BANDIT_CONTACT_SLACK = 12;

export interface BanditPacingProfile {
  /** Combat seconds of neutral wait after an ordinary finished action. */
  readonly neutralGap: number;
  /** Maximum accepted new offensive starts per pressure burst before the longer yield. */
  readonly burstMax: number;
  /** Combat seconds of the longer yield after a full burst or a repeatedly guarded route. */
  readonly burstYield: number;
  /** Consecutive blocked starts that charge the longer yield. */
  readonly guardYieldAfter: number;
  /** Combat seconds of the committed heavy's response window and reuse pause. */
  readonly heavyYield: number;
  /** Combat seconds of the low sweep's knockdown response window and reuse pause. */
  readonly sweepYield: number;
  /** Reuse pause after a Belly Shove resolves before the special can be offered again. */
  readonly shoveCooldown: number;
  /** Response window after a clean Belly Shove contact. */
  readonly shoveYield: number;
  /** Readable response window after a blocked Belly Shove (never below neutralGap). */
  readonly shoveBlockYield: number;
  /** Punishable response window after a whiffed Belly Shove (never below neutralGap). */
  readonly shoveWhiffYield: number;
  /** Observed close crowding seconds needed before Belly Shove is offered. */
  readonly shoveCrowdSeconds: number;
  /** Reuse pause after Running Headbutt resolves before the special can be offered again. */
  readonly headlongCooldown: number;
  /** Response window after a clean Running Headbutt contact. */
  readonly headlongYield: number;
  /** Readable response window after a blocked Running Headbutt (never below neutralGap). */
  readonly headlongBlockYield: number;
  /** Punishable response window after a whiffed or wall-stopped Running Headbutt. */
  readonly headlongWhiffYield: number;
  /** Observed seconds of player backing away required before Running Headbutt commits. */
  readonly headlongRetreatSeconds: number;
  /** Reuse pause after a Ground Wave resolves before the special can be offered again. */
  readonly waveCooldown: number;
  /** Response window after a clean Ground Wave contact. */
  readonly waveYield: number;
  /** Readable response window after a low-blocked Ground Wave (never below neutralGap). */
  readonly waveBlockYield: number;
  /** Response window after a missed, jumped-over or unemitted Ground Wave. */
  readonly waveWhiffYield: number;
  /** Observed seconds of sustained mid/far standoff required before Ground Wave is offered. */
  readonly waveStandoffSeconds: number;
  /** Seconds between sampled Ground Wave decision draws while the corridor is ready. */
  readonly waveThinkInterval: number;
  /** Probability of committing on one sampled Ground Wave decision draw. */
  readonly waveChance: number;
  /** Consecutive non-hit wave outcomes (blocked or missed) after which repeats stop. */
  readonly waveDefeatLimit: number;
  /** Reuse pause after Sky Belly resolves before the special can be offered again. */
  readonly skyCooldown: number;
  /** Response window after a clean Sky Belly contact. */
  readonly skyYield: number;
  /** Readable response window after a standing-blocked Sky Belly (never below neutralGap). */
  readonly skyBlockYield: number;
  /** Response window after a missed Sky Belly landing. */
  readonly skyWhiffYield: number;
  /** Observed seconds of visible mid-range neutral lull required before Sky Belly is offered. */
  readonly skyLullSeconds: number;
  /** Observed seconds of a stationary target pattern used by Street's Sky Belly read. */
  readonly skyStillSeconds: number;
  /** Seconds between sampled Sky Belly decision draws while the corridor is ready. */
  readonly skyThinkInterval: number;
  /** Probability of committing on one sampled Sky Belly decision draw. */
  readonly skyChance: number;
  /** Consecutive non-hit Sky Belly outcomes after which repeats stop. */
  readonly skyDefeatLimit: number;
  /** Reuse pause after Tumble resolves before Tumble can be offered again (#1128). */
  readonly tumbleCooldown: number;
  /** Response window after a clean Tumble contact. */
  readonly tumbleYield: number;
  /** Open planted response window after a blocked Tumble (never below neutralGap). */
  readonly tumbleBlockYield: number;
  /** Response window after a whiffed or interrupted Tumble. */
  readonly tumbleWhiffYield: number;
  /** Observed seconds of Tumble crossing spacing and position-swap value needed before a draw. */
  readonly tumbleValueSeconds: number;
  /** Seconds between sampled Tumble decision draws while the corridor is ready. */
  readonly tumbleThinkInterval: number;
  /** Probability of committing on one sampled Tumble decision draw. */
  readonly tumbleChance: number;
  /** Consecutive non-hit Tumble outcomes (blocked or missed) after which repeats stop. */
  readonly tumbleDefeatLimit: number;
  /** Shared Tumble / Running Headbutt repeat cooldown charged when either resolves. */
  readonly approachRepeatPause: number;
  /** Shared maximum Tumble / Running Headbutt starts per approach-pressure budget. */
  readonly approachBudget: number;
  /** Shared longer pause once the approach repeat-pressure budget is spent. */
  readonly approachYield: number;
  /** Reuse pause after Floor slab resolves before the special can be offered again (#1129). */
  readonly tileCooldown: number;
  /** Response window after a clean Floor slab contact. */
  readonly tileYield: number;
  /** Readable response window after a guarded Floor slab (never below neutralGap). */
  readonly tileBlockYield: number;
  /** Response window after a missed, outrun or unemitted Floor slab. */
  readonly tileWhiffYield: number;
  /** Observed seconds of genuine long-range separation required before Floor slab is offered. */
  readonly tileStandoffSeconds: number;
  /** Seconds between sampled Floor slab decision draws while the corridor is ready. */
  readonly tileThinkInterval: number;
  /** Probability of committing on one sampled Floor slab decision draw. */
  readonly tileChance: number;
  /** Consecutive non-hit Floor slab outcomes (blocked or missed) after which repeats stop. */
  readonly tileDefeatLimit: number;
  /** Reuse pause after Close grab and side throw resolves (#1124). */
  readonly throwCooldown: number;
  /** Response window after a clean side throw contact. */
  readonly throwYield: number;
  /** Readable response window after a guarded outcome (never below neutralGap). */
  readonly throwBlockYield: number;
  /** Response window after a missed or rejected side throw. */
  readonly throwWhiffYield: number;
  /** Observed close guard or pause seconds before a sampled grab draw. */
  readonly throwObserveSeconds: number;
  /** Seconds between sampled side-throw decision draws while the read is ready. */
  readonly throwThinkInterval: number;
  /** Probability of committing on one sampled side-throw decision draw. */
  readonly throwChance: number;
  /** Consecutive missed side-throw outcomes after which repeats stop. */
  readonly throwDefeatLimit: number;
  /** Response window after a completed Red '9' can sequence before Bandit acts again (#1130). */
  readonly canYield: number;
  /** Response window after an interrupted Red '9' can sequence (#1130). */
  readonly canInterruptYield: number;
  /** Observed seconds of genuine separation in the can band required before a draw is offered (#1130). */
  readonly canStandoffSeconds: number;
  /** Seconds between sampled Red '9' can decision draws while its corridor holds (#1130). */
  readonly canThinkInterval: number;
  /** Probability of committing on one sampled Red '9' can decision draw (#1130). */
  readonly canChance: number;
  /** Shared maximum starts across approach, projectile, transfer and landing specials before the shared special yield (#1131). */
  readonly specialBudget: number;
  /** Combat seconds of planted unguarded response once the shared four-role special budget is spent (#1131). */
  readonly specialYield: number;
  /** Observed jumps inside `jumpWindowSeconds` after which the landing draws an in-reach normal answer (#1131). */
  readonly jumpAnswerAfter: number;
  /** Combat seconds a repeat-jump observation window holds without another observed takeoff (#1131). */
  readonly jumpWindowSeconds: number;
}

const PACING: Readonly<Record<Difficulty, BanditPacingProfile>> = {
  warmup: {
    neutralGap: 0.5, burstMax: 2, burstYield: 0.8, guardYieldAfter: 2, heavyYield: 1.5, sweepYield: 2.6,
    shoveCooldown: 4.5, shoveYield: 0.9, shoveBlockYield: 1.1, shoveWhiffYield: 1.2, shoveCrowdSeconds: 0.85,
    headlongCooldown: 5.0, headlongYield: 0.95, headlongBlockYield: 1.2, headlongWhiffYield: 1.3, headlongRetreatSeconds: 0.34,
    waveCooldown: 5.5, waveYield: 0.95, waveBlockYield: 2.5, waveWhiffYield: 1.15, waveStandoffSeconds: 1.4, waveThinkInterval: 0.4, waveChance: 0.6, waveDefeatLimit: 2,
    skyCooldown: 7.0, skyYield: 1.0, skyBlockYield: 2.6, skyWhiffYield: 1.4, skyLullSeconds: 1.5, skyStillSeconds: 2.0, skyThinkInterval: 0.45, skyChance: 0.35, skyDefeatLimit: 2,
    tumbleCooldown: 4.8, tumbleYield: 1.0, tumbleBlockYield: 1.8, tumbleWhiffYield: 1.2, tumbleValueSeconds: 0.65, tumbleThinkInterval: 0.4, tumbleChance: 0.45, tumbleDefeatLimit: 2,
    approachRepeatPause: 3.4, approachBudget: 4, approachYield: 5.0,
    tileCooldown: 6.0, tileYield: 1.0, tileBlockYield: 2.9, tileWhiffYield: 1.3, tileStandoffSeconds: 1.4, tileThinkInterval: 0.4, tileChance: 0.45, tileDefeatLimit: 2,
    throwCooldown: 5.0, throwYield: 1.0, throwBlockYield: 2.4, throwWhiffYield: 1.35, throwObserveSeconds: 0.9, throwThinkInterval: 0.45, throwChance: 0.35, throwDefeatLimit: 2,
    canYield: 1.4, canInterruptYield: 2.0, canStandoffSeconds: 1.2, canThinkInterval: 0.5, canChance: 0.4,
    specialBudget: 2, specialYield: 2.6, jumpAnswerAfter: 4, jumpWindowSeconds: 2.4,
  },
  street: {
    neutralGap: 0.28, burstMax: 3, burstYield: 0.45, guardYieldAfter: 2, heavyYield: 1.0, sweepYield: 1.8,
    shoveCooldown: 2.4, shoveYield: 0.6, shoveBlockYield: 0.75, shoveWhiffYield: 0.85, shoveCrowdSeconds: 0.4,
    headlongCooldown: 2.8, headlongYield: 0.65, headlongBlockYield: 0.85, headlongWhiffYield: 0.95, headlongRetreatSeconds: 0.22,
    waveCooldown: 3.0, waveYield: 0.65, waveBlockYield: 2.05, waveWhiffYield: 0.85, waveStandoffSeconds: 0.8, waveThinkInterval: 0.25, waveChance: 0.85, waveDefeatLimit: 2,
    skyCooldown: 3.4, skyYield: 0.75, skyBlockYield: 2.05, skyWhiffYield: 1.05, skyLullSeconds: 0.85, skyStillSeconds: 0.4, skyThinkInterval: 0.25, skyChance: 0.85, skyDefeatLimit: 2,
    tumbleCooldown: 2.6, tumbleYield: 0.75, tumbleBlockYield: 1.3, tumbleWhiffYield: 0.9, tumbleValueSeconds: 0.35, tumbleThinkInterval: 0.25, tumbleChance: 0.85, tumbleDefeatLimit: 2,
    approachRepeatPause: 1.8, approachBudget: 4, approachYield: 2.8,
    tileCooldown: 3.2, tileYield: 0.75, tileBlockYield: 2.5, tileWhiffYield: 1.1, tileStandoffSeconds: 0.85, tileThinkInterval: 0.28, tileChance: 0.8, tileDefeatLimit: 2,
    throwCooldown: 2.8, throwYield: 0.75, throwBlockYield: 2.0, throwWhiffYield: 0.95, throwObserveSeconds: 0.4, throwThinkInterval: 0.25, throwChance: 0.8, throwDefeatLimit: 2,
    canYield: 0.85, canInterruptYield: 1.3, canStandoffSeconds: 0.6, canThinkInterval: 0.28, canChance: 0.85,
    specialBudget: 3, specialYield: 1.6, jumpAnswerAfter: 2, jumpWindowSeconds: 3.0,
  },
};

export function banditPacing(difficulty: Difficulty): BanditPacingProfile {
  return PACING[difficulty];
}

/** Genuine policy reach of one move: its measured catalog reach less the safety margin. */
export function banditReach(context: CombatContext, kind: BanditChoice): number {
  return context.moves[kind].range - BANDIT_CONTACT_SLACK;
}

export interface BanditReaches {
  readonly nearStraight: number;
  readonly farStraight: number;
  readonly heavyDrop: number;
  readonly shoeNudge: number;
  readonly shoePress: number;
  readonly lowStraight: number;
  readonly lowRising: number;
  readonly lowShoe: number;
  readonly lowSweep: number;
}

export function banditReaches(context: CombatContext): BanditReaches {
  return {
    nearStraight: banditReach(context, 'banditNearStraight'),
    farStraight: banditReach(context, 'banditFarStraight'),
    heavyDrop: banditReach(context, 'banditHeavyDrop'),
    shoeNudge: banditReach(context, 'banditShoeNudge'),
    shoePress: banditReach(context, 'banditShoePress'),
    lowStraight: banditReach(context, 'banditLowStraight'),
    lowRising: banditReach(context, 'banditLowRising'),
    lowShoe: banditReach(context, 'banditLowShoe'),
    lowSweep: banditReach(context, 'banditLowSweep'),
  };
}

interface Candidate {
  readonly kind: BanditAttack;
  readonly weight: number;
}

/** One deterministic mulberry32 step: the uint32 output and the next uint32 state. */
function nextRandom(state: number): { value: number; state: number } {
  let a = state | 0;
  a = a + 0x6D2B79F5 | 0;
  let t = Math.imul(a ^ a >>> 15, 1 | a);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return { value: (t ^ t >>> 14) >>> 0, state: a >>> 0 };
}

interface IncomingThreat { readonly level: 'high' | 'mid' | 'low' | 'overhead' }

/** A live incoming strike that can still connect on this seat and faces it. */
function incomingThreat(context: CombatContext, seat: Seat): IncomingThreat | null {
  const s = context.state, me = s[seatSlot[seat]], p = s[seatSlot[opponentSeat(seat)]], action = p.action;
  if (!action || me.hp <= 0 || p.hp <= 0) return null;
  if (RANGED_ATTACK_IDS.includes(action.kind)) return null;
  const move = context.moves[action.kind];
  if (action.time > move.windup + move.active + 1e-9) return null;
  if (action.connected && !move.strikes && action.kind !== 'spin') return null;
  if ((me.x - p.x) * p.facing <= 0) return null;
  if (Math.abs(p.x - me.x) > move.range + THREAT_MARGIN) return null;
  return { level: move.level };
}

function isHeavyCommitment(kind: BanditAttack | null): boolean {
  return kind === 'banditHeavyDrop' || kind === 'banditShoePress' || kind === 'banditLowRising';
}

export class BanditBrain implements CpuPolicy {
  private readonly context: CombatContext;
  readonly seat: Seat;
  constructor(context: CombatContext, seat: Seat) { this.context = context; this.seat = seat; }

  private get memory(): BanditPolicyMemory { return this.context.state.bandit[this.seat]; }

  private complete(kind: BanditChoice): boolean {
    return this.context.abilities.granted(this.context.state.match[this.seat]).includes(kind);
  }

  /** Whether the shared four-role special pressure budget still accepts a special start. */
  private specialBudgetOpen(): boolean {
    const memory = this.memory;
    return memory.specialResponse <= 0 && memory.specialUses < banditPacing(this.context.state.difficulty).specialBudget;
  }

  private plant(dt: number): void {
    this.context.fighter(seatSlot[this.seat]).motion.move(0, dt);
  }

  /** Enters the held crouch through the shared gate: one visible stance step before the crouching clip. */
  private enterCrouch(dt: number): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot];
    if (!this.context.abilities.request(s, this.seat, 'crouch', () => { me.crouch = true; })) return false;
    this.context.fighter(slot).motion.move(0, dt);
    return true;
  }

  private walk(dt: number, target: { x: number }, step: 'in' | 'out' = 'in'): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot];
    if (!this.context.abilities.declares(s.match[this.seat], 'walk')) return false;
    const direction = Math.sign(target.x - me.x) || me.facing;
    const speed = characterWalkSpeed(s.match[this.seat], this.context.fighters);
    if (!direction || !(speed > 0)) return false;
    return this.context.abilities.request(s, this.seat, 'walk', () => {
      this.context.fighter(slot).motion.move((step === 'out' ? -direction : direction) * speed, dt);
    });
  }

  /**
   * Raises the shared guard for a readable incoming strike: the standing guard
   * for every non-low level, the held crouching low guard for a low strike.
   */
  private guard(level: IncomingThreat['level']): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], abilities = this.context.abilities;
    if (level === 'low') {
      if (!abilities.allows(s, this.seat, 'block')) return false;
      if (!me.crouch) {
        if (!abilities.allows(s, this.seat, 'crouch')) return false;
        if (!abilities.request(s, this.seat, 'crouch', () => { me.crouch = true; })) return false;
      }
      return abilities.request(s, this.seat, 'block', () => { me.blocking = true; });
    }
    if (!abilities.allows(s, this.seat, 'block')) return false;
    return abilities.request(s, this.seat, 'block', () => { me.blocking = true; me.crouch = false; });
  }

  private readySoon(kind: BanditAttack, gap: number, reach: number): boolean {
    if (!this.complete(kind) || gap > reach) return false;
    if (isHeavyCommitment(kind) && this.memory.heavyPause > 0) return false;
    if (kind === 'banditLowSweep' && this.memory.sweepPause > 0) return false;
    return true;
  }

  private penalty(kind: BanditChoice): number {
    return kind === this.memory.lastKind ? 0.35 : 1;
  }

  private standingCandidates(gap: number): Candidate[] {
    const rt = seatRuntime(this.context.state, this.seat), reach = banditReaches(this.context);
    const out: Candidate[] = [];
    const light = lightKindOf(rt.lightHand, false, false, false, 'both') as BanditAttack;
    if (this.readySoon(light, gap, reach[light === 'banditNearStraight' ? 'nearStraight' : 'farStraight'])) {
      const base = light === 'banditNearStraight' ? 6 : 4;
      out.push({ kind: light, weight: base * this.penalty(light) });
    }
    if (this.readySoon('banditShoeNudge', gap, reach.shoeNudge)) {
      const base = 3.5 * (gap > reach.nearStraight ? 1.5 : 1);
      out.push({ kind: 'banditShoeNudge', weight: base * this.penalty('banditShoeNudge') });
    }
    if (this.readySoon('banditShoePress', gap, reach.shoePress)) {
      const base = 3 * (gap > reach.shoeNudge ? 1.5 : 1);
      out.push({ kind: 'banditShoePress', weight: base * this.penalty('banditShoePress') });
    }
    if (this.readySoon('banditHeavyDrop', gap, reach.heavyDrop)) {
      const base = 2.5 * (gap > reach.shoePress ? 2 : 1);
      out.push({ kind: 'banditHeavyDrop', weight: base * this.penalty('banditHeavyDrop') });
    }
    return out;
  }

  private crouchingCandidates(gap: number, highGuard: boolean): Candidate[] {
    const reach = banditReaches(this.context);
    const all: Candidate[] = [];
    const push = (kind: BanditAttack, limit: number, base: number): void => {
      if (this.readySoon(kind, gap, limit)) all.push({ kind, weight: base * this.penalty(kind) });
    };
    push('banditLowRising', reach.lowRising, 3 * (gap <= 170 ? 1.5 : 1));
    push('banditLowShoe', reach.lowShoe, 4 * (gap > 170 ? 1.5 : 1));
    push('banditLowSweep', reach.lowSweep, 2.5 * (gap > reach.lowShoe ? 2 : 1));
    push('banditLowStraight', reach.lowStraight, 5 * (gap > reach.lowSweep ? 2 : 1));
    if (!highGuard) return all;
    const low = all.filter(candidate => this.context.moves[candidate.kind].level === 'low');
    if (low.length) return low;
    // A held high guard owns the low-level mixup: when the low moves are not
    // granted at all the crouching mid kit stays the fallback; when they are
    // granted but merely out of reach or spent the policy closes in or waits.
    const grantedLow = BANDIT_LOW_ATTACKS.some(kind => this.complete(kind));
    return grantedLow ? [] : all;
  }

  private select(candidates: readonly Candidate[]): BanditAttack {
    const memory = this.memory;
    const total = candidates.reduce((sum, candidate) => sum + candidate.weight, 0);
    const { value, state } = nextRandom(memory.rngState);
    memory.rngState = state;
    if (!(total > 0)) return candidates[0]!.kind;
    let threshold = (value / 0x100000000) * total;
    for (const candidate of candidates) {
      threshold -= candidate.weight;
      if (threshold < 0) return candidate.kind;
    }
    return candidates[candidates.length - 1]!.kind;
  }

  /** Starts one chosen move through the shared gate and records its execution. */
  private start(kind: BanditChoice): boolean {
    if (!requestMelee(this.context, this.seat, kind)) return false;
    const action = this.context.state[seatSlot[this.seat]].action, memory = this.memory;
    memory.lastKind = kind;
    memory.lastResult = null;
    memory.liveExec = action?.exec ?? 0;
    memory.burstUsed += 1;
    if (BUDGET_SPECIAL_SET.has(kind)) memory.specialUses = Math.min(64, memory.specialUses + 1);
    if (kind === 'banditBellyShove') {
      memory.crowdTime = 0;
      memory.lightPresses = 0;
    }
    if (kind === 'banditHeadlong') memory.retreatTime = 0;
    if (kind === 'banditTumble') { memory.tumbleValue = 0; memory.tumbleThink = banditPacing(this.context.state.difficulty).tumbleThinkInterval; memory.crowdTime = 0; memory.lightPresses = 0; }
    if (kind === 'banditTumble' || kind === 'banditHeadlong') memory.approachUses = Math.min(64, memory.approachUses + 1);
    if (kind === 'banditGroundWave') { memory.waveStandoff = 0; memory.waveThink = banditPacing(this.context.state.difficulty).waveThinkInterval; }
    if (kind === 'banditSkyBelly') { memory.skyLull = 0; memory.skyStill = 0; memory.skyThink = banditPacing(this.context.state.difficulty).skyThinkInterval; memory.crowdTime = 0; memory.lightPresses = 0; }
    if (kind === 'banditFloorTile') { memory.tileStandoff = 0; memory.tileThink = banditPacing(this.context.state.difficulty).tileThinkInterval; memory.crowdTime = 0; memory.lightPresses = 0; }
    if (kind === 'banditSideThrow') { memory.throwRead = 0; memory.throwThink = banditPacing(this.context.state.difficulty).throwThinkInterval; memory.crowdTime = 0; memory.lightPresses = 0; }
    if (kind === 'banditNineCan') { memory.canStandoff = 0; memory.canThink = banditPacing(this.context.state.difficulty).canThinkInterval; memory.crowdTime = 0; memory.lightPresses = 0; }
    return true;
  }

  private targetAdvancing(): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    return p.walk !== null && Math.abs(p.velocity) > 1 && Math.sign(p.velocity) === Math.sign(me.x - p.x);
  }

  /** Observed voluntary ground retreat: free un-stunned player genuinely walking away from Bandit. */
  private targetRetreating(): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    return p.walk !== null && p.y === 0 && !p.action && p.stun <= 0 && !p.reaction && Math.abs(p.velocity) > 20
      && Math.sign(p.velocity) === Math.sign(p.x - me.x);
  }

  /**
   * Updates the observed close-pressure reads that gate Belly Shove (#1123):
   * close crowding and advance on the fight clock, cleared by stepping out or a
   * facing change behind Bandit, and repeated enemy light starts after an open
   * light exchange. Purely deterministic state and timers; saved moments and
   * replays carry every field through the per-seat policy memory.
   */
  private observePressure(dt: number): void {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    const memory = this.memory;
    memory.shovePause = Math.max(0, memory.shovePause - dt);
    memory.shoveResponse = Math.max(0, memory.shoveResponse - dt);
    memory.lightExchange = Math.max(0, memory.lightExchange - dt);
    memory.headlongPause = Math.max(0, memory.headlongPause - dt);
    memory.headlongResponse = Math.max(0, memory.headlongResponse - dt);
    memory.wavePause = Math.max(0, memory.wavePause - dt);
    memory.waveResponse = Math.max(0, memory.waveResponse - dt);
    memory.waveThink = Math.max(0, memory.waveThink - dt);
    memory.skyPause = Math.max(0, memory.skyPause - dt);
    memory.skyResponse = Math.max(0, memory.skyResponse - dt);
    memory.skyThink = Math.max(0, memory.skyThink - dt);
    memory.tumblePause = Math.max(0, memory.tumblePause - dt);
    memory.tumbleResponse = Math.max(0, memory.tumbleResponse - dt);
    memory.tumbleThink = Math.max(0, memory.tumbleThink - dt);
    memory.approachPause = Math.max(0, memory.approachPause - dt);
    memory.tilePause = Math.max(0, memory.tilePause - dt);
    memory.tileResponse = Math.max(0, memory.tileResponse - dt);
    memory.tileThink = Math.max(0, memory.tileThink - dt);
    memory.throwPause = Math.max(0, memory.throwPause - dt);
    memory.throwResponse = Math.max(0, memory.throwResponse - dt);
    memory.throwThink = Math.max(0, memory.throwThink - dt);
    if (p.action || p.blocking) memory.throwSeenAction = true;
    memory.canThink = Math.max(0, memory.canThink - dt);
    memory.canResponse = Math.max(0, memory.canResponse - dt);
    const hadSpecialResponse = memory.specialResponse > 0;
    memory.specialResponse = Math.max(0, memory.specialResponse - dt);
    if (hadSpecialResponse && memory.specialResponse === 0) memory.specialUses = 0;
    const targetAirborne = p.y > 0;
    if (targetAirborne && !memory.jumpAirborne && p.hp > 0) {
      memory.jumpReads = Math.min(64, memory.jumpReads + 1);
      memory.jumpWindow = banditPacing(s.difficulty).jumpWindowSeconds;
    }
    memory.jumpAirborne = targetAirborne;
    const hadJumpWindow = memory.jumpWindow > 0;
    memory.jumpWindow = Math.max(0, memory.jumpWindow - dt);
    if (hadJumpWindow && memory.jumpWindow === 0) memory.jumpReads = 0;
    if (memory.lightExchange <= 0) memory.lightPresses = 0;
    const gap = Math.abs(p.x - me.x), inFront = (p.x - me.x) * me.facing >= 0;
    if (this.targetRetreating() && inFront && gap >= 240 && gap <= BANDIT_HEADLONG_MAX_GAP + 75) {
      memory.retreatTime = Math.min(2.5, memory.retreatTime + dt);
    } else if (this.targetAdvancing() || !inFront || gap < 230) {
      memory.retreatTime = 0;
    } else {
      memory.retreatTime = Math.max(0, memory.retreatTime - dt * HEADLONG_RETREAT_DECAY);
    }
    const standoffFree = p.hp > 0 && p.y === 0 && p.stun <= 0 && !p.reaction;
    if (inFront && standoffFree && gap >= BANDIT_WAVE_MIN_GAP - 20 && gap <= BANDIT_WAVE_MAX_GAP) {
      memory.waveStandoff = Math.min(10, memory.waveStandoff + dt);
    } else if (!inFront || gap < 320 || p.y > 0) {
      memory.waveStandoff = 0;
    } else {
      memory.waveStandoff = Math.max(0, memory.waveStandoff - dt);
    }
    // Visible neutral lull (#1127): both fighters stand free and planted in the mid band without attacking.
    const mePlantedNeutral = !me.action && me.stun <= 0 && !me.reaction && me.y === 0 && !me.blocking && !me.crouch;
    const targetLullNeutral = p.hp > 0 && p.y === 0 && !p.action && p.stun <= 0 && !p.reaction && Math.abs(p.velocity) <= 20;
    if (mePlantedNeutral && targetLullNeutral && inFront && gap >= BANDIT_SKY_MIN_GAP - 25 && gap <= BANDIT_SKY_MAX_GAP + 25) {
      memory.skyLull = Math.min(10, memory.skyLull + dt);
      memory.skyStill = Math.abs(p.velocity) <= 20 ? Math.min(10, memory.skyStill + dt) : 0;
    } else {
      memory.skyLull = 0;
      memory.skyStill = 0;
    }
    // Tumble (#1128) observed position-swap value and crossing spacing: a grounded free target in the
    // roll's crossing band in front of Bandit where completing the swap leaves Bandit a better back-wall
    // position. Never ripens on an observed player retreat (Running Headbutt's read stays distinct);
    // holds briefly while spacing holds, decays on live strikes and resets when corridor breaks.
    const targetStrikeLive = !!(p.action && p.action.time <= this.context.moves[p.action.kind].windup + this.context.moves[p.action.kind].active + 1e-9);
    const targetFreeForRoll = p.hp > 0 && p.y === 0 && !p.reaction && p.invulnerable <= 0;
    const meFreeForTumbleRead = !me.action && me.stun <= 0 && !me.reaction && me.y === 0 && !me.blocking;
    const readSignal = this.tumbleSwapValueNow(gap);
    if (!this.tumbleCorridor(gap) || !targetFreeForRoll || p.reaction === 'getup') {
      memory.tumbleValue = 0;
    } else if (targetStrikeLive || !meFreeForTumbleRead) {
      memory.tumbleValue = Math.max(0, memory.tumbleValue - dt * 2);
    } else if (readSignal) {
      memory.tumbleValue = Math.min(10, memory.tumbleValue + dt);
    }
    // Floor slab (#1129) genuine long-range separation read: a grounded free target in front inside the
    // long band where the slab arc still arrives airborne. Breaks when the player closes into the wave band
    // or jumps; otherwise ripens to a bounded cap so commitment is paced, never instant on entering range.
    const meSettledForSlab = Math.abs(me.velocity) <= 20 && !me.action;
    if (inFront && standoffFree && meSettledForSlab && this.tileCorridor(gap)) {
      memory.tileStandoff = Math.min(10, memory.tileStandoff + dt);
    } else if (!inFront || gap < BANDIT_TILE_MIN_GAP || p.y > 0) {
      memory.tileStandoff = 0;
    } else {
      memory.tileStandoff = Math.max(0, memory.tileStandoff - dt);
    }
    // Close grab and side throw (#1124): read observed close guard or a pause after
    // an observed action; the close band is disjoint from every ranged special.
    const targetCatchable = p.hp > 0 && p.y === 0 && p.stun <= 0 && !p.reaction && p.invulnerable <= 0;
    const targetGuarding = p.hp > 0 && p.y === 0 && (p.blocking || p.reaction === 'guard');
    const meFreeForThrowRead = !me.action && me.stun <= 0 && !me.reaction && me.y === 0 && !me.blocking;
    const throwBand = inFront && gap <= BANDIT_THROW_MAX_GAP;
    const observedGuard = throwBand && targetGuarding && !p.action;
    const observedPause = throwBand && targetCatchable && !p.action && Math.abs(p.velocity) <= 20 && meFreeForThrowRead && memory.throwSeenAction;
    if (observedGuard || observedPause) {
      memory.throwRead = Math.min(10, memory.throwRead + dt);
    } else if (!throwBand || p.y > 0 || p.hp <= 0) {
      memory.throwRead = 0;
    } else {
      memory.throwRead = Math.max(0, memory.throwRead - dt * 1.5);
    }
    // Red '9' can (#1130) observed separation read: ripens only while Bandit is genuinely below the
    // HP share, still owns an unspent round charge, stands settled on his feet and the target is in
    // front inside the interruptible band. Resets on HP at/above threshold, spent charge or lost bearing.
    const canHpWindow = me.hp > 0 && me.hp < me.maxHp * combatData.banditNineCan.cpuHpShare;
    const meSettledForCan = !me.action && me.stun <= 0 && !me.reaction && me.y === 0 && Math.abs(me.velocity) <= 20 && !me.blocking;
    if (canHpWindow && s.banditNineCan.seats[seatSlot[this.seat]].charge > 0 && inFront && meSettledForCan && this.canCorridor(gap)) {
      memory.canStandoff = Math.min(10, memory.canStandoff + dt);
    } else if (!canHpWindow || s.banditNineCan.seats[seatSlot[this.seat]].charge <= 0 || !inFront || !this.canCorridor(gap)) {
      memory.canStandoff = 0;
    } else {
      memory.canStandoff = Math.max(0, memory.canStandoff - dt);
    }
    const freeStanding = p.hp > 0 && p.y === 0 && p.stun <= 0 && !p.reaction && !p.blocking;
    if (inFront && gap <= SHOVE_CROWD_GAP && memory.skyResponse <= 0 && (this.targetAdvancing() || (freeStanding && gap <= 168))) {
      memory.crowdTime = Math.min(5, memory.crowdTime + dt);
    } else if (gap > SHOVE_CROWD_RESET_GAP || !inFront) memory.crowdTime = 0;
    else memory.crowdTime = Math.max(0, memory.crowdTime - dt);
    if (p.action && p.y === 0 && lightHandOf(p.action.kind) !== null) {
      const exec = p.action.exec ?? 0;
      if (exec > 0 && exec !== memory.lastLightExec) {
        memory.lastLightExec = exec;
        const afterExchange = memory.lightExchange > 0;
        memory.lightExchange = SHOVE_EXCHANGE_WINDOW;
        if (afterExchange && gap <= SHOVE_PRESS_OBSERVE_GAP) memory.lightPresses = Math.min(8, memory.lightPresses + 1);
        else if (!afterExchange) memory.lightPresses = 0;
      }
    }
  }

  /** Whether the close space-reset special may be claimed on observed crowding or post-exchange light pressure. */
  private shoveReady(gap: number): boolean {
    const s = this.context.state, memory = this.memory, pacing = banditPacing(s.difficulty);
    if (!this.complete('banditBellyShove') || memory.shovePause > 0 || memory.shoveResponse > 0) return false;
    const maxGap = Math.min(BANDIT_SHOVE_MAX_GAP, banditReach(this.context, 'banditBellyShove'));
    if (gap > maxGap) return false;
    const warmup = s.difficulty === 'warmup';
    const pressed = memory.lightPresses >= (warmup ? 2 : 1);
    const crowded = memory.crowdTime >= pacing.shoveCrowdSeconds;
    return pressed || crowded;
  }

  /** Whether the bounded run plus its forehead attack zone fit inside the arena from this spot. */
  private headlongRouteFits(me: Fighter): boolean {
    const slide = this.context.moves.banditHeadlong.slide;
    if (!slide) return false;
    const endX = me.x + me.facing * slide.distance;
    return endX >= combatData.arena.minX + HEADLONG_ROUTE_WALL_MARGIN && endX <= combatData.arena.maxX - HEADLONG_ROUTE_WALL_MARGIN;
  }

  /** Whether Running Headbutt may be claimed on an observed retreat and a neutral distance that fits run plus attack zone. */
  private headlongReady(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], memory = this.memory, pacing = banditPacing(s.difficulty);
    if (!this.specialBudgetOpen() || !this.complete('banditHeadlong') || memory.headlongPause > 0 || memory.headlongResponse > 0) return false;
    if (memory.approachPause > 0 || memory.approachUses >= pacing.approachBudget) return false;
    if (gap < BANDIT_HEADLONG_MIN_GAP || gap > BANDIT_HEADLONG_MAX_GAP || !this.headlongRouteFits(me)) return false;
    return memory.retreatTime >= pacing.headlongRetreatSeconds;
  }

  /** Whether the seat holds mid/far standoff spacing to read a Ground Wave window (no active cooldown or live wave). */
  private waveStandoffHold(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]], memory = this.memory, pacing = banditPacing(s.difficulty);
    if (!this.specialBudgetOpen() || !this.complete('banditGroundWave') || meleeRoute('banditGroundWave')?.stance !== 'standing') return false;
    if (this.targetRetreating() && gap <= BANDIT_HEADLONG_MAX_GAP + 75) return false;
    if (memory.wavePause > 0 || memory.waveResponse > 0 || memory.waveDefeats >= pacing.waveDefeatLimit) return false;
    if (gap < BANDIT_WAVE_MIN_GAP || gap > BANDIT_WAVE_MAX_GAP) return false;
    if ((p.x - me.x) * me.facing <= 0) return false;
    if (p.blocking && p.crouch) return false;
    if (!(p.hp > 0 && p.y === 0)) return false;
    return !s.banditWave.active.some(wave => wave.owner === seatSlot[this.seat] && !wave.resolved);
  }

  /** A repeat kicker can close distance while the slam locks Bandit in place. */
  private waveRetreat(gap: number): number {
    const s = this.context.state, read = s.tactics[this.seat];
    if (s.difficulty !== 'street' || read.streak < 2 || s.time >= read.expires
      || (read.family !== 'rearKick' && read.family !== 'leadKick')) return 0;
    const advance = characterWalkSpeed(s.match[opponentSeat(this.seat)], this.context.fighters) * combatData.projectile.banditWave.release;
    return Math.max(0, this.context.moves[read.family].range + THREAT_MARGIN + advance - gap);
  }

  /** Whether Ground Wave may be claimed after a sustained mid/far standoff into a lane the wave can reach. */
  private waveReady(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]], memory = this.memory, pacing = banditPacing(s.difficulty);
    if (!this.specialBudgetOpen() || !this.complete('banditGroundWave') || meleeRoute('banditGroundWave')?.stance !== 'standing') return false;
    if (memory.wavePause > 0 || memory.waveResponse > 0 || memory.attackPause > 0 || memory.waveThink > 0) return false;
    if (memory.waveDefeats >= pacing.waveDefeatLimit) return false;
    if (gap < BANDIT_WAVE_MIN_GAP || gap > BANDIT_WAVE_MAX_GAP) return false;
    if ((p.x - me.x) * me.facing <= 0) return false;
    if (memory.waveStandoff < pacing.waveStandoffSeconds) return false;
    // Where the wave can actually arrive and touch a grounded target along the committed heading.
    const tuning = combatData.projectile.banditWave;
    const targetFromOrigin = (p.x - me.x) * me.facing - tuning.launchAhead;
    if (targetFromOrigin <= 0 || targetFromOrigin - tuning.hitFar > tuning.range) return false;
    if (!(p.hp > 0 && p.y === 0 && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0)) return false;
    if (p.blocking && p.crouch) return false; // holding low guard defeats the wave
    if (s.banditWave.active.some(wave => wave.owner === seatSlot[this.seat] && !wave.resolved)) return false;
    return true;
  }

  /** Whether Bandit holds mid-range spacing while a visible neutral lull ripens (or a draw is due), instead of marching into close range first. */
  private skyLullHold(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]], memory = this.memory, pacing = banditPacing(s.difficulty);
    if (!this.specialBudgetOpen() || !this.complete('banditSkyBelly') || me.y > 0 || me.stun > 0 || me.reaction) return false;
    if (memory.skyPause > 0 || memory.skyResponse > 0 || memory.attackPause > 0) return false;
    if (memory.skyDefeats >= pacing.skyDefeatLimit || memory.skyLull <= 0) return false;
    if (gap < BANDIT_SKY_MIN_GAP || gap > BANDIT_SKY_MAX_GAP || (p.x - me.x) * me.facing <= 0) return false;
    if (!(p.hp > 0 && p.y === 0 && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0)) return false;
    if (p.action && p.action.time <= this.context.moves[p.action.kind].windup + this.context.moves[p.action.kind].active + 1e-9) return false;
    return true;
  }

  /** Whether Sky Belly may be claimed on an observed mid-range lull with shared exit/landing gates and reuse budget. */
  private skyReady(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]], memory = this.memory, pacing = banditPacing(s.difficulty);
    if (!this.specialBudgetOpen() || !this.complete('banditSkyBelly') || meleeRoute('banditSkyBelly')?.stance !== 'standing') return false;
    if (memory.skyPause > 0 || memory.skyResponse > 0 || memory.skyThink > 0 || memory.attackPause > 0) return false;
    if (memory.skyDefeats >= pacing.skyDefeatLimit) return false;
    if (gap < BANDIT_SKY_MIN_GAP || gap > BANDIT_SKY_MAX_GAP || (p.x - me.x) * me.facing <= 0) return false;
    const lullMet = s.difficulty === 'street'
      ? (memory.skyLull >= pacing.skyLullSeconds || memory.skyStill >= pacing.skyStillSeconds)
      : memory.skyLull >= pacing.skyLullSeconds;
    if (!lullMet) return false;
    // Shared landing condition: a grounded, unprotected target in front whose legal landing spot sits inside the walls.
    if (!(p.hp > 0 && p.y === 0 && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0)) return false;
    const landingX = legalSkyLandingX(p.x);
    if (landingX < combatData.arena.minX || landingX > combatData.arena.maxX) return false;
    return this.context.abilities.allows(s, this.seat, 'banditSkyBelly');
  }

  private tumbleCorridor(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    if (gap < BANDIT_TUMBLE_MIN_GAP || gap > BANDIT_TUMBLE_MAX_GAP || (p.x - me.x) * me.facing <= 0) return false;
    return tumbleCastSwapSlots(me.x, p.x, me.facing) !== null;
  }

  /** Whether observed positions right now give position-swap value and are not an observed player retreat. */
  private tumbleSwapValueNow(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    if (!this.tumbleCorridor(gap) || this.targetRetreating()) return false;
    return tumbleCastSwapHasValue(me.x, p.x, me.facing);
  }

  /** Whether Tumble holds mid-range spacing while its observed swap-value read ripens or awaits its next draw. */
  private tumbleHold(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]], memory = this.memory, pacing = banditPacing(s.difficulty);
    if (!this.specialBudgetOpen() || !this.complete('banditTumble') || meleeRoute('banditTumble')?.stance !== 'standing') return false;
    if (me.y > 0 || me.stun > 0 || me.reaction) return false;
    if (memory.tumblePause > 0 || memory.tumbleResponse > 0 || memory.approachPause > 0) return false;
    if (memory.tumbleDefeats >= pacing.tumbleDefeatLimit || memory.tumbleValue <= 0) return false;
    if (!this.tumbleSwapValueNow(gap)) return false;
    if (!(p.hp > 0 && p.y === 0 && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0)) return false;
    if (p.action && p.action.time <= this.context.moves[p.action.kind].windup + this.context.moves[p.action.kind].active + 1e-9) return false;
    return true;
  }

  /** Whether Tumble may be claimed on observed crossing spacing with shared gates and the shared approach budget. */
  private tumbleReady(gap: number): boolean {
    const s = this.context.state, memory = this.memory, pacing = banditPacing(s.difficulty);
    if (!this.specialBudgetOpen() || memory.attackPause > 0 || !this.complete('banditTumble') || meleeRoute('banditTumble')?.stance !== 'standing') return false;
    if (memory.tumblePause > 0 || memory.tumbleResponse > 0 || memory.tumbleThink > 0 || memory.attackPause > 0) return false;
    if (memory.approachPause > 0 || memory.approachUses >= pacing.approachBudget) return false;
    if (memory.tumbleDefeats >= pacing.tumbleDefeatLimit) return false;
    if (memory.tumbleValue < pacing.tumbleValueSeconds) return false;
    if (!this.tumbleHold(gap)) return false;
    return this.context.abilities.allows(s, this.seat, 'banditTumble');
  }

  /** Whether the long-range Floor slab corridor physically holds from these positions (no timers or grant check). */
  private tileCorridor(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    if (gap < BANDIT_TILE_MIN_GAP || gap > BANDIT_TILE_MAX_GAP || (p.x - me.x) * me.facing <= 0) return false;
    // Slab leading edge must still be above the floor when it reaches the target's near body line.
    const tuning = combatData.projectile.banditTile;
    const distanceFromSpawn = Math.max(0, gap - 128 - tuning.launchAhead);
    const tArrive = distanceFromSpawn / tuning.forwardSpeed;
    const bottomAtArrive = tuning.launchHeight - tuning.halfHeight + tuning.upSpeed * tArrive - 0.5 * tuning.gravity * tArrive * tArrive;
    return bottomAtArrive > 0 && !(tuning.ttl <= tArrive);
  }

  /** Whether Floor slab holds long-range spacing while its separation read ripens or awaits the next draw. */
  private tileHold(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]], memory = this.memory, pacing = banditPacing(s.difficulty);
    if (!this.specialBudgetOpen() || !this.complete('banditFloorTile') || meleeRoute('banditFloorTile')?.stance !== 'standing') return false;
    if (me.y > 0 || me.stun > 0 || me.reaction) return false;
    if (memory.tilePause > 0 || memory.tileResponse > 0 || memory.tileDefeats >= pacing.tileDefeatLimit) return false;
    if (!this.tileCorridor(gap)) return false;
    if (!(p.hp > 0 && p.y === 0 && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0) || seatRuntime(s, opponentSeat(this.seat)).getup.state) return false;
    return !s.banditTile.active.some(tile => tile.owner === seatSlot[this.seat] && !tile.resolved);
  }

  /** Whether Floor slab may be claimed on observed long-range separation through shared gates and sampled draws. */
  private tileReady(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], memory = this.memory, pacing = banditPacing(s.difficulty);
    if (!this.tileHold(gap) || Math.abs(me.velocity) > 20 || memory.attackPause > 0 || memory.tileThink > 0) return false;
    if (memory.tileStandoff < pacing.tileStandoffSeconds) return false;
    return this.context.abilities.allows(s, this.seat, 'banditFloorTile');
  }

  /** Whether Close grab and side throw may be claimed after an observed close guard or pause at genuine reach. */
  private throwReady(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]], memory = this.memory, pacing = banditPacing(s.difficulty);
    if (!this.specialBudgetOpen() || !this.complete('banditSideThrow') || meleeRoute('banditSideThrow')?.stance !== 'standing') return false;
    if (memory.throwPause > 0 || memory.throwResponse > 0 || memory.throwThink > 0 || memory.attackPause > 0) return false;
    if (memory.throwDefeats >= pacing.throwDefeatLimit) return false;
    if (gap > Math.min(BANDIT_THROW_MAX_GAP, banditReach(this.context, 'banditSideThrow')) || (p.x - me.x) * me.facing <= 0) return false;
    if (!(p.hp > 0 && p.y === 0 && p.stun <= 0 && !p.reaction && p.invulnerable <= 0)) return false;
    if (memory.throwRead < pacing.throwObserveSeconds) return false;
    return this.context.abilities.allows(s, this.seat, 'banditSideThrow');
  }

  /** Whether the interruptible Red '9' can separation band holds in front of Bandit (pure geometry, no timers or gates). */
  private canCorridor(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    return gap >= BANDIT_CAN_MIN_GAP && gap <= BANDIT_CAN_MAX_GAP && (p.x - me.x) * me.facing > 0;
  }

  /** Whether Red '9' can holds its spacing band while its separation read ripens or awaits the next draw. */
  private canHold(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]], memory = this.memory;
    if (!this.complete('banditNineCan') || meleeRoute('banditNineCan')?.stance !== 'standing') return false;
    if (me.y !== 0 || me.stun > 0 || me.reaction || me.blocking) return false;
    if (!(me.hp > 0 && me.hp < me.maxHp * combatData.banditNineCan.cpuHpShare) || p.hp <= 0 || s.ending) return false;
    if (s.banditNineCan.seats[seatSlot[this.seat]].charge <= 0 || memory.canResponse > 0) return false;
    return this.canCorridor(gap);
  }

  /** Whether Red '9' can may be claimed on observed separation through shared gates and sampled draws. */
  private canReady(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], memory = this.memory, pacing = banditPacing(s.difficulty);
    if (!this.canHold(gap) || Math.abs(me.velocity) > 20 || memory.attackPause > 0 || memory.canThink > 0) return false;
    if (memory.canStandoff < pacing.canStandoffSeconds) return false;
    return this.context.abilities.allows(s, this.seat, 'banditNineCan');
  }

  /** Reads the live execution's contact and charges the response window and reuse pauses when it ends. */
  private observeAction(): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], memory = this.memory, action = me.action;
    if (memory.liveExec === 0) return false;
    if (memory.lastKind === 'banditNineCan') {
      // Red '9' can owns no strike result: read completion heal vs interruption from the per-seat can ledger.
      const seatState = s.banditNineCan.seats[seatSlot[this.seat]];
      if (action && action.exec === memory.liveExec && action.kind === 'banditNineCan') return false;
      const pacing = banditPacing(s.difficulty), healed = seatState.healedExec === memory.liveExec;
      memory.canResponse = Math.max(memory.canResponse, healed ? pacing.canYield : pacing.canInterruptYield, pacing.neutralGap);
      memory.attackPause = Math.max(memory.attackPause, memory.canResponse);
      memory.burstUsed = 0;
      memory.canStandoff = 0;
      memory.canThink = pacing.canThinkInterval;
      memory.liveExec = 0;
      memory.lastResult = null;
      return true;
    }
    if (memory.lastKind === 'banditFloorTile') {
      // Floor slab outcome drives the post-slab response window and reuse cooldown: read the live slab
      // record directly (also after the cast clip ends) before its chips fade. Only a clean hit resets defeats.
      const tile = s.banditTile.active.find(item => item.owner === seatSlot[this.seat] && item.exec === memory.liveExec);
      if (tile && !tile.resolved) return false;
      if (!tile && action && action.exec === memory.liveExec && action.kind === 'banditFloorTile') return false;
      const pacing = banditPacing(s.difficulty);
      const tileOutcome = tile ? (tile.outcome === 'block' ? 'block' : tile.outcome === 'hit' ? 'hit' : 'whiff') : 'whiff';
      const yieldWindow = tileOutcome === 'block' ? pacing.tileBlockYield : tileOutcome === 'whiff' ? pacing.tileWhiffYield : pacing.tileYield;
      memory.tilePause = Math.max(memory.tilePause, pacing.tileCooldown);
      memory.tileResponse = Math.max(memory.tileResponse, yieldWindow, pacing.neutralGap);
      memory.attackPause = Math.max(memory.attackPause, memory.tileResponse);
      memory.burstUsed = 0;
      memory.tileStandoff = 0;
      memory.tileThink = pacing.tileThinkInterval;
      memory.tileDefeats = tileOutcome === 'hit' ? 0 : Math.min(64, memory.tileDefeats + 1);
      if (memory.specialUses >= pacing.specialBudget) memory.specialResponse = Math.max(memory.specialResponse, pacing.specialYield);
      memory.liveExec = 0;
      memory.lastResult = tileOutcome;
      return true;
    }
    if (memory.lastKind === 'banditGroundWave') {
      // The wave's own outcome drives the post-wave response window and reuse cooldown: read the
      // live wave record directly (also while the cast clip is still on screen) before its fade.
      const wave = s.banditWave.active.find(item => item.owner === seatSlot[this.seat] && item.exec === memory.liveExec);
      if (wave && !wave.resolved) return false;
      if (!wave && action && action.exec === memory.liveExec) return false;
      const pacing = banditPacing(s.difficulty);
      const waveOutcome = wave ? (wave.outcome === 'block' ? 'block' : wave.outcome === 'hit' ? 'hit' : 'whiff') : 'whiff';
      const yieldWindow = waveOutcome === 'block' ? pacing.waveBlockYield : waveOutcome === 'whiff' ? pacing.waveWhiffYield : pacing.waveYield;
      memory.wavePause = Math.max(memory.wavePause, pacing.waveCooldown);
      memory.waveResponse = Math.max(memory.waveResponse, yieldWindow, pacing.neutralGap);
      memory.attackPause = Math.max(memory.attackPause, memory.waveResponse);
      memory.burstUsed = 0;
      memory.waveStandoff = 0;
      memory.waveThink = pacing.waveThinkInterval;
      memory.waveDefeats = waveOutcome === 'hit' ? 0 : Math.min(64, memory.waveDefeats + 1);
      if (memory.specialUses >= pacing.specialBudget) memory.specialResponse = Math.max(memory.specialResponse, pacing.specialYield);
      memory.liveExec = 0;
      memory.lastResult = waveOutcome;
      return true;
    }
    if (action && action.exec === memory.liveExec) {
      if (action.result === 'hit' || action.result === 'block') memory.lastResult = action.result;
      return false;
    }
    const pacing = banditPacing(s.difficulty), kind = memory.lastKind;
    const outcome = memory.lastResult ?? 'whiff';
    if (outcome === 'block') memory.guardedStreak += 1;
    else memory.guardedStreak = 0;
    if (kind === 'banditBellyShove') {
      const yieldWindow = outcome === 'block' ? pacing.shoveBlockYield : outcome === 'whiff' ? pacing.shoveWhiffYield : pacing.shoveYield;
      memory.shovePause = Math.max(memory.shovePause, pacing.shoveCooldown);
      memory.shoveResponse = Math.max(memory.shoveResponse, yieldWindow);
      memory.attackPause = Math.max(memory.attackPause, yieldWindow);
      memory.burstUsed = 0;
      memory.crowdTime = 0;
      memory.lightPresses = 0;
      memory.liveExec = 0;
      memory.lastResult = outcome;
      return true;
    }
    if (kind === 'banditHeadlong') {
      const yieldWindow = outcome === 'block' ? pacing.headlongBlockYield : outcome === 'whiff' ? pacing.headlongWhiffYield : pacing.headlongYield;
      memory.headlongPause = Math.max(memory.headlongPause, pacing.headlongCooldown);
      memory.headlongResponse = Math.max(memory.headlongResponse, yieldWindow, pacing.neutralGap);
      memory.attackPause = Math.max(memory.attackPause, memory.headlongResponse);
      memory.burstUsed = 0;
      memory.retreatTime = 0;
      memory.approachPause = Math.max(memory.approachPause, memory.approachUses >= pacing.approachBudget ? pacing.approachYield : pacing.approachRepeatPause);
      if (memory.approachUses >= pacing.approachBudget) memory.approachUses = 0;
      if (memory.specialUses >= pacing.specialBudget) memory.specialResponse = Math.max(memory.specialResponse, pacing.specialYield);
      memory.liveExec = 0;
      memory.lastResult = outcome;
      return true;
    }
    if (kind === 'banditTumble') {
      const yieldWindow = outcome === 'block' ? pacing.tumbleBlockYield : outcome === 'whiff' ? pacing.tumbleWhiffYield : pacing.tumbleYield;
      memory.tumblePause = Math.max(memory.tumblePause, pacing.tumbleCooldown);
      memory.tumbleResponse = Math.max(memory.tumbleResponse, yieldWindow, pacing.neutralGap);
      memory.attackPause = Math.max(memory.attackPause, memory.tumbleResponse);
      memory.approachPause = Math.max(memory.approachPause, memory.approachUses >= pacing.approachBudget ? pacing.approachYield : pacing.approachRepeatPause);
      if (memory.approachUses >= pacing.approachBudget) memory.approachUses = 0;
      memory.burstUsed = 0;
      memory.tumbleValue = 0;
      memory.tumbleThink = pacing.tumbleThinkInterval;
      memory.tumbleDefeats = outcome === 'hit' ? 0 : Math.min(64, memory.tumbleDefeats + 1);
      if (memory.specialUses >= pacing.specialBudget) memory.specialResponse = Math.max(memory.specialResponse, pacing.specialYield);
      memory.liveExec = 0;
      memory.lastResult = outcome;
      return true;
    }
    if (kind === 'banditSkyBelly') {
      const yieldWindow = outcome === 'block' ? pacing.skyBlockYield : outcome === 'whiff' ? pacing.skyWhiffYield : pacing.skyYield;
      memory.skyPause = Math.max(memory.skyPause, pacing.skyCooldown);
      memory.skyResponse = Math.max(memory.skyResponse, yieldWindow, pacing.neutralGap);
      memory.attackPause = Math.max(memory.attackPause, memory.skyResponse);
      memory.burstUsed = 0;
      memory.skyLull = 0;
      memory.skyStill = 0;
      memory.skyDefeats = outcome === 'hit' ? 0 : Math.min(64, memory.skyDefeats + 1);
      if (memory.specialUses >= pacing.specialBudget) memory.specialResponse = Math.max(memory.specialResponse, pacing.specialYield);
      memory.liveExec = 0;
      memory.lastResult = outcome;
      return true;
    }
    if (kind === 'banditSideThrow') {
      const yieldWindow = outcome === 'block' ? pacing.throwBlockYield : outcome === 'whiff' ? pacing.throwWhiffYield : pacing.throwYield;
      memory.throwPause = Math.max(memory.throwPause, pacing.throwCooldown);
      memory.throwResponse = Math.max(memory.throwResponse, yieldWindow, pacing.neutralGap);
      memory.attackPause = Math.max(memory.attackPause, memory.throwResponse);
      memory.burstUsed = 0;
      memory.throwRead = 0;
      memory.throwThink = pacing.throwThinkInterval;
      memory.throwDefeats = outcome === 'hit' ? 0 : Math.min(64, memory.throwDefeats + 1);
      if (memory.specialUses >= pacing.specialBudget) memory.specialResponse = Math.max(memory.specialResponse, pacing.specialYield);
      memory.liveExec = 0;
      memory.lastResult = outcome;
      return true;
    }
    if ((kind === 'banditNearStraight' || kind === 'banditFarStraight') && (outcome === 'hit' || outcome === 'block')) {
      memory.lightExchange = Math.max(memory.lightExchange, SHOVE_EXCHANGE_WINDOW);
    }
    const heavy = isHeavyCommitment(kind), sweep = kind === 'banditLowSweep';
    if (heavy) memory.heavyPause = Math.max(memory.heavyPause, pacing.heavyYield);
    if (sweep) memory.sweepPause = Math.max(memory.sweepPause, pacing.sweepYield);
    if (heavy || sweep) {
      memory.attackPause = sweep ? pacing.sweepYield : pacing.heavyYield;
      memory.burstUsed = 0;
    } else {
      const yielded = memory.burstUsed >= pacing.burstMax || memory.guardedStreak >= pacing.guardYieldAfter;
      memory.attackPause = yielded ? pacing.burstYield : pacing.neutralGap;
      if (yielded) memory.burstUsed = 0;
    }
    memory.liveExec = 0;
    memory.lastResult = outcome;
    return true;
  }

  step(dt: number): void {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], p = s[seatSlot[opponentSeat(this.seat)]];
    const rt = seatRuntime(s, this.seat), memory = this.memory;
    rt.linkDelay = Math.max(0, rt.linkDelay - dt);
    memory.heavyPause = Math.max(0, memory.heavyPause - dt);
    memory.sweepPause = Math.max(0, memory.sweepPause - dt);
    this.observePressure(dt);
    if (s.difficulty !== 'street' || !me.crouch || me.reaction || me.action) memory.duckCounter = 0;
    if (me.reaction) memory.duckResponse = 0;
    if (me.reaction !== 'guard' || me.stun <= 0) me.blocking = false;
    const charged = this.observeAction();
    if (me.action) {
      advanceWorkerTravel(this.context, slot, dt);
      return;
    }
    rt.series = [];
    // The finishing step charged the pause; later idle steps spend it, so the
    // readable recovery interval keeps its full declared length.
    if (!charged && memory.attackPause > 0) memory.attackPause = Math.max(0, memory.attackPause - dt);
    if (me.hp <= 0 || p.hp <= 0 || me.stun > 0 || me.reaction || me.y > 0 || me.dash || s.phase !== 'fighting') {
      this.plant(dt);
      return;
    }
    // Only the duck follow-up reserves this opening. A hit or miss cancels it.
    if (memory.duckResponse > 0) {
      if (s.difficulty === 'street' && memory.lastKind === 'banditLowStraight' && memory.lastResult === 'block') {
        memory.duckResponse = Math.max(0, memory.duckResponse - dt);
        this.plant(dt);
        return;
      }
      memory.duckResponse = 0;
    }
    if (memory.specialResponse > 0 || memory.shoveResponse > 0 || memory.headlongResponse > 0 || memory.waveResponse > 0 || memory.skyResponse > 0 || memory.tumbleResponse > 0 || memory.tileResponse > 0 || memory.canResponse > 0 || memory.throwResponse > 0 || (memory.lastKind === 'banditGroundWave' && memory.liveExec !== 0) || (memory.lastKind === 'banditFloorTile' && memory.liveExec !== 0)) {
      // The declared post-special response window stays genuinely open: Bandit plants
      // to recover without raising a fresh guard or starting an answer until it elapses.
      me.crouch = false;
      this.plant(dt);
      return;
    }
    const gap = Math.abs(p.x - me.x);
    const targetAction = p.action;
    const targetRecovering = !!targetAction
      && targetAction.time > this.context.moves[targetAction.kind].windup + this.context.moves[targetAction.kind].active + 1e-9;
    const canStart = memory.attackPause <= 0 || targetRecovering;
    const targetReady = p.hp > 0 && p.y === 0 && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0;
    // Stay exposed through the cue and any remaining recovery. Check reach again before committing.
    if (!memory.duckCounter && answerPressure(this.context, this.seat, dt, distance =>
      canStart && distance <= banditReach(this.context, 'banditFarStraight') && this.start('banditFarStraight'))) return;
    if (!memory.duckCounter && memory.attackPause > 0 && resetDistance(this.context, this.seat, 'bandit', dt)) return;
    if (memory.duckCounter > 0) {
      memory.duckCounter = Math.max(0, memory.duckCounter - dt);
      if (memory.duckCounter > 0) { this.plant(dt); return; }
      if (targetReady && gap <= this.context.moves.banditLowStraight.range && this.start('banditLowStraight')) {
        memory.duckResponse = DUCK_BLOCK_YIELD;
        return;
      }
    }
    if (targetReady && this.shoveReady(gap)) {
      if (me.crouch) me.crouch = false;
      if (this.start('banditBellyShove')) return;
    }
    const threat = incomingThreat(this.context, this.seat);
    // While guard is depleted, duck a visible straight in its windup.
    if (s.difficulty === 'street' && threat && targetReady && me.guard < 100
      && (targetAction?.kind === 'jab' || targetAction?.kind === 'cross')
      && targetAction.time >= 0.05 && targetAction.time < this.context.moves[targetAction.kind].windup
      && gap <= this.context.moves.banditLowStraight.range && this.complete('banditLowStraight') && this.enterCrouch(dt)) {
      memory.duckCounter = Math.max(DUCK_COUNTER_CUE, memory.attackPause);
      return;
    }
    if (threat && this.guard(threat.level)) {
      this.plant(dt);
      return;
    }
    if (!targetReady) {
      me.crouch = false;
      if (p.hp > 0 && p.y > 0 && gap > AIRBORNE_GATHER_GAP && this.walk(dt, p)) return;
      this.plant(dt);
      return;
    }
    const targetCrouching = !!p.crouch, targetStanding = !p.crouch;
    const highGuard = targetStanding && !!p.blocking;
    // Close grab and side throw (#1124): close guarded or paused targets are read
    // through replayable sampled draws with the same startup and miss recovery as
    // the human move; Warmup paces the read and chance longer for approach play.
    if (canStart && this.throwReady(gap)) {
      const { value, state } = nextRandom(memory.rngState), pacing = banditPacing(s.difficulty);
      memory.rngState = state;
      memory.throwThink = pacing.throwThinkInterval;
      if (value / 0x100000000 < pacing.throwChance) {
        if (me.crouch) me.crouch = false;
        me.blocking = false;
        if (this.start('banditSideThrow')) return;
      }
    }
    // Running Headbutt (#1125): only on an observed player retreat into a neutral
    // band where the bounded run and its forehead attack zone fit. When that route
    // is unavailable the policy falls through to approach by walking on foot.
    if (canStart && this.headlongReady(gap)) {
      if (me.crouch) me.crouch = false;
      if (this.start('banditHeadlong')) return;
    }
    // Red '9' can (#1130): only below the HP share with one unspent charge and genuine interruptible
    // separation. Too close never enters this branch and prefers ordinary neutral tools below. While the
    // read ripens or awaits its sampled draw Bandit stands on his feet with no defensive coverage.
    if (this.canHold(gap)) {
      if (this.canReady(gap)) {
        const { value, state } = nextRandom(memory.rngState), pacing = banditPacing(s.difficulty);
        memory.rngState = state;
        memory.canThink = pacing.canThinkInterval;
        if (value / 0x100000000 < pacing.canChance) {
          if (me.crouch) me.crouch = false;
          me.blocking = false;
          if (this.start('banditNineCan')) return;
        }
      }
      if (me.crouch) me.crouch = false;
      this.plant(dt);
      return;
    }
    // Tumble (#1128): observed roll-crossing spacing with position-swap value, sampled on the
    // policy's replayable rng state and paced by the shared Tumble / Running Headbutt approach
    // budget. Repeated strikes leave only their recovery frames to close in before the next guard.
    if (!targetRecovering && this.tumbleHold(gap)) {
      if (this.tumbleReady(gap)) {
        const { value, state } = nextRandom(memory.rngState), pacing = banditPacing(s.difficulty);
        memory.rngState = state;
        memory.tumbleThink = pacing.tumbleThinkInterval;
        if (value / 0x100000000 < pacing.tumbleChance) {
          if (me.crouch) me.crouch = false;
          me.blocking = false;
          if (this.start('banditTumble')) return;
        }
      }
      if (me.crouch) me.crouch = false;
      this.plant(dt);
      return;
    }
    // Floor slab (#1129): genuine long-range separation above Ground Wave's band. While the read ripens
    // or awaits its sampled draw Bandit holds spacing on his feet instead of walking into the wave band.
    if (this.tileHold(gap)) {
      if (this.tileReady(gap)) {
        const { value, state } = nextRandom(memory.rngState), pacing = banditPacing(s.difficulty);
        memory.rngState = state;
        memory.tileThink = pacing.tileThinkInterval;
        if (value / 0x100000000 < pacing.tileChance) {
          if (me.crouch) me.crouch = false;
          me.blocking = false;
          if (this.start('banditFloorTile')) return;
        }
      }
      if (me.crouch) me.crouch = false;
      this.plant(dt);
      return;
    }
    // Ground Wave (#1126): sustained mid/far standoff into a lane the wave can reach, sampled on
    // the policy's replayable rng state and refused into held low guard. While the standoff is
    // still ripening (or awaiting the next sampled draw) Bandit holds spacing and plants instead
    // of walking the gap closed; on a blocked/cooling wave or closer band the melee kit takes over.
    const read = s.tactics[this.seat];
    const pressForward = read.turn === 0 && read.plan % 3 === 2
      && memory.waveStandoff < banditPacing(s.difficulty).waveStandoffSeconds && this.complete('banditSkyBelly')
      && this.context.abilities.declares(s.match[this.seat], 'walk');
    const holdWave = !pressForward && this.waveStandoffHold(gap);
    const retreat = holdWave ? this.waveRetreat(gap) : 0;
    if (retreat > 0) {
      // Avoid pacing back and forth when the wall leaves too little room.
      const space = me.facing > 0 ? me.x - combatData.arena.minX : combatData.arena.maxX - me.x;
      me.crouch = false;
      if (space >= retreat && this.walk(dt, p, 'out')) return;
    } else if (holdWave) {
      if (this.waveReady(gap)) {
        const { value, state } = nextRandom(memory.rngState), pacing = banditPacing(s.difficulty);
        memory.rngState = state;
        memory.waveThink = pacing.waveThinkInterval;
        if (value / 0x100000000 < pacing.waveChance) {
          if (me.crouch) me.crouch = false;
          me.blocking = false;
          if (this.start('banditGroundWave')) return;
        }
      }
      if (me.crouch) me.crouch = false;
      this.plant(dt);
      return;
    }
    // Sky Belly (#1127): while a mid-range neutral lull holds Bandit stands on his feet (visible lull) and
    // takes sampled draws spaced by skyThinkInterval when ready. A declined draw advances the replayable rng
    // state and waits inside the same lull for the next interval; any break of the lull resumes normal play.
    if (canStart && !targetRecovering && this.skyLullHold(gap)) {
      if (this.skyReady(gap)) {
        const { value, state } = nextRandom(memory.rngState), pacing = banditPacing(s.difficulty);
        memory.rngState = state;
        memory.skyThink = pacing.skyThinkInterval;
        if (value / 0x100000000 < pacing.skyChance) {
          if (me.crouch) me.crouch = false;
          me.blocking = false;
          if (this.start('banditSkyBelly')) return;
        }
      }
      if (me.crouch) me.crouch = false;
      this.plant(dt);
      return;
    }
    const granted = this.context.abilities.granted(s.match[this.seat]);
    const canCrouch = granted.includes('crouch') && BANDIT_CROUCH_ATTACKS.some(kind => granted.includes(kind));
    const crouchPool = canCrouch ? this.crouchingCandidates(gap, highGuard) : [];
    const useCrouch = canCrouch && (highGuard || targetCrouching) && crouchPool.length > 0;
    if (useCrouch) {
      if (!me.crouch) {
        if (canStart && this.enterCrouch(dt)) return;
        this.plant(dt);
        return;
      }
      if (!canStart) { this.plant(dt); return; }
      const kind = this.select(crouchPool);
      if (this.start(kind)) return;
      this.plant(dt);
      return;
    }
    if (me.crouch) me.crouch = false;
    if (highGuard) {
      // The standing guard's mid lines stay blocked: close in on foot for the
      // low kick or sweep when the current low reach cannot start yet.
      if (this.walk(dt, p)) return;
      this.plant(dt);
      return;
    }
    const standingPool = this.standingCandidates(gap);
    // Repeated observed jumps (#1131): once the pattern threshold ripens on a grounded landing,
    // answer with a granted in-reach normal from the shared standing pool instead of resetting to neutral.
    if (canStart && memory.jumpReads >= banditPacing(s.difficulty).jumpAnswerAfter && standingPool.length > 0) {
      const landingAnswers = standingPool.filter(candidate =>
        candidate.kind === 'banditHeavyDrop' || candidate.kind === 'banditNearStraight' || candidate.kind === 'banditShoeNudge');
      const kind = this.select(landingAnswers.length > 0 ? landingAnswers : standingPool);
      if (this.start(kind)) return;
      this.plant(dt);
      return;
    }
    if (canStart && standingPool.length > 0) {
      const kind = this.select(standingPool);
      if (this.start(kind)) return;
      this.plant(dt);
      return;
    }
    if (standingPool.length > 0) { this.plant(dt); return; }
    if (this.walk(dt, p)) return;
    this.plant(dt);
  }
}

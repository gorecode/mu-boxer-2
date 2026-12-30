import { combatData, type DogSummonTuning } from './combat-data.ts';
import { dogCallTiming, dogGunGap } from './difficulty.ts';
import { opponentSeat, seatController, seatRuntime, seatSlot } from './state.ts';
import { startSpecialCooldown } from './cooldowns.ts';
import { acceptContact, handback, planContact } from './sequence.ts';
import type { CombatContext, FighterId } from './context.ts';
import type { DogEvent, DogOutcome, DogSummon, Fight, FightEvent, Seat } from './types.ts';

/**
 * The Officer's repeatable shepherd summon (#568, #644): a standing call, then a
 * dog that runs in from beyond the screen edge behind its caller toward the
 * opposing seat and resolves one of three outcomes. The call may start again in
 * the same round as soon as the dog has left and the seat's own cooldown has
 * expired; the wait is the one limiter (#644). The call is committed when the
 * approved preview's whistle begins, not when the request starts: a hit before
 * the whistle cancels the call without spending the wait, a hit after it cannot
 * stop the dog. The whistle is also the commit that starts the caller's own dog cooldown
 * (#641); a canceled call spends no wait. The run, snap, tug and leave clocks ride the unfrozen fight clock, so
 * pause and hitstop freeze them together with the world. Contacts resolve through
 * the seat's ordinary vitality and hold state; the camera never enters the model,
 * so its zoom cannot change the target.
 */
const OWNERS = ['player', 'worker'] as const;
const seatOf = (id: FighterId): Seat => id === 'player' ? 'p1' : 'p2';
const callEnd = (timing: DogSummonTuning): number =>
  timing.turn + timing.whistle + timing.return;
const entryX = (facing: 1 | -1): number =>
  facing === 1 ? -combatData.dogSummon.entry : combatData.arena.width + combatData.dogSummon.entry;

/**
 * The call timeline of one seat (#713): the readable Warmup profile belongs to
 * the story CPU, so a human call and every Street call keep the base schedule.
 */
function seatDogCallTiming(s: Fight, seat: Seat): DogSummonTuning {
  return dogCallTiming(s.difficulty, seatController(s, seat) === 'ai');
}

/** The live summon of a seat, if any. */
export const dogActive = (s: Fight, seat: Seat): DogSummon | null => s.dogSummon.active[seatSlot[seat]];

/**
 * Whether the seat is inside its own call sequence: standing at the officer's
 * turn, whistle or return. No voluntary ability starts while the caller owns this
 * window; the dog itself is already on its way once the whistle has begun.
 */
export function dogSummonCalling(s: Fight, seat: Seat): boolean {
  const dog = dogActive(s, seat);
  return !!dog && dog.owner === seatSlot[seat] && dog.callTime < callEnd(seatDogCallTiming(s, seat));
}

/**
 * The readable Warmup story spacing (#825): whether this seat's own shepherd
 * still keeps the gun waiting. The wait is total while the summon is calling,
 * running in, snapping or holding, and lasts `afterDog` combat seconds into the
 * leaving tail, so the Boxer gets that gap before either aim may start and the
 * dog can still be leaving when it ends. The clocks are the summon's own
 * unfrozen phase clocks: pause and hitstop consume none of the wait, a call
 * canceled before the whistle leaves no summon and no wait, and a new round
 * clears it with the summon. A human seat and every Street seat keep the gun
 * free: their gap reads 0.
 */
export function dogBlocksGun(s: Fight, seat: Seat): boolean {
  const gap = dogGunGap(s.difficulty, seatController(s, seat) === 'ai');
  if (gap <= 0) return false;
  const dog = dogActive(s, seat);
  return !!dog && (dog.phase !== 'leave' || dog.time < gap);
}

/**
 * The seat's voluntary call request: the shared gate revalidates the grant, the
 * standing stance, the absence of a live summon and the expired cooldown, then
 * the call sequence starts at its first phase.
 */
export function startDogSummon(context: CombatContext, seat: Seat): boolean {
  const s = context.state;
  return context.abilities.request(s, seat, 'dogSummon', () => {
    const owner = seatSlot[seat], target = seatSlot[opponentSeat(seat)];
    const caller = s[owner], victim = s[target];
    const facing: 1 | -1 = victim.x === caller.x ? caller.facing : victim.x > caller.x ? 1 : -1;
    s.dogSummon.active[owner] = {
      owner, target, phase: 'call', time: 0, callTime: 0, x: entryX(facing), facing, committed: false, outcome: null,
    };
    // The call owns the caller's body for its duration: no stale queue or stance rides it.
    const rt = seatRuntime(s, seat);
    rt.series = []; rt.comboQueue = []; rt.buffered = null; rt.dashRequested = false;
    caller.blocking = false; caller.crouch = false; caller.velocity = 0; caller.walk = null;
    emit(s, 'call', owner, owner);
  });
}

/** Removes every live summon; the explicit practice round reset reads this. */
export function resetDogSummonState(s: Fight): void {
  s.dogSummon.active.player = null;
  s.dogSummon.active.worker = null;
}

/**
 * The terminal knockdown of an exhausted sequence (#818) supersedes an already
 * active hold: the dog lets the downed defender go and keeps its bounded leave,
 * so the hold can neither extend the knockdown nor refresh the hand-back.
 */
export function releaseHeldVictim(s: Fight, victimId: FighterId): void {
  for (const owner of OWNERS) {
    const dog = s.dogSummon.active[owner];
    if (!dog || dog.target !== victimId || dog.phase !== 'hold') continue;
    dog.phase = 'leave'; dog.time = 0;
    emit(s, 'release', owner, victimId, dog.outcome ?? 'bite');
  }
}

/**
 * Session-owned dog state: one live summon per seat. The call, whistle, entry,
 * contact, release and leave events are the integration contract; the outcome and
 * live phase are also readable from `Fight.dogSummon` every step.
 */
export class DogSummons {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }
  /**
   * One world step on the fight clock; the host passes 0 during hitstop, so the
   * call, run, snap, hold and leave never move on wall-clock time. A caller hit
   * before the whistle loses the whole call; a caller hit after the whistle keeps
   * the dog coming.
   */
  step(dt: number): void {
    const s = this.context.state;
    for (const owner of OWNERS) {
      const dog = s.dogSummon.active[owner];
      if (!dog) continue;
      const tuning = seatDogCallTiming(s, seatOf(owner)), end = callEnd(tuning);
      if (!dog.committed) {
        const caller = s[owner];
        if (caller.hp <= 0 || caller.stun > 0 || caller.reaction !== null) {
          s.dogSummon.active[owner] = null;
          emit(s, 'cancel', owner, owner);
          continue;
        }
      }
      if (dog.callTime < end) dog.callTime = Math.min(end, dog.callTime + dt);
      if (dog.phase === 'call') {
        if (!dog.committed && dog.callTime >= tuning.turn) {
          dog.committed = true;
          // The whistle is the call's commit: it starts the seat's own dog
          // cooldown (#641, #644), independent of the shot timers and of the
          // other seat; the wait is spent on a blocked or missed call as well
          // as a bite, because it began here.
          startSpecialCooldown(s, seatOf(owner), 'dogSummon');
          emit(s, 'whistle', owner, owner);
        }
        // The dog enters after the whistle: its world run starts at the screen edge behind the caller.
        if (dog.callTime >= tuning.turn + tuning.whistle) {
          dog.phase = 'run'; dog.time = 0; dog.x = entryX(dog.facing);
          emit(s, 'enter', owner, owner);
        }
        continue;
      }
      dog.time += dt;
      if (dog.phase === 'run') {
        this.run(owner, dog, dt, tuning);
      } else if (dog.phase === 'snap') {
        if (dog.time >= tuning.snap) {
          dog.phase = 'leave'; dog.time = 0;
          emit(s, 'release', owner, dog.target, dog.outcome ?? 'guard');
        }
      } else if (dog.phase === 'hold') {
        this.hold(dog, tuning);
        if (dog.time >= tuning.hold) {
          dog.phase = 'leave'; dog.time = 0;
          emit(s, 'release', owner, dog.target, dog.outcome ?? 'bite');
        }
      } else {
        dog.x += dog.facing * tuning.runSpeed * dt;
        if (dog.facing === 1 ? dog.x > combatData.arena.width + tuning.entry : dog.x < -tuning.entry) {
          s.dogSummon.active[owner] = null;
          emit(s, 'leave', owner, owner, dog.outcome ?? undefined);
        }
      }
    }
  }
  /** Round end: the dog leaves at once; the next round keeps the summon repeatable (#644). */
  clearForRound(): void {
    const s = this.context.state;
    s.dogSummon.active.player = null; s.dogSummon.active.worker = null;
  }
  /** The running dog closes on the opposing seat; who it meets is the seat, never the camera's view. */
  private run(owner: FighterId, dog: DogSummon, dt: number, tuning: DogSummonTuning): void {
    const s = this.context.state, victim = s[dog.target];
    dog.x += dog.facing * tuning.runSpeed * dt;
    const gap = (victim.x - dog.x) * dog.facing;
    if (gap > tuning.reach) return;
    // The mouth meets the body: keep the dog at its reach for the snap or tug.
    dog.x = victim.x - dog.facing * tuning.reach;
    const grounded = victim.hp > 0 && victim.y === 0 && victim.invulnerable <= 0 && victim.reaction !== 'down' && victim.reaction !== 'getup';
    if (!grounded) {
      dog.phase = 'leave'; dog.time = 0; dog.outcome = 'cleared';
      emit(s, 'contact', owner, dog.target, 'cleared');
      return;
    }
    const facingThreat = (dog.x - victim.x) * victim.facing > 0;
    if (victim.blocking && facingThreat) {
      dog.phase = 'snap'; dog.time = 0; dog.outcome = 'guard';
      seatRuntime(s, seatOf(dog.target)).blocked++;
      emit(s, 'contact', owner, dog.target, 'guard');
      return;
    }
    // A defender inside the protected hand-back of a terminal knockdown (#818) takes no
    // bite and no hold: the dog resolves its contact as cleared and its lifecycle completes.
    if (handback(seatRuntime(s, seatOf(dog.target)).sequence)) {
      dog.phase = 'leave'; dog.time = 0; dog.outcome = 'cleared';
      emit(s, 'contact', owner, dog.target, 'cleared');
      return;
    }
    dog.phase = 'hold'; dog.time = 0; dog.outcome = 'bite';
    this.bite(owner, dog, tuning);
  }
  /** The first unblocked bite takes the catalog share once and holds the opponent until the tug ends. */
  private bite(owner: FighterId, dog: DogSummon, tuning: DogSummonTuning): void {
    const s = this.context.state, victim = s[dog.target];
    const damage = victim.maxHp * tuning.hitShare;
    this.context.fighter(dog.target).vitality.damage(damage, s.training.enabled);
    // One accepted bite or grab consumes one sequence entry regardless of how many
    // steps maintain the same hold (#818); the terminal bite damages once and sends a
    // surviving defender into the shared knockdown instead of the hold.
    const sequence = seatRuntime(s, seatOf(dog.target)).sequence;
    const plan = planContact(sequence, 0);
    const rt = seatRuntime(s, seatOf(dog.target));
    rt.comboQueue = []; rt.series = []; rt.comboActive = false; rt.combo = 0; rt.comboDamage = 0;
    if (plan.terminal) {
      this.context.fighter(dog.target).reaction.terminal({ stun: tuning.hold, push: 0 }, dog.facing, .19);
      const downed = rt.getup.policy !== null && victim.hp > 0;
      rt.getup.state = downed ? { phase: victim.y > 0 ? 'airborne' : 'down', armed: false, landing: victim.y > 0 ? null : s.time, deadline: null, progress: 0 } : null;
      dog.phase = 'leave'; dog.time = 0;
      emit(s, 'release', owner, dog.target, 'bite');
      acceptContact(sequence, plan, 0);
      return;
    }
    victim.stun = Math.max(victim.stun, tuning.hold);
    victim.action = null; victim.dash = null; victim.blocking = false; victim.crouch = false;
    victim.lowHurt = false; victim.sliderJabReact = false; victim.reaction = 'heavy'; victim.knockback = 0; victim.velocity = 0; victim.walk = null;
    acceptContact(sequence, plan, 0);
    if (s.training.enabled && dog.target === 'worker') s.training.firstHit = true;
    emit(s, 'contact', owner, dog.target, 'bite', damage);
    // The damage rides the ordinary hit feedback path too; the dog event names the outcome.
    s.events.push({ type: 'hit', target: dog.target, x: dog.x, y: 0, power: damage, direction: dog.facing });
  }
  /** Keeps the grabbed opponent held exactly until the tug's release. */
  private hold(dog: DogSummon, tuning: DogSummonTuning): void {
    const s = this.context.state, victim = s[dog.target];
    const remaining = Math.max(0, tuning.hold - dog.time);
    victim.stun = Math.max(victim.stun, remaining);
    victim.velocity = 0;
  }
}

/** One lifecycle event: the dog events name the calling seat; contact and release name the struck seat. */
function emit(s: Fight, phase: DogEvent['phase'], owner: FighterId, target: FighterId,
  outcome?: DogOutcome, power = 0): void {
  const dog = s.dogSummon.active[owner];
  const event: DogEvent = { phase, owner, ...(outcome ? { outcome } : {}) };
  s.events.push({
    type: 'dog', target, x: dog?.x ?? s[owner].x, y: 0, power, direction: dog?.facing,
    dog: event,
  } as FightEvent);
}

import type { VoluntaryAbility } from './abilities.ts';
import { characterWalkSpeed } from './character.ts';
import type { CombatContext } from './context.ts';
import type { CpuPolicy } from './cpu-policy.ts';
import { startDogSummon } from './dog.ts';
import { specialReady } from './cooldowns.ts';
import { shotAmmo, shotDownInRange, shotInRange, startShot } from './shot.ts';
import { opponentSeat, seatSlot } from './state.ts';
import type { Seat } from './types.ts';
import { advanceWorkerTravel } from './worker-motion.ts';

/**
 * Provisional distance band of the campaign Officer (#504). Above the outer edge he
 * closes the gap, below the inner edge he backs off, and the wide middle band holds:
 * the band's width is the hysteresis, so the two directions cannot alternate on its
 * boundaries. Both directions stay reachable in play — retreating opens the distance
 * and pressing in closes it.
 */
export const officerApproachAbove = 520;
export const officerRetreatBelow = 300;

/**
 * The voluntary abilities this policy can request for its seat: walking, both
 * approved shots and the repeatable shepherd call. The tied-round rule
 * intersects this declaration with the fighter's grants (#626), so a policy
 * whose paths cannot reach a granted attack is not counted as a scorer.
 */
export const OFFICER_POLICY_ABILITIES: readonly VoluntaryAbility[] = ['walk', 'shot', 'shotDown', 'dogSummon'];

/**
 * Whether the forward situation offers the paced CPU a useful straight shot (#521): the
 * standing opponent inside the authored band, neither crouching under the high
 * line nor down, invulnerable or already beaten. The gate revalidates grant,
 * stance and magazine at the request itself; this read only chooses the moment.
 * The policy reads its own seat and the opposing one (#544).
 */
export function officerShotOpportunity(context: CombatContext, seat: Seat): boolean {
  const s = context.state, p = s[seatSlot[opponentSeat(seat)]];
  if (shotAmmo(s, seat) <= 0 || !shotInRange(s, seat)) return false;
  return p.hp > 0 && p.y === 0 && !p.crouch && p.reaction === null && p.invulnerable <= 0;
}

/**
 * Whether the descending query of the downward aim (#522) reaches the opposing body
 * right now: a grounded crouching target whose hurt geometry the predicted path
 * intersects, neither down, invulnerable nor already beaten. The shared magazine and
 * the live gate are revalidated at the request itself; this read only chooses the aim.
 */
export function officerShotDownOpportunity(context: CombatContext, seat: Seat): boolean {
  const s = context.state, p = s[seatSlot[opponentSeat(seat)]];
  if (shotAmmo(s, seat) <= 0 || !shotDownInRange(context, seat)) return false;
  return p.hp > 0 && p.y === 0 && p.crouch && p.reaction === null && p.invulnerable <= 0;
}

/**
 * Campaign policy of the District Officer (#497/#504/#521/#522). He owns ground walking
 * and both approved shots in the production grant, so the shared gate answers every
 * other request with idle; each step revalidates the request and its live
 * eligibility before the body moves or the gun fires. The shots ride the same gate
 * through the ordinary request path: he asks only while his magazine holds, the
 * shared cooldown allows another attempt and the chosen aim sees its target — the
 * horizontal band for a standing opponent, the descending query for a crouching
 * one — and a refused request never invents an ungranted attack. The repeatable
 * shepherd call (#569, #644) also rides the shared gate: a grounded opponent is
 * the moment, and a live wait simply refuses. The passive components
 * still process damage, hitstop, displacement, HP and the round result on the
 * ordinary path. The policy runs in either seat (#544): body, magazine, cooldown,
 * call and walk grant are all read by the seat it was built for.
 */
export class OfficerBrain implements CpuPolicy {
  private readonly context: CombatContext;
  readonly seat: Seat;
  constructor(context: CombatContext, seat: Seat) { this.context = context; this.seat = seat; }
  step(dt: number): void {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], p = s[seatSlot[opponentSeat(this.seat)]];
    // A live action owns the body: a scripted or restored light still travels
    // on the same motion rule, and the policy starts nothing mid-action.
    if (me.action) { advanceWorkerTravel(this.context, slot, dt); return; }
    // The repeatable shepherd call (#569, #644): the shared gate reads the
    // standing stance, the live dog and the seat's own cooldown; this policy
    // only chooses the moment, and a grounded opponent that is neither down nor
    // invulnerable is the moment. The running wait reads exactly like the gate:
    // a refused wait leaves the shot drill and the walk to the rest of the step.
    // A leftover walk phase from the previous step closes the gate: the Officer
    // plants for one step and asks again, instead of never stopping to whistle.
    const dogReady = this.context.abilities.declares(s.match[this.seat], 'dogSummon') &&
      s.dogSummon.active[slot] === null && specialReady(s, this.seat, 'dogSummon') &&
      me.hp > 0 && me.y === 0 && !me.action && !me.blocking && !me.crouch && me.dodge <= 0 && me.stun <= 0 && !me.reaction && !me.dash;
    // A training dummy keeps its authored shot drill: the campaign brain never
    // calls the dog on the trainee (the human Officer can always call in practice).
    if (!s.training.enabled && dogReady && p.hp > 0 && p.y === 0 && p.reaction === null && p.invulnerable <= 0) {
      if (startDogSummon(this.context, this.seat)) return;
      this.context.fighter(slot).motion.move(0, dt);
      return;
    }
    // The shot (#521, #522): requested only while the grant, the magazine, the live
    // state and the seat's own shared cooldown answer together, and never
    // mid-recovery. A crouching target the descending query reaches gets the downward
    // aim; every ordinary standing target keeps the horizontal choice, at the same
    // spacing. The cooldown is the gate's one readiness rule (#641), the same for the
    // human and this policy: a refused wait invents nothing, and the walk below still
    // repositions while the special is unavailable.
    {
      const down = officerShotDownOpportunity(this.context, this.seat);
      const fired = down
        ? startShot(this.context, this.seat, 'shotDown')
        : officerShotOpportunity(this.context, this.seat) && startShot(this.context, this.seat);
      if (fired) return;
    }
    const gap = Math.abs(p.x - me.x), toward = Math.sign(p.x - me.x);
    const direction = gap > officerApproachAbove ? toward : gap < officerRetreatBelow ? -toward : 0;
    const body = this.context.fighter(slot);
    // The same narrow walk operation the human seats use: a refused request moves nothing,
    // so wall and body checks, hit reactions and the ending never become a hidden step.
    const walk = direction * characterWalkSpeed(s.match[this.seat], this.context.fighters);
    if (walk !== 0 && this.context.abilities.request(s, this.seat, 'walk', () => body.motion.move(walk, dt))) return;
    body.motion.move(0, dt);
  }
}

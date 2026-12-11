import { characterWalkSpeed } from './character.ts';
import { combatData } from './combat-data.ts';
import type { CombatContext } from './context.ts';
import type { CpuPolicy } from './cpu-policy.ts';
import { startDogSummon } from './dog.ts';
import { shotAmmo, shotInRange, startShot } from './shot.ts';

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
 * Whether the forward situation offers the paced CPU a useful shot (#521): the
 * standing opponent inside the authored band, neither crouching under the high
 * line nor down, invulnerable or already beaten. The gate revalidates grant,
 * stance and magazine at the request itself; this read only chooses the moment.
 */
export function officerShotOpportunity(context: CombatContext): boolean {
  const s = context.state, p = s.player;
  if (shotAmmo(s, 'p2') <= 0 || !shotInRange(s, 'p2')) return false;
  return p.hp > 0 && p.y === 0 && !p.crouch && p.reaction === null && p.invulnerable <= 0;
}

/**
 * Campaign policy of the District Officer (#497/#504/#521). He owns ground walking
 * and the approved shot in the production grant, so the shared gate answers every
 * other request with idle; each step revalidates the request and its live
 * eligibility before the body moves or the gun fires. The shot rides the same gate
 * through the ordinary request path: he asks only while his magazine holds, the
 * standing opponent stands inside his forward band and the pacing cadence allows
 * another attempt, and a refused request never invents an ungranted attack. The
 * once-per-round shepherd call (#569) also rides the shared gate: a grounded
 * opponent is the moment, and a spent call simply refuses. The passive components
 * still process damage, hitstop, displacement, HP and the round result on the
 * ordinary path.
 */
export class OfficerBrain implements CpuPolicy {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }
  step(dt: number): void {
    const s = this.context.state, w = s.worker, p = s.player;
    // The one shepherd call (#569): the shared gate reads the standing stance, the
    // remaining call and the live dog; this policy only chooses the moment, and a
    // grounded opponent that is neither down nor invulnerable is the moment. A
    // leftover walk phase from the previous step closes the gate: the Officer
    // plants for one step and asks again, instead of never stopping to whistle.
    const dogReady = this.context.abilities.declares(s.match.p2, 'dogSummon') &&
      s.dogSummon.calls.worker > 0 && s.dogSummon.active.worker === null &&
      w.hp > 0 && w.y === 0 && !w.action && !w.blocking && !w.crouch && w.dodge <= 0 && w.stun <= 0 && !w.reaction && !w.dash;
    // A training dummy keeps its authored shot drill: the once-per-round ace is
    // not spent on the trainee (the human Officer can always call in practice).
    if (!s.training.enabled && dogReady && p.hp > 0 && p.y === 0 && p.reaction === null && p.invulnerable <= 0) {
      if (startDogSummon(this.context, 'p2')) return;
      this.context.fighter('worker').motion.move(0, dt);
      return;
    }
    // The paced shot: requested only while the grant, the magazine, the live state,
    // the forward band and the cadence answer together, and never mid-recovery. The
    // deadline rides in the fight state (#576): a saved or restored moment keeps the
    // same next allowed attempt the uninterrupted session had.
    if (s.time >= s.shot.nextShotAt.worker && officerShotOpportunity(this.context) && startShot(this.context, 'p2')) {
      s.shot.nextShotAt.worker = s.time + combatData.shot.cpuCooldown;
      return;
    }
    const gap = Math.abs(p.x - w.x), toward = Math.sign(p.x - w.x);
    const direction = gap > officerApproachAbove ? toward : gap < officerRetreatBelow ? -toward : 0;
    const body = this.context.fighter('worker');
    // The same narrow walk operation the human seats use: a refused request moves nothing,
    // so wall and body checks, hit reactions and the ending never become a hidden step.
    const walk = direction * characterWalkSpeed(s.match.p2, this.context.fighters);
    if (walk !== 0 && this.context.abilities.request(s, 'p2', 'walk', () => body.motion.move(walk, dt))) return;
    body.motion.move(0, dt);
  }
}

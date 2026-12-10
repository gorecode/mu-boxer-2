import { characterWalkSpeed } from './character.ts';
import type { CombatContext } from './context.ts';
import type { CpuPolicy } from './cpu-policy.ts';
import { shotInRange, startShot } from './shot.ts';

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
 * Campaign policy of the District Officer (#497/#504). He owns ground walking only
 * in the production grant, so the shared gate answers with no strike, guard, dash or
 * dodge ever; every step revalidates the walk request and its live eligibility before
 * the body moves, and the passive components still process damage, hitstop,
 * displacement, HP and the round result on the ordinary path. The shot (#520) rides
 * the same gate as a dormant branch: a registry that grants it lets the policy fire
 * through the ordinary request path, while the walk-only production grant keeps
 * today's behavior unchanged.
 */
export class OfficerBrain implements CpuPolicy {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }
  step(dt: number): void {
    const s = this.context.state, w = s.worker, p = s.player;
    // The dormant shot: requested only while the grant, the live state and the
    // magazine answer together, and only with the opponent inside the forward band.
    if (shotInRange(s, 'p2') && startShot(this.context, 'p2')) return;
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

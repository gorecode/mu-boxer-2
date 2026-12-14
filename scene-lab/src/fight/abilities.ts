import { combatData } from './combat-data.ts';
import { continuesRecipe, maxChain } from './commands.ts';
import { dashAvailable } from './dash.ts';
import { specialReady } from './cooldowns.ts';
import { dogSummonCalling } from './dog.ts';
import { folderReady } from './folder.ts';
import { moves as baselineMoves, type Attack, type MoveCatalog } from './moves.ts';
import { seatRuntime, seatSlot } from './state.ts';
import { FIGHTERS, type FighterRegistry, type RegisteredFighter, type VoluntaryAbility } from './fighters.ts';
import type { CharacterId, Fight, Fighter, Seat } from './types.ts';

export type { VoluntaryAbility } from './fighters.ts';

/** Attacks that may not start while airborne, exactly as the human command path already decides. */
const GROUND_ONLY_ATTACKS: readonly Attack[] = [
  'long', 'overhand', 'backfist', 'ram', 'counter', 'rising', 'leadKick', 'rearKick',
  'doublePiston', 'heelSlide', 'crouchKick', 'crouchSweep', 'shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch',
];
const isAttack = (ability: VoluntaryAbility): ability is Attack => ability !== 'walk' && ability !== 'crouch' &&
  ability !== 'block' && ability !== 'jump' && ability !== 'dodge' && ability !== 'dash' && ability !== 'dogSummon';

/**
 * A declaration is complete only while the character owns the real art for it.
 * A move whose cels reach past the registered drawings (or a missing definition)
 * stays ungranted even if a catalog or a policy mentions it.
 */
function completeGrant(fighter: RegisteredFighter, ability: VoluntaryAbility, catalog: MoveCatalog): boolean {
  if (!isAttack(ability)) return true;
  const move = catalog[ability];
  if (!move) return false;
  return move.cels.every(cel => cel.pose <= fighter.poseLimit);
}

/** Whether a granted attack may legally start now, including the existing cancel/buffer corridor. */
function attackEligible(state: Fight, seat: Seat, ability: Attack, catalog: MoveCatalog): boolean {
  const p = state[seatSlot[seat]], rt = seatRuntime(state, seat);
  if (p.blocking) return false;
  if (GROUND_ONLY_ATTACKS.includes(ability) && p.y !== 0) return false;
  // Both shots are standing, grounded actions funded by the seat's shared magazine (#520, #522):
  // a crouching shooter, an empty magazine or the seat's own shared shot cooldown (#641)
  // keep the common gate refused — the same readiness for the human and the CPU.
  if ((ability === 'shot' || ability === 'shotDown')
    && (p.crouch || state.shot.ammo[seatSlot[seat]] <= 0 || !specialReady(state, seat, 'shot'))) return false;
  // The Officer's light punches (#651) are standing lights: a held crouch cannot
  // start the standing clip, so the press waits for the stance like every gated move.
  // The standing baton uppercut (#674) is a standing launcher for the same reason,
  // and the closing baton lunge (#734) starts only from the stance.
  if ((ability === 'lightLeft' || ability === 'lightRight' || ability === 'batonUpperStand' || ability === 'batonLunge') && p.crouch) return false;
  // Case Closed (#733) is a standing throw with its own one-live-folder limit: the
  // held crouch cannot start it and a folder of this very seat still in the air
  // keeps the next request refused, without touching the gun or the call cadence.
  if (ability === 'folder' && (p.crouch || !folderReady(state, seat))) return false;
  // The Officer's standing kicks (#678, #679) start from the stance, never out
  // of the held crouch — the front-leg crouch press has its own declared
  // crouch-kick route (#680), and the Rear Kick button owns no crouching route.
  if ((ability === 'officerLeadKick' || ability === 'officerRearKick') && p.crouch) return false;
  const a = p.action;
  if (!a) return true;
  const move = catalog[a.kind];
  return a.result === 'hit'
    && a.time <= move.windup + move.active + combatData.commands.cancelWindow
    && (a.chain ?? 0) < maxChain
    && rt.linkDelay === 0
    && rt.series.length > 0
    && continuesRecipe(rt.series, ability);
}

/**
 * Shared voluntary gate. Policies read `granted`/`available`; every human, AI and
 * scripted-free start passes through `request`, which revalidates the declaration and
 * the live state at the very moment of activation. A refused request runs no
 * activation, so it creates no action id, movement, projectile, cooldown or hit count.
 * Grants come from the fighter descriptor registry; the split between what a
 * character owns (grant) and what may start right now (eligibility) stays intact.
 */
export class AbilityGate {
  private readonly catalog: () => MoveCatalog;
  private readonly fighters: FighterRegistry;
  constructor(catalog: () => MoveCatalog = () => baselineMoves, fighters: FighterRegistry = FIGHTERS) {
    this.catalog = catalog;
    this.fighters = fighters;
  }

  /** Declared and art-complete abilities of one character, in declaration order. */
  granted(character: CharacterId): readonly VoluntaryAbility[] {
    const fighter = this.fighters.descriptor(character);
    return fighter.grants.filter(ability => completeGrant(fighter, ability, this.catalog()));
  }

  /** Whether the character declares the ability at all, regardless of the live state. */
  declares(character: CharacterId, ability: VoluntaryAbility): boolean {
    return this.fighters.descriptor(character).grants.includes(ability);
  }

  /** Live eligibility of one ability for a seat; grants are checked separately. */
  eligible(state: Fight, seat: Seat, ability: VoluntaryAbility): boolean {
    if (state.phase !== 'fighting' || state.ending || state.transfer?.victim === seatSlot[seat]) return false;
    const p: Fighter = state[seatSlot[seat]];
    if (p.hp <= 0 || p.stun > 0 || p.reaction || p.dash) return false;
    // The call sequence owns the caller body: nothing else starts until he is back in stance.
    if (dogSummonCalling(state, seat)) return false;
    if (ability === 'walk') return p.y === 0 && !p.action && !p.blocking && !p.crouch && p.dodge <= 0;
    if (ability === 'crouch') return p.y === 0 && !p.action && p.dodge <= 0;
    if (ability === 'block') return p.y === 0 && !p.action && p.dodge <= 0;
    if (ability === 'dash') return dashAvailable(state, seat);
    if (ability === 'jump') return p.y === 0 && !p.action && p.dodge <= 0;
    if (ability === 'dodge') return p.y === 0 && !p.action && p.dodge <= 0 && p.dodgeCooldown <= 0;
    // The call itself starts only from a standing stance, without a live dog of
    // this seat and with the seat's own dog cooldown expired (#641); the call is
    // repeatable within the round (#644), so no count gates it. The dog's
    // grant is what #569 enables for play.
    if (ability === 'dogSummon') {
      return p.y === 0 && !p.action && !p.blocking && !p.crouch && p.walk === null && p.dodge <= 0
        && state.dogSummon.active[seatSlot[seat]] === null
        && specialReady(state, seat, 'dogSummon');
    }
    return attackEligible(state, seat, ability, this.catalog());
  }

  /** Read-only query for a policy: the abilities its own seat may start right now. */
  available(state: Fight, seat: Seat): readonly VoluntaryAbility[] {
    return this.granted(state.match[seat]).filter(ability => this.eligible(state, seat, ability));
  }

  /** Whether this request would start now: the character owns it and the live state permits it. */
  allows(state: Fight, seat: Seat, ability: VoluntaryAbility): boolean {
    return this.granted(state.match[seat]).includes(ability) && this.eligible(state, seat, ability);
  }

  /** Revalidates and then starts exactly one voluntary action; a refusal leaves the world untouched. */
  request(state: Fight, seat: Seat, ability: VoluntaryAbility, activate: () => void): boolean {
    if (!this.allows(state, seat, ability)) return false;
    activate();
    return true;
  }
}

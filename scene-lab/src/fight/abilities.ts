import { combatData } from './combat-data.ts';
import { continuesRecipe, maxChain } from './commands.ts';
import { dashAvailable } from './dash.ts';
import { moves as baselineMoves, type Attack, type MoveCatalog } from './moves.ts';
import { characterPoseLimit } from './sprite-sets.ts';
import { seatRuntime, seatSlot } from './state.ts';
import type { CharacterId, Fight, Fighter, Seat } from './types.ts';

/**
 * Capability contract of a voluntary action (#497). A grant says what a character
 * owns; eligibility says whether that granted ability may start in the current
 * authoritative state. A catalog move, a sprite sheet or an observed opponent act
 * grants nothing by itself: the declaration below is the only source of grants.
 */
export type VoluntaryAbility =
  | 'walk' | 'block' | 'jump' | 'dodge' | 'dash'
  | 'jab' | 'cross' | 'heavy' | 'low' | 'upper'
  | 'leadKick' | 'rearKick' | 'crouchKick' | 'crouchSweep' | 'doublePiston' | 'heelSlide' | 'rising' | 'long'
  | 'overhand' | 'backfist' | 'ram' | 'counter'
  | 'poke' | 'sweep' | 'thrust' | 'spin' | 'overhead' | 'shove' | 'lowHigh' | 'dirtFlick';

const BOXER_GRANTS: readonly VoluntaryAbility[] = [
  'walk', 'block', 'jump', 'dodge', 'dash',
  'jab', 'cross', 'heavy', 'low', 'upper', 'leadKick', 'rearKick', 'crouchKick', 'crouchSweep',
  'doublePiston', 'heelSlide', 'rising', 'long', 'overhand', 'backfist', 'ram', 'counter',
];
const WORKER_GRANTS: readonly VoluntaryAbility[] = [
  'walk', 'block', 'dash',
  'poke', 'sweep', 'thrust', 'spin', 'overhead', 'shove', 'lowHigh', 'dirtFlick',
];
/**
 * The campaign Officer's voluntary set is intentionally empty. His two approved idle
 * cels carry no move, guard, step, dash or attack, so every request resolves to idle.
 */
const OFFICER_GRANTS: readonly VoluntaryAbility[] = [];

/** Explicit grants per character; the exhaustive record keeps every roster addition honest. */
export const CHARACTER_VOLUNTARY_GRANTS: Record<CharacterId, readonly VoluntaryAbility[]> = {
  boxer: BOXER_GRANTS,
  worker: WORKER_GRANTS,
  officer: OFFICER_GRANTS,
};

/** Attacks that may not start while airborne, exactly as the human command path already decides. */
const GROUND_ONLY_ATTACKS: readonly Attack[] = [
  'long', 'overhand', 'backfist', 'ram', 'counter', 'rising', 'leadKick', 'rearKick',
  'doublePiston', 'heelSlide', 'crouchKick', 'crouchSweep',
];
const isAttack = (ability: VoluntaryAbility): ability is Attack => ability !== 'walk' && ability !== 'block' &&
  ability !== 'jump' && ability !== 'dodge' && ability !== 'dash';

/**
 * A declaration is complete only while the character owns the real art for it.
 * A move whose cels reach past the registered drawings (or a missing definition)
 * stays ungranted even if a catalog or a policy mentions it.
 */
function completeGrant(character: CharacterId, ability: VoluntaryAbility, catalog: MoveCatalog): boolean {
  if (!isAttack(ability)) return true;
  const move = catalog[ability];
  if (!move) return false;
  const limit = characterPoseLimit(character);
  return move.cels.every(cel => cel.pose <= limit);
}

/** Whether a granted attack may legally start now, including the existing cancel/buffer corridor. */
function attackEligible(state: Fight, seat: Seat, ability: Attack, catalog: MoveCatalog): boolean {
  const p = state[seatSlot[seat]], rt = seatRuntime(state, seat);
  if (p.blocking) return false;
  if (GROUND_ONLY_ATTACKS.includes(ability) && p.y !== 0) return false;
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
 */
export class AbilityGate {
  private readonly catalog: () => MoveCatalog;
  constructor(catalog: () => MoveCatalog = () => baselineMoves) { this.catalog = catalog; }

  /** Declared and art-complete abilities of one character, in declaration order. */
  granted(character: CharacterId): readonly VoluntaryAbility[] {
    return CHARACTER_VOLUNTARY_GRANTS[character].filter(ability => completeGrant(character, ability, this.catalog()));
  }

  /** Live eligibility of one ability for a seat; grants are checked separately. */
  eligible(state: Fight, seat: Seat, ability: VoluntaryAbility): boolean {
    if (state.phase !== 'fighting' || state.ending || state.transfer?.victim === seatSlot[seat]) return false;
    const p: Fighter = state[seatSlot[seat]];
    if (p.hp <= 0 || p.stun > 0 || p.reaction || p.dash) return false;
    if (ability === 'walk') return p.y === 0 && !p.action && !p.blocking && !p.crouch && p.dodge <= 0;
    if (ability === 'block') return p.y === 0 && !p.action && p.dodge <= 0;
    if (ability === 'dash') return dashAvailable(state, seat);
    if (ability === 'jump') return p.y === 0 && !p.action && p.dodge <= 0;
    if (ability === 'dodge') return p.y === 0 && !p.action && p.dodge <= 0 && p.dodgeCooldown <= 0;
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

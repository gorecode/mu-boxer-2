import { combatData } from './combat-data.ts';
import { FIGHTERS, type FighterRegistry } from './fighters.ts';
import { moves as baselineMoves, strikeAt, type Box, type MoveCatalog } from './moves.ts';
import type { CharacterId, FighterView as Fighter } from './types.ts';

/**
 * Boxer's close standing-jab matchup calibration (#1134).
 *
 * The standard standing jab is an upright chest-height straight: its active
 * hit band starts at 420 and ends at 493. The runtime scale calibrations of
 * the short released fighters (#1134, #1160, #1171) raise their standing hurt tops
 * above that band — Grandma 457.92, Angelika ~567.22, Bandit 489.59 — so they
 * keep the ordinary high jab. An upright, grounded target whose standing
 * silhouette still ends below the band (an uncalibrated staging fixture)
 * receives the existing approved boxer-8 body-jab drawing and collides with
 * that same drawing's measured hurt envelope and the matching measured active
 * zone of `low`'s active cel. Its approved art, world scale and hurt geometry
 * stay untouched; the drawn body jab, its hurt geometry and the ordinary light
 * reaction stay aligned in both facings. Crouching, airborne, downed and
 * waking targets keep the standard high jab, so the crouch duck and the usual
 * knockdown rules stay unchanged.
 */
export const BOXER_BODY_JAB_POSE = 8;
/** The measured geometry of the reused approved body-jab drawing and its active zone. */
export const BOXER_BODY_JAB_GEOMETRY: Readonly<{ pose: number; hurt: readonly Box[]; hit: readonly Box[] }> = {
  pose: BOXER_BODY_JAB_POSE,
  hurt: combatData.geometry.boxer[BOXER_BODY_JAB_POSE] ?? [],
  hit: combatData.moves.low.cels[1]?.hit ?? [],
};
const BOXER_JAB_CONTACT_FLOOR = combatData.moves.jab.cels[1]?.hit[0]?.bottom ?? 420;

/** The Boxer body-jab drawing is live only during the standard jab's active strike window. */
export function boxerBodyJabPoseActive(f: Fighter, catalog: MoveCatalog = baselineMoves): boolean {
  return f.hp > 0 && !f.reaction && f.hurt <= 0 && f.y === 0 && f.action?.kind === 'jab' && strikeAt('jab', f.action.time, catalog) >= 0;
}

const standingEnvelope = (geometry: string): readonly Box[] | null => {
  if (geometry === 'boxer' || geometry === 'worker') return combatData.geometry.standing;
  if (geometry === 'officer') return combatData.geometry.officer;
  if (geometry === 'storyDummy') return combatData.geometry.storyDummy;
  if (geometry === 'animator') return combatData.geometry.animator;
  if (geometry === 'slider') return combatData.geometry.slider;
  if (geometry === 'grandma') return combatData.geometry.grandma;
  if (geometry === 'bandit') return combatData.geometry.bandit;
  if (geometry === 'angelika') return combatData.geometry.angelika;
  return null;
};

/** Standing silhouette top of one registered character's geometry family. */
export function fighterStandingTop(character: CharacterId, fighters: FighterRegistry = FIGHTERS): number {
  const geometry = fighters.descriptor(character).geometry;
  const envelope = standingEnvelope(geometry);
  return envelope && envelope.length ? Math.max(...envelope.map(box => box.top)) : Infinity;
}

/** Whether one seat is the upright short standing target the Boxer's close standing jab calibrates down to. */
export function boxerBodyJabCalibration(
  attacker: Fighter, defender: Fighter,
  attackerCharacter: CharacterId, defenderCharacter: CharacterId,
  catalog: MoveCatalog = baselineMoves, fighters: FighterRegistry = FIGHTERS,
): boolean {
  if (fighters.descriptor(attackerCharacter).geometry !== 'boxer' || !boxerBodyJabPoseActive(attacker, catalog)) return false;
  if (defender.crouch || defender.y !== 0 || defender.hp <= 0 || defender.reaction === 'down' || defender.reaction === 'getup') return false;
  return fighterStandingTop(defenderCharacter, fighters) < BOXER_JAB_CONTACT_FLOOR;
}

/** The same calibration decision for one slot of a live fight view. */
export function boxerBodyJabForSlot(
  state: { readonly player: Fighter; readonly worker: Fighter; readonly match: { readonly p1: CharacterId; readonly p2: CharacterId } },
  slot: 'player' | 'worker', catalog: MoveCatalog = baselineMoves, fighters: FighterRegistry = FIGHTERS,
): boolean {
  const opponent = slot === 'player' ? 'worker' : 'player';
  return boxerBodyJabCalibration(state[slot], state[opponent], state.match[slot === 'player' ? 'p1' : 'p2'], state.match[opponent === 'player' ? 'p1' : 'p2'], catalog, fighters);
}

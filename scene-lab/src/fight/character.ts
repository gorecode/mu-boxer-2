import { combatData } from './combat-data.ts';
import type { CharacterId, GetupPolicy } from './types.ts';

export const CHARACTER_IDS: readonly CharacterId[] = ['boxer', 'worker'];

/** Catalog starting vitals of a character; identical rules in either seat. */
export function characterHp(character: CharacterId): number {
  return combatData.fighters[character === 'boxer' ? 'player' : 'worker'].hp;
}

/**
 * Delayed wake-up policy of a character after a non-lethal knockdown: the Boxer keeps the
 * adopted getup, the Worker keeps the earlier wake-up. The rule follows the character,
 * so a seat swap never changes it.
 */
export function characterGetupPolicy(character: CharacterId): GetupPolicy | null {
  if (character !== 'boxer') return null;
  const { enabled, window, max, getup } = combatData.getup;
  return enabled ? { window, max, getup } : null;
}

import { FIGHTERS, fighterGetupPolicy, fighterIds, fighterRoster, fighterVitals, hasNamedPolicy, type FighterRegistry } from './fighters.ts';
import type { CharacterId, GetupPolicy, PressButton } from './types.ts';

/** Characters a player or the practice/versus selectors may choose; derived from the descriptor registry (#510). */
export const CHARACTER_IDS: readonly CharacterId[] = fighterRoster();

/**
 * Every registered fighter the practice seats may stage (#513): the roster
 * pickers keep their own audience, while the trainee and dummy seats of free
 * practice offer each registered character, the campaign Officer included.
 */
export const PRACTICE_IDS: readonly CharacterId[] = [...fighterIds()];

/**
 * Catalog starting vitals of a character; identical rules in either seat. The
 * values live in the combat catalog the descriptor's vitals slot names, so the
 * registry adds no numbers of its own.
 */
export function characterHp(character: CharacterId, source: FighterRegistry = FIGHTERS): number {
  return fighterVitals(character, source).hp;
}

/** Catalog walk speed of a character in arena px/s; identical rule in either seat and for every controller. */
export function characterWalkSpeed(character: CharacterId, source: FighterRegistry = FIGHTERS): number {
  return fighterVitals(character, source).walkSpeed;
}

/**
 * The human control contract of one character, derived from its descriptor: the
 * answered buttons, the mandatory defense and the optional one-shot capabilities
 * come straight from the declaration, and an idle-only fighter (the campaign
 * Officer) is a complete contract with no buttons and no optional capability.
 * `control` names the existing command path the seat rides.
 */
export interface HumanControlProfile {
  /** Which existing control path the seat rides: command recognizer and movement branch. */
  control: 'boxer' | 'worker';
  /** Mandatory ground locomotion speed in arena px/s; positive finite catalog data, independent of AI approach. */
  walkSpeed: number;
  /** Mandatory defense: holding block guards with the character's own defense. */
  block: boolean;
  /** Press buttons the seat's command recognizer answers to; empty means every request resolves to idle. */
  buttons: readonly PressButton[];
  /** Optional one-shot moves; `false` means the request fails safely without a hidden action. */
  jump: boolean;
  dodge: boolean;
}

/** Clear rejection of an absent or incomplete profile instead of a silently unplayable fighter. */
export function assertHumanProfile(character: string, profile?: Partial<HumanControlProfile>): HumanControlProfile {
  const complete = !!profile && Number.isFinite(profile.walkSpeed) && (profile.walkSpeed ?? 0) > 0 &&
    profile.block === true && !!profile.buttons?.length &&
    typeof profile.jump === 'boolean' && typeof profile.dodge === 'boolean';
  if (!complete) {
    throw new RangeError(`No complete human control profile for character "${character}": ground movement, defense and the answered buttons must be declared`);
  }
  return profile as HumanControlProfile;
}

/** The declared human control contract of a character; an unknown id is a named registry error. */
export function humanProfile(character: CharacterId, source: FighterRegistry = FIGHTERS): HumanControlProfile {
  const fighter = source.descriptor(character);
  return {
    control: fighter.control,
    walkSpeed: fighterVitals(character, source).walkSpeed,
    block: fighter.grants.includes('block'),
    buttons: fighter.commands,
    jump: fighter.grants.includes('jump'),
    dodge: fighter.grants.includes('dodge'),
  };
}

/**
 * Whether the character owns a real, named AI profile today. The generic
 * neutral policy is not a named one: a training or versus CPU dummy stays
 * refused for characters without a brain of their own, and a new character
 * stays AI-free until its own policy exists (#285).
 */
export function hasAiProfile(character: CharacterId, source: FighterRegistry = FIGHTERS): boolean {
  return hasNamedPolicy(character, source);
}

/**
 * Delayed wake-up policy of a character after a non-lethal knockdown: the Boxer keeps the
 * adopted get-up hold, everyone declared `natural` keeps the earlier wake-up. The rule
 * follows the character, so a seat swap never changes it.
 */
export function characterGetupPolicy(character: CharacterId, source: FighterRegistry = FIGHTERS): GetupPolicy | null {
  return fighterGetupPolicy(character, source);
}

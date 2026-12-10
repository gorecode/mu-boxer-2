import { combatData } from './combat-data.ts';
import type { CharacterId, GetupPolicy, PressButton } from './types.ts';

/** Characters a player or the practice/versus selectors may choose; the campaign Officer stays out. */
export const CHARACTER_IDS: readonly CharacterId[] = ['boxer', 'worker'];

/**
 * Catalog starting vitals of a character; identical rules in either seat. The
 * campaign-only Officer reuses the Worker's provisional catalog vitals until his own
 * approved parameters exist; this milestone changes no balance.
 */
export function characterHp(character: CharacterId): number {
  return combatData.fighters[character === 'boxer' ? 'player' : 'worker'].hp;
}

/** Catalog walk speed of a character in arena px/s; identical rule in either seat and for every controller. */
export function characterWalkSpeed(character: CharacterId): number {
  return combatData.fighters[character === 'boxer' ? 'player' : 'worker'].walk;
}

/**
 * The human control contract of one playable character. Ground movement, defense and the
 * answered buttons are mandatory; jump and dodge are optional capabilities that may differ.
 * "Any non-boxer behaves like the worker" is not a profile: every roster character declares its own.
 */
export interface HumanControlProfile {
  /** Mandatory ground locomotion speed in arena px/s; positive finite catalog data, independent of AI approach. */
  walkSpeed: number;
  /** Mandatory defense: holding block guards with the character's own defense. */
  block: boolean;
  /** Press buttons the seat's command recognizer answers to. */
  buttons: readonly PressButton[];
  /** Optional one-shot moves; `false` means the request fails safely without a hidden action. */
  jump: boolean;
  dodge: boolean;
}

/** One entry per character; the exhaustive key set makes a roster addition demand a profile. */
const HUMAN_PROFILES: Record<CharacterId, HumanControlProfile> = {
  boxer: { walkSpeed: characterWalkSpeed('boxer'), block: true, buttons: ['light', 'heavy', 'leadKick', 'rearKick'], jump: true, dodge: true },
  worker: { walkSpeed: characterWalkSpeed('worker'), block: true, buttons: ['light', 'heavy', 'leadKick', 'rearKick'], jump: false, dodge: false },
  // Campaign-only opponent: he answers no human seat and no selector; the empty button
  // list makes an accidental human profile request fail loudly instead of inventing control.
  officer: { walkSpeed: characterWalkSpeed('officer'), block: true, buttons: [], jump: false, dodge: false },
};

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

/** The declared human control contract of a character; throws when the profile is missing or incomplete. */
export function humanProfile(character: CharacterId): HumanControlProfile {
  return assertHumanProfile(character, HUMAN_PROFILES[character]);
}

/**
 * Roster characters that own a real AI profile today. The exhaustive list keeps
 * the "no AI" answer honest: a dummy seat never borrows another character's
 * brain, and a new character stays AI-free until its own brain exists (#285).
 */
const AI_PROFILES: readonly CharacterId[] = ['worker', 'officer'];

/** Whether the character has a real AI profile; the free-practice dummy refuses the AI mode otherwise. */
export function hasAiProfile(character: CharacterId): boolean {
  return AI_PROFILES.includes(character);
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

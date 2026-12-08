/**
 * Pure vocabulary and seat-assignment helpers for the pair input adapter.
 *
 * `Seat` belongs to a player; a device is one input source. Keyboard groups of
 * the shared keyboard are separate sources, so one keyboard can own both seats
 * through its two groups, while one gamepad is one device and never owns two.
 *
 * The group layouts come from the settings defaults in `game/controls.ts`; a
 * live adapter receives the saved profiles through its host instead of this
 * static table.
 */
import type { Seat } from '../fight/types.ts';
import {
  DEFAULT_KEYBOARD_P1,
  DEFAULT_KEYBOARD_P2,
  DEFAULT_PAD_PROFILE,
  KEYBOARD_ACTIONS,
  keyboardCodeMap,
  normalizeKeyboardProfile,
  normalizePadProfile,
  type KeyboardAction,
  type KeyboardProfile,
  type PadProfile,
} from '../game/controls.ts';

/** Keyboard actions both seats use; special moves stay in the model. */
export type PairAction = KeyboardAction;

export type PairKeyboardGroup = 'keys-p1' | 'keys-p2';

/** Flat `code → action` tables the static defaults produce. */
const p1Keys = keyboardCodeMap(DEFAULT_KEYBOARD_P1);
const p2Keys = keyboardCodeMap(DEFAULT_KEYBOARD_P2);

/**
 * P1 keyboard group: the current solo layout. Arrow aliases stay in PvE
 * (`fight/device-input.ts`) and belong to P2 only when two keyboard seats play.
 */
export const P1_KEYS: Readonly<Record<string, PairAction>> = p1Keys;

/**
 * P2 keyboard group: arrows plus the physical numpad cluster as the primary
 * layout — hands on the top corners, feet on the bottom corners, block in the
 * middle. Bindings are `KeyboardEvent.code`, so `Numpad7` stays light whatever
 * NumLock prints for its `key` (W3C UI Events code §3.4); the top digit row
 * keeps the old order as a fallback for keyboards without a numpad, and
 * `Numpad1` is deliberately a different action from `Digit1`.
 */
export const P2_KEYS: Readonly<Record<string, PairAction>> = p2Keys;

export const KEY_GROUPS: Readonly<Record<PairKeyboardGroup, Readonly<Record<string, PairAction>>>> = {
  'keys-p1': P1_KEYS,
  'keys-p2': P2_KEYS,
};

export const KEYBOARD_GROUPS: readonly PairKeyboardGroup[] = ['keys-p1', 'keys-p2'];

/** Profile lookup the adapter uses; hosts hand it the saved settings snapshot. */
export type PairKeyGroups = Readonly<Record<PairKeyboardGroup, Readonly<Record<string, PairAction>>>>;

export const defaultKeyGroups = (): PairKeyGroups => KEY_GROUPS;

/** The saved seat profiles as the adapter's group tables. */
export const keyGroupsOfProfiles = (profiles: { p1: KeyboardProfile; p2: KeyboardProfile }): PairKeyGroups => ({
  'keys-p1': keyboardCodeMap(normalizeKeyboardProfile(profiles.p1, DEFAULT_KEYBOARD_P1)),
  'keys-p2': keyboardCodeMap(normalizeKeyboardProfile(profiles.p2, DEFAULT_KEYBOARD_P2)),
});

/** The saved pad layouts as the adapter's per-seat mapping tables. */
export type PairPadProfiles = Readonly<Record<Seat, PadProfile>>;

export const defaultPadProfiles = (): PairPadProfiles => ({ p1: DEFAULT_PAD_PROFILE, p2: DEFAULT_PAD_PROFILE });

export const padProfilesOf = (profiles: { p1: PadProfile; p2: PadProfile }): PairPadProfiles => ({
  p1: normalizePadProfile(profiles.p1, DEFAULT_PAD_PROFILE),
  p2: normalizePadProfile(profiles.p2, DEFAULT_PAD_PROFILE),
});

/**
 * One input source: a keyboard group of the shared keyboard, an individual pad,
 * or the screen's own touch panel. The panel is a single device: one screen
 * drives one seat (#455).
 */
export type PairDeviceId = { kind: 'keys'; group: PairKeyboardGroup } | { kind: 'pad'; uid: number } | { kind: 'touch' };

/** Stable identity key; equal `Gamepad.id` strings are different devices. */
export const deviceKey = (device: PairDeviceId): string =>
  device.kind === 'keys' ? device.group : device.kind === 'pad' ? `pad:${device.uid}` : 'touch';

export const devicesEqual = (a: PairDeviceId | null, b: PairDeviceId | null): boolean =>
  a !== null && b !== null && deviceKey(a) === deviceKey(b);

export const SEATS: readonly Seat[] = ['p1', 'p2'];

/** MK-style local join: a deliberate press takes the first free slot. */
export const freeSeat = (occupied: readonly Seat[]): Seat | null =>
  SEATS.find(seat => !occupied.includes(seat)) ?? null;

export const keyboardGroupOf = (code: string): PairKeyboardGroup | null =>
  KEYBOARD_GROUPS.find(group => code in KEY_GROUPS[group]) ?? null;

export interface KeyBinding { group: PairKeyboardGroup; action: PairAction }

export const keyboardActionOf = (groups: PairKeyGroups, code: string): KeyBinding | null => {
  const group = KEYBOARD_GROUPS.find(candidate => code in groups[candidate]);
  return group ? { group, action: groups[group][code] } : null;
};

export const keyboardAction = (code: string): KeyBinding | null => keyboardActionOf(KEY_GROUPS, code);

/** Full canonical action list, for hosts that enumerate bindings. */
export const PAIR_ACTIONS = KEYBOARD_ACTIONS;

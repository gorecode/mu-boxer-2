/**
 * Pure vocabulary and seat-assignment helpers for the pair input adapter.
 *
 * `Seat` belongs to a player; a device is one input source. Keyboard groups of
 * the shared keyboard are separate sources, so one keyboard can own both seats
 * through its two groups, while one gamepad is one device and never owns two.
 */
import type { Seat } from '../fight/types.ts';

/** Keyboard actions both seats use; special moves stay in the model. */
export type PairAction =
  | 'left' | 'right' | 'up' | 'down' | 'block'
  | 'light' | 'heavy' | 'leadKick' | 'rearKick' | 'jump' | 'dodge';

export type PairKeyboardGroup = 'keys-p1' | 'keys-p2';

/**
 * P1 keyboard group: the current solo layout. Arrow aliases stay in PvE
 * (`fight/device-input.ts`) and belong to P2 only when two keyboard seats play.
 */
export const P1_KEYS: Readonly<Record<string, PairAction>> = {
  KeyA: 'left', KeyD: 'right', KeyS: 'down', KeyW: 'up', Space: 'jump',
  KeyJ: 'light', KeyK: 'heavy', KeyL: 'block', KeyU: 'dodge', KeyN: 'leadKick', KeyM: 'rearKick',
};

/**
 * P2 keyboard group: arrows plus the physical numpad cluster as the primary
 * layout — hands on the top corners, feet on the bottom corners, block in the
 * middle. Bindings are `KeyboardEvent.code`, so `Numpad7` stays light whatever
 * NumLock prints for its `key` (W3C UI Events code §3.4); the top digit row
 * keeps the old order as a fallback for keyboards without a numpad, and
 * `Numpad1` is deliberately a different action from `Digit1`.
 */
export const P2_KEYS: Readonly<Record<string, PairAction>> = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down', ArrowUp: 'up',
  Numpad7: 'light', Numpad9: 'heavy', Numpad1: 'leadKick', Numpad3: 'rearKick',
  Numpad5: 'block', Numpad0: 'jump', NumpadDecimal: 'dodge',
  Digit1: 'light', Digit2: 'heavy', Digit3: 'leadKick', Digit4: 'rearKick',
  Digit5: 'block', Digit6: 'jump', Digit7: 'dodge',
};

export const KEY_GROUPS: Readonly<Record<PairKeyboardGroup, Readonly<Record<string, PairAction>>>> = {
  'keys-p1': P1_KEYS,
  'keys-p2': P2_KEYS,
};

export const KEYBOARD_GROUPS: readonly PairKeyboardGroup[] = ['keys-p1', 'keys-p2'];

/** One input source: a keyboard group of the shared keyboard or an individual pad. */
export type PairDeviceId = { kind: 'keys'; group: PairKeyboardGroup } | { kind: 'pad'; uid: number };

/** Stable identity key; equal `Gamepad.id` strings are different devices. */
export const deviceKey = (device: PairDeviceId): string =>
  device.kind === 'keys' ? device.group : `pad:${device.uid}`;

export const devicesEqual = (a: PairDeviceId | null, b: PairDeviceId | null): boolean =>
  a !== null && b !== null && deviceKey(a) === deviceKey(b);

export const SEATS: readonly Seat[] = ['p1', 'p2'];

/** MK-style local join: a deliberate press takes the first free slot. */
export const freeSeat = (occupied: readonly Seat[]): Seat | null =>
  SEATS.find(seat => !occupied.includes(seat)) ?? null;

export const keyboardGroupOf = (code: string): PairKeyboardGroup | null =>
  KEYBOARD_GROUPS.find(group => code in KEY_GROUPS[group]) ?? null;

export interface KeyBinding { group: PairKeyboardGroup; action: PairAction }

export const keyboardAction = (code: string): KeyBinding | null => {
  const group = keyboardGroupOf(code);
  return group ? { group, action: KEY_GROUPS[group][code] } : null;
};

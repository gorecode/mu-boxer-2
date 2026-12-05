/**
 * Keyboard control profiles of the versioned settings snapshot: defaults,
 * validation, conflict checks and display labels. Pure data and strings —
 * no DOM and no storage, so `settings.ts` stays the only snapshot owner and
 * the browser adapters read these helpers through their hosts.
 *
 * Codes are physical `KeyboardEvent.code` values: RU/EN layouts and NumLock
 * never change an assignment. Special moves stay semantic in the fight model;
 * a profile assigns directions and the shared combat actions only.
 */
import type { GuideButton } from '../fight/move-guide.ts';

/** Combat actions one keyboard profile assigns; both seats share this list. */
export type KeyboardAction =
  | 'left' | 'right' | 'up' | 'down' | 'block'
  | 'light' | 'heavy' | 'leadKick' | 'rearKick' | 'jump' | 'dodge';

export const KEYBOARD_ACTIONS: readonly KeyboardAction[] = [
  'left', 'right', 'up', 'down', 'block',
  'light', 'heavy', 'leadKick', 'rearKick', 'jump', 'dodge',
];

/** One seat profile: the primary code of every action first, legacy aliases after. */
export type KeyboardProfile = Readonly<Record<KeyboardAction, readonly string[]>>;

/** P1 seat and solo layout: WASD hands, Space feet, J/K/L/U/N/M actions, no arrows. */
export const DEFAULT_KEYBOARD_P1: KeyboardProfile = {
  left: ['KeyA'], right: ['KeyD'], up: ['KeyW'], down: ['KeyS'],
  block: ['KeyL'], light: ['KeyJ'], heavy: ['KeyK'],
  leadKick: ['KeyN'], rearKick: ['KeyM'], jump: ['Space'], dodge: ['KeyU'],
};

/**
 * P2 seat: arrow directions plus the physical numpad cluster as the primary
 * layout, and the top digit row keeps the old order as a fallback for
 * keyboards without a numpad.
 */
export const DEFAULT_KEYBOARD_P2: KeyboardProfile = {
  left: ['ArrowLeft'], right: ['ArrowRight'], up: ['ArrowUp'], down: ['ArrowDown'],
  block: ['Numpad5', 'Digit5'], light: ['Numpad7', 'Digit1'], heavy: ['Numpad9', 'Digit2'],
  leadKick: ['Numpad1', 'Digit3'], rearKick: ['Numpad3', 'Digit4'],
  jump: ['Numpad0', 'Digit6'], dodge: ['NumpadDecimal', 'Digit7'],
};

/** Solo keeps the old arrow aliases while no profile action claims those codes. */
export const SOLO_ARROW_ALIASES: Readonly<Record<string, KeyboardAction>> = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
};

/** System commands keep their keys: pause, exit and the solo restart path. */
export const RESERVED_CODES: readonly string[] = ['Escape', 'KeyP', 'KeyR'];

export const isReservedCode = (code: string): boolean => RESERVED_CODES.includes(code);

/** Physical codes are alphanumeric words; anything else is corrupt storage. */
const CODE_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,31}$/;

export const isKeyboardAction = (value: unknown): value is KeyboardAction =>
  typeof value === 'string' && (KEYBOARD_ACTIONS as readonly string[]).includes(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Accepts only well-formed codes and only known actions: an entry that fails
 * falls to the same seat's default for that action, duplicate codes resolve
 * first-wins so one code never drives two actions, and every action keeps at
 * least one code.
 */
export function normalizeKeyboardProfile(value: unknown, fallback: KeyboardProfile): KeyboardProfile {
  const result = {} as Record<KeyboardAction, string[]>;
  const used = new Set<string>();
  for (const action of KEYBOARD_ACTIONS) {
    const raw = isRecord(value) ? value[action] : undefined;
    const codes = Array.isArray(raw) ? raw : [];
    const clean: string[] = [];
    for (const code of codes) {
      if (typeof code !== 'string' || !CODE_PATTERN.test(code) || isReservedCode(code)) continue;
      if (used.has(code) || clean.includes(code)) continue;
      used.add(code);
      clean.push(code);
    }
    if (clean.length === 0) {
      // The action stores nothing usable: restore the seat's full default list,
      // skipping codes an explicit entry already claimed, and keep at least one.
      for (const candidate of fallback[action]) {
        if (used.has(candidate) || clean.includes(candidate)) continue;
        clean.push(candidate);
      }
      if (clean.length === 0) {
        for (const candidate of KEYBOARD_ACTIONS.flatMap(id => fallback[id])) {
          if (used.has(candidate)) continue;
          clean.push(candidate);
          break;
        }
      }
    }
    for (const code of clean) used.add(code);
    result[action] = clean;
  }
  return result;
}

/** Flat `code → action` lookup of one profile; the map is unambiguous by construction. */
export function keyboardCodeMap(profile: KeyboardProfile): Record<string, KeyboardAction> {
  const map: Record<string, KeyboardAction> = {};
  for (const action of KEYBOARD_ACTIONS) {
    for (const code of profile[action]) map[code] = action;
  }
  return map;
}

/** Solo bindings: the P1 profile plus the legacy arrow aliases that stay free. */
export function soloKeyBindings(profile: KeyboardProfile): Record<string, KeyboardAction> {
  const map = keyboardCodeMap(profile);
  for (const [code, action] of Object.entries(SOLO_ARROW_ALIASES)) {
    if (!(code in map)) map[code] = action;
  }
  return map;
}

export type KeyboardSeat = 'p1' | 'p2';

/** The two keyboard groups of the shared keyboard, as the pair adapter reads them. */
export function seatKeyGroups(controls: { keyboard: { p1: KeyboardProfile; p2: KeyboardProfile } }): {
  'keys-p1': Record<string, KeyboardAction>;
  'keys-p2': Record<string, KeyboardAction>;
} {
  return {
    'keys-p1': keyboardCodeMap(controls.keyboard.p1),
    'keys-p2': keyboardCodeMap(controls.keyboard.p2),
  };
}

export type AssignmentConflict =
  | { kind: 'same'; seat: KeyboardSeat; action: KeyboardAction; empties: boolean }
  | { kind: 'other'; seat: KeyboardSeat; action: KeyboardAction; empties: boolean };

export interface Assignment {
  seat: KeyboardSeat;
  action: KeyboardAction;
  code: string;
}

const otherSeat = (seat: KeyboardSeat): KeyboardSeat => (seat === 'p1' ? 'p2' : 'p1');

const actionOf = (profile: KeyboardProfile, code: string): KeyboardAction | undefined =>
  KEYBOARD_ACTIONS.find(action => profile[action].includes(code));

const loneCode = (profile: KeyboardProfile, action: KeyboardAction, code: string): boolean =>
  profile[action].length === 1 && profile[action][0] === code;

/**
 * What the requested assignment would run into: the action of the same profile
 * or of the other keyboard seat that already holds the code, and whether that
 * action would lose its last key. A code the action itself already owns is
 * no conflict at all.
 */
export function assignmentConflict(
  controls: { keyboard: { p1: KeyboardProfile; p2: KeyboardProfile } },
  seat: KeyboardSeat,
  action: KeyboardAction,
  code: string,
): AssignmentConflict | null {
  if (controls.keyboard[seat][action][0] === code) return null;
  const holder = actionOf(controls.keyboard[seat], code);
  if (holder && holder !== action) {
    return { kind: 'same', seat, action: holder, empties: loneCode(controls.keyboard[seat], holder, code) };
  }
  const other = otherSeat(seat);
  const foreign = actionOf(controls.keyboard[other], code);
  if (foreign) {
    return { kind: 'other', seat: other, action: foreign, empties: loneCode(controls.keyboard[other], foreign, code) };
  }
  return null;
}

/**
 * The narrow settings patch that gives `code` to `action` of `seat`: the code
 * leaves every other action of the same profile and, when the caller decided
 * to override, the other keyboard profile too. The second seat only appears in
 * the patch when its bindings actually change.
 */
export function applyKeyboardAssignment(
  controls: { keyboard: { p1: KeyboardProfile; p2: KeyboardProfile }; gamepad?: unknown },
  seat: KeyboardSeat,
  action: KeyboardAction,
  code: string,
): { keyboard: { p1?: KeyboardProfile; p2?: KeyboardProfile } } {
  const move = (profile: KeyboardProfile): KeyboardProfile => {
    const next = { ...profile } as Record<KeyboardAction, readonly string[]>;
    for (const other of KEYBOARD_ACTIONS) {
      if (other !== action && next[other].includes(code)) {
        next[other] = next[other].filter(candidate => candidate !== code);
      }
    }
    next[action] = [code];
    return next;
  };
  const patch: { keyboard: { p1?: KeyboardProfile; p2?: KeyboardProfile } } = {
    keyboard: { [seat]: move(controls.keyboard[seat]) },
  };
  const other = otherSeat(seat);
  if (actionOf(controls.keyboard[other], code)) {
    const moved = { ...controls.keyboard[other] } as Record<KeyboardAction, readonly string[]>;
    for (const foreign of KEYBOARD_ACTIONS) {
      if (moved[foreign].includes(code)) moved[foreign] = moved[foreign].filter(candidate => candidate !== code);
    }
    patch.keyboard[other] = moved;
  }
  return patch;
}

const CODE_LABELS: Readonly<Record<string, string>> = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
  Space: 'Space', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace',
  Numpad0: 'Num 0', Numpad1: 'Num 1', Numpad2: 'Num 2', Numpad3: 'Num 3', Numpad4: 'Num 4',
  Numpad5: 'Num 5', Numpad6: 'Num 6', Numpad7: 'Num 7', Numpad8: 'Num 8', Numpad9: 'Num 9',
  NumpadDecimal: 'Num .', NumpadAdd: 'Num +', NumpadSubtract: 'Num −',
  NumpadMultiply: 'Num *', NumpadDivide: 'Num /', NumpadEnter: 'Num Enter',
  Minus: '−', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backquote: '`',
};

/** Physical label of one code; letters and digits are already layout-independent. */
export const keyLabel = (code: string): string => {
  const known = CODE_LABELS[code];
  if (known !== undefined) return known;
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
};

/** Button keycaps of one profile: the primary code of each guide button. */
export function keyboardButtonLabels(profile: KeyboardProfile): Record<GuideButton, string> {
  const buttons: GuideButton[] = ['light', 'heavy', 'leadKick', 'rearKick', 'block'];
  const fallback: Record<GuideButton, string> = { light: 'J', heavy: 'K', leadKick: 'N', rearKick: 'M', block: 'L' };
  return Object.fromEntries(buttons.map(button => {
    const code = profile[button][0];
    return [button, code ? keyLabel(code) : fallback[button]];
  })) as Record<GuideButton, string>;
}

/** Profiles are equal when every action holds the same codes in the same order. */
export function keyboardProfilesEqual(a: KeyboardProfile, b: KeyboardProfile): boolean {
  return KEYBOARD_ACTIONS.every(action =>
    a[action].length === b[action].length && a[action].every((code, index) => code === b[action][index]),
  );
}

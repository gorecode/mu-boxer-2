/**
 * Control profiles of the versioned settings snapshot: keyboard and gamepad
 * defaults, validation, conflict checks and display labels. Pure data,
 * numbers and strings — no DOM and no storage, so `settings.ts` stays the
 * only snapshot owner and the browser adapters read these helpers through
 * their hosts.
 *
 * Keyboard codes are physical `KeyboardEvent.code` values: RU/EN layouts and
 * NumLock never change an assignment. Pad profiles address Standard-mapping
 * button indexes: the seat owns the profile, so reconnecting or reordering
 * devices never moves an assignment. Special moves stay semantic in the
 * fight model; a profile assigns directions and the shared combat actions only.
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
 * least one code. Explicit entries claim their codes first; the defaults are
 * restored only after, so a patch that moves a code between actions survives
 * normalization.
 */
export function normalizeKeyboardProfile(value: unknown, fallback: KeyboardProfile): KeyboardProfile {
  const raw = isRecord(value) ? value : {};
  const used = new Set<string>();
  const explicit = new Map<KeyboardAction, string[]>();
  for (const action of KEYBOARD_ACTIONS) {
    const codes = Array.isArray(raw[action]) ? raw[action] : [];
    const clean: string[] = [];
    for (const code of codes) {
      if (typeof code !== 'string' || !CODE_PATTERN.test(code) || isReservedCode(code)) continue;
      if (used.has(code) || clean.includes(code)) continue;
      used.add(code);
      clean.push(code);
    }
    explicit.set(action, clean);
  }
  const result = {} as Record<KeyboardAction, string[]>;
  for (const action of KEYBOARD_ACTIONS) {
    let clean = explicit.get(action)!;
    if (clean.length === 0) {
      // The action stores nothing usable: restore the seat's full default list,
      // skipping codes an explicit entry already claimed, and keep at least one.
      clean = [];
      for (const candidate of fallback[action]) {
        if (used.has(candidate) || clean.includes(candidate)) continue;
        used.add(candidate);
        clean.push(candidate);
      }
      if (clean.length === 0) {
        for (const candidate of KEYBOARD_ACTIONS.flatMap(id => fallback[id])) {
          if (used.has(candidate)) continue;
          used.add(candidate);
          clean.push(candidate);
          break;
        }
      }
    }
    result[action] = clean;
  }
  return result;
}

/**
 * Joint normalization of both keyboard seats: one physical code never drives
 * P1 and P2 at the same time, whatever the source — a stored collision, a
 * per-seat reset or an explicit handover patch. Explicit entries claim their
 * codes in `priority` order first; an action left without any code is then
 * repaired from its own seat fallback and, as the last resort, from the other
 * seat's fallback, so both actions keep a working key. A merge passes the
 * untouched seat first, so a reset never reclaims an assignment the user did
 * not explicitly hand over; a load passes P1 first for a deterministic split.
 */
export function normalizeKeyboardPair(
  raw: { p1: unknown; p2: unknown },
  fallback: { p1: KeyboardProfile; p2: KeyboardProfile },
  priority: readonly KeyboardSeat[],
): { p1: KeyboardProfile; p2: KeyboardProfile } {
  const used = new Set<string>();
  const claims = {} as Record<KeyboardSeat, Record<KeyboardAction, string[]>>;
  for (const seat of priority) {
    const source = isRecord(raw[seat]) ? raw[seat] : {};
    const seatClaims = {} as Record<KeyboardAction, string[]>;
    for (const action of KEYBOARD_ACTIONS) {
      const codes = Array.isArray(source[action]) ? source[action] : [];
      const clean: string[] = [];
      for (const code of codes) {
        if (typeof code !== 'string' || !CODE_PATTERN.test(code) || isReservedCode(code)) continue;
        if (used.has(code) || clean.includes(code)) continue;
        used.add(code);
        clean.push(code);
      }
      seatClaims[action] = clean;
    }
    claims[seat] = seatClaims;
  }
  const repaired = {} as Record<KeyboardSeat, KeyboardProfile>;
  for (const seat of priority) {
    const other = seat === 'p1' ? 'p2' : 'p1';
    const seatFallback = fallback[seat];
    const profile = {} as Record<KeyboardAction, string[]>;
    for (const action of KEYBOARD_ACTIONS) {
      if (claims[seat][action].length > 0) {
        profile[action] = claims[seat][action];
        continue;
      }
      const restored: string[] = [];
      for (const candidate of seatFallback[action]) {
        if (used.has(candidate) || restored.includes(candidate)) continue;
        used.add(candidate);
        restored.push(candidate);
      }
      if (restored.length === 0) {
        const pools = [
          KEYBOARD_ACTIONS.flatMap(id => seatFallback[id]),
          KEYBOARD_ACTIONS.flatMap(id => fallback[other][id]),
        ];
        for (const pool of pools) {
          for (const candidate of pool) {
            if (used.has(candidate)) continue;
            used.add(candidate);
            restored.push(candidate);
            break;
          }
          if (restored.length > 0) break;
        }
      }
      profile[action] = restored;
    }
    repaired[seat] = profile as KeyboardProfile;
  }
  return { p1: repaired.p1!, p2: repaired.p2! };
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

const sameKeyboardHolder = (
  left: AssignmentConflict | null | undefined,
  right: AssignmentConflict | null,
): boolean => {
  if (!left && !right) return true;
  if (!left || !right) return false;
  return left.kind === right.kind && left.seat === right.seat && left.action === right.action;
};

/** One remap of a single keyboard binding, applied to whatever profiles are current. */
export interface KeyboardRemap {
  seat: KeyboardSeat;
  action: KeyboardAction;
  code: string;
  /** Conflict the user approved in this tab, if the capture needed an override. */
  approved?: AssignmentConflict | null;
}

export type KeyboardRemapResult =
  | { ok: true; patch: { keyboard: { p1?: KeyboardProfile; p2?: KeyboardProfile } } }
  | { ok: false; reason: 'reserved' | 'conflict' | 'holder-changed' | 'empties'; conflict: AssignmentConflict | null };

/**
 * Applies one remap to the profiles that are current at commit time. A free
 * code binds immediately. A conflict needs the same holder the user approved;
 * a changed holder is refused so the override can be reconfirmed. Taking the
 * holder's last key stays refused.
 */
export function applyKeyboardRemap(
  controls: { keyboard: { p1: KeyboardProfile; p2: KeyboardProfile } },
  remap: KeyboardRemap,
): KeyboardRemapResult {
  if (isReservedCode(remap.code) || !CODE_PATTERN.test(remap.code)) {
    return { ok: false, reason: 'reserved', conflict: null };
  }
  const conflict = assignmentConflict(controls, remap.seat, remap.action, remap.code);
  if (conflict && !remap.approved) {
    return { ok: false, reason: conflict.empties ? 'empties' : 'conflict', conflict };
  }
  if (conflict && !sameKeyboardHolder(remap.approved, conflict)) {
    return { ok: false, reason: 'holder-changed', conflict };
  }
  if (conflict?.empties) return { ok: false, reason: 'empties', conflict };
  return { ok: true, patch: applyKeyboardAssignment(controls, remap.seat, remap.action, remap.code) };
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
  const buttons: GuideButton[] = ['light', 'heavy', 'leadKick', 'rearKick', 'block', 'dodge'];
  const fallback: Record<GuideButton, string> = { light: 'J', heavy: 'K', leadKick: 'N', rearKick: 'M', block: 'L', dodge: 'U' };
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

/**
 * Combat actions one pad profile assigns. Stick/D-pad directions and the
 * system buttons (Back, Menu/pause) keep their physical places and are not
 * part of a profile; the Standard button indexes below are the only ones a
 * capture can claim.
 */
export type PadCombatAction =
  | 'light' | 'heavy' | 'leadKick' | 'rearKick' | 'block' | 'jump' | 'dodge';

export const PAD_COMBAT_ACTIONS: readonly PadCombatAction[] = [
  'light', 'heavy', 'leadKick', 'rearKick', 'block', 'jump', 'dodge',
];

/** One seat profile: the primary physical button of every action first, aliases after. */
export type PadProfile = Readonly<Record<PadCombatAction, readonly number[]>>;

/**
 * The shipped MK-like layout both seats start with: face buttons for the
 * hands, bumpers for block, triggers for the feet. Block keeps both bumpers —
 * the second is an alias, exactly like a second keyboard code.
 */
export const DEFAULT_PAD_PROFILE: PadProfile = {
  light: [0], heavy: [2], leadKick: [1], rearKick: [3], block: [4, 5], jump: [6], dodge: [7],
};

/**
 * The fixed menu layer: confirm and back sit on the physical Standard South
 * and East buttons whatever a seat profile assigns elsewhere. Menu readers
 * feed this profile to menus, overlays and cutscene paging; only combat
 * sampling swaps it for a seat profile, and that flip keeps buttons held at
 * the previous read waiting for a release while a fresh front acts at once.
 */
export const MENU_PAD_PROFILE: PadProfile = {
  light: [0], heavy: [2], leadKick: [1], rearKick: [3], block: [4, 5], jump: [6], dodge: [7],
};

/** Standard buttons a combat action may claim; 8 (Back) and 9 (Menu) stay system. */
export const PAD_ASSIGNABLE_BUTTONS: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7];

export const isAssignablePadButton = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 7;

/**
 * Accepts only known actions and assignable buttons: an entry that fails
 * falls to the same seat's default for that action, duplicate buttons resolve
 * first-wins so one button never drives two actions, and every action keeps
 * at least one button. Explicit entries claim their buttons first; the
 * defaults are restored only after, so a patch that moves a button between
 * actions survives normalization.
 */
export function normalizePadProfile(value: unknown, fallback: PadProfile): PadProfile {
  const raw = isRecord(value) ? value : {};
  const used = new Set<number>();
  const explicit = new Map<PadCombatAction, number[]>();
  for (const action of PAD_COMBAT_ACTIONS) {
    const buttons = Array.isArray(raw[action]) ? raw[action] : [];
    const clean: number[] = [];
    for (const button of buttons) {
      if (!isAssignablePadButton(button)) continue;
      if (used.has(button) || clean.includes(button)) continue;
      used.add(button);
      clean.push(button);
    }
    explicit.set(action, clean);
  }
  const result = {} as Record<PadCombatAction, number[]>;
  for (const action of PAD_COMBAT_ACTIONS) {
    let clean = explicit.get(action)!;
    if (clean.length === 0) {
      // The action stores nothing usable: restore the seat's full default list,
      // skipping buttons an explicit entry already claimed, and keep at least one.
      clean = [];
      for (const candidate of fallback[action]) {
        if (used.has(candidate) || clean.includes(candidate)) continue;
        used.add(candidate);
        clean.push(candidate);
      }
      if (clean.length === 0) {
        for (const candidate of PAD_ASSIGNABLE_BUTTONS) {
          if (used.has(candidate)) continue;
          used.add(candidate);
          clean.push(candidate);
          break;
        }
      }
    }
    result[action] = clean;
  }
  return result;
}

/** Flat `button → action` lookup of one profile; the map is unambiguous by construction. */
export function padButtonMap(profile: PadProfile): Record<number, PadCombatAction> {
  const map: Record<number, PadCombatAction> = {};
  for (const action of PAD_COMBAT_ACTIONS) {
    for (const button of profile[action]) map[button] = action;
  }
  return map;
}

export interface PadAssignmentConflict {
  /** The action of the same profile that already holds the button. */
  action: PadCombatAction;
  /** True when that action would lose its last button. */
  empties: boolean;
}

const padActionOf = (profile: PadProfile, button: number): PadCombatAction | undefined =>
  PAD_COMBAT_ACTIONS.find(action => profile[action].includes(button));

const loneButton = (profile: PadProfile, action: PadCombatAction, button: number): boolean =>
  profile[action].length === 1 && profile[action][0] === button;

/**
 * What the requested assignment would run into inside this profile. Pads are
 * separate devices, so seats never conflict: the same physical button can sit
 * on both pads without stealing anything.
 */
export function padAssignmentConflict(
  profile: PadProfile,
  action: PadCombatAction,
  button: number,
): PadAssignmentConflict | null {
  if (profile[action][0] === button) return null;
  const holder = padActionOf(profile, button);
  if (holder && holder !== action) return { action: holder, empties: loneButton(profile, holder, button) };
  return null;
}

/**
 * The new profile that gives `button` to `action`: the button leaves every
 * other action of the same profile. The caller decides about a conflict
 * beforehand, exactly like the keyboard override.
 */
export function applyPadAssignment(profile: PadProfile, action: PadCombatAction, button: number): PadProfile {
  const next = { ...profile } as Record<PadCombatAction, readonly number[]>;
  for (const other of PAD_COMBAT_ACTIONS) {
    if (other !== action && next[other].includes(button)) {
      next[other] = next[other].filter(candidate => candidate !== button);
    }
  }
  next[action] = [button];
  return next;
}

/** One remap of a single pad button, applied to the profile that is current at commit. */
export interface PadRemap {
  action: PadCombatAction;
  button: number;
  approved?: PadAssignmentConflict | null;
}

export type PadRemapResult =
  | { ok: true; profile: PadProfile }
  | { ok: false; reason: 'invalid' | 'conflict' | 'holder-changed'; conflict: PadAssignmentConflict | null };

/**
 * Applies one pad remap to the seat profile that is current at commit time.
 * A changed holder is refused so the override can be reconfirmed. Pads still
 * allow a last-button steal: normalization restores a fallback.
 */
export function applyPadRemap(profile: PadProfile, remap: PadRemap): PadRemapResult {
  if (!isAssignablePadButton(remap.button)) return { ok: false, reason: 'invalid', conflict: null };
  const conflict = padAssignmentConflict(profile, remap.action, remap.button);
  if (conflict && !remap.approved) return { ok: false, reason: 'conflict', conflict };
  if (conflict && remap.approved?.action !== conflict.action) {
    return { ok: false, reason: 'holder-changed', conflict };
  }
  return { ok: true, profile: applyPadAssignment(profile, remap.action, remap.button) };
}

/** Standard-position names, printed like the layout hint for both families. */
const PAD_BUTTON_NAMES: Readonly<Record<number, string>> = {
  0: 'A/×', 1: 'B/○', 2: 'X/□', 3: 'Y/△', 4: 'LB', 5: 'RB', 6: 'LT', 7: 'RT', 8: 'Back', 9: 'Menu',
};

/** Physical label of one Standard button; unknown indexes stay honest. */
export const padButtonLabel = (button: number): string => PAD_BUTTON_NAMES[button] ?? `#${button}`;

/** Button keycaps of one profile: every button of each guide action, primary first. */
export function padButtonLabels(profile: PadProfile): Record<GuideButton, string> {
  const buttons: GuideButton[] = ['light', 'heavy', 'leadKick', 'rearKick', 'block', 'dodge'];
  return Object.fromEntries(buttons.map(button => [
    button,
    profile[button].map(padButtonLabel).join('/') || DEFAULT_PAD_PROFILE[button].map(padButtonLabel).join('/'),
  ])) as Record<GuideButton, string>;
}

/** Profiles are equal when every action holds the same buttons in the same order. */
export function padProfilesEqual(a: PadProfile, b: PadProfile): boolean {
  return PAD_COMBAT_ACTIONS.every(action =>
    a[action].length === b[action].length && a[action].every((button, index) => button === b[action][index]),
  );
}

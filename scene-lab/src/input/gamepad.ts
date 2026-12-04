/**
 * Gamepad polling and normalization for the fight and the game shell.
 *
 * Standard mapping positions follow the W3C layout; button names are never
 * treated as universal ("index 0" is South, not necessarily Xbox A).
 */
import { i18n } from '../i18n/index.ts';

export type PadAction = 'light' | 'heavy' | 'leadKick' | 'rearKick' | 'block' | 'jump' | 'dodge' | 'pause';
export type PadFamily = 'playstation' | 'xbox' | 'nintendo' | 'generic';
export type PadStatus = 'unavailable' | 'waiting' | 'ready' | 'unsupported' | 'disconnected';

export interface PadDirections { left: boolean; right: boolean; up: boolean; down: boolean }

export interface PadSnapshot {
  status: PadStatus;
  id: string | null;
  family: PadFamily | null;
  directions: PadDirections;
  /** Held actions after press/release hysteresis and suppression. */
  actions: PadAction[];
  /** Actions that rose since the previous poll. */
  pressed: PadAction[];
  /** Actions that fell since the previous poll. */
  released: PadAction[];
}

/** Our parameters, not MK3 numbers: stick/trigger engage at 0.35, release at or below 0.25. */
export const PAD_ENGAGE = 0.35;
export const PAD_RELEASE = 0.25;
/** Action order is stable for snapshots, HUD and tests. */
export const PAD_ORDER: readonly PadAction[] = ['light', 'heavy', 'leadKick', 'rearKick', 'block', 'jump', 'dodge', 'pause'];
const ACTION_BUTTONS: Readonly<Record<Exclude<PadAction, 'block'>, readonly number[]>> = {
  light: [0], heavy: [2], leadKick: [1], rearKick: [3], jump: [6], dodge: [7], pause: [9],
};
const BLOCK_BUTTONS = [4, 5];
const DIRECTION_KEYS = ['left', 'right', 'up', 'down'] as const;
const TRIGGER_ACTIONS = new Set<PadAction>(['jump', 'dodge']);

export const neutralDirections = (): PadDirections => ({ left: false, right: false, up: false, down: false });

/** Localized layout hint; `common:padLayout` in both catalogs. */
export const padLayoutText = (): string => i18n.t('common:padLayout');

export const PAD_FAMILY_LABEL: Readonly<Record<PadFamily, string>> = {
  playstation: 'PLAYSTATION', xbox: 'XBOX', nintendo: 'NINTENDO', generic: 'STANDARD',
};

export function padFamily(id: string): PadFamily {
  const value = id.toLowerCase();
  if (/playstation|dualshock|dualsense|sony|054c/.test(value)) return 'playstation';
  if (/xbox|xinput|microsoft|045e/.test(value)) return 'xbox';
  if (/nintendo|switch|joy-con|joycon|pro controller|057e/.test(value)) return 'nintendo';
  return 'generic';
}

export function padStatusText(snapshot: PadSnapshot): string {
  switch (snapshot.status) {
    case 'ready': return i18n.t('common:pad.ready', { family: PAD_FAMILY_LABEL[snapshot.family ?? 'generic'] });
    case 'unsupported': return i18n.t('common:pad.unsupported');
    case 'disconnected': return i18n.t('common:pad.disconnected');
    case 'unavailable': return i18n.t('common:pad.unavailable');
    default: return i18n.t('common:pad.unseen');
  }
}

export type PadSupplier = () => readonly (Gamepad | null)[] | null | undefined;
type Sign = -1 | 0 | 1;
type DirKey = (typeof DIRECTION_KEYS)[number];

const EMPTY: PadSnapshot = {
  status: 'waiting', id: null, family: null, directions: neutralDirections(), actions: [], pressed: [], released: [],
};

const disconnectedSnapshot = (): PadSnapshot => ({ ...EMPTY, status: 'disconnected', directions: neutralDirections() });

/** Signed hysteresis for one stick axis. Engage at 0.35, remain until 0.25 or less. */
export function axisSign(previous: Sign, value: number): Sign {
  if (!Number.isFinite(value)) return 0;
  if (previous > 0) return value <= -PAD_ENGAGE ? -1 : value > PAD_RELEASE ? 1 : 0;
  if (previous < 0) return value >= PAD_ENGAGE ? 1 : value < -PAD_RELEASE ? -1 : 0;
  return value >= PAD_ENGAGE ? 1 : value <= -PAD_ENGAGE ? -1 : 0;
}

function button(pad: Gamepad, index: number): { pressed: boolean; value: number } {
  const state = Array.isArray(pad.buttons) ? pad.buttons[index] : undefined;
  return { pressed: state?.pressed === true, value: Number(state?.value) || 0 };
}

function digital(pad: Gamepad, index: number): boolean {
  const state = button(pad, index);
  return state.pressed || state.value >= 0.5;
}

function analog(previous: boolean, pad: Gamepad, index: number): boolean {
  const state = button(pad, index);
  if (state.pressed) return true;
  return previous ? state.value > PAD_RELEASE : state.value >= PAD_ENGAGE;
}

function axis(pad: Gamepad, index: number): number {
  const value = Array.isArray(pad.axes) ? pad.axes[index] : 0;
  return Number.isFinite(value) ? value : 0;
}

/**
 * Shared per-controller reading state: stick/trigger hysteresis, suppression
 * and press/release edges. The page `PadReader` and the pair adapter's
 * `FixedPadReader` both normalize through it, so a routed pad reads exactly
 * like a selected one.
 */
class PadReading {
  private previous = new Set<PadAction>();
  private suppressed = new Set<PadAction>();
  private suppressedDirections = new Set<DirKey>();
  private stick = { x: 0 as Sign, y: 0 as Sign };
  private analogHeld: Record<'jump' | 'dodge', boolean> = { jump: false, dodge: false };
  private last: PadSnapshot = { ...EMPTY, directions: neutralDirections() };

  get snapshot(): PadSnapshot { return this.last; }

  save(snapshot: PadSnapshot): PadSnapshot {
    this.last = snapshot;
    return snapshot;
  }

  /** Forgets hysteresis and suppression; used when the pad leaves or a new one appears. */
  reset(): void {
    this.previous.clear();
    this.suppressed.clear();
    this.suppressedDirections.clear();
    this.stick = { x: 0, y: 0 };
    this.analogHeld = { jump: false, dodge: false };
  }

  /** The next poll reports nothing for anything currently held; each needs a release. */
  suppressHeld(): void {
    for (const action of this.last.actions) this.suppressed.add(action);
    for (const key of DIRECTION_KEYS) if (this.last.directions[key]) this.suppressedDirections.add(key);
    this.previous.clear();
  }

  /** First read of a chosen controller: everything it already holds waits for a release. */
  adopt(pad: Gamepad): PadSnapshot {
    this.reset();
    for (const action of this.rawActions(pad)) this.suppressed.add(action);
    const directions = this.rawDirections(pad);
    for (const key of DIRECTION_KEYS) if (directions[key]) this.suppressedDirections.add(key);
    return this.save({
      status: 'ready', id: pad.id, family: padFamily(pad.id), directions: neutralDirections(), actions: [], pressed: [], released: [],
    });
  }

  read(pad: Gamepad): PadSnapshot {
    const directions = this.rawDirections(pad);
    for (const key of DIRECTION_KEYS) {
      if (directions[key] && this.suppressedDirections.has(key)) directions[key] = false;
      if (!directions[key]) this.suppressedDirections.delete(key);
    }
    const held: PadAction[] = [];
    for (const action of this.rawActions(pad)) {
      if (this.suppressed.has(action)) continue;
      held.push(action);
    }
    for (const action of this.suppressed) if (!this.rawAction(pad, action)) this.suppressed.delete(action);
    const pressed = held.filter(action => !this.previous.has(action));
    const released = [...this.previous].filter(action => !held.includes(action));
    this.previous = new Set(held);
    return this.save({ status: 'ready', id: pad.id, family: padFamily(pad.id), directions, actions: held, pressed, released });
  }

  private rawDirections(pad: Gamepad): PadDirections {
    const up = digital(pad, 12), down = digital(pad, 13), left = digital(pad, 14), right = digital(pad, 15);
    let horizontal: Sign;
    if (left || right) horizontal = left && right ? 0 : right ? 1 : -1;
    else { this.stick.x = axisSign(this.stick.x, axis(pad, 0)); horizontal = this.stick.x; }
    let vertical: Sign;
    if (up || down) vertical = up && down ? 0 : down ? 1 : -1;
    else { this.stick.y = axisSign(this.stick.y, axis(pad, 1)); vertical = this.stick.y; }
    return { left: horizontal < 0, right: horizontal > 0, up: vertical < 0, down: vertical > 0 };
  }

  private rawAction(pad: Gamepad, action: PadAction): boolean {
    if (action === 'block') return BLOCK_BUTTONS.some(index => digital(pad, index));
    const index = ACTION_BUTTONS[action][0];
    if (action === 'jump' || action === 'dodge') return analog(this.analogHeld[action], pad, index);
    return digital(pad, index);
  }

  private rawActions(pad: Gamepad): PadAction[] {
    const held: PadAction[] = [];
    for (const action of PAD_ORDER) {
      const value = this.rawAction(pad, action);
      if (action === 'jump' || action === 'dodge') this.analogHeld[action] = value;
      if (value) held.push(action);
    }
    return held;
  }
}

export class FixedPadReader {
  private readonly reading = new PadReading();

  get snapshot(): PadSnapshot { return this.reading.snapshot; }

  poll(pad: Gamepad | null | undefined): PadSnapshot {
    if (!pad || pad.connected === false) {
      this.reading.reset();
      return this.reading.save(disconnectedSnapshot());
    }
    if (pad.mapping !== 'standard') {
      this.reading.reset();
      return this.reading.save({ ...EMPTY, status: 'unsupported', directions: neutralDirections() });
    }
    return this.reading.read(pad);
  }

  /** First sight of a routed controller: everything it already holds waits for a release. */
  adopt(pad: Gamepad): PadSnapshot { return this.reading.adopt(pad); }

  /** The next poll reports nothing for anything currently held; each needs a release. */
  suppressHeld(): void { this.reading.suppressHeld(); }
}

/**
 * One reader owns the selected controller for the whole page. The first
 * deliberate button press selects it; stick drift never does. That first press
 * is consumed, and every button held at selection or suppression needs a
 * release before it can act again.
 */
export class PadReader {
  private readonly reading = new PadReading();
  private readonly source: PadSupplier;
  private activeIndex: number | null = null;

  constructor(source: PadSupplier = navigatorPads) {
    this.source = source;
  }

  get snapshot(): PadSnapshot { return this.reading.snapshot; }

  poll(): PadSnapshot {
    let raw: readonly (Gamepad | null)[] | null | undefined;
    try { raw = this.source(); } catch { return this.unavailable(); }
    if (!raw) return this.unavailable();
    const pads = raw.filter((pad): pad is Gamepad => !!pad && pad.connected !== false);
    if (this.activeIndex !== null) {
      const active = pads.find(pad => pad.index === this.activeIndex);
      if (!active || active.mapping !== 'standard') {
        this.resetSelection();
        return this.reading.save({
          ...EMPTY,
          status: active ? 'unsupported' : 'disconnected',
          directions: neutralDirections(),
        });
      }
      return this.reading.read(active);
    }
    const standard = pads.filter(pad => pad.mapping === 'standard');
    if (!standard.length) {
      return this.reading.save({
        ...EMPTY,
        status: pads.length ? 'unsupported' : this.reading.snapshot.status === 'disconnected' ? 'disconnected' : 'waiting',
        directions: neutralDirections(),
      });
    }
    const chosen = standard.find(pad => this.deliberate(pad));
    if (chosen) return this.select(chosen);
    return this.reading.save({ ...EMPTY, status: 'waiting', directions: neutralDirections() });
  }

  private unavailable(): PadSnapshot {
    return this.reading.save({ ...EMPTY, status: 'unavailable', directions: neutralDirections() });
  }

  /** The next poll reports nothing for anything currently held; each needs a release. */
  suppressHeld(): void {
    this.reading.suppressHeld();
  }

  private deliberate(pad: Gamepad): boolean {
    for (const [action, indexes] of Object.entries(ACTION_BUTTONS) as [PadAction, readonly number[]][]) {
      if (indexes.some(index => {
        if (!TRIGGER_ACTIONS.has(action)) return digital(pad, index);
        const state = button(pad, index);
        return state.pressed || state.value >= PAD_ENGAGE;
      })) return true;
    }
    return BLOCK_BUTTONS.some(index => digital(pad, index));
  }

  private select(pad: Gamepad): PadSnapshot {
    this.activeIndex = pad.index;
    return this.reading.adopt(pad);
  }

  private resetSelection(): void {
    this.activeIndex = null;
    this.reading.reset();
  }
}

function navigatorPads(): readonly (Gamepad | null)[] | null {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
  return navigator.getGamepads();
}

export const pad = new PadReader();

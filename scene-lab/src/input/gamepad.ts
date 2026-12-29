/**
 * Gamepad polling and normalization for the fight and the game shell.
 *
 * Standard mapping positions follow the W3C layout; button names are never
 * treated as universal ("index 0" is South, not necessarily Xbox A). Combat
 * actions read through the seat's saved pad profile (`game/controls.ts`),
 * while stick/D-pad directions and the system buttons stay physical.
 */
import { i18n } from '../i18n/index.ts';
import { DEFAULT_PAD_PROFILE, PAD_ASSIGNABLE_BUTTONS, padProfilesEqual, type PadProfile } from '../game/controls.ts';
import { padCaptureSink } from './pad-capture.ts';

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
  /** Standard Select/View, separate from combat bindings and menu navigation. */
  selectHeld?: true;
}

/** Our parameters, not MK3 numbers: stick/trigger engage at 0.35, release at or below 0.25. */
export const PAD_ENGAGE = 0.35;
export const PAD_RELEASE = 0.25;
/** Action order is stable for snapshots, HUD and tests. */
export const PAD_ORDER: readonly PadAction[] = ['light', 'heavy', 'leadKick', 'rearKick', 'block', 'jump', 'dodge', 'pause'];
/** Menu/pause keeps its physical button; the profile never reassigns it. */
const PAUSE_BUTTON = 9;
const SELECT_BUTTON = 8;
/** LT/RT engage like the stick, face buttons and bumpers stay digital. */
const TRIGGER_BUTTONS = new Set([6, 7]);
const DIRECTION_KEYS = ['left', 'right', 'up', 'down'] as const;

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
 * like a selected one. Combat actions resolve through the seat profile set
 * as `mapping`; a layout change keeps what the pad held at the previous read
 * waiting for a release, while a front that rises with the new layout acts at
 * once. Suppression tracks physical buttons, so a hold carried across a
 * boundary or a layout change locks only the actions it still drives and
 * never a fresh front of the action that takes the button over (#370). Trigger
 * hysteresis tracks the physical trigger, so a layout swap keeps it with the
 * pad instead of handing a held state to the action's new source; an engaged
 * trigger stays in the physical memory through the band between the
 * thresholds, until the actual release (#389). A carried hold unlocks only
 * through a source the action itself reads as active, so a trigger resting
 * between the thresholds without engaging counts for nothing (#390). While a
 * capture sink is armed, the probe reports button fronts to it instead of
 * acting.
 */
class PadReading {
  private previous = new Set<PadAction>();
  /** Buttons held across a boundary or layout change; each waits for a release. */
  private suppressedButtons = new Set<number>();
  private suppressedDirections = new Set<DirKey>();
  /** Raw buttons and directions held at the previous read, across layout changes; triggers follow hysteresis. */
  private physical = new Set<number>();
  private physicalDirections = new Set<DirKey>();
  private stick = { x: 0 as Sign, y: 0 as Sign };
  /** Analog hysteresis keyed by the physical trigger index, not the mapped action. */
  private analogHeld: Record<number, boolean> = {};
  private last: PadSnapshot = { ...EMPTY, directions: neutralDirections() };
  private mappingProfile: PadProfile = DEFAULT_PAD_PROFILE;
  /** A changed layout waits for the next read to carry the held state over. */
  private remapped = false;
  private captureSink: ((button: number) => void) | null = null;
  private captureHeld = new Set<number>();
  private captureFresh = false;

  get snapshot(): PadSnapshot { return this.last; }

  get mapping(): PadProfile { return this.mappingProfile; }

  set mapping(profile: PadProfile) {
    if (padProfilesEqual(this.mappingProfile, profile)) return;
    this.mappingProfile = profile;
    this.remapped = true;
  }

  get capture(): ((button: number) => void) | null { return this.captureSink; }

  set capture(sink: ((button: number) => void) | null) {
    // Pollers hand the same armed request in every frame; only a change rearms the probe.
    if (sink === this.captureSink) return;
    this.captureSink = sink;
    this.captureHeld.clear();
    this.captureFresh = sink !== null;
  }

  save(snapshot: PadSnapshot): PadSnapshot {
    this.last = snapshot;
    return snapshot;
  }

  /** Forgets hysteresis, suppression and probe memory; used when the pad leaves or a new one appears. */
  reset(): void {
    this.previous.clear();
    this.suppressedButtons.clear();
    this.suppressedDirections.clear();
    this.physical.clear();
    this.physicalDirections.clear();
    this.stick = { x: 0, y: 0 };
    this.analogHeld = {};
    this.remapped = false;
    this.captureHeld.clear();
    this.captureFresh = true;
  }

  /** The next poll reports nothing for anything currently held; each needs a release. */
  suppressHeld(): void {
    // Suppression follows the held buttons, not the actions they drove at the
    // last read: a layout change then cannot lock a fresh front of the action
    // that takes a button over (#370).
    for (const index of this.physical) this.suppressedButtons.add(index);
    for (const key of DIRECTION_KEYS) if (this.last.directions[key]) this.suppressedDirections.add(key);
    this.previous.clear();
  }

  /** First read of a chosen controller: everything it already holds waits for a release. */
  adopt(pad: Gamepad): PadSnapshot {
    this.reset();
    this.swallowHeld(pad);
    return this.save({
      status: 'ready', id: pad.id, family: padFamily(pad.id), directions: neutralDirections(), actions: [], pressed: [], released: [],
    });
  }

  read(pad: Gamepad): PadSnapshot {
    const directions = this.rawDirections(pad);
    if (this.remapped) {
      this.remapped = false;
      this.carryAcrossLayout(pad, directions);
    }
    if (this.captureSink) return this.captureProbe(pad);
    for (const key of DIRECTION_KEYS) {
      if (directions[key] && this.suppressedDirections.has(key)) directions[key] = false;
      if (!directions[key]) this.suppressedDirections.delete(key);
    }
    const held: PadAction[] = [];
    for (const action of this.rawActions(pad)) {
      const indexes = action === 'pause' ? [PAUSE_BUTTON] : this.mappingProfile[action];
      // An action waits while it is held only through carried buttons; a
      // fresh front through any of its buttons strikes at once. A front
      // counts only when the action's own reading sees that source active,
      // so a trigger resting in the release band without engaging never
      // unlocks a carried hold (#390).
      const carried = indexes.some(index => this.stillHeld(pad, index) && this.suppressedButtons.has(index));
      const fresh = indexes.some(index => this.actionSourceDown(pad, action, index) && !this.suppressedButtons.has(index));
      if (carried && !fresh) continue;
      held.push(action);
    }
    for (const index of [...this.suppressedButtons]) {
      if (!this.stillHeld(pad, index)) this.suppressedButtons.delete(index);
    }
    const pressed = held.filter(action => !this.previous.has(action));
    const released = [...this.previous].filter(action => !held.includes(action));
    this.previous = new Set(held);
    this.notePhysical(pad);
    const selectHeld = this.physical.has(SELECT_BUTTON) && !this.suppressedButtons.has(SELECT_BUTTON);
    return this.save({ status: 'ready', id: pad.id, family: padFamily(pad.id), directions, actions: held, pressed, released,
      ...(selectHeld ? { selectHeld: true } : {}) });
  }

  /**
   * A layout change keeps what the pad already held at the previous read
   * waiting for a release; a front that rises with the new layout acts at
   * once. The old-layout press history is dropped, so held actions report
   * fresh fronts.
   */
  private carryAcrossLayout(pad: Gamepad, directions: PadDirections): void {
    for (const key of DIRECTION_KEYS) {
      if (directions[key] && this.physicalDirections.has(key)) this.suppressedDirections.add(key);
    }
    for (const index of this.physical) {
      if (this.physicallyDown(pad, index)) this.suppressedButtons.add(index);
    }
    this.previous.clear();
  }

  /** Raw, layout-independent down state of one physical button. */
  private downAt(pad: Gamepad, index: number): boolean {
    const state = button(pad, index);
    return TRIGGER_BUTTONS.has(index) ? state.pressed || state.value >= PAD_ENGAGE : state.pressed || state.value >= 0.5;
  }

  /**
   * Whether one physical button reads as down now: triggers through their
   * hysteresis memory, digital buttons raw. Memory reads, not the raw
   * threshold, decide what a hold carries across a boundary or a swap (#389).
   */
  private physicallyDown(pad: Gamepad, index: number): boolean {
    return TRIGGER_BUTTONS.has(index) ? this.triggerHeld(pad, index) : this.downAt(pad, index);
  }

  /** Whether one physical button still reads as held, with the trigger release threshold. */
  private stillHeld(pad: Gamepad, index: number): boolean {
    const state = button(pad, index);
    return TRIGGER_BUTTONS.has(index) ? state.pressed || state.value > PAD_RELEASE : state.pressed || state.value >= 0.5;
  }

  /**
   * Advances and returns the hysteresis state of one physical trigger: engaged
   * at PAD_ENGAGE, held through the band between the thresholds, released at
   * PAD_RELEASE or below. The memory is keyed by the button, so the hold
   * belongs to the trigger no matter which action — or none — the layout maps
   * to it (#389).
   */
  private triggerHeld(pad: Gamepad, index: number): boolean {
    const held = analog(this.analogHeld[index] ?? false, pad, index);
    this.analogHeld[index] = held;
    return held;
  }

  /** Remembers the raw pad state, so a layout change can tell held buttons from fresh fronts. */
  private notePhysical(pad: Gamepad): void {
    this.physical.clear();
    for (const index of PAD_ASSIGNABLE_BUTTONS) if (this.physicallyDown(pad, index)) this.physical.add(index);
    if (this.downAt(pad, PAUSE_BUTTON)) this.physical.add(PAUSE_BUTTON);
    if (this.downAt(pad, SELECT_BUTTON)) this.physical.add(SELECT_BUTTON);
    const raw = this.rawDirections(pad);
    this.physicalDirections.clear();
    for (const key of DIRECTION_KEYS) if (raw[key]) this.physicalDirections.add(key);
  }

  /** Everything the pad already holds waits for a release under the current layout. */
  private swallowHeld(pad: Gamepad): void {
    // rawActions keeps the trigger hysteresis continuous with the held buttons.
    this.rawActions(pad);
    this.notePhysical(pad);
    for (const index of this.physical) this.suppressedButtons.add(index);
    const directions = this.rawDirections(pad);
    for (const key of DIRECTION_KEYS) if (directions[key]) this.suppressedDirections.add(key);
  }

  /**
   * While armed, the reader reports one rising assignable button to the sink
   * instead of acting. The press that opened the capture and everything held
   * at arming waits for a release; two fronts in one poll stay ambiguous and
   * need a fresh release each; the sink fires exactly once.
   */
  private captureProbe(pad: Gamepad): PadSnapshot {
    const held = new Set<number>();
    for (const index of PAD_ASSIGNABLE_BUTTONS) {
      if (this.downAt(pad, index)) held.add(index);
    }
    if (this.captureFresh) {
      this.captureFresh = false;
    } else {
      const fronts = [...held].filter(index => !this.captureHeld.has(index));
      if (fronts.length === 1) {
        const sink = this.captureSink;
        this.captureSink = null;
        this.reset();
        this.swallowHeld(pad);
        const clean = this.save({
          status: 'ready', id: pad.id, family: padFamily(pad.id),
          directions: this.rawDirections(pad), actions: [], pressed: [], released: [],
        });
        sink?.(fronts[0]!);
        return clean;
      }
    }
    this.captureHeld = held;
    return this.save({
      status: 'ready', id: pad.id, family: padFamily(pad.id),
      directions: this.rawDirections(pad), actions: [], pressed: [], released: [],
    });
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

  /**
   * Whether the action's own reading sees one of its mapped sources as
   * active now — the same conditions `rawAction` uses, so a fresh front
   * unlocks a carried hold exactly when the action would read it (#390).
   */
  private actionSourceDown(pad: Gamepad, action: PadAction, index: number): boolean {
    if (action === 'jump' || action === 'dodge') {
      return index === this.mappingProfile[action][0] && this.triggerHeld(pad, index);
    }
    return digital(pad, index);
  }

  private rawAction(pad: Gamepad, action: PadAction): boolean {
    if (action === 'pause') return digital(pad, PAUSE_BUTTON);
    const buttons = this.mappingProfile[action];
    if (action === 'jump' || action === 'dodge') {
      // The action reads the same physical hysteresis the suppression memory uses.
      return this.triggerHeld(pad, buttons[0]!);
    }
    return buttons.some(index => digital(pad, index));
  }

  private rawActions(pad: Gamepad): PadAction[] {
    const held: PadAction[] = [];
    for (const action of PAD_ORDER) {
      if (this.rawAction(pad, action)) held.push(action);
    }
    return held;
  }
}

export class FixedPadReader {
  private readonly reading = new PadReading();

  get snapshot(): PadSnapshot { return this.reading.snapshot; }

  /** The seat's saved layout; a change keeps buttons held at the previous read waiting. */
  get mapping(): PadProfile { return this.reading.mapping; }
  set mapping(profile: PadProfile) { this.reading.mapping = profile; }

  /** The armed settings capture for this reader's scope, or `null`. */
  get capture(): ((button: number) => void) | null { return this.reading.capture; }
  set capture(sink: ((button: number) => void) | null) { this.reading.capture = sink; }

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

  /** The solo seat's saved layout; a change keeps buttons held at the previous read waiting. */
  get mapping(): PadProfile { return this.reading.mapping; }
  set mapping(profile: PadProfile) { this.reading.mapping = profile; }

  /** The armed settings capture for the page pad, or `null`. */
  get capture(): ((button: number) => void) | null { return this.reading.capture; }
  set capture(sink: ((button: number) => void) | null) { this.reading.capture = sink; }

  poll(): PadSnapshot {
    // A settings capture for the page pad rides on every poll; `null` is the normal read.
    this.reading.capture = padCaptureSink('page');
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

  /** A deliberate press is any assignable button or Menu, whatever the profiles say. */
  private deliberate(pad: Gamepad): boolean {
    for (const index of PAD_ASSIGNABLE_BUTTONS) {
      if (TRIGGER_BUTTONS.has(index)) {
        const state = button(pad, index);
        if (state.pressed || state.value >= PAD_ENGAGE) return true;
      } else if (digital(pad, index)) return true;
    }
    return digital(pad, PAUSE_BUTTON);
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

/**
 * Pair input adapter: two independent seats from one browser.
 *
 * Sources are one keyboard split into two non-overlapping groups plus routed
 * Standard gamepads. Every seat emits raw `FightInput` (held directions and
 * ordered presses); special-move recognition stays in the model, and facing is
 * never rewritten here — the model owns it. One `pollPads()` reads
 * `navigator.getGamepads()` once per frame and routes each pad to its owner;
 * pads are never auto-assigned: a deliberate button press joins, a lost pad
 * frees its seat, and a reconnected or new device must press again. Screen
 * left/right are reported as-is; the model decides relative direction.
 *
 * Keyboard groups are seats: `keys-p1` is always P1 and `keys-p2` is always P2,
 * even when P2 presses first. A pad takes a lost seat, then the first free one.
 * A host-marked CPU seat takes no device: pads skip it and its keyboard group
 * declines until the host clears the mark. The screen's touch panel is one more
 * device: the lobby claims a seat for it, and it never joins on its own (#455).
 *
 * Tested against the API surface, not physical hardware. Identical `Gamepad.id`
 * strings are distinct devices. A reorder of different ids keeps each owner.
 * Duplicate ids match only `index+id`: a pure index swap is not observable, and
 * a duplicate that leaves its index is dropped so the seat must press again.
 */
import type { FightInput } from '../fight/control-input.ts';
import { fightInput } from '../fight/control-input.ts';
import { spaceOnControl, touchDashContext, typingTarget } from '../fight/device-input.ts';
import { directionFrame, idleInput } from '../fight/model.ts';
import type { Attack } from '../fight/moves.ts';
import type { DirectionFrame, InputEvent, PressButton, Seat } from '../fight/types.ts';
import { MENU_PAD_PROFILE } from '../game/controls.ts';
import { FixedPadReader, neutralDirections, type PadDirections, type PadSnapshot, type PadSupplier } from './gamepad.ts';
import { padCaptureSink } from './pad-capture.ts';
import { isTechniqueButton, TechniqueTaps } from './tap-gesture.ts';
import {
  defaultKeyGroups, defaultPadProfiles, devicesEqual, keyboardActionOf, SEATS,
  type KeyBinding, type PairAction, type PairDeviceId, type PairKeyGroups, type PairPadProfiles,
} from './pair-seats.ts';

export type PairEvent =
  | { type: 'join'; seat: Seat; device: PairDeviceId }
  /** A deliberate press found no seat for the device. */
  | { type: 'declined'; device: PairDeviceId; reason: 'full' | 'taken' }
  /** The seat's pad disappeared; the host pauses and shows the lost seat. */
  | { type: 'seatLost'; seat: Seat; device: PairDeviceId }
  /** One common request regardless of which seat pressed pause. */
  | { type: 'pauseRequest' };

export interface PairSeatStatus {
  seat: Seat;
  device: PairDeviceId | null;
  /** True from the pad disconnect until a device joins the seat again. */
  lost: boolean;
}

/** One menu edge while combat sampling is off. Both seats can fire in one poll. */
export interface PairMenuPulse {
  seat: Seat;
  confirm: boolean;
  cancel: boolean;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
}

/** Two seats confirming or stepping in one poll are one transition. */
export function settleMenuPulses(pulses: readonly PairMenuPulse[]): { move: -1 | 0 | 1; confirm: boolean; cancel: boolean } {
  const confirm = pulses.some(pulse => pulse.confirm);
  const cancel = pulses.some(pulse => pulse.cancel);
  const forward = pulses.some(pulse => pulse.right || pulse.down);
  const back = pulses.some(pulse => pulse.left || pulse.up);
  const move: -1 | 0 | 1 = forward && !back ? 1 : back && !forward ? -1 : 0;
  return { move, confirm, cancel };
}

interface SeatState {
  device: PairDeviceId | null;
  lost: boolean;
  /** Held codes of the assigned keyboard group; join-time keys stay in `suppressedKeys` until release. */
  keys: Map<string, PairAction>;
  suppressedKeys: Set<string>;
  /** Touch pointers of the seat that owns the panel, keyed by pointer id. */
  touch: Map<number, PairTouchAction>;
  pendingJump: boolean;
  pendingDodge: boolean;
  /** The directions the pending dodge press captured at its edge (#770). */
  pendingDodgeContext: DirectionFrame | null;
  /** A committed Dog tap waiting for the next sample: the seat's one-shot voluntary call (#623). */
  pendingDog: boolean;
  pending: InputEvent[];
  lastNoted: DirectionFrame;
  padHeld: Set<PairAction>;
  padDirections: PadDirections;
  menuDirections: PadDirections;
}

/** A deferred technique tap: the seat and chord captured at its original contact. */
interface DeferredPairTap {
  seat: Seat;
  action: PairTouchAction;
  chord: DirectionFrame;
}

interface PadEntry {
  uid: number;
  id: string;
  index: number;
  reader: FixedPadReader;
}

export interface PairInputOptions {
  /** Pad list; defaults to `navigator.getGamepads`. */
  source?: PadSupplier;
  /** Outside `active()` nothing joins and no presses are recorded; disconnects are still detected. */
  active?: () => boolean;
  /** Keyboard group tables; hosts hand the saved seat profiles so a rebind acts at once. */
  keys?: () => PairKeyGroups;
  /** Per-seat pad layouts; hosts hand the saved profiles so a rebind acts at once. */
  pads?: () => PairPadProfiles;
  /** Aborting clears both seats, frees every device and stops the adapter. */
  signal?: AbortSignal;
}

const DIRECTION_KEYS = ['left', 'right', 'up', 'down'] as const;
const DIRECTION_ACTIONS: readonly PairAction[] = ['left', 'right', 'up', 'down', 'block'];
/** Touch panel buttons: the seat's combat actions, the direct move macros of the shell and the shepherd call. */
export type PairTouchAction = PairAction | Attack | 'dogSummon';
const TOUCH_PRESSES: readonly PairAction[] = ['light', 'heavy', 'leadKick', 'rearKick'];
/** Same queue budget as the single-seat device input. */
const PRESS_LIMIT = 3;

const neutralFrame = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });

const sameFrame = (a: DirectionFrame, b: DirectionFrame): boolean =>
  DIRECTION_ACTIONS.every(action => a[action as keyof DirectionFrame] === b[action as keyof DirectionFrame]);

export class PairInputAdapter {
  private readonly source: PadSupplier;
  private readonly active: () => boolean;
  private readonly keys: () => PairKeyGroups;
  private readonly padLayouts: () => PairPadProfiles;
  private readonly signal: AbortSignal | undefined;
  private readonly seats: Record<Seat, SeatState>;
  private readonly pads = new Map<number, PadEntry>();
  /** One panel, one gesture owner: deferred technique taps live in the shared layer. */
  private readonly deferred = new TechniqueTaps<DeferredPairTap>();
  private readonly heldKeys = new Map<string, PairAction>();
  private nextUid = 1;
  private events: PairEvent[] = [];
  private menuPulses: PairMenuPulse[] = [];
  private disposed = false;
  /** While set, an unassigned pad may take a free seat even though combat sampling is off. */
  private rebind = false;
  /** Select, pause and result read edges here and do not sample combat. */
  private menu = false;
  /** Set by the versus host. `null` keeps the constructor `active` callback. */
  private combat: boolean | null = null;
  /** Host-marked CPU seat: no device may join it until cleared (#324). */
  private cpuSeat: Seat | null = null;

  constructor(options: PairInputOptions = {}) {
    this.source = options.source ?? defaultPads;
    this.active = options.active ?? (() => true);
    this.keys = options.keys ?? defaultKeyGroups;
    this.padLayouts = options.pads ?? defaultPadProfiles;
    this.signal = options.signal;
    this.seats = { p1: blankSeat(), p2: blankSeat() };
    this.signal?.addEventListener('abort', () => this.dispose(), { once: true });
  }

  /** The seat's keyboard binding under the current group tables. */
  private binding(code: string): KeyBinding | null {
    return keyboardActionOf(this.keys(), code);
  }

  /** True while the host accepts combat input; joins and presses stop when it is not. */
  isActiveNow(): boolean {
    if (this.disposed) return false;
    return this.combat !== null ? this.combat : this.active();
  }

  /** The versus host turns combat sampling on for the round and off for menus. */
  setCombat(open: boolean): void {
    this.combat = open;
  }

  /** Pause, result and the character select read menu edges instead of strikes. */
  setMenu(open: boolean): void {
    this.menu = open;
  }

  /**
   * Marks a seat as CPU-owned. The mark releases any device already sitting
   * there — an early join included — together with its held input, lost mark
   * and queued menu edges. Pads skip the seat when looking for a home, and the
   * seat's keyboard group declines its claim. `null` opens the seat again.
   */
  setCpuSeat(seat: Seat | null): void {
    if (this.disposed || this.cpuSeat === seat) return;
    const previous = this.cpuSeat;
    this.cpuSeat = seat;
    const released = new Set<Seat>();
    if (previous) {
      this.releaseSeat(previous);
      released.add(previous);
    }
    if (seat) {
      this.releaseSeat(seat);
      released.add(seat);
    }
    if (released.size === 0) return;
    // The released seats' queued edges belong to the old ownership: neither the
    // menus nor the hosts may still answer them.
    this.events = this.events.filter(event => !('seat' in event) || !released.has(event.seat));
    this.menuPulses = this.menuPulses.filter(pulse => !released.has(pulse.seat));
  }

  /** Keyboard listener gate: combat, the menu, or a paused rebind. */
  wantsKeyboard(): boolean {
    return !this.disposed && (this.isActiveNow() || this.menu || this.rebind);
  }

  /**
   * Pause rebinding. Combat sampling stays off; a new pad may still fill a free
   * seat. The host confirms with an explicit resume after every held control is up.
   */
  setRebind(open: boolean): void {
    this.rebind = open;
  }

  /**
   * Claims the first free seat for a keyboard group while combat sampling is off.
   * The key that claimed the seat stays suppressed until keyup, and it is not a press.
   * A group that already owns a seat is left alone.
   */
  armClaim(code: string): boolean {
    const binding = this.binding(code);
    if (!binding || this.disposed) return false;
    this.heldKeys.set(code, binding.action);
    const device: PairDeviceId = { kind: 'keys', group: binding.group };
    if (this.seatOf(device)) return false;
    return this.join(device) !== null;
  }

  /** True when no device seat is still holding the control that joined it or a combat button. */
  handsReleased(): boolean {
    return SEATS.every(seat => {
      if (seat === this.cpuSeat) return true;
      const state = this.seats[seat];
      if (state.keys.size > 0 || state.suppressedKeys.size > 0 || state.padHeld.size > 0 || state.touch.size > 0) return false;
      return DIRECTION_KEYS.every(key => !state.padDirections[key]);
    });
  }

  /**
   * Resume gate. Directions and strikes still block; South/East may be down
   * because that press is the explicit resume and is swallowed on the way in.
   * The CPU seat owns no device and never gates. A finger still down on a panel
   * button always blocks: the touch resume is a separate press on the pause
   * card, and the pointer record survives the pause's combat clear (#464). An
   * uncommitted technique tap records its pointer the same way (#472).
   */
  resumeSafe(): boolean {
    return SEATS.every(seat => {
      if (seat === this.cpuSeat) return true;
      const state = this.seats[seat];
      if (state.suppressedKeys.size > 0 || state.touch.size > 0) return false;
      if (DIRECTION_KEYS.some(key => state.padDirections[key])) return false;
      for (const action of state.keys.values()) {
        if (action !== 'light' && action !== 'leadKick') return false;
      }
      for (const action of state.padHeld) {
        if (action !== 'light' && action !== 'leadKick') return false;
      }
      return true;
    });
  }

  /**
   * Pointer ids the touch panel still records as down. The versus pause samples
   * them when it opens: each release synthesizes a trusted click with this id,
   * and the pause card must consume it instead of pressing the control it lands
   * on (#476). A release, a cancellation or a clear frees its pointer here.
   */
  heldTouchPointers(): number[] {
    if (this.disposed) return [];
    const seat = this.touchSeat();
    return seat ? [...this.seats[seat].touch.keys()] : [];
  }

  /** Drained since the previous call. */
  drainEvents(): PairEvent[] {
    const drained = this.events;
    this.events = [];
    return drained;
  }

  /** Menu edges since the previous call. Combat sampling does not fill this. */
  drainMenu(): PairMenuPulse[] {
    const drained = this.menuPulses;
    this.menuPulses = [];
    return drained;
  }

  /**
   * Binds that seat's keyboard group. The group never takes the other seat.
   * A pad already sitting there declines the claim.
   */
  claimKeyboard(seat: Seat): boolean {
    const device: PairDeviceId = { kind: 'keys', group: seat === 'p1' ? 'keys-p1' : 'keys-p2' };
    if (this.seatOf(device) === seat) return true;
    return this.join(device) === seat;
  }

  /** The seat the screen's touch panel drives, or `null` while no seat owns it. */
  touchSeat(): Seat | null {
    return this.seatOf({ kind: 'touch' });
  }

  /**
   * Claims `seat` for the screen's touch panel. One screen is one device: the
   * panel never takes a second seat, a host-marked CPU seat, or a seat another
   * device already owns. The lobby calls this instead of claiming a keyboard
   * group for a touch answer (#455).
   */
  claimTouch(seat: Seat): boolean {
    if (this.disposed || seat === this.cpuSeat) return false;
    const device: PairDeviceId = { kind: 'touch' };
    const seated = this.seatOf(device);
    if (seated) return seated === seat;
    if (this.seats[seat].device) return false;
    this.assign(seat, device);
    this.emit({ type: 'join', seat, device });
    return true;
  }

  /**
   * One pointer went down on a panel button of the seat that owns the panel.
   * Held directions and strikes are recorded while combat sampling is on, the
   * way a seated keyboard records them; a press without a touch seat is dropped.
   */
  touchDown(pointerId: number, action: PairTouchAction, context?: DirectionFrame): void {
    const seat = this.disposed ? null : this.touchSeat();
    if (!seat) return;
    this.seats[seat].touch.set(pointerId, action);
    if (this.isActiveNow()) this.commitTouch(seat, action, context);
  }

  /**
   * One pointer went down on a technique of the scrollable list. The physical
   * pointer is recorded at once, the way every other panel button records it,
   * so the release gate sees the finger; the move itself waits for a clean tap
   * (#462). The chord captured at this pointerdown rides with the pending tap
   * (#471): the release order of the other finger must not rewrite the move,
   * and the saved frame resolves that one strike without the command history
   * counting it as a second direction edge (#477). The shared gesture layer owns
   * the pointer, its contact and the owner generation: a pause, a seat change,
   * a blur or a reset retires the pending commit, so a release from the earlier
   * combat state can never strike in the resumed round or another screen (#472).
   */
  touchTapDown(pointerId: number, action: PairTouchAction, chord?: DirectionFrame, contact?: { x: number; y: number }): void {
    const seat = this.disposed ? null : this.touchSeat();
    if (!seat) return;
    const state = this.seats[seat];
    // The chord is read before the technique joins the held frame: it is the
    // frame the player made at contact, not the one the following releases leave.
    const captured = chord ?? this.heldFrame(seat);
    state.touch.set(pointerId, action);
    this.deferred.press(pointerId, { seat, action, chord: { ...captured } }, contact?.x ?? 0, contact?.y ?? 0);
  }

  /**
   * A clean release commits the pending technique once; a dragged, cancelled or
   * retired one only frees the pointer. The first lift removes the record, so a
   * repeated `pointerup`/`lostpointercapture` pair completes nothing more.
   */
  touchTapUp(pointerId: number): void {
    const lift = this.deferred.release(pointerId);
    const seat = this.disposed ? null : this.touchSeat();
    if (!seat) return;
    const state = this.seats[seat];
    if (!state.touch.delete(pointerId)) return;
    const tap = lift?.clean && lift.value.seat === seat ? lift.value : null;
    if (tap && this.isActiveNow()) this.commitTouch(seat, tap.action, tap.chord);
    if (this.isActiveNow()) this.noteDirections(seat);
  }

  /** The pointer ended without a clean tap: a cancel or a lost capture frees it and queues nothing. */
  touchTapCancel(pointerId: number): void {
    this.deferred.cancel(pointerId);
    const seat = this.disposed ? null : this.touchSeat();
    if (!seat) return;
    const state = this.seats[seat];
    if (!state.touch.delete(pointerId)) return;
    if (this.isActiveNow()) this.noteDirections(seat);
  }

  /**
   * The finger travelled: the shared layer turns a move past the tap slop into
   * a drag for good and reports it once, so the host can drop the pressed
   * styling. Coming back over the button does not make it a tap again.
   */
  touchTapMove(pointerId: number, x: number, y: number): boolean {
    return this.deferred.move(pointerId, x, y) !== null;
  }

  /** The finger scrolled the list: the pending technique is dropped while the pointer stays down. */
  touchTapScroll(pointerId: number): void {
    this.deferred.cancel(pointerId);
  }

  /** Queues one recorded panel press: a one-shot request, a held direction, a button or a direct macro. */
  private commitTouch(seat: Seat, action: PairTouchAction, context?: DirectionFrame): void {
    // The shepherd call is a voluntary request, not a catalog action: the model
    // revalidates it at the call itself, and the input validator rejects an
    // attack event of that kind (#623).
    if (action === 'dogSummon') this.seats[seat].pendingDog = true;
    else if (action === 'jump') this.seats[seat].pendingJump = true;
    else if (action === 'dodge') this.pendingDodgePress(seat, context);
    else if (DIRECTION_ACTIONS.includes(action as PairAction)) this.noteDirections(seat);
    else if (TOUCH_PRESSES.includes(action as PairAction)) this.notePress(seat, action as PressButton, context);
    else this.noteAttack(seat, action as Attack, context);
  }

  /** The pointer left its button; the panel reports the release by pointer id. */
  touchUp(pointerId: number): void {
    const seat = this.disposed ? null : this.touchSeat();
    if (!seat) return;
    if (!this.seats[seat].touch.delete(pointerId)) return;
    if (this.isActiveNow()) this.noteDirections(seat);
  }

  /** Drops a voluntary leave. A disconnect uses `seatLost` instead. */
  releaseSeat(seat: Seat): void {
    if (this.disposed) return;
    const state = this.seats[seat];
    const device = state.device;
    state.device = null;
    state.lost = false;
    // The seat's pending taps belong to the ownership that just ended.
    this.deferred.retire();
    resetSeatInput(state);
    if (device?.kind !== 'keys') return;
    for (const code of [...this.heldKeys.keys()]) {
      if (this.binding(code)?.group === device.group) this.heldKeys.delete(code);
    }
  }

  seatStatus(seat: Seat): PairSeatStatus {
    const state = this.seats[seat];
    return { seat, device: state.device, lost: state.lost };
  }

  /**
   * The latest normalized snapshot of the seat's routed pad, or `null` while
   * the seat has no pad. Settings screens read it for capture status.
   */
  padSnapshotOf(seat: Seat): PadSnapshot | null {
    const device = this.seats[seat].device;
    if (device?.kind !== 'pad') return null;
    const entry = this.pads.get(device.uid);
    return entry && entry.reader.snapshot.status === 'ready' ? entry.reader.snapshot : null;
  }

  seatStatuses(): PairSeatStatus[] {
    return SEATS.map(seat => this.seatStatus(seat));
  }

  /** True when the key belongs to any keyboard seat group; the host suppresses page scrolling for it. */
  handles(code: string): boolean {
    return this.binding(code) !== null;
  }

  /**
   * True when the key's group has no seat only because its fixed seat is the
   * host-marked CPU seat: the capture wiring lets such a key reach the focused
   * control instead of swallowing it (#539). A group kept out by a live device
   * stays swallowed — its press must not reach another seat's handler.
   */
  declinedByCpuSeat(code: string): boolean {
    const binding = this.binding(code);
    if (!binding || this.seatOf({ kind: 'keys', group: binding.group })) return false;
    return this.cpuSeat === (binding.group === 'keys-p1' ? 'p1' : 'p2');
  }

  private emit(event: PairEvent): void {
    this.events.push(event);
  }

  private seatOf(device: PairDeviceId): Seat | null {
    return SEATS.find(seat => devicesEqual(this.seats[seat].device, device)) ?? null;
  }

  /** Joins via keyboard. Auto-repeat holds never act; releases always clean up. */
  keyDown(code: string, repeat = false): void {
    const binding = this.binding(code);
    if (!binding || repeat || this.disposed) return;
    const device: PairDeviceId = { kind: 'keys', group: binding.group };
    const seated = this.seatOf(device);
    if (!seated && !this.acceptsJoin()) return;
    this.heldKeys.set(code, binding.action);
    if (!seated) {
      this.join(device);
      return;
    }
    const state = this.seats[seated];
    state.keys.set(code, binding.action);
    if (state.suppressedKeys.has(code)) return;
    if (this.isActiveNow()) this.noteButton(seated, binding.action);
    else if (this.menu) this.noteMenuAction(seated, binding.action);
  }

  keyUp(code: string): void {
    const binding = this.binding(code);
    if (!binding) return;
    this.heldKeys.delete(code);
    const seat = this.seatOf({ kind: 'keys', group: binding.group });
    if (!seat) return;
    const state = this.seats[seat];
    state.keys.delete(code);
    state.suppressedKeys.delete(code);
    if (this.isActiveNow()) this.noteDirections(seat);
  }

  /**
   * One pad-list read per call. New pads swallow everything they already hold,
   * an unassigned pad joins on a deliberate press, a vanished pad loses its
   * seat, and a reorder keeps every assignment on its device. A seated pad
   * reads through its seat's saved layout, so a rebind acts at once; the seat
   * also owns any armed settings capture.
   */
  pollPads(): void {
    if (this.disposed) return;
    let raw: readonly (Gamepad | null)[] | null | undefined = null;
    try { raw = this.source(); } catch { raw = null; }
    const pads = (raw ?? []).filter((pad): pad is Gamepad => !!pad && pad.connected !== false);

    const standard = pads.filter(candidate => candidate.mapping === 'standard');
    const known = [...this.pads.values()];
    const claimed = new Set<number>();
    for (const pad of standard) {
      const duplicate = standard.filter(candidate => candidate.id === pad.id).length > 1
        || known.filter(entry => entry.id === pad.id).length > 1;
      const sameId = known.filter(entry => entry.id === pad.id && !claimed.has(entry.uid));
      // Different ids follow their id across a reorder. Duplicate ids stay on index:
      // a swap is invisible, and leaving the index drops the seat instead of guessing.
      const entry = duplicate ? sameId.find(candidate => candidate.index === pad.index) : sameId[0];
      if (entry) {
        entry.index = pad.index;
        const owner = this.seatOf({ kind: 'pad', uid: entry.uid });
        // Combat samples through the seat's saved layout; menus and overlays
        // read the fixed physical one, so confirm and back stay on South/East
        // whatever a rebind assigns. The flip keeps buttons held at the
        // previous read waiting for a release; a fresh front strikes at once.
        entry.reader.mapping = owner && this.isActiveNow() ? this.padLayouts()[owner] : MENU_PAD_PROFILE;
        entry.reader.capture = owner ? padCaptureSink(owner) : null;
        entry.reader.poll(pad);
        claimed.add(entry.uid);
        continue;
      }
      // A first sight is not a deliberate press: swallow what the pad already holds.
      const uid = this.nextUid++;
      const fresh: PadEntry = { uid, id: pad.id, index: pad.index, reader: new FixedPadReader() };
      this.pads.set(uid, fresh);
      fresh.reader.adopt(pad);
      claimed.add(uid);
    }

    for (const uid of [...this.pads.keys()]) {
      if (claimed.has(uid)) continue;
      this.pads.delete(uid);
      const seat = this.seatOf({ kind: 'pad', uid });
      if (!seat) continue;
      const state = this.seats[seat];
      state.device = null;
      state.lost = true;
      resetSeatInput(state);
      this.emit({ type: 'seatLost', seat, device: { kind: 'pad', uid } });
    }

    let pauseSeen = false;
    for (const uid of claimed) {
      const entry = this.pads.get(uid)!;
      const snapshot = entry.reader.snapshot;
      if (snapshot.status !== 'ready') continue;
      const device: PairDeviceId = { kind: 'pad', uid };
      const seat = this.seatOf(device);
      if (seat) pauseSeen = this.readSeatPad(seat, snapshot) || pauseSeen;
      else if (this.acceptsJoin() && snapshot.pressed.length) this.join(device);
    }
    if (pauseSeen) this.emit({ type: 'pauseRequest' });
  }

  /** Merges the seat's routed pad snapshot into its state; presses stay per seat. */
  private readSeatPad(seat: Seat, snapshot: ReturnType<FixedPadReader['poll']>): boolean {
    const state = this.seats[seat];
    state.padHeld = new Set(snapshot.actions.filter(action => action !== 'pause'));
    state.padDirections = { ...snapshot.directions };
    const pause = snapshot.pressed.includes('pause');
    if (this.isActiveNow()) {
      for (const action of snapshot.pressed) {
        if (action === 'pause') continue;
        if (action === 'jump') { state.pendingJump = true; continue; }
        if (action === 'dodge') { this.pendingDodgePress(seat); continue; }
        this.notePress(seat, action as PressButton);
      }
      this.noteDirections(seat);
      state.menuDirections = { ...snapshot.directions };
      return pause;
    }
    if (this.menu) this.noteMenuPad(seat, snapshot);
    else state.menuDirections = { ...snapshot.directions };
    return this.menu && pause;
  }

  /** Keyboard groups own a fixed seat. Pads fill a lost seat, then the first free one. */
  private join(device: PairDeviceId): Seat | null {
    if (this.disposed) return null;
    const existing = this.seatOf(device);
    if (existing) return existing;
    const seat = device.kind === 'keys'
      ? (device.group === 'keys-p1' ? 'p1' : 'p2')
      : device.kind === 'pad' ? this.padSeat() : null;
    if (!seat || seat === this.cpuSeat || this.seats[seat].device) {
      const full = SEATS.every(occupied => this.seats[occupied].device !== null || occupied === this.cpuSeat);
      this.emit({ type: 'declined', device, reason: full ? 'full' : 'taken' });
      return null;
    }
    this.assign(seat, device);
    this.emit({ type: 'join', seat, device });
    return seat;
  }

  private padSeat(): Seat | null {
    const claimable = SEATS.filter(seat => seat !== this.cpuSeat);
    const lost = claimable.find(seat => this.seats[seat].lost && this.seats[seat].device === null);
    if (lost) return lost;
    return claimable.find(seat => this.seats[seat].device === null) ?? null;
  }

  private acceptsJoin(): boolean {
    return this.isActiveNow() || this.menu || this.rebind;
  }

  private pulse(seat: Seat): PairMenuPulse {
    const existing = this.menuPulses.find(item => item.seat === seat);
    if (existing) return existing;
    const created: PairMenuPulse = {
      seat, confirm: false, cancel: false, left: false, right: false, up: false, down: false,
    };
    this.menuPulses.push(created);
    return created;
  }

  private noteMenuAction(seat: Seat, action: PairAction): void {
    const pulse = this.pulse(seat);
    if (action === 'light') pulse.confirm = true;
    else if (action === 'leadKick') pulse.cancel = true;
    else if (action === 'left' || action === 'right' || action === 'up' || action === 'down') pulse[action] = true;
  }

  private noteMenuPad(seat: Seat, snapshot: ReturnType<FixedPadReader['poll']>): void {
    const state = this.seats[seat];
    const confirm = snapshot.pressed.includes('light');
    const cancel = snapshot.pressed.includes('leadKick');
    const rising = DIRECTION_KEYS.filter(key => snapshot.directions[key] && !state.menuDirections[key]);
    state.menuDirections = { ...snapshot.directions };
    if (!confirm && !cancel && rising.length === 0) return;
    const pulse = this.pulse(seat);
    if (confirm) pulse.confirm = true;
    if (cancel) pulse.cancel = true;
    for (const key of rising) pulse[key] = true;
  }

  private assign(seat: Seat, device: PairDeviceId): void {
    const state = this.seats[seat];
    state.device = device;
    state.lost = false;
    // A new device ownership starts a new gesture scope: a press recorded under
    // the previous one can no longer complete on this panel.
    this.deferred.retire();
    resetSeatInput(state);
    if (device.kind === 'touch') return;
    if (device.kind === 'pad') {
      this.pads.get(device.uid)?.reader.suppressHeld();
      return;
    }
    // The whole group joins at once: every held key of the group waits for a release.
    for (const [code, action] of this.heldKeys) {
      if (this.binding(code)?.group !== device.group) continue;
      state.keys.set(code, action);
      state.suppressedKeys.add(code);
    }
  }

  /** The seat's effective held frame: assigned keyboard, routed pad and touch pointers, suppression excluded. */
  private heldFrame(seat: Seat): DirectionFrame {
    const state = this.seats[seat];
    const held = idleInput();
    for (const [code, action] of state.keys) {
      if (state.suppressedKeys.has(code)) continue;
      held[action] = true;
    }
    for (const action of state.padHeld) held[action] = true;
    for (const key of DIRECTION_KEYS) if (state.padDirections[key]) held[key] = true;
    for (const action of state.touch.values()) {
      if (action === 'left' || action === 'right' || action === 'up' || action === 'down' || action === 'block') held[action] = true;
    }
    return directionFrame(held);
  }

  /** Attack buttons still physically held by the seat's devices, for the hold-to-release command contract. */
  private heldButtons(seat: Seat): PressButton[] {
    const state = this.seats[seat], held = new Set<PressButton>();
    for (const [code, action] of state.keys) {
      if (state.suppressedKeys.has(code)) continue;
      if (TOUCH_PRESSES.includes(action)) held.add(action as PressButton);
    }
    for (const action of state.padHeld) if (TOUCH_PRESSES.includes(action)) held.add(action as PressButton);
    for (const action of state.touch.values()) if (TOUCH_PRESSES.includes(action as PairAction)) held.add(action as PressButton);
    return [...held];
  }

  /** A copy of the seat's held frame: the panel snapshots it when a deferred press lands (#471). */
  heldFrameOf(seat: Seat): DirectionFrame {
    return this.heldFrame(seat);
  }

  private noteDirections(seat: Seat): void {
    const state = this.seats[seat];
    const frame = this.heldFrame(seat);
    if (sameFrame(frame, state.lastNoted)) return;
    state.lastNoted = { ...frame };
    state.pending.push({ type: 'directions', frame: { ...frame } });
  }

  private noteButton(seat: Seat, action: PairAction): void {
    if (action === 'jump') { this.seats[seat].pendingJump = true; return; }
    if (action === 'dodge') { this.pendingDodgePress(seat); return; }
    if (DIRECTION_ACTIONS.includes(action)) { this.noteDirections(seat); return; }
    this.notePress(seat, action as PressButton);
  }

  /**
   * Records one fresh dodge press with the directions of its edge (#770): the
   * press is classified by this captured frame on the consuming step, so a
   * direction that arrives or leaves after the press cannot redefine it.
   */
  private pendingDodgePress(seat: Seat, context?: DirectionFrame): void {
    const state = this.seats[seat];
    state.pendingDodge = true;
    state.pendingDodgeContext = context ? { ...context } : this.heldFrame(seat);
  }

  /**
   * Queues one recorded button press. The chord a deferred tap captured rides on
   * the strike as its `context` (#471, #477): the model resolves the move against
   * it without counting a direction edge, so only the seat's real held frame —
   * noted the usual deduplicated way right here — feeds the command history.
   */
  private notePress(seat: Seat, button: PressButton, context?: DirectionFrame): void {
    const state = this.seats[seat];
    if (state.pending.filter(event => event.type !== 'directions').length >= PRESS_LIMIT) return;
    this.noteDirections(seat);
    state.pending.push(context ? { type: 'press', button, context: { ...context } } : { type: 'press', button });
  }

  /** A direct macro of the touch panel: the model resolves the move itself. */
  private noteAttack(seat: Seat, kind: Attack, context?: DirectionFrame): void {
    const state = this.seats[seat];
    if (state.pending.filter(event => event.type !== 'directions').length >= PRESS_LIMIT) return;
    this.noteDirections(seat);
    state.pending.push(context ? { type: 'attack', kind, context: { ...context } } : { type: 'attack', kind });
  }

  /** Consumes the presses recorded for the seat since the previous call. */
  input(seat: Seat): FightInput {
    const state = this.seats[seat];
    const pending = state.pending;
    state.pending = [];
    const jump = state.pendingJump;
    state.pendingJump = false;
    const dodge = state.pendingDodge;
    state.pendingDodge = false;
    const dodgeContext = state.pendingDodgeContext;
    state.pendingDodgeContext = null;
    const dog = state.pendingDog;
    state.pendingDog = false;
    return fightInput({ held: this.heldFrame(seat), buttons: this.heldButtons(seat), events: pending, jump, dodge,
      ...(dodge && dodgeContext ? { dodgeContext } : {}), dog });
  }

  /** Drops held keys, pads, pending technique taps and both histories; every held button needs a fresh press. */
  clear(): void {
    this.events = [];
    this.menuPulses = [];
    this.heldKeys.clear();
    this.deferred.clear();
    for (const seat of SEATS) resetSeatInput(this.seats[seat]);
    for (const entry of this.pads.values()) entry.reader.suppressHeld();
  }

  /**
   * Pause-side clear: drops the combat input of both seats — held keys and pad
   * holds, queued presses and uncommitted technique taps — so a resumed round
   * replays nothing, while keeping the touch pointer records the release gate
   * reads. A finger still down on a panel button keeps the round paused until
   * the pointer is released, cancelled or loses capture (#464, #472).
   */
  suspend(): void {
    this.events = [];
    this.menuPulses = [];
    this.heldKeys.clear();
    // The pause is a scope change: pending taps are retired while their pointer
    // records survive for the release gate below (#472).
    this.deferred.retire();
    for (const seat of SEATS) {
      const state = this.seats[seat];
      const pointers = [...state.touch];
      resetSeatInput(state);
      for (const [pointerId, action] of pointers) state.touch.set(pointerId, action);
    }
    for (const entry of this.pads.values()) entry.reader.suppressHeld();
  }

  /** The host is going away: both seats and the pad routing end quietly, and the adapter stops. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    for (const seat of SEATS) {
      this.seats[seat].device = null;
      this.seats[seat].lost = false;
    }
    this.pads.clear();
  }
}

function blankSeat(): SeatState {
  return {
    device: null, lost: false, keys: new Map(), suppressedKeys: new Set(), touch: new Map(),
    pendingJump: false, pendingDodge: false, pendingDodgeContext: null, pendingDog: false, pending: [], lastNoted: neutralFrame(),
    padHeld: new Set(), padDirections: neutralDirections(), menuDirections: neutralDirections(),
  };
}

function resetSeatInput(state: SeatState): void {
  state.keys.clear();
  state.suppressedKeys.clear();
  state.touch.clear();
  state.pending = [];
  state.pendingJump = false;
  state.pendingDodge = false;
  state.pendingDodgeContext = null;
  state.pendingDog = false;
  state.lastNoted = neutralFrame();
  state.padHeld = new Set();
  state.padDirections = neutralDirections();
  state.menuDirections = neutralDirections();
}

function defaultPads(): readonly (Gamepad | null)[] | null {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
  return navigator.getGamepads();
}

export function createPairInput(options: PairInputOptions = {}): PairInputAdapter {
  return new PairInputAdapter(options);
}

/**
 * Document wiring for the pair adapter: the same typing and focused-control
 * guards as the single-seat input; page scrolling is suppressed only while the
 * adapter accepts the key. The CPU mark keeps its seat's group seatless, so
 * those keys are not accepted: they stay with the page and the focused control
 * answers — the CPU pick's arrows ride the human's own seat (#539). The signal
 * ends both listeners with the host.
 */
export function attachPairKeyboard(target: Document, adapter: PairInputAdapter, signal: AbortSignal): void {
  target.addEventListener('keydown', event => {
    if (typingTarget(event.target) || spaceOnControl(event)) return;
    if (!adapter.handles(event.code) || !adapter.wantsKeyboard()) return;
    if (adapter.declinedByCpuSeat(event.code)) return;
    event.preventDefault();
    event.stopPropagation();
    adapter.keyDown(event.code, event.repeat);
  }, { signal, capture: true });
  target.addEventListener('keyup', event => {
    if (!adapter.handles(event.code)) return;
    adapter.keyUp(event.code);
  }, { signal });
}

/**
 * Panel wiring for the seat that owns the screen's touch controls: every
 * `[data-input]` button under `root` feeds the adapter through pointer events,
 * with the same pointer capture and held styling the single-seat device input
 * uses. Held movement, block and the fixed rows record at pointerdown; buttons
 * of the scrollable technique list record their pointer at pointerdown and
 * commit only on a clean tap — a swipe that scrolls the list (#462), a
 * cancelled pointer or a pause drops the pending technique instead of queueing
 * it (#472), and the clean tap keeps the directions held at its pointerdown
 * (#471): lifting a chord finger first must not rewrite the move. The gesture
 * lifetime lives in the adapter's shared layer; this wiring only keeps the
 * pressed styling. The panel never joins a seat on its own, so a press without
 * a touch seat is dropped.
 */
export function attachPairTouch(root: ParentNode, adapter: PairInputAdapter, signal: AbortSignal): void {
  /** Direct controls, whose press acts at pointerdown. */
  const pointers = new Map<number, { action: PairTouchAction; button: HTMLElement }>();
  /** Deferred techniques, presentational only: the adapter owns their lifetime. */
  const techniques = new Map<number, HTMLElement>();
  const heldOn = (button: HTMLElement): boolean =>
    [...pointers.values()].some(pointer => pointer.button === button) ||
    [...techniques.values()].some(held => held === button);
  for (const button of root.querySelectorAll<HTMLElement>('[data-input]')) {
    const action = button.dataset.input as PairTouchAction;
    const tapButton = isTechniqueButton(button);
    button.addEventListener('pointerdown', event => {
      event.preventDefault();
      if (button.getAttribute('aria-disabled') === 'true') return;
      try { button.setPointerCapture(event.pointerId); } catch { /* Pointer already gone. */ }
      button.classList.add('active');
      if (tapButton) {
        // The adapter reads the chord at this contact: the releases that follow
        // the tap do not get to redefine it (#471).
        techniques.set(event.pointerId, button);
        adapter.touchTapDown(event.pointerId, action, undefined, { x: event.clientX, y: event.clientY });
        return;
      }
      pointers.set(event.pointerId, { action, button });
      adapter.touchDown(event.pointerId, action, touchDashContext(button));
    }, { signal });
    button.addEventListener('pointermove', event => {
      // Past the tap slop the finger is scrolling the list: the shared layer
      // retires the technique for good and reports that crossing once.
      if (!techniques.has(event.pointerId)) return;
      if (adapter.touchTapMove(event.pointerId, event.clientX, event.clientY)) button.classList.toggle('active', heldOn(button));
    }, { signal });
    const release = (event: PointerEvent): void => {
      if (techniques.delete(event.pointerId)) {
        if (event.type === 'pointerup') adapter.touchTapUp(event.pointerId);
        else adapter.touchTapCancel(event.pointerId);
        button.classList.toggle('active', heldOn(button));
      }
      if (!pointers.delete(event.pointerId)) return;
      adapter.touchUp(event.pointerId);
      button.classList.toggle('active', heldOn(button));
    };
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) button.addEventListener(name, release, { signal });
  }
}

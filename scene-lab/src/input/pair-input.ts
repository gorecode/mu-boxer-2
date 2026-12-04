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
 * Tested against the API surface, not physical hardware: identical `Gamepad.id`
 * strings are distinct devices, but two same-model pads that swap indexes are
 * indistinguishable through the public API.
 */
import type { FightInput } from '../fight/control-input.ts';
import { spaceOnControl, typingTarget } from '../fight/device-input.ts';
import { directionFrame, idleInput } from '../fight/model.ts';
import type { DirectionFrame, InputEvent, PressButton, Seat } from '../fight/types.ts';
import { FixedPadReader, neutralDirections, type PadDirections, type PadSupplier } from './gamepad.ts';
import {
  devicesEqual, freeSeat, keyboardAction, SEATS,
  type PairAction, type PairDeviceId,
} from './pair-seats.ts';

export type PairEvent =
  | { type: 'join'; seat: Seat; device: PairDeviceId }
  /** A deliberate press found no seat for the device. */
  | { type: 'declined'; device: PairDeviceId; reason: 'full' }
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

interface SeatState {
  device: PairDeviceId | null;
  lost: boolean;
  /** Held codes of the assigned keyboard group; join-time keys stay in `suppressedKeys` until release. */
  keys: Map<string, PairAction>;
  suppressedKeys: Set<string>;
  pendingJump: boolean;
  pendingDodge: boolean;
  pending: InputEvent[];
  lastNoted: DirectionFrame;
  padHeld: Set<PairAction>;
  padDirections: PadDirections;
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
  /** Aborting clears both seats, frees every device and stops the adapter. */
  signal?: AbortSignal;
}

const DIRECTION_KEYS = ['left', 'right', 'up', 'down'] as const;
const DIRECTION_ACTIONS: readonly PairAction[] = ['left', 'right', 'up', 'down', 'block'];
/** Same queue budget as the single-seat device input. */
const PRESS_LIMIT = 3;

const neutralFrame = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });

const sameFrame = (a: DirectionFrame, b: DirectionFrame): boolean =>
  DIRECTION_ACTIONS.every(action => a[action as keyof DirectionFrame] === b[action as keyof DirectionFrame]);

export class PairInputAdapter {
  private readonly source: PadSupplier;
  private readonly active: () => boolean;
  private readonly signal: AbortSignal | undefined;
  private readonly seats: Record<Seat, SeatState>;
  private readonly pads = new Map<number, PadEntry>();
  private readonly heldKeys = new Map<string, PairAction>();
  private nextUid = 1;
  private events: PairEvent[] = [];
  private disposed = false;
  /** While set, an unassigned pad may take a free seat even though combat sampling is off. */
  private rebind = false;

  constructor(options: PairInputOptions = {}) {
    this.source = options.source ?? defaultPads;
    this.active = options.active ?? (() => true);
    this.signal = options.signal;
    this.seats = { p1: blankSeat(), p2: blankSeat() };
    this.signal?.addEventListener('abort', () => this.dispose(), { once: true });
  }

  /** True while the host accepts input; joins and presses stop when it is not. */
  isActiveNow(): boolean {
    return !this.disposed && this.active();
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
    const binding = keyboardAction(code);
    if (!binding || this.disposed) return false;
    this.heldKeys.set(code, binding.action);
    const device: PairDeviceId = { kind: 'keys', group: binding.group };
    if (this.seatOf(device)) return false;
    return this.join(device) !== null;
  }

  /** True when no seat is still holding the control that joined it or a combat button. */
  handsReleased(): boolean {
    return SEATS.every(seat => {
      const state = this.seats[seat];
      if (state.suppressedKeys.size > 0 || state.padHeld.size > 0) return false;
      return DIRECTION_KEYS.every(key => !state.padDirections[key]);
    });
  }

  /** Drained since the previous call. */
  drainEvents(): PairEvent[] {
    const drained = this.events;
    this.events = [];
    return drained;
  }

  seatStatus(seat: Seat): PairSeatStatus {
    const state = this.seats[seat];
    return { seat, device: state.device, lost: state.lost };
  }

  seatStatuses(): PairSeatStatus[] {
    return SEATS.map(seat => this.seatStatus(seat));
  }

  /** True when the key belongs to any keyboard seat group; the host suppresses page scrolling for it. */
  handles(code: string): boolean {
    return keyboardAction(code) !== null;
  }

  private emit(event: PairEvent): void {
    this.events.push(event);
  }

  private seatOf(device: PairDeviceId): Seat | null {
    return SEATS.find(seat => devicesEqual(this.seats[seat].device, device)) ?? null;
  }

  /** Joins via keyboard. Auto-repeat holds never act; releases always clean up. */
  keyDown(code: string, repeat = false): void {
    const binding = keyboardAction(code);
    if (!binding || repeat || !this.isActiveNow()) return;
    this.heldKeys.set(code, binding.action);
    const seat = this.seatOf({ kind: 'keys', group: binding.group });
    if (seat) {
      this.seats[seat].keys.set(code, binding.action);
      this.noteButton(seat, binding.action);
      return;
    }
    this.join({ kind: 'keys', group: binding.group });
  }

  keyUp(code: string): void {
    const binding = keyboardAction(code);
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
   * seat, and a reorder keeps every assignment on its device.
   */
  pollPads(): void {
    if (this.disposed) return;
    let raw: readonly (Gamepad | null)[] | null | undefined = null;
    try { raw = this.source(); } catch { raw = null; }
    const pads = (raw ?? []).filter((pad): pad is Gamepad => !!pad && pad.connected !== false);

    const claimed = new Set<number>();
    for (const pad of pads.filter(candidate => candidate.mapping === 'standard')) {
      // A device keeps its identity by exact position and id, then by id across a reorder.
      let entry = [...this.pads.values()].find(candidate =>
        !claimed.has(candidate.uid) && candidate.index === pad.index && candidate.id === pad.id);
      if (!entry) entry = [...this.pads.values()].find(candidate =>
        !claimed.has(candidate.uid) && candidate.id === pad.id);
      if (entry) {
        entry.index = pad.index;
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
      else if ((this.isActiveNow() || this.rebind) && snapshot.pressed.length) this.join(device);
    }
    if (pauseSeen) this.emit({ type: 'pauseRequest' });
  }

  /** Merges the seat's routed pad snapshot into its state; presses stay per seat. */
  private readSeatPad(seat: Seat, snapshot: ReturnType<FixedPadReader['poll']>): boolean {
    const state = this.seats[seat];
    state.padHeld = new Set(snapshot.actions.filter(action => action !== 'pause'));
    state.padDirections = { ...snapshot.directions };
    if (!this.isActiveNow()) return false;
    let pause = false;
    for (const action of snapshot.pressed) {
      if (action === 'pause') { pause = true; continue; }
      if (action === 'jump') { state.pendingJump = true; continue; }
      if (action === 'dodge') { state.pendingDodge = true; continue; }
      this.notePress(seat, action as PressButton);
    }
    this.noteDirections(seat);
    return pause;
  }

  /** Joins the first free slot or records the rejection. */
  private join(device: PairDeviceId): Seat | null {
    const seat = freeSeat(SEATS.filter(occupied => this.seats[occupied].device !== null));
    if (!seat) {
      this.emit({ type: 'declined', device, reason: 'full' });
      return null;
    }
    this.assign(seat, device);
    this.emit({ type: 'join', seat, device });
    return seat;
  }

  private assign(seat: Seat, device: PairDeviceId): void {
    const state = this.seats[seat];
    state.device = device;
    state.lost = false;
    resetSeatInput(state);
    if (device.kind !== 'keys') {
      this.pads.get(device.uid)?.reader.suppressHeld();
      return;
    }
    // The whole group joins at once: every held key of the group waits for a release.
    for (const [code, action] of this.heldKeys) {
      if (keyboardAction(code)?.group !== device.group) continue;
      state.keys.set(code, action);
      state.suppressedKeys.add(code);
    }
  }

  /** The seat's effective held frame: assigned keyboard plus routed pad, suppression excluded. */
  private heldFrame(seat: Seat): DirectionFrame {
    const state = this.seats[seat];
    const held = idleInput();
    for (const [code, action] of state.keys) {
      if (state.suppressedKeys.has(code)) continue;
      held[action] = true;
    }
    for (const action of state.padHeld) held[action] = true;
    for (const key of DIRECTION_KEYS) if (state.padDirections[key]) held[key] = true;
    return directionFrame(held);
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
    if (action === 'dodge') { this.seats[seat].pendingDodge = true; return; }
    if (DIRECTION_ACTIONS.includes(action)) { this.noteDirections(seat); return; }
    this.notePress(seat, action as PressButton);
  }

  private notePress(seat: Seat, button: PressButton): void {
    const state = this.seats[seat];
    if (state.pending.filter(event => event.type !== 'directions').length >= PRESS_LIMIT) return;
    this.noteDirections(seat);
    state.pending.push({ type: 'press', button });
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
    return { held: this.heldFrame(seat), events: pending, jump, dodge };
  }

  /** Drops held keys, pads and both histories; every held button needs a fresh press. */
  clear(): void {
    this.events = [];
    this.heldKeys.clear();
    for (const seat of SEATS) resetSeatInput(this.seats[seat]);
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
    device: null, lost: false, keys: new Map(), suppressedKeys: new Set(),
    pendingJump: false, pendingDodge: false, pending: [], lastNoted: neutralFrame(),
    padHeld: new Set(), padDirections: neutralDirections(),
  };
}

function resetSeatInput(state: SeatState): void {
  state.keys.clear();
  state.suppressedKeys.clear();
  state.pending = [];
  state.pendingJump = false;
  state.pendingDodge = false;
  state.lastNoted = neutralFrame();
  state.padHeld = new Set();
  state.padDirections = neutralDirections();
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
 * adapter accepts the key. The signal ends both listeners with the host.
 */
export function attachPairKeyboard(target: Document, adapter: PairInputAdapter, signal: AbortSignal): void {
  target.addEventListener('keydown', event => {
    if (typingTarget(event.target) || spaceOnControl(event)) return;
    if (!adapter.handles(event.code) || !adapter.isActiveNow()) return;
    event.preventDefault();
    adapter.keyDown(event.code, event.repeat);
  }, { signal });
  target.addEventListener('keyup', event => {
    if (!adapter.handles(event.code)) return;
    adapter.keyUp(event.code);
  }, { signal });
}

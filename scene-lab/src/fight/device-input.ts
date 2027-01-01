import type { FightInput } from './control-input.ts';
import { fightInput } from './control-input.ts';
import { neutralDirections, pad } from '../input/gamepad.ts';
import { cutsceneSpaceLatched } from '../game/cutscene-hold.ts';
import { PadFightInput, padHeldButtons, type PadFightButton, type PadFightPoll } from './pad-input.ts';
import { isScrollableAttackButton, TechniqueTaps } from '../input/tap-gesture.ts';
import type { LatencyPress } from './input-latency.ts';
import { directionFrame, idleInput, type Attack, type Input, type InputEvent, type PressButton } from './model.ts';
import type { DirectionFrame } from './types.ts';

export type Button = Exclude<keyof Input, 'attackPressed' | 'attackPresses' | 'events'>;
const DEFAULT_BINDINGS: Record<string, Button> = {
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', KeyS: 'down', ArrowDown: 'down',
  KeyW: 'up', ArrowUp: 'up', Space: 'jump', KeyJ: 'light', KeyK: 'heavy', KeyL: 'block', KeyU: 'dodge',
  KeyN: 'leadKick', KeyM: 'rearKick',
};
const directionButtons = new Set<Button>(['left', 'right', 'down', 'up', 'block']);
const attackButtons = new Set<Button>(['light', 'heavy', 'leadKick', 'rearKick']);
// The direct macros of both arsenals: each tap requests its own move kind.
const directButtons = new Set<Button>(['long', 'overhand', 'backfist', 'ram', 'counter', 'doublePiston', 'heelSlide', 'crouchKick', 'crouchSweep',
  'lowHigh', 'thrust', 'spin', 'dirtFlick', 'shot', 'shotDown']);
const TYPING = 'input:not([type=checkbox]),select,textarea,[contenteditable=true]';
const ACTIVATABLE = 'button,a,input,summary';

// A direct dash captures forward at contact without injecting a movement edge.
export function touchDashContext(button: HTMLElement): DirectionFrame | undefined {
  const facing = button.dataset.dashFacing;
  if (!facing) return;
  return { left: facing === '-1', right: facing === '1', down: false, up: false, block: false };
}

/** Typing inside a form control never reaches the fight. */
export function typingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && !!target.closest(TYPING);
}
/** Space on a focused control activates the control instead of jumping. */
export function spaceOnControl(event: KeyboardEvent): boolean {
  return event.code === 'Space' && event.target instanceof HTMLElement && !!event.target.closest(ACTIVATABLE);
}

export interface DeviceInput {
  /** Includes presses received since the last simulation step. */
  idle(): boolean;
  /** Ordered device input for the next model step; consumes the presses recorded since the previous step. */
  input(): FightInput;
  /** Polls the gamepad once per animation frame; while `active`, pad edges are recorded like the other devices. */
  pollPad(active: boolean): PadFightPoll;
  /** Drops every held key, pointer and pad button together with the recorded presses; each needs a new press. */
  clear(): void;
}

/** Optional read-only latency sink; it sees the receipt of attack presses, not the model or the DOM. */
export interface DeviceInputLatency {
  press(receipt: LatencyPress): void;
  /** Marks a receipt the device input queue refused; it never reaches the model. */
  refuse(trace: number | undefined, reason: string, at: number): void;
}

/**
 * Keyboard, touch buttons (`[data-input]` under `root`) and gamepad → one `FightInput` of raw presses and ordered
 * direction frames. The model recognizes the commands; this only merges devices and drops a press that would
 * duplicate an action another device already holds. Outside `active()` nothing is recorded.
 *
 * `keyboard` supplies the physical `code → action` table; the fight host passes the saved P1 profile so a rebind
 * acts on the very next key, and the default keeps the standard WASD layout.
 */
export function createDeviceInput(
  root: ParentNode,
  signal: AbortSignal,
  active: () => boolean,
  latency?: DeviceInputLatency,
  keyboard: () => Record<string, Button> = () => DEFAULT_BINDINGS,
): DeviceInput {
  const keys = new Map<string, Button>();
  const pointers = new Map<number, { action: Button; button: HTMLButtonElement; deferred: boolean }>();
  /** Scrollable technique presses: the pointer is down, the move waits for a clean tap. */
  const taps = new TechniqueTaps<{
    action: Button; button: HTMLButtonElement; context: DirectionFrame; duplicate: boolean; trace?: number;
  }>();
  const padInput = new PadFightInput(pad);
  let pendingJump = false;
  let pendingDodge = false;
  /** The directions the pending dodge press captured at its edge (#770). */
  let pendingDodgeContext: DirectionFrame | null = null;
  /** The touch panel's direct dog button: one voluntary call request of the next step (#569). */
  let pendingDog = false;
  let pendingEvents: InputEvent[] = [];
  let padHeld = new Set<PadFightButton>();
  let padDirections = neutralDirections();
  /** The active scope the pending taps were recorded in; a flip retires them. */
  let scopeActive = active();

  /**
   * Samples the host scope on every read and touch event: leaving it retires
   * the pending technique presses even when the host does not clear the input
   * itself, so a tap from the paused fight cannot strike after the resume.
   */
  function syncScope(): boolean {
    const now = active();
    if (scopeActive && !now) retireTaps();
    scopeActive = now;
    return now;
  }

  function releasePointers(): void {
    for (const [id, held] of pointers) {
      try { held.button.releasePointerCapture(id); } catch { /* Capture already released. */ }
    }
    pointers.clear();
    taps.clear();
    root.querySelectorAll('.touch-controls .active').forEach(button => button.classList.remove('active'));
  }
  /**
   * A host-scope change (blur) retires the pending technique presses: their
   * pointers stay recorded until the lift, which then commits nothing. The
   * pressed styling drops with the scope.
   */
  function retireTaps(): void {
    for (const tap of taps.pendingValues()) tap.button.classList.remove('active');
    taps.retire();
  }
  function padInputHeld(): Input {
    const held = idleInput();
    for (const action of padHeld) held[action] = true;
    held.left = padDirections.left; held.right = padDirections.right;
    held.up = padDirections.up; held.down = padDirections.down;
    return held;
  }
  function keyboardInput(): Input {
    const held = idleInput();
    for (const key of keys.values()) held[key] = true;
    for (const pointer of pointers.values()) if (!pointer.deferred) held[pointer.action] = true;
    return held;
  }
  function input(): FightInput {
    syncScope();
    const current = keyboardInput();
    const fromPad = padInputHeld();
    for (const key of ['left', 'right', 'down', 'block', 'light', 'heavy', 'leadKick', 'rearKick'] as const) {
      if (fromPad[key]) current[key] = true;
    }
    current.up = !!current.up || padDirections.up;
    const dog = pendingDog;
    current.jump = pendingJump; pendingJump = false;
    current.dodge = pendingDodge; pendingDodge = false;
    const dodgeContext = pendingDodgeContext; pendingDodgeContext = null;
    pendingDog = false;
    current.events = pendingEvents; pendingEvents = [];
    const buttons = (['light', 'heavy', 'leadKick', 'rearKick'] as const).filter(button => current[button]);
    return fightInput({ held: directionFrame(current), buttons, events: current.events, jump: current.jump, dodge: !!current.dodge,
      ...(current.dodge && dodgeContext ? { dodgeContext } : {}), dog });
  }
  function heldInput(): Input {
    const held = keyboardInput();
    const fromPad = padInputHeld();
    for (const key of ['left', 'right', 'down', 'up', 'block', 'light', 'heavy', 'leadKick', 'rearKick', 'jump', 'dodge'] as const) {
      if (fromPad[key]) held[key] = true;
    }
    return held;
  }
  function sourceHeld(action: Button | PadFightButton): boolean {
    for (const key of keys.values()) if (key === action) return true;
    for (const pointer of pointers.values()) if (!pointer.deferred && pointer.action === action) return true;
    return false;
  }
  function pressLimitReached(): boolean {
    return pendingEvents.filter(event => event.type !== 'directions').length >= 3;
  }
  function noteDirections(): void {
    pendingEvents.push({ type: 'directions', frame: directionFrame(heldInput()) });
  }
  /** True when the event entered the queue; false means the queue refused it and it never reaches the model. */
  function notePress(button: PressButton, trace?: number, context?: DirectionFrame): boolean {
    if (pressLimitReached()) return false;
    // A deferred tap captured its chord at pointerdown: the strike resolves
    // against that frame while the command history keeps reading real changes.
    if (context === undefined) noteDirections();
    if (context === undefined) {
      pendingEvents.push(trace === undefined ? { type: 'press', button } : { type: 'press', button, trace });
    } else {
      pendingEvents.push(trace === undefined ? { type: 'press', button, context } : { type: 'press', button, trace, context });
    }
    return true;
  }
  function noteAttack(kind: Attack, trace?: number, context?: DirectionFrame): boolean {
    if (pressLimitReached()) return false;
    if (context === undefined) noteDirections();
    if (context === undefined) {
      pendingEvents.push(trace === undefined ? { type: 'attack', kind } : { type: 'attack', kind, trace });
    } else {
      pendingEvents.push(trace === undefined ? { type: 'attack', kind, context } : { type: 'attack', kind, trace, context });
    }
    return true;
  }
  /** Records the button; `false` reports an attack receipt the queue refused. */
  function noteBinding(action: Button, duplicate = false, trace?: number, context?: DirectionFrame): boolean {
    if ((action as string) === 'dogSummon') { if (!duplicate) pendingDog = true; }
    else if (action === 'jump') { if (!duplicate) pendingJump = true; }
    else if (action === 'dodge') {
      if (!duplicate) {
        pendingDodge = true;
        // The press is classified by the direction it was made in (#770): a
        // deferred tap keeps the chord captured at its contact, a direct press
        // reads the held frame at this edge.
        pendingDodgeContext = context ?? directionFrame(heldInput());
      }
    }
    else if (directionButtons.has(action)) noteDirections();
    else if (attackButtons.has(action)) return !duplicate && notePress(action as PressButton, trace, context);
    else if (directButtons.has(action)) return noteAttack(action as Attack, trace, context);
    return true;
  }
  /** Diagnostic id stamped onto the recorded receipt and its input event; absent without a latency sink. */
  let nextTrace = 1;
  const traceId = (): number | undefined => latency === undefined ? undefined : nextTrace++;
  const padDuplicate = (action: Button): boolean => padHeld.has(action as PadFightButton);
  /** Only an attack that the model will actually consume starts a latency sample. */
  const latencyRecords = (action: Button, duplicate: boolean): boolean =>
    directButtons.has(action) || attackButtons.has(action) && !duplicate;

  document.addEventListener('keydown', event => {
    if (typingTarget(event.target) || spaceOnControl(event)) return;
    // A Space hold that already skipped a cutscene is not a jump.
    if (event.code === 'Space' && cutsceneSpaceLatched()) return;
    const action = keyboard()[event.code];
    if (!action || !active()) return;
    event.preventDefault();
    if (event.repeat) return;
    const duplicate = padDuplicate(action);
    keys.set(event.code, action);
    const trace = latencyRecords(action, duplicate) ? traceId() : undefined;
    if (trace !== undefined) latency?.press({ source: 'keyboard', request: action, at: performance.now(), eventAt: event.timeStamp, trace });
    if (!noteBinding(action, duplicate, trace)) latency?.refuse(trace, 'queue-full', performance.now());
  }, { signal });
  document.addEventListener('keyup', event => {
    keys.delete(event.code);
    const action = keyboard()[event.code];
    if (action && directionButtons.has(action) && active()) noteDirections();
  }, { signal });
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-input]')) {
    const action = button.dataset.input as Button;
    const key = `button:${action}`;
    button.addEventListener('keydown', event => {
      if (!['Space', 'Enter'].includes(event.code) || !active()) return;
      event.preventDefault(); event.stopPropagation();
      if (event.repeat || button.getAttribute('aria-disabled') === 'true') return;
      const duplicate = padDuplicate(action);
      keys.set(key, action); button.classList.add('active');
      const trace = latencyRecords(action, duplicate) ? traceId() : undefined;
      if (trace !== undefined) latency?.press({ source: 'keyboard', request: action, at: performance.now(), eventAt: event.timeStamp, trace });
      if (!noteBinding(action, duplicate, trace, touchDashContext(button))) latency?.refuse(trace, 'queue-full', performance.now());
    }, { signal });
    button.addEventListener('keyup', event => {
      if (!['Space', 'Enter'].includes(event.code)) return;
      event.preventDefault(); keys.delete(key); if (directionButtons.has(action)) noteDirections(); button.classList.remove('active');
    }, { signal });
    button.addEventListener('blur', () => { keys.delete(key); if (directionButtons.has(action)) noteDirections(); button.classList.remove('active'); }, { signal });
    button.addEventListener('pointerdown', event => {
      if (!syncScope() || button.getAttribute('aria-disabled') === 'true') return;
      event.preventDefault();
      try { button.setPointerCapture(event.pointerId); } catch { /* Pointer already gone. */ }
      const duplicate = padDuplicate(action);
      const trace = latencyRecords(action, duplicate) ? traceId() : undefined;
      if (trace !== undefined) latency?.press({ source: 'touch', request: action, at: performance.now(), eventAt: event.timeStamp, trace });
      // Keep the original chord until a clean lift commits the tap.
      const deferred = isScrollableAttackButton(button);
      const dash = touchDashContext(button);
      const context = deferred ? dash ?? directionFrame(heldInput()) : undefined;
      pointers.set(event.pointerId, { action, button, deferred });
      if (context !== undefined) taps.press(event.pointerId, { action, button, context, duplicate, trace }, event.clientX, event.clientY);
      else if (!noteBinding(action, duplicate, trace, dash)) latency?.refuse(trace, 'queue-full', performance.now());
      button.classList.add('active');
    }, { signal });
    button.addEventListener('pointermove', event => {
      const scrolled = taps.move(event.pointerId, event.clientX, event.clientY);
      if (scrolled) scrolled.button.classList.remove('active');
    }, { signal });
    const release = (event: PointerEvent) => {
      // The scope is sampled before the record is consumed: a pause observed
      // during the gesture retires it first, so this lift commits nothing.
      syncScope();
      const lift = taps.release(event.pointerId);
      if (lift?.clean && event.type === 'pointerup' && scopeActive) {
        const { action: released, context, duplicate, trace } = lift.value;
        if (!noteBinding(released, duplicate, trace, context)) latency?.refuse(trace, 'queue-full', performance.now());
      }
      pointers.delete(event.pointerId); if (directionButtons.has(action)) noteDirections();
      button.classList.toggle('active', [...Array.from(pointers.values(), held => held.action)].includes(button.dataset.input as Button));
    };
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) button.addEventListener(name, release, { signal });
  }
  // A blurred window is a scope change: a technique pressed in the lost focus
  // cannot strike when the finger finally lifts.
  window.addEventListener('blur', retireTaps, { signal });
  return {
    input,
    idle: () => !keys.size && !pointers.size && !padHeld.size && !Object.values(padDirections).some(Boolean)
      && !pendingEvents.length && !pendingJump && !pendingDodge && !pendingDog,
    pollPad(playing: boolean): PadFightPoll {
      syncScope();
      const result = padInput.poll(sourceHeld);
      padHeld = padHeldButtons(result.snapshot.actions);
      padDirections = result.directions;
      if (playing) {
        if (result.directionsChanged) noteDirections();
        if (result.jump) pendingJump = true;
        if (result.dodge) {
          pendingDodge = true;
          // The pad dodge press is classified by the directions of this poll (#770).
          pendingDodgeContext = directionFrame(heldInput());
        }
        for (const press of result.presses) {
          const trace = traceId();
          if (trace !== undefined) latency?.press({ source: 'pad', request: press, at: performance.now(), trace });
          if (!notePress(press as PressButton, trace)) latency?.refuse(trace, 'queue-full', performance.now());
        }
      }
      return result;
    },
    clear(): void {
      keys.clear();
      releasePointers();
      pendingJump = false;
      pendingDodge = false;
      pendingDodgeContext = null;
      pendingDog = false;
      pendingEvents = [];
      padHeld = new Set();
      padDirections = neutralDirections();
      scopeActive = active();
      pad.suppressHeld();
    },
  };
}

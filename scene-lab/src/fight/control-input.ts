import { moves } from './moves.ts';
import type { DeepReadonly, DirectionFrame, Input, InputEvent, PressButton } from './types.ts';
import { idleInput } from './state.ts';

/** One simulation tick: held directions, ordered presses and one-shot movement requests. */
export interface FightInput {
  readonly held: Readonly<DirectionFrame>;
  /** Attack buttons still physically held at this sample; absent when none are held. */
  readonly buttons?: readonly PressButton[];
  readonly events: readonly DeepReadonly<InputEvent>[];
  readonly jump: boolean;
  readonly dodge: boolean;
  /**
   * The directions the fresh dodge press captured at its edge (#770): the press is
   * classified by this frame, not by the held frame of the consuming step. Absent
   * without a fresh press, so ordinary frames keep their established shape.
   */
  readonly dodgeContext?: Readonly<DirectionFrame>;
  /** One-shot voluntary dog-call request of the touch panel and direct macros (#569). */
  readonly dog?: boolean;
}

export function heldInput(frame: FightInput): Input {
  const input: Input = { ...idleInput(), ...frame.held };
  for (const button of frame.buttons ?? []) input[button] = true;
  return input;
}

/** The neutral FightInput: nothing held, nothing pressed, no one-shot requests. */
export function idleFightInput(): FightInput {
  return {
    held: { left: false, right: false, down: false, up: false, block: false },
    events: [], jump: false, dodge: false,
  };
}

/** The parts a device adapter records for one simulation step. */
export interface FightInputParts {
  /** The directions and block still held at the sample. */
  held: DirectionFrame;
  /** Attack buttons still physically held at the sample. */
  buttons?: readonly PressButton[];
  /** Ordered presses and direction frames since the previous sample. */
  events?: readonly InputEvent[];
  /** One-shot movement requests of this step. */
  jump?: boolean;
  dodge?: boolean;
  /** The directions the fresh dodge press captured at its edge (#770). */
  dodgeContext?: DirectionFrame;
  /** The voluntary dog call of the touch panel and direct macros (#569). */
  dog?: boolean;
}

/**
 * Builds the one legal frame both device adapters hand to the model: a copied
 * held frame, the ordered events and the one-shot requests. The dog call stays
 * absent unless it was asked for, so ordinary frames keep their established
 * shape instead of carrying a discriminable `dog: false` (#569).
 */
export function fightInput(parts: FightInputParts): FightInput {
  return {
    held: { ...parts.held },
    ...(parts.buttons && parts.buttons.length ? { buttons: [...parts.buttons] } : {}),
    events: parts.events ? [...parts.events] : [],
    jump: parts.jump === true,
    dodge: parts.dodge === true,
    ...(parts.dodgeContext && parts.dodge === true ? { dodgeContext: { ...parts.dodgeContext } } : {}),
    ...(parts.dog === true ? { dog: true } : {}),
  };
}

export function copyFightInput(value: FightInput): FightInput {
  const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every(key => allowed.includes(key));
  const directions = (v: unknown): v is DirectionFrame => record(v) && keys(v, ['left', 'right', 'down', 'up', 'block']) &&
    ['left', 'right', 'down', 'up', 'block'].every(key => typeof v[key] === 'boolean');
  const trace = (v: unknown): number | undefined | null => v === undefined ? undefined :
    typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
  if (!record(value) || !keys(value, ['held', 'buttons', 'events', 'jump', 'dodge', 'dodgeContext', 'dog']) || !directions(value.held) ||
    !Array.isArray(value.events) || typeof value.jump !== 'boolean' || typeof value.dodge !== 'boolean' ||
    value.dodgeContext !== undefined && !directions(value.dodgeContext) ||
    value.dog !== undefined && typeof value.dog !== 'boolean') throw new RangeError('Invalid fight input');
  const PRESS: readonly PressButton[] = ['light', 'heavy', 'leadKick', 'rearKick'];
  const buttons = value.buttons === undefined ? undefined
    : Array.isArray(value.buttons) && value.buttons.length <= 4
      && value.buttons.every(button => typeof button === 'string' && PRESS.includes(button as PressButton))
      && new Set(value.buttons).size === value.buttons.length
      ? [...value.buttons] as PressButton[] : null;
  if (buttons === null) throw new RangeError('Invalid fight input');
  const events: InputEvent[] = value.events.map((event: unknown): InputEvent => {
    if (record(event)) {
      if (event.type === 'directions' && keys(event, ['type', 'frame']) && directions(event.frame)) return { type: 'directions', frame: { ...event.frame } };
      // The chord of a deferred touch tap rides on its strike (#477): copied as is, a
      // malformed one refuses the whole frame like any other invalid event.
      const context = event.context === undefined ? undefined
        : directions(event.context) ? { ...event.context } : null;
      if (context === null) throw new RangeError('Invalid fight input event');
      const stamped = trace(event.trace);
      if (stamped === null) throw new RangeError('Invalid fight input event');
      if (event.type === 'press' && keys(event, ['type', 'button', 'trace', 'context']) && typeof event.button === 'string' && ['light', 'heavy', 'leadKick', 'rearKick'].includes(event.button)) {
        const button = event.button as Extract<InputEvent, { type: 'press' }>['button'];
        const base: InputEvent = stamped === undefined ? { type: 'press', button } : { type: 'press', button, trace: stamped };
        return context === undefined ? base : { ...base, context };
      }
      if (event.type === 'attack' && keys(event, ['type', 'kind', 'trace', 'context']) && typeof event.kind === 'string' && Object.hasOwn(moves, event.kind)) {
        const kind = event.kind as Extract<InputEvent, { type: 'attack' }>['kind'];
        const base: InputEvent = stamped === undefined ? { type: 'attack', kind } : { type: 'attack', kind, trace: stamped };
        return context === undefined ? base : { ...base, context };
      }
    }
    throw new RangeError('Invalid fight input event');
  });
  // The one-shot dog request stays absent unless it was asked for, so frames keep their established shape.
  const dog = value.dog === true ? { dog: true } : {};
  // The dodge press context rides only with a fresh press and is copied when present.
  const dodgeContext = value.dodge && value.dodgeContext !== undefined ? { dodgeContext: { ...value.dodgeContext } } : {};
  return { held: { ...value.held }, ...(buttons?.length ? { buttons: [...buttons] } : {}), events, jump: value.jump, dodge: value.dodge, ...dodgeContext, ...dog };
}

import { moves } from './moves.ts';
import type { DeepReadonly, DirectionFrame, Input, InputEvent } from './types.ts';
import { idleInput } from './state.ts';

/** One simulation tick: held directions, ordered presses and one-shot movement requests. */
export interface FightInput {
  readonly held: Readonly<DirectionFrame>;
  readonly events: readonly DeepReadonly<InputEvent>[];
  readonly jump: boolean;
  readonly dodge: boolean;
  /** One-shot voluntary dog-call request of the touch panel and direct macros (#569). */
  readonly dog?: boolean;
}

export function heldInput(frame: FightInput): Input { return { ...idleInput(), ...frame.held }; }

/** The neutral FightInput: nothing held, nothing pressed, no one-shot requests. */
export function idleFightInput(): FightInput {
  return {
    held: { left: false, right: false, down: false, up: false, block: false },
    events: [], jump: false, dodge: false,
  };
}

export function copyFightInput(value: FightInput): FightInput {
  const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every(key => allowed.includes(key));
  const directions = (v: unknown): v is DirectionFrame => record(v) && keys(v, ['left', 'right', 'down', 'up', 'block']) &&
    ['left', 'right', 'down', 'up', 'block'].every(key => typeof v[key] === 'boolean');
  const trace = (v: unknown): number | undefined | null => v === undefined ? undefined :
    typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
  if (!record(value) || !keys(value, ['held', 'events', 'jump', 'dodge', 'dog']) || !directions(value.held) ||
    !Array.isArray(value.events) || typeof value.jump !== 'boolean' || typeof value.dodge !== 'boolean' ||
    value.dog !== undefined && typeof value.dog !== 'boolean') throw new RangeError('Invalid fight input');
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
  return { held: { ...value.held }, events, jump: value.jump, dodge: value.dodge, ...dog };
}

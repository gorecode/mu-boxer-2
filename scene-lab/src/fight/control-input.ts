import { moves } from './moves.ts';
import type { DeepReadonly, DirectionFrame, Input, InputEvent } from './types.ts';
import { idleInput } from './state.ts';

/** One simulation tick: held directions, ordered presses and one-shot movement requests. */
export interface FightInput {
  readonly held: Readonly<DirectionFrame>;
  readonly events: readonly DeepReadonly<InputEvent>[];
  readonly jump: boolean;
  readonly dodge: boolean;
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
  if (!record(value) || !keys(value, ['held', 'events', 'jump', 'dodge']) || !directions(value.held) ||
    !Array.isArray(value.events) || typeof value.jump !== 'boolean' || typeof value.dodge !== 'boolean') throw new RangeError('Invalid fight input');
  const events: InputEvent[] = value.events.map((event: unknown): InputEvent => {
    if (record(event)) {
      if (event.type === 'directions' && keys(event, ['type', 'frame']) && directions(event.frame)) return { type: 'directions', frame: { ...event.frame } };
      const stamped = trace(event.trace);
      if (stamped === null) throw new RangeError('Invalid fight input event');
      if (event.type === 'press' && keys(event, ['type', 'button', 'trace']) && typeof event.button === 'string' && ['light', 'heavy', 'leadKick', 'rearKick'].includes(event.button)) {
        return stamped === undefined ? { type: 'press', button: event.button as Extract<InputEvent, { type: 'press' }>['button'] } : { type: 'press', button: event.button as Extract<InputEvent, { type: 'press' }>['button'], trace: stamped };
      }
      if (event.type === 'attack' && keys(event, ['type', 'kind', 'trace']) && typeof event.kind === 'string' && Object.hasOwn(moves, event.kind)) {
        return stamped === undefined ? { type: 'attack', kind: event.kind as Extract<InputEvent, { type: 'attack' }>['kind'] } : { type: 'attack', kind: event.kind as Extract<InputEvent, { type: 'attack' }>['kind'], trace: stamped };
      }
    }
    throw new RangeError('Invalid fight input event');
  });
  return { held: { ...value.held }, events, jump: value.jump, dodge: value.dodge };
}

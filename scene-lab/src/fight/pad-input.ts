import { neutralDirections, type PadAction, type PadDirections, type PadReader, type PadSnapshot } from '../input/gamepad.ts';

export type PadFightButton = 'light' | 'heavy' | 'leadKick' | 'rearKick' | 'block' | 'jump' | 'dodge';
export const PAD_FIGHT_BUTTONS: readonly PadFightButton[] = ['light', 'heavy', 'leadKick', 'rearKick', 'block', 'jump', 'dodge'];
const ATTACKS = new Set<PadFightButton>(['light', 'heavy', 'leadKick', 'rearKick']);

export interface PadFightPoll {
  snapshot: PadSnapshot;
  directions: PadDirections;
  directionsChanged: boolean;
  /** Attack buttons whose merged front rose; presses for an action already held elsewhere are dropped. */
  presses: PadFightButton[];
  jump: boolean;
  dodge: boolean;
  pause: boolean;
}

export function padHeldButtons(actions: readonly PadAction[]): Set<PadFightButton> {
  const held = new Set<PadFightButton>();
  for (const action of actions) if (action !== 'pause') held.add(action);
  return held;
}

function sameDirections(a: PadDirections, b: PadDirections): boolean {
  return a.left === b.left && a.right === b.right && a.up === b.up && a.down === b.down;
}

/**
 * The pad side of the fight input. The model still owns command recognition;
 * this only turns one normalized poll into held directions/buttons and edges,
 * and drops a press that would duplicate an action another device already holds.
 */
export class PadFightInput {
  private readonly reader: PadReader;
  private previous = neutralDirections();

  constructor(reader: PadReader) {
    this.reader = reader;
  }

  poll(otherHeld: (button: PadFightButton) => boolean): PadFightPoll {
    const snapshot = this.reader.poll();
    const directionsChanged = !sameDirections(this.previous, snapshot.directions);
    this.previous = { ...snapshot.directions };
    const presses: PadFightButton[] = [];
    let jump = false, dodge = false, pause = false;
    for (const action of snapshot.pressed) {
      if (action === 'pause') { pause = true; continue; }
      if (action === 'jump') { if (!otherHeld('jump')) jump = true; continue; }
      if (action === 'dodge') { if (!otherHeld('dodge')) dodge = true; continue; }
      if (ATTACKS.has(action as PadFightButton) && !otherHeld(action as PadFightButton)) presses.push(action as PadFightButton);
    }
    return { snapshot, directions: snapshot.directions, directionsChanged, presses, jump, dodge, pause };
  }
}

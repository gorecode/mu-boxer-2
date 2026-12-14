import { stepIsolatedScene } from '../fight/scene-preview.ts';
import { opponentSeat, seatSlot } from '../fight/state.ts';
import type { OutcomeId } from './catalog.ts';
import type { Scene } from './scenarios.ts';

/**
 * A preview outcome whose script does not produce the contact and reaction it
 * advertises. The whiff-with-damage case is its own failure: a labeled miss
 * that still takes health cannot choose miss copy.
 */
export class OutcomeContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OutcomeContractError';
  }
}

export interface OutcomeFacts {
  /** Contact and miss events in step order, `type:attack`. */
  readonly contacts: readonly string[];
  /** Health the target lost by the end of the recording. */
  readonly damage: number;
  /** Attacker actions in the order they started, with the model's chain index. */
  readonly actions: readonly (readonly [kind: string, chain: number])[];
}

/**
 * One full playback of an isolated viewer script. The note is not an input:
 * the recording is the evidence the outcome contract checks.
 */
export function recordSceneFacts(scene: Scene): OutcomeFacts {
  const fight = scene.setup();
  const actor = fight[seatSlot[scene.actorSeat]];
  const target = fight[seatSlot[opponentSeat(scene.actorSeat)]];
  const maxHp = target.maxHp;
  const contacts: string[] = [];
  const actions: [string, number][] = [];
  let last = '';
  for (let step = 0; step <= scene.steps; step++) {
    const action = actor.action;
    if (action) {
      const key = `${action.kind}#${action.chain ?? 0}`;
      if (key !== last) {
        actions.push([action.kind, action.chain ?? 0]);
        last = key;
      }
    }
    for (const event of fight.events) {
      if (event.type === 'hit' || event.type === 'block' || event.type === 'miss') {
        contacts.push(`${event.type}:${event.attack ?? ''}`);
      }
    }
    if (step < scene.steps) stepIsolatedScene(fight, scene, step);
  }
  return { contacts, damage: maxHp - target.hp, actions };
}

/**
 * Approved light-double reactions (#652, #673). Hit chains the right, block
 * plays that right as a guarded standalone, and a whiff never starts it.
 */
const LIGHT_DOUBLE: Record<OutcomeId, { contacts: readonly string[]; actions: readonly (readonly [string, number])[]; damaged: boolean }> = {
  hit: {
    contacts: ['hit:lightLeft', 'hit:lightRight'],
    actions: [['lightLeft', 0], ['lightRight', 1]],
    damaged: true,
  },
  block: {
    contacts: ['block:lightLeft', 'block:lightRight'],
    actions: [['lightLeft', 0], ['lightRight', 0]],
    damaged: false,
  },
  whiff: {
    contacts: ['miss:'],
    actions: [['lightLeft', 0]],
    damaged: false,
  },
};

const LIGHT_DOUBLE_NOTE: Record<OutcomeId, string> = {
  hit: 'Двойка: левая → правая, вторая начинается из достигнутой стойки без паузы.',
  block: 'Двойка: блок гасит левую, звено не начинается — правая начинается позже отдельным одиночным приёмом из буфера.',
  whiff: 'Двойка: левая промахивается, звено не начинается — правая не начинается.',
};

const sameSequence = (left: readonly (readonly [string, number])[], right: readonly (readonly [string, number])[]): boolean =>
  left.length === right.length && left.every((entry, index) => entry[0] === right[index]?.[0] && entry[1] === right[index]?.[1]);

/**
 * Confirms the advertised light-double variant against the recording, then
 * returns that validated variant and its copy. A whiff recording that dealt
 * damage fails before any miss sentence can be chosen.
 */
export function describeLightDoubleOutcome(advertised: OutcomeId, facts: OutcomeFacts): { outcome: OutcomeId; note: string } {
  if (advertised === 'whiff' && facts.damage > 0) {
    throw new OutcomeContractError(`Whiff variant dealt ${facts.damage} damage`);
  }
  const expected = LIGHT_DOUBLE[advertised];
  const contactsMatch = facts.contacts.length === expected.contacts.length
    && facts.contacts.every((contact, index) => contact === expected.contacts[index]);
  const actionsMatch = sameSequence(facts.actions, expected.actions);
  const damageMatch = expected.damaged ? facts.damage > 0 : facts.damage === 0;
  if (!contactsMatch || !actionsMatch || !damageMatch) {
    throw new OutcomeContractError(`Light double ${advertised} variant does not match the recorded fight`);
  }
  return { outcome: advertised, note: LIGHT_DOUBLE_NOTE[advertised] };
}

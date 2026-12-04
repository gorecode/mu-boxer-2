import { attachPairKeyboard, createPairInput, type PairInputAdapter } from '../input/pair-input.ts';

/**
 * One device owner for a versus visit: select, the rounds, rematch and reselect
 * share this adapter. Quitting aborts it so a later match cannot inherit seats.
 * Browser listeners stay here; the fight core only receives `FightInput`.
 */
export interface VersusSession {
  adapter: PairInputAdapter;
  dispose(): void;
}

export function createVersusSession(): VersusSession {
  const controller = new AbortController();
  const adapter = createPairInput({ signal: controller.signal, active: () => false });
  attachPairKeyboard(document, adapter, controller.signal);
  return {
    adapter,
    dispose() {
      controller.abort();
    },
  };
}

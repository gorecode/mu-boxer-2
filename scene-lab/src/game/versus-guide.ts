import type { PairDeviceId } from '../input/pair-seats.ts';
import {
  guideEntries,
  keyboardLabels,
  padLabels,
  type GuideEntry,
  type GuideStep,
  type RecipeLabels,
} from '../fight/move-guide.ts';
import type { CharacterId, Seat } from '../fight/types.ts';

const blank = (label: string): GuideEntry['copy'] => ({
  ru: { label, use: '', limit: '' },
  en: { label, use: '', limit: '' },
});

/**
 * Human Worker profile only: shovel and shaft, no Boxer kicks or specials.
 * Buttons are the shared four plus block; the label is the worker move.
 */
const workerEntries: readonly GuideEntry[] = [
  { id: 'poke', group: 'punches', move: 'poke', steps: [{ button: 'light' }], copy: blank('poke') },
  { id: 'shove', group: 'punches', move: 'shove', steps: [{ button: 'heavy' }], copy: blank('shove') },
  { id: 'lowHigh', group: 'punches', move: 'lowHigh', steps: [{ hold: ['down'], button: 'heavy' }], copy: blank('lowHigh') },
  { id: 'thrust', group: 'punches', move: 'thrust', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'light' }], copy: blank('thrust') },
  { id: 'dirtFlick', group: 'punches', move: 'dirtFlick', steps: [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'light' }], copy: blank('dirtFlick') },
  { id: 'spin', group: 'punches', move: 'spin', steps: [{ seq: [{ dir: 'forward', taps: 2 }], button: 'heavy' }], copy: blank('spin') },
  { id: 'sweep', group: 'punches', move: 'sweep', steps: [{ button: 'leadKick' }], copy: blank('sweep') },
  { id: 'overhead', group: 'punches', move: 'overhead', steps: [{ button: 'rearKick' }], copy: blank('overhead') },
  { id: 'block', group: 'defense', steps: [{ button: 'block' }], copy: blank('block') },
];

/** Pause reference for the fighter on that seat. The Boxer keeps the shared catalog. */
export function versusGuideEntries(character: CharacterId): readonly GuideEntry[] {
  return character === 'worker' ? workerEntries : guideEntries;
}

/** P2 labels: the primary numpad cluster; the digit-row fallback stays in the adapter only. */
const p2Keys = (facing: 1 | -1): RecipeLabels => {
  const base = keyboardLabels(facing);
  return {
    directions: base.directions,
    buttons: { light: 'Num 7', heavy: 'Num 9', leadKick: 'Num 1', rearKick: 'Num 3', block: 'Num 5' },
  };
};

/** Labels of the device that currently owns the seat. An empty seat shows its keyboard group. */
export function versusRecipeLabels(device: PairDeviceId | null, seat: Seat, facing: 1 | -1): RecipeLabels {
  if (device?.kind === 'pad') return padLabels(facing);
  if (device?.kind === 'keys' && device.group === 'keys-p2') return p2Keys(facing);
  if (!device && seat === 'p2') return p2Keys(facing);
  return keyboardLabels(facing);
}

function stepText(step: GuideStep, labels: RecipeLabels, facing: 1 | -1): string {
  const parts: string[] = [];
  if (step.hold?.length) parts.push(step.hold.map(dir => labels.directions[dir](facing)).join(' + '));
  if (step.seq?.length) parts.push(step.seq.map(tap => labels.directions[tap.dir](facing) + (tap.taps === 2 ? ' ×2' : '')).join(' › '));
  if (step.button) parts.push(labels.buttons[step.button]);
  return parts.join(' + ');
}

export function versusCommand(entry: GuideEntry, device: PairDeviceId | null, seat: Seat, facing: 1 | -1): string {
  const labels = versusRecipeLabels(device, seat, facing);
  return entry.steps.map(step => stepText(step, labels, facing)).join(entry.alternatives ? ' / ' : ' → ');
}

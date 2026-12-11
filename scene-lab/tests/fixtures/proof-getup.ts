import { createGetupLab } from '../../src/getup-lab/lab.ts';
import { STEP } from '../../src/lab-common/scenario-script.ts';
import { installProofNames, proofRegistry, SCOUT_ID } from './proof-fighters.ts';
import { loadLabMarkup } from './proof-lab-page.ts';

/**
 * The registration-proof get-up host (#560): the production get-up-lab markup
 * and the real `createGetupLab` factory, driven by the proof registry. The
 * walk-variant scout is the selected p1; the incompatible authored pressure
 * scripts resolve to the neutral preview, which still draws the selected pair
 * through its own declared art.
 */

installProofNames();

async function main(): Promise<void> {
  await loadLabMarkup('getup-lab.html');
  const params = new URLSearchParams(location.search);
  const lab = createGetupLab({
    fighters: proofRegistry(params.get('walk') === '1' ? 'walk' : 'idle'),
    lineup: { p1: SCOUT_ID, p2: 'boxer' },
  });
  const canvas = (id: 'baseline' | 'experiment'): HTMLElement | null =>
    document.querySelector<HTMLElement>(`#${id}`);
  const api = {
    seek: (seconds: number): void => lab.seek(Math.round(seconds / STEP)),
    scenario: (): string => canvas('baseline')?.getAttribute('data-scenario') ?? '',
    note: (): string => document.querySelector('#lineup-note')?.textContent ?? '',
    seatData: (id: 'baseline' | 'experiment', prefix: 'player' | 'worker'): Record<string, string> => {
      const node = canvas(id);
      const attr = (name: string): string => node?.getAttribute(`data-${prefix}-${name}`) ?? '';
      return {
        character: attr('character'),
        idleCel: attr('idle-cel'),
        walkCel: attr('walk-cel'),
        pose: attr('pose'),
      };
    },
    hudName: (): string => document.querySelector('[data-player-name]')?.textContent ?? '',
  };
  (window as unknown as { proofGetup: typeof api }).proofGetup = api;
  document.documentElement.dataset.proofMounted = 'true';
}

void main();

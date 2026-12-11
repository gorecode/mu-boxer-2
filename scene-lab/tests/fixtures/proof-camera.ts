import { createCameraLab } from '../../src/camera-lab/lab.ts';
import { STEP } from '../../src/lab-common/scenario-script.ts';
import { installProofNames, proofRegistry, SCOUT_ID } from './proof-fighters.ts';
import { loadLabMarkup } from './proof-lab-page.ts';

/**
 * The registration-proof camera host (#560): the production camera-lab markup
 * and the real `createCameraLab` factory, driven by the proof registry. The
 * walk-variant scout is the selected p1, so the authored approach scenario
 * plays its declared clip through the same path the shipped page uses.
 */

installProofNames();

async function main(): Promise<void> {
  await loadLabMarkup('camera-lab.html');
  const params = new URLSearchParams(location.search);
  const lab = createCameraLab({
    fighters: proofRegistry(params.get('walk') === '1' ? 'walk' : 'idle'),
    lineup: { p1: SCOUT_ID, p2: 'boxer' },
  });
  const canvas = (): HTMLElement | null => document.querySelector<HTMLElement>('#baseline');
  const api = {
    lineup: (): { p1: string; p2: string } => lab.lineup(),
    scenario: (): string => canvas()?.getAttribute('data-scenario') ?? '',
    seek: (seconds: number): void => lab.seek(Math.round(seconds / STEP)),
    pause: (): void => lab.pause(),
    resume: (): void => lab.resume(),
    seatData: (prefix: 'player' | 'worker'): Record<string, string> => {
      const node = canvas();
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
  (window as unknown as { proofCamera: typeof api }).proofCamera = api;
  document.documentElement.dataset.proofMounted = 'true';
}

void main();

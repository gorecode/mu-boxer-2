import { createLightingLab, type LightingLab, type LabStats } from '../../src/lighting-lab/lab.ts';
import { installProofNames, proofRegistry, SCOUT_ID } from './proof-fighters.ts';

/**
 * The registration-proof lighting host (#517): the real lighting lab factory
 * (`createLightingLab`) mounted with the proof registry and a fixture lineup,
 * the same way the lighting-host fixture mounts the built-in registry.
 */

installProofNames();

const host = document.getElementById('host-root')!;
const log = document.getElementById('host-log')!;
const params = new URLSearchParams(location.search);
let lab: LightingLab | undefined;
let lastStats: LabStats | undefined;

function note(message: string): void {
  log.textContent = `${log.textContent ? `${log.textContent}\n` : ''}${message}`;
}
function mount(): void {
  close();
  host.replaceChildren();
  for (const id of ['baseline', 'lit', 'lit-overlay']) {
    const canvas = document.createElement('canvas');
    canvas.id = id; canvas.width = 1600; canvas.height = 900;
    host.append(canvas);
  }
  lab = createLightingLab({
    root: host,
    autoplay: params.get('autoplay') !== '0',
    reducedMotion: params.get('reduced') === '1',
    scenario: params.get('scenario') ?? undefined,
    // The proof registry: the lab stages the fixture through the lineup (#517).
    fighters: proofRegistry(params.get('walk') === '1' ? 'walk' : 'idle'),
    lineup: { p1: params.get('p1') ?? SCOUT_ID, p2: params.get('p2') ?? 'boxer' },
    light: { preset: params.get('light') === 'off' ? 'off' : params.get('light') === 'strong' ? 'strong' : 'moderate' },
  });
  void lab.load().then(() => note('ready')).catch(() => note('load failed'));
  note('mounted');
}
function close(): void {
  lab?.dispose();
  lastStats = lab?.stats();
  lab = undefined;
  note('closed');
}
const api = {
  mount,
  close,
  stats: (): LabStats | undefined => lab?.stats() ?? lastStats,
  lab: (): LightingLab | undefined => lab,
  lineup: (): { p1: string; p2: string } | null => lab?.lineup() ?? null,
  missing: (): string | null => lab?.missingCondition() ?? null,
  seek: (seconds: number): void => lab?.seek(seconds),
  pause: (): void => lab?.pause(),
  fight: (): { p1: string; p2: string } | null => {
    const fight = lab?.fight();
    return fight ? { p1: fight.match.p1, p2: fight.match.p2 } : null;
  },
};
(window as unknown as { proofLighting: typeof api }).proofLighting = api;
document.getElementById('host-mount')!.addEventListener('click', mount);
if (params.get('auto') !== '0') mount();

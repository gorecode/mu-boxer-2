import '../../src/fight/style.css';
import { createFightApp, type FightApp } from '../../src/fight/app.ts';
import { fightHost, fightShell } from '../../src/fight/shell.ts';
import type { CharacterId } from '../../src/fight/types.ts';
import { installProofNames, proofRegistry, SCOUT_ID } from './proof-fighters.ts';

/**
 * The registration-proof fight host (#517): the real stand surface — the same
 * shell, app and renderer the fight page mounts — driven by a registry that
 * carries the test-only scout. No production entry imports this module; the
 * proof lives entirely in the test fixtures.
 */

installProofNames();

const host = document.getElementById('fight-host')!;
const log = document.getElementById('host-log')!;
const params = new URLSearchParams(location.search);
let app: FightApp | undefined;

function note(message: string): void {
  log.textContent = `${log.textContent ? `${log.textContent}\n` : ''}${message}`;
}

function mount(): void {
  app?.close();
  const registry = proofRegistry(params.get('walk') === '1' ? 'walk' : 'idle');
  const lineup: { p1: CharacterId; p2: CharacterId } = {
    p1: params.get('p1') ?? SCOUT_ID,
    p2: params.get('p2') ?? 'boxer',
  };
  const main = document.createElement('main');
  main.className = 'fight-page';
  main.innerHTML = fightShell({ ...fightHost(), intro: '' });
  host.replaceChildren(main);
  const root = main;
  app = createFightApp({
    root,
    // The proof registry: the whole app — sessions, labels, touch family,
    // seat art — follows the seated descriptors through one option (#517).
    fighters: registry,
    lineup,
    lineupSelect: false,
    renderScale: Number(params.get('renderScale')) || 0.25,
    difficulty: 'street',
    soundEnabled: false,
    onReady() { note('ready'); app?.start(); },
    onError(message) { note(`error ${message}`); },
    onResult(outcome) { note(`result ${outcome}`); },
  });
}

const arena = (): HTMLElement => host.querySelector<HTMLElement>('#arena')!;

const api = {
  mount,
  phase: (): string | null => app?.phase ?? null,
  lineup: (): { p1: CharacterId; p2: CharacterId } | null => app?.lineup ?? null,
  frames: (): number => app?.frames ?? 0,
  setLineup: (p1: CharacterId, p2: CharacterId): void => app?.setLineup({ p1, p2 }),
  /** The live diagnostic datasets the app writes on the arena canvas: identity, idle cel, walk cel, pose. */
  seatData: (seat: 'player' | 'worker'): Record<string, string> => {
    const attr = (name: string): string => arena().getAttribute(`data-${seat}-${name}`) ?? '';
    return {
      character: attr('character'),
      pose: attr('pose'),
      idleCel: attr('idle-cel'),
      walkCel: attr('walk-cel'),
    };
  },
  opponent: (): string => arena().getAttribute('data-opponent-character') ?? '',
  arenaName: (): string => arena().getAttribute('aria-label') ?? '',
  hudName: (seat: 'left' | 'right'): string => host.querySelector(`.fighter-hud.${seat === 'left' ? 'player' : 'worker'}-hud strong`)?.textContent ?? '',
};
(window as unknown as { proofHost: typeof api }).proofHost = api;

mount();

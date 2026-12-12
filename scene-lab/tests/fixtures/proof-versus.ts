import '../../src/fight/style.css';
import '../../src/game/style.css';
import { createVersusFight } from '../../src/game/versus-fight.ts';
import type { CharacterId, ControllerKind } from '../../src/fight/types.ts';
import { installProofNames, JABBER_ID, proofRegistry, SCOUT_ID, SPECTATOR_ID, tiedProofRegistry } from './proof-fighters.ts';

/**
 * The registration-proof versus host (#560): the real local-versus fight host
 * with the proof registry. The query names both seats and the p2 controller,
 * so the same host runs the scout in either human seat and in the CPU seat.
 */

installProofNames();

const params = new URLSearchParams(location.search);
const log = document.getElementById('host-log')!;
const root = document.getElementById('versus-root')!;

function note(message: string): void {
  log.textContent = `${log.textContent ? `${log.textContent}\n` : ''}${message}`;
}

// The tied pair stages the host-registry draw acceptance (#633): both seats
// sit custom fighters the built-in registry does not declare, and the CPU seat
// runs the Officer policy with only an unreachable jab.
const tied = params.get('tied') === '1';
const lineup: { p1: CharacterId; p2: CharacterId } = {
  p1: params.get('p1') ?? (tied ? SPECTATOR_ID : SCOUT_ID),
  p2: params.get('p2') ?? (tied ? JABBER_ID : 'boxer'),
};
const p2Controller: ControllerKind = params.get('cpu') === '1' || tied ? 'ai' : 'human';
const arena = (): HTMLElement | null => root.querySelector<HTMLElement>('#arena');
createVersusFight({
  root,
  lineup,
  fighters: tied ? tiedProofRegistry() : proofRegistry(params.get('walk') === '1' ? 'walk' : 'idle'),
  p2Controller,
  soundEnabled: false,
  showHitboxes: false,
  cameraEnabled: false,
  renderScale: Number(params.get('renderScale')) || 0.25,
  onReady() { note('ready'); },
  onError() { note('error'); },
  onQuit() { note('quit'); },
  onReselect() { note('reselect'); },
});
const api = {
  lineup: (): { p1: CharacterId; p2: CharacterId } => ({ ...lineup }),
  p2Controller: (): ControllerKind => p2Controller,
  arenaData: (name: string): string => arena()?.getAttribute(`data-${name}`) ?? '',
  hudName: (seat: 'left' | 'right'): string =>
    root.querySelector(`.fighter-hud.${seat === 'left' ? 'player' : 'worker'}-hud strong`)?.textContent ?? '',
};
(window as unknown as { proofVersus: typeof api }).proofVersus = api;

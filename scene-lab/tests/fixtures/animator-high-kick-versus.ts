import '../../src/fight/style.css';
import '../../src/game/style.css';
import { createVersusFight } from '../../src/game/versus-fight.ts';

/** The real local-versus host staging the Animator in the human p2 seat on Shopfront (#849). */
const root = document.getElementById('versus-root')!;
const log = document.getElementById('host-log')!;
createVersusFight({
  root,
  lineup: { p1: 'boxer', p2: 'animator' },
  p2Controller: 'human',
  arena: 'shopfront',
  soundEnabled: false,
  showHitboxes: false,
  cameraEnabled: true,
  onReady() { log.textContent = 'ready'; },
  onError() { log.textContent = 'error'; },
  onQuit() { log.textContent = 'quit'; },
  onReselect() { log.textContent = 'reselect'; },
});

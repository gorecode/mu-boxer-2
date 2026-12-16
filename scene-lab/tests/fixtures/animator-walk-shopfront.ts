import '../../src/fight/style.css';
import { createFightApp, type FightApp } from '../../src/fight/app.ts';
import { applyTouchFighter, fightHost, fightShell, fighterTouchInputs } from '../../src/fight/shell.ts';

/** The real fight app and Canvas on Shopfront, with the WIP Animator in the human stand seat. */
const host = document.getElementById('fight-host')!;
const log = document.getElementById('host-log')!;
log.hidden = true;
const main = document.createElement('main');
main.className = 'fight-page';
main.innerHTML = fightShell({ ...fightHost(), intro: '' });
host.replaceChildren(main);
const params = new URLSearchParams(location.search);
const renderScale = Number(params.get('renderScale'));
const app: FightApp = createFightApp({
  root: main,
  lineup: { p1: 'animator', p2: 'boxer' },
  arena: 'shopfront',
  arenaMode: 'story',
  cameraEnabled: params.get('camera') !== '0',
  renderScale: Number.isFinite(renderScale) && renderScale > 0 ? renderScale : undefined,
  difficulty: 'street',
  soundEnabled: false,
  onReady() { log.textContent = 'ready'; app?.start(); },
  onError(message) { log.textContent = `error ${message}`; },
});
applyTouchFighter(main, 'animator');
const needed = new Set(fighterTouchInputs('animator'));
for (const button of main.querySelectorAll<HTMLButtonElement>('button[data-input]')) {
  button.hidden = !needed.has(button.dataset.input ?? '');
}

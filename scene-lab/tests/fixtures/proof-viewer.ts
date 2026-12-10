import '../../src/animation-viewer/style.css';
import { FightRenderer, identityView, loadAssets, type Assets } from '../../src/fight/render.ts';
import { fighterSprites } from '../../src/fight/sprite.ts';
import { fighterControlFamily } from '../../src/fight/fighters.ts';
import { characterById, supportsOutcome, viewerCharacters, type OutcomeId } from '../../src/animation-viewer/catalog.ts';
import { resolveScene, STEP } from '../../src/animation-viewer/scenarios.ts';
import { parseView, type ViewState } from '../../src/animation-viewer/url.ts';
import { PreviewPlayer } from '../../src/animation-viewer/player.ts';
import { installProofNames, proofRegistry } from './proof-fighters.ts';

/**
 * The registration-proof viewer host (#517): the real viewer modules —
 * direct-link parsing, character catalog, scene resolution, preview playback
 * and the shared renderer — driven by the proof registry. The direct link is
 * `?char=scout`: the same URL contract the animations page owns.
 */

installProofNames();

const registry = proofRegistry(new URLSearchParams(location.search).get('walk') === '1' ? 'walk' : 'idle');
const canvas = document.getElementById('proof-canvas') as HTMLCanvasElement;
const off = document.createElement('canvas');
off.width = 1600; off.height = 900;
const status = document.getElementById('proof-status')!;
const charSelect = document.getElementById('proof-char') as HTMLSelectElement;
const sceneSelect = document.getElementById('proof-scene') as HTMLSelectElement;

const view: ViewState = parseView(new URLSearchParams(location.search), registry);
const player = new PreviewPlayer(resolveScene(view.char, view.sceneId, view.outcome, registry));
let renderer: FightRenderer | undefined;
let assets: Assets | undefined;

for (const character of viewerCharacters(registry)) {
  const option = document.createElement('option');
  option.value = character.id;
  option.textContent = character.label;
  charSelect.append(option);
}
charSelect.value = view.char;

function fillScenes(): void {
  const character = characterById(view.char, registry);
  sceneSelect.replaceChildren();
  for (const scene of character.scenes) {
    const option = document.createElement('option');
    option.value = scene.id;
    option.textContent = scene.label;
    sceneSelect.append(option);
  }
  sceneSelect.value = view.sceneId;
}
fillScenes();

function draw(): void {
  if (!renderer) return;
  renderer.draw(player.state, false, identityView());
  const screen = canvas.getContext('2d')!;
  screen.clearRect(0, 0, canvas.width, canvas.height);
  screen.drawImage(off, 0, 0);
}

function applyScene(patch: Partial<ViewState>): void {
  const previous = view.char;
  Object.assign(view, patch);
  if (view.char !== previous) {
    fillScenes();
    if (!characterById(view.char, registry).scenes.some(scene => scene.id === view.sceneId)) {
      view.sceneId = characterById(view.char, registry).scenes[0]!.id;
    }
  }
  const meta = characterById(view.char, registry).scenes.find(scene => scene.id === view.sceneId)!;
  const outcome: OutcomeId | null = supportsOutcome(meta) && meta.outcomes.includes(view.outcome) ? view.outcome
    : supportsOutcome(meta) ? meta.outcomes[0]! : null;
  player.setScene(view.char, meta, outcome);
  view.outcome = outcome ?? view.outcome;
  player.pause();
  draw();
}

charSelect.addEventListener('change', () => applyScene({ char: charSelect.value as ViewState['char'] }));
sceneSelect.addEventListener('change', () => applyScene({ sceneId: sceneSelect.value }));

const api = {
  char: (): string => view.char,
  sceneId: (): string => view.sceneId,
  scenes: (): string[] => characterById(view.char, registry).scenes.map(scene => scene.id),
  charOptions: (): string[] => [...charSelect.options].map(option => option.value),
  ready: (): boolean => renderer !== undefined,
  seekStep: (step: number): void => { player.seek(step); draw(); },
  steps: (seconds: number): number => Math.round(seconds / STEP),
  totalSteps: (): number => player.totalSteps,
  /** The actor's own draw list drawings: the cels the scene really draws of the seated fighter. */
  actorDrawings: (): number[] => {
    if (!assets) return [];
    const fight = player.state;
    const character = fight.match[player.actorSlot === 'player' ? 'p1' : 'p2'];
    return fighterSprites(fight[player.actorSlot], fighterControlFamily(character, registry) === 'worker',
      assets.manifest, fight.time, fight.ending, false, false, undefined, undefined, undefined, character, registry)
      .map(entry => entry.index);
  },
  actor: (): { action: string; reaction: string } => ({
    action: player.state[player.actorSlot].action?.kind ?? '',
    reaction: player.state[player.actorSlot].reaction ?? '',
  }),
};
(window as unknown as { proofViewer: typeof api }).proofViewer = api;

loadAssets().then(loaded => {
  assets = loaded;
  renderer = new FightRenderer(off, loaded, false, undefined, 1, registry);
  status.textContent = 'ready';
  draw();
}).catch((error: unknown) => {
  status.textContent = `error ${error instanceof Error ? error.message : String(error)}`;
});

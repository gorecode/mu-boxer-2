import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { createFightApp, type FightApp } from '../fight/app.ts';
import { fightHost, fightShell } from '../fight/shell.ts';
import type { Difficulty } from '../fight/difficulty.ts';
import type { FighterRegistry } from '../fight/fighters.ts';
import { ARENAS, type ArenaRegistry } from '../fight/arenas.ts';
import { fightOpponent, firstFightStage, stageArena, stageById, temporaryEncounter, type Stage } from './route.ts';
import type { FlowAction, FightScreen as FightState } from './flow.ts';
import { i18n } from '../i18n/index.ts';
import '../fight/style.css';

/**
 * The same arena shell the standalone stand renders, without page chrome or
 * the training editor; `createFightApp` hides the training and hitbox toggles
 * in game mode. The game host passes no tool mounts, so the DEV editor and
 * lesson harness DOM code never enters the game runtime graph. The stage's
 * fighter rides in `opponent`; the app resolves the seat labels through the
 * descriptor registry, so no host-side character branch remains (#511).
 * The story's first mandatory fight adds the controls hint (#1008); later
 * stages keep the toolbar's reopen chip route instead of a fresh strip.
 */
function fightView(stageLabel?: string, controlsHint = false): HTMLElement {
  const view = document.createElement('main');
  view.className = 'fight-page';
  view.innerHTML = fightShell({
    ...fightHost(),
    intro: '',
    ...(stageLabel ? { stageLabel } : {}),
    ...(controlsHint ? { controlsHint: true } : {}),
  });
  // The Story layout has room for the live cue beside the move and guard
  // feedback. Leave the shared stand's in-picture caption unchanged.
  view.querySelector('.arena-shell')!.after(view.querySelector('.arena-caption')!);
  return view;
}

// Overlay scrollbars often disappear entirely on phones. Keep the indicator
// outside the moving content so a swipe on it still reaches the list.
function markScrollRange(root: HTMLElement): () => void {
  const list = root.querySelector<HTMLElement>('.technique-controls')!;
  const panel = document.createElement('div');
  panel.className = 'story-moves';
  list.replaceWith(panel);
  panel.append(list);
  const sync = () => {
    const range = list.scrollHeight - list.clientHeight;
    panel.toggleAttribute('data-scroll', range > 1);
    panel.toggleAttribute('data-end', range > 1 && list.scrollTop >= range - 1);
    panel.style.setProperty('--progress', range > 1 ? Math.min(1, Math.max(0, list.scrollTop / range)).toString() : '0');
  };
  const resize = new ResizeObserver(sync);
  resize.observe(list);
  list.addEventListener('scroll', sync);
  return () => {
    resize.disconnect();
    list.removeEventListener('scroll', sync);
  };
}

/** Persistent temporary-opponent notice for a temporary Story encounter. */
function temporaryOpponentLabel(): string {
  return `<p class="fight-stage-label" id="fight-temporary-opponent" role="note" data-i18n="hud:temporaryOpponent">${i18n.t('hud:temporaryOpponent')}</p>`;
}

export interface FightScreenProps {
  screen: FightState;
  soundEnabled: boolean;
  /** DEV hitbox overlay chosen in the settings DEV tab. */
  showHitboxes: boolean;
  /** DEV combat camera chosen in the settings DEV tab; read at launch. */
  cameraEnabled: boolean;
  /** Story difficulty chosen in the settings; read at every launch, retry included. */
  difficulty: Difficulty;
  /** Test opt-in for a smaller arena backing store; undefined keeps the full raster. */
  renderScale?: number;
  /** The authored stage definition the screen resolves; defaults to the shipped route table. */
  stage?: Stage;
  /** The descriptor registry both seats resolve by; defaults to the built-in one. */
  fighters?: FighterRegistry;
  /** Shared arena catalog for a fixture host; production uses the shipped catalog. */
  arenas?: ArenaRegistry;
  dispatch: (action: FlowAction) => void;
}

/**
 * One launch of a real story fight. The adapter owns the arena, the result
 * screen and its pause rules; the shell relays its callbacks to the flow with
 * this launch token and closes it when the flow moves on. A load error never
 * becomes a result: the flow keeps the screen at `error` and offers retry or
 * the menu, so the adapter's page-only reload button stays unreachable.
 */
export function FightScreen({ screen, soundEnabled, showHitboxes, cameraEnabled, difficulty, renderScale, stage, fighters, arenas, dispatch }: FightScreenProps) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const fight = useRef<FightApp | undefined>(undefined);
  const token = screen.token;
  const stageAtLaunch = stage ?? stageById(screen.stage);
  const opponent = fightOpponent(stageAtLaunch);
  const encounter = stageAtLaunch.encounter!;
  const storyOpponent = encounter.opponent;
  const temporary = temporaryEncounter(stageAtLaunch);
  // The controls hint teaches the live bindings on the story's first fight
  // only (#1008); every other launch keeps the unobtrusive reopen chip.
  const controlsHint = stageAtLaunch.id === firstFightStage;
  // Story binds the authored encounter's arena once for this presentation.
  const authoredArena = stageArena(stageAtLaunch);
  if (!authoredArena) throw new Error(`Stage ${stageAtLaunch.id} has no encounter arena`);
  const arena = (arenas ?? ARENAS).resolveFor('story', authoredArena);
  const dispatchRef = useRef(dispatch);
  const soundAtLaunch = useRef(soundEnabled);
  const hitboxesAtLaunch = useRef(showHitboxes);
  const cameraAtLaunch = useRef(cameraEnabled);
  const difficultyAtLaunch = useRef(difficulty);
  const renderScaleAtLaunch = useRef(renderScale);
  useEffect(() => {
    dispatchRef.current = dispatch;
  });
  useEffect(() => {
    difficultyAtLaunch.current = difficulty;
  });

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    node.replaceChildren(fightView(temporary ? temporaryOpponentLabel() : undefined, controlsHint));
    const root = node.querySelector<HTMLElement>('.fight-page')!;
    const stopIndicator = markScrollRange(root);
    const app = createFightApp({
      root,
      opponent,
      fighters,
      arena: arena.id,
      arenas,
      arenaMode: 'story',
      artScope: 'lineup',
      controlsHint,
      difficulty: difficultyAtLaunch.current,
      soundEnabled: soundAtLaunch.current,
      showHitboxes: hitboxesAtLaunch.current,
      cameraEnabled: cameraAtLaunch.current,
      renderScale: renderScaleAtLaunch.current,
      onReady: () => {
        dispatchRef.current({ type: 'stage-ready', token });
        app.start();
      },
      onError: () => dispatchRef.current({ type: 'stage-error', token }),
      onPause: () => dispatchRef.current({ type: 'stage-pause', token }),
      onResume: () => dispatchRef.current({ type: 'stage-resume', token }),
      onResult: outcome => dispatchRef.current({ type: 'fight-result', token, outcome }),
      onContinue: () => dispatchRef.current({ type: 'fight-continue', token }),
      onRetry: () => dispatchRef.current({ type: 'fight-retry', token }),
      onQuit: () => dispatchRef.current({ type: 'quit-to-menu', token }),
    });
    fight.current = app;
    return () => {
      fight.current = undefined;
      stopIndicator();
      app.close();
    };
  }, [token, stageAtLaunch.id, opponent, temporary, fighters, arena.id, arenas, controlsHint]);

  useEffect(() => {
    fight.current?.setSound(soundEnabled);
  }, [soundEnabled]);

  useEffect(() => {
    if (screen.load === 'error') fight.current?.close();
  }, [screen.load]);

  return (
    <section
      className="game-fight"
      id="game-fight"
      data-stage={screen.stage}
      data-arena={arena.id}
      data-opponent-character={opponent}
      data-opponent-name={storyOpponent}
      data-temporary={temporary ? 'true' : undefined}
    >
      <div className="game-fight-host" ref={host} inert={screen.load === 'error'} />
      {screen.load === 'error' && (
        <div className="game-fight-recovery">
          <div className="game-recovery">
            <p className="game-error" role="alert">
              {t('game:errors.fightLoad')}
            </p>
            <button className="primary" id="retry" autoFocus data-pad-default onClick={() => dispatch({ type: 'stage-retry' })}>
              {t('common:actions.retry')}
            </button>
            <button className="text-button" id="quit" data-pad-back onClick={() => dispatch({ type: 'quit-to-menu', token })}>
              {t('common:actions.menu')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

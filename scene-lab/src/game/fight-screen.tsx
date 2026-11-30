import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { createFightApp, type FightApp } from '../fight/app.ts';
import fightHtml from '../../fight.html?raw';
import type { FlowAction, FightScreen as FightState } from './flow.ts';
import '../fight/style.css';

/**
 * The same arena markup the stand shows, stripped of page chrome and the
 * page-only difficulty select; `createFightApp` hides training and hitboxes
 * in game mode. The game host passes no tool mounts, so the DEV editor and
 * lesson harness DOM code never enters the game runtime graph.
 */
function fightView(): HTMLElement {
  const parsed = new DOMParser().parseFromString(fightHtml, 'text/html');
  const view = parsed.querySelector<HTMLElement>('.fight-page')!;
  for (const selector of ['.masthead', '.instructions', 'footer', '.selection']) view.querySelector(selector)?.remove();
  return view;
}

export interface FightScreenProps {
  screen: FightState;
  soundEnabled: boolean;
  dispatch: (action: FlowAction) => void;
}

/**
 * One launch of the real Worker fight. The adapter owns the arena, the result
 * screen and its pause rules; the shell relays its callbacks to the flow with
 * this launch token and closes it when the flow moves on. A load error never
 * becomes a result: the flow keeps the screen at `error` and offers retry or
 * the menu, so the adapter's page-only reload button stays unreachable.
 */
export function FightScreen({ screen, soundEnabled, dispatch }: FightScreenProps) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const fight = useRef<FightApp | undefined>(undefined);
  const token = screen.token;
  const dispatchRef = useRef(dispatch);
  const soundAtLaunch = useRef(soundEnabled);
  useEffect(() => {
    dispatchRef.current = dispatch;
  });

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    node.replaceChildren(fightView());
    const root = node.querySelector<HTMLElement>('.fight-page')!;
    const app = createFightApp({
      root,
      difficulty: 'street',
      soundEnabled: soundAtLaunch.current,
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
      app.close();
    };
  }, [token]);

  useEffect(() => {
    fight.current?.setSound(soundEnabled);
  }, [soundEnabled]);

  useEffect(() => {
    if (screen.load === 'error') fight.current?.close();
  }, [screen.load]);

  return (
    <section className="game-fight" id="game-fight" data-stage={screen.stage}>
      <div className="game-fight-host" ref={host} />
      {screen.load === 'error' && (
        <div className="game-fight-recovery">
          <div className="game-recovery">
            <p className="game-error" role="alert">
              {t('game:errors.fightLoad')}
            </p>
            <button className="primary" id="retry" data-pad-default onClick={() => dispatch({ type: 'stage-retry' })}>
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

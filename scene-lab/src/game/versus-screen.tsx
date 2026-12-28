import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { FlowAction, VersusScreen as VersusState } from './flow.ts';
import type { PairInputAdapter } from '../input/pair-input.ts';
import type { ArenaRegistry } from '../fight/arenas.ts';
import { createVersusFight, type VersusFight } from './versus-fight.ts';
import '../fight/style.css';

export interface VersusScreenProps {
  screen: VersusState;
  soundEnabled: boolean;
  showHitboxes: boolean;
  cameraEnabled: boolean;
  renderScale?: number;
  dispatch: (action: FlowAction) => void;
  adapter?: PairInputAdapter;
  /** Shared arena catalog for a fixture host; production uses the shipped catalog. */
  arenas?: ArenaRegistry;
}

/**
 * One local-versus launch. The host owns the round, the two seats and the match
 * score. A load error stays an error: retry starts the same lineup, the menu
 * is the other way out.
 */
export function VersusScreen({ screen, soundEnabled, showHitboxes, cameraEnabled, renderScale, dispatch, adapter, arenas }: VersusScreenProps) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const fight = useRef<VersusFight | undefined>(undefined);
  const dispatchRef = useRef(dispatch);
  const token = screen.token;
  const lineup = screen.lineup;
  const soundAtLaunch = useRef(soundEnabled);
  const hitboxesAtLaunch = useRef(showHitboxes);
  const cameraAtLaunch = useRef(cameraEnabled);
  const renderScaleAtLaunch = useRef(renderScale);
  useEffect(() => { dispatchRef.current = dispatch; });
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const app = createVersusFight({
      root: node,
      lineup,
      p1Controller: screen.p1Controller,
      p2Controller: screen.p2Controller,
      arena: screen.arena,
      arenas,
      soundEnabled: soundAtLaunch.current,
      showHitboxes: hitboxesAtLaunch.current,
      cameraEnabled: cameraAtLaunch.current,
      renderScale: renderScaleAtLaunch.current,
      onReady: () => dispatchRef.current({ type: 'versus-ready', token }),
      onError: () => dispatchRef.current({ type: 'versus-error', token }),
      onQuit: () => dispatchRef.current({ type: 'versus-quit', token }),
      onReselect: () => dispatchRef.current({ type: 'versus-reselect', token }),
      pair: adapter,
    });
    fight.current = app;
    return () => {
      fight.current = undefined;
      app.close();
    };
  }, [token, lineup, screen.p1Controller, screen.p2Controller, screen.arena, adapter, arenas]);
  useEffect(() => { fight.current?.setSound(soundEnabled); }, [soundEnabled]);
  useEffect(() => { if (screen.load === 'error') fight.current?.close(); }, [screen.load]);
  return (
    <section className="game-fight" id="game-versus" data-lineup={`${screen.lineup.p1}-${screen.lineup.p2}`} data-arena={screen.arena}>
      <div className="game-fight-host" ref={host} inert={screen.load === 'error'} />
      {screen.load === 'error' && (
        <div className="game-fight-recovery">
          <div className="game-recovery">
            <p className="game-error" role="alert">{t('game:errors.fightLoad')}</p>
            <button className="primary" id="versus-retry" autoFocus data-pad-default onClick={() => dispatch({ type: 'versus-retry' })}>
              {t('common:actions.retry')}
            </button>
            <button className="text-button" id="versus-error-quit" data-pad-back onClick={() => dispatch({ type: 'versus-quit', token })}>
              {t('common:actions.menu')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

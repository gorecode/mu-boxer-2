import { useEffect, useMemo, useRef } from 'react';
import { observer } from 'mobx-react-lite';
import { useTranslation } from 'react-i18next';
import { scenes } from '../scenes.ts';
import { Stage } from '../player/app.tsx';
import { browserServices } from '../player/browser.ts';
import type { FlowAction, CutsceneScreen as CutsceneState, IntroScreen } from './flow.ts';
import { CutsceneAdapter } from './cutscene-adapter.ts';
import '../style.css';
import './style.css';

export interface CutsceneScreenProps {
  screen: IntroScreen | CutsceneState;
  /** The single game-wide sound setting; applied live without restarting the scene. */
  soundEnabled: boolean;
  dispatch: (action: FlowAction) => void;
}

const sceneFor = (screen: IntroScreen | CutsceneState) =>
  scenes.find((scene) => scene.id === (screen.kind === 'intro' ? 'intro' : screen.stage))!;
const hasFocus = () => document.hasFocus();

/**
 * Game mode of the existing cutscene player. Story scenes start by themselves
 * once their art is loaded; the intro waits for its button. Focus loss pauses,
 * focus return continues from the same frame, and the flow owns every transition
 * after the last frame.
 */
export const CutsceneScreen = observer(function CutsceneScreen({
  screen,
  soundEnabled,
  dispatch,
}: CutsceneScreenProps) {
  const { kind, token } = screen;
  const intro = kind === 'intro';
  const scene = sceneFor(screen);
  const { t } = useTranslation();
  const stage = useRef<HTMLDivElement>(null);
  const dispatchRef = useRef(dispatch);
  useEffect(() => {
    dispatchRef.current = dispatch;
  });
  const adapter = useMemo(
    () =>
      new CutsceneAdapter({
        scene,
        services: browserServices,
        autoplay: intro ? undefined : hasFocus,
        events: {
          ready: () => {
            dispatchRef.current({ type: intro ? 'intro-ready' : 'stage-ready', token });
            if (!intro && !document.hasFocus()) dispatchRef.current({ type: 'stage-pause', token });
          },
          error: () => dispatchRef.current({ type: intro ? 'intro-error' : 'stage-error', token }),
          end: () => dispatchRef.current({ type: intro ? 'intro-end' : 'scene-end', token }),
          skip: () => dispatchRef.current({ type: 'intro-skip', token }),
        },
      }),
    [scene, intro, token],
  );
  const { store } = adapter;

  useEffect(() => {
    adapter.setSound(soundEnabled);
  }, [adapter, soundEnabled]);

  const paused = kind === 'cutscene' ? screen.paused : false;
  useEffect(() => {
    if (kind !== 'cutscene') return;
    if (paused) adapter.pause();
    // A blur racing the last frame leaves the end unaccepted until the resume.
    else if (adapter.finished) dispatchRef.current({ type: 'scene-end', token });
    else adapter.resume();
  }, [adapter, kind, paused, token]);

  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const motion = () => store.setReducedMotion(reduced.matches);
    motion();
    adapter.start();
    let frame = 0;
    let alive = true;
    const loop = (now: number) => {
      if (!alive) return;
      adapter.tick(now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    const pause = () => {
      if (intro) adapter.pause();
      else dispatchRef.current({ type: 'stage-pause', token });
    };
    const resume = () => {
      if (intro) adapter.resume();
      else dispatchRef.current({ type: 'stage-resume', token });
    };
    const visibility = () => (document.hidden ? pause() : resume());
    window.addEventListener('blur', pause);
    window.addEventListener('focus', resume);
    window.addEventListener('pagehide', pause);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', visibility);
    reduced.addEventListener('change', motion);
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      window.removeEventListener('blur', pause);
      window.removeEventListener('focus', resume);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', visibility);
      reduced.removeEventListener('change', motion);
      adapter.dispose();
    };
  }, [adapter, intro, store, token]);

  const { loadState, started, timeline } = store;
  const loading = loadState === 'loading';
  const failed = loadState === 'error';
  const overlay = failed ? (
    <div className="game-recovery">
      <p className="game-error" role="alert">
        {t('game:errors.artLoad')}
      </p>
      <button
        className="primary"
        id="retry"
        data-pad-default
        onClick={() => dispatch({ type: intro ? 'intro-retry' : 'stage-retry' })}
      >
        {t('common:actions.retry')}
      </button>
      {!intro && (
        <button className="text-button" id="quit" data-pad-back onClick={() => dispatch({ type: 'quit-to-menu', token })}>
          {t('common:actions.menu')}
        </button>
      )}
    </div>
  ) : intro ? (
    <button className="primary" id="start-intro" data-pad-default disabled={loading} onClick={() => adapter.play()}>
      {loading ? t('game:load.art') : t('game:intro.watch')}
    </button>
  ) : loading ? (
    <p className="game-load" role="status">
      {t('game:load.art')}
    </p>
  ) : null;

  return (
    <section
      className="game-scene"
      id="game-scene"
      data-scene={scene.id}
      data-load={loadState}
      data-playing={started && timeline.playing}
      data-time={timeline.time}
    >
      <Stage store={store} stage={stage} game={overlay} />
      <div className="game-bar">
        <p className="game-status" id="game-status" role="status">
          {store.error === 'audio' ? t('game:errors.audio') : ''}
        </p>
        {intro && (
          <button className="text-button game-skip" id="skip-intro" data-pad-default data-pad-back onClick={() => adapter.skip()}>
            {t('game:intro.skip')}
          </button>
        )}
      </div>
    </section>
  );
});

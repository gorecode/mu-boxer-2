import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { observer } from 'mobx-react-lite';
import { useTranslation } from 'react-i18next';
import { scenes } from '../scenes.ts';
import { Stage } from '../player/app.tsx';
import { browserServices } from '../player/browser.ts';
import type { PadSnapshot } from '../input/gamepad.ts';
import type { FlowAction, CutsceneScreen as CutsceneState, IntroScreen } from './flow.ts';
import { CutsceneAdapter } from './cutscene-adapter.ts';
import {
  bindCutscenePad,
  createHold,
  cutsceneSpaceLatched,
  holdCancel,
  holdPress,
  holdProgress,
  holdRelease,
  holdSample,
  latchCutsceneSpace,
  type HoldEffect,
  type HoldState,
} from './cutscene-hold.ts';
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

type HoldSource = 'keyboard' | 'pad' | 'pointer';

const inputKey = (source: HoldSource): string =>
  source === 'pad' ? 'pad' : source === 'pointer' ? 'touch' : 'space';

const initialSource = (): HoldSource =>
  typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches ? 'pointer' : 'keyboard';

function interactiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    !!target.closest('button, a[href], input, textarea, select, [contenteditable="true"], [role="button"]')
  );
}

interface HoldView {
  active: boolean;
  progress: number;
}

/**
 * Game mode of the existing cutscene player. Every scene, including the intro,
 * starts by itself once its art is loaded. Focus loss pauses, focus return
 * continues from the same frame, and the flow owns every transition after the
 * last frame. Space, South and the touch control page cues; holding one of them
 * skips the current scene.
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
        autoplay: hasFocus,
        events: {
          ready: () => {
            dispatchRef.current({ type: intro ? 'intro-ready' : 'stage-ready', token });
            if (!intro && !document.hasFocus()) dispatchRef.current({ type: 'stage-pause', token });
          },
          error: () => dispatchRef.current({ type: intro ? 'intro-error' : 'stage-error', token }),
          end: () => dispatchRef.current({ type: intro ? 'intro-end' : 'scene-end', token }),
          skip: () => dispatchRef.current({ type: intro ? 'intro-skip' : 'scene-skip', token }),
        },
      }),
    [scene, intro, token],
  );
  const { store } = adapter;
  const adapterRef = useRef(adapter);
  const introRef = useRef(intro);
  const tokenRef = useRef(token);
  const pausedRef = useRef(kind === 'cutscene' && screen.paused);
  const failedRef = useRef(false);
  adapterRef.current = adapter;
  introRef.current = intro;
  tokenRef.current = token;
  pausedRef.current = kind === 'cutscene' && screen.paused;

  const hold = useRef<HoldState>(createHold());
  const source = useRef<HoldSource | null>(null);
  const pointerId = useRef<number | null>(null);
  const [inputMode, setInputMode] = useState<HoldSource>(initialSource);
  const [holdView, setHoldView] = useState<HoldView>({ active: false, progress: 0 });

  // The shell reuses this component between an intro and the stage it opens;
  // a consumed hold from the previous launch must not swallow the next press.
  useEffect(() => {
    hold.current = createHold();
    source.current = null;
    pointerId.current = null;
    setHoldView({ active: false, progress: 0 });
  }, [token]);

  const paint = (active: boolean, progress: number) => {
    setHoldView((prev) => {
      if (!active && !prev.active) return prev;
      if (prev.active === active && Math.round(prev.progress * 100) === Math.round(progress * 100)) return prev;
      return { active, progress };
    });
  };

  const canSkipNow = () => {
    const current = adapterRef.current;
    if (current.finished) return false;
    if (introRef.current) return true;
    return current.store.loadState === 'ready' && !pausedRef.current;
  };

  // A paused, failed or still-loading chapter must not paint a progress bar for
  // a gesture that could never skip. The intro stays skippable while it loads.
  const canArmHold = () => {
    const current = adapterRef.current;
    if (current.finished || failedRef.current) return false;
    if (introRef.current) return true;
    return current.store.loadState === 'ready' && !pausedRef.current;
  };

  const performSkip = (via: HoldSource | null = null) => {
    if (!canSkipNow()) {
      hold.current = createHold();
      source.current = null;
      paint(false, 0);
      return;
    }
    if (via !== 'pointer') latchCutsceneSpace();
    adapterRef.current.skip();
  };

  const performAdvance = () => {
    if (pausedRef.current || adapterRef.current.store.loadState !== 'ready') return;
    adapterRef.current.nextCue();
  };

  const applyEffect = (effect: HoldEffect, via: HoldSource | null = null) => {
    if (effect === 'advance') performAdvance();
    else if (effect === 'skip') performSkip(via);
  };

  const dropHold = () => {
    hold.current = holdCancel(hold.current);
    if (hold.current.phase !== 'consumed') source.current = null;
    paint(false, 0);
  };

  const actions = useRef({ performSkip, performAdvance, applyEffect, dropHold, paint });
  useEffect(() => {
    actions.current = { performSkip, performAdvance, applyEffect, dropHold, paint };
  });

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
      const sampled = holdSample(hold.current, now, tokenRef.current);
      hold.current = sampled.state;
      if (sampled.effect === 'skip') {
        actions.current.performSkip(source.current);
        actions.current.paint(false, 0);
      } else if (hold.current.phase === 'holding') actions.current.paint(true, holdProgress(hold.current, now));
      if (!alive) return;
      adapter.tick(now);
      if (!alive) return;
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    const pause = () => {
      actions.current.dropHold();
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
      if (hold.current.phase === 'holding') hold.current = holdCancel(hold.current);
      window.removeEventListener('blur', pause);
      window.removeEventListener('focus', resume);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', visibility);
      reduced.removeEventListener('change', motion);
      adapter.dispose();
    };
  }, [adapter, intro, store, token]);

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      if (interactiveTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      if (event.repeat || cutsceneSpaceLatched() || hold.current.phase !== 'idle' || !canArmHold()) return;
      setInputMode('keyboard');
      source.current = 'keyboard';
      hold.current = holdPress(hold.current, performance.now(), tokenRef.current, adapterRef.current.store.cue.id);
      actions.current.paint(true, 0);
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      if (interactiveTarget(event.target)) return;
      event.preventDefault();
      if (source.current !== 'keyboard') return;
      const released = holdRelease(hold.current, performance.now(), adapterRef.current.store.cue.id);
      hold.current = released.state;
      const via = source.current;
      source.current = null;
      actions.current.paint(false, 0);
      actions.current.applyEffect(released.effect, via);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [adapter]);

  const { loadState, started, timeline } = store;
  const loading = loadState === 'loading';
  const failed = loadState === 'error';
  failedRef.current = failed;

  useEffect(() => {
    if (failed) return;
    const onPad = (snapshot: PadSnapshot, now: number) => {
      if (snapshot.status !== 'ready') {
        if (source.current === 'pad') actions.current.dropHold();
        return;
      }
      if (
        snapshot.pressed.length ||
        snapshot.released.length ||
        snapshot.directions.up ||
        snapshot.directions.down ||
        snapshot.directions.left ||
        snapshot.directions.right
      ) setInputMode('pad');
      if (snapshot.pressed.includes('light') && hold.current.phase === 'idle' && canArmHold()) {
        source.current = 'pad';
        hold.current = holdPress(hold.current, now, tokenRef.current, adapterRef.current.store.cue.id);
        actions.current.paint(true, 0);
      }
      if (snapshot.released.includes('light') && source.current === 'pad') {
        const released = holdRelease(hold.current, now, adapterRef.current.store.cue.id);
        hold.current = released.state;
        source.current = null;
        actions.current.paint(false, 0);
        actions.current.applyEffect(released.effect, 'pad');
      }
    };
    bindCutscenePad(onPad);
    return () => bindCutscenePad(null);
  }, [adapter, failed]);

  useEffect(() => {
    if (failed) return;
    const active = document.activeElement;
    const node = stage.current;
    if (!node) return;
    if (
      active === document.body ||
      active === document.documentElement ||
      active === null ||
      node.contains(active)
    ) node.focus({ preventScroll: true });
  }, [failed, token, loadState]);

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
  ) : loading ? (
    <p className="game-load" role="status">
      {t('game:load.art')}
    </p>
  ) : null;

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Pointer already gone. */ }
    pointerId.current = event.pointerId;
    event.currentTarget.dataset.pointer = String(event.pointerId);
    if (cutsceneSpaceLatched() || hold.current.phase !== 'idle' || !canArmHold()) return;
    setInputMode('pointer');
    source.current = 'pointer';
    hold.current = holdPress(hold.current, performance.now(), token, store.cue.id);
    paint(true, 0);
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (pointerId.current !== event.pointerId) return;
    pointerId.current = null;
    delete event.currentTarget.dataset.pointer;
    if (source.current !== 'pointer' && hold.current.phase === 'idle') return;
    const released = holdRelease(hold.current, performance.now(), store.cue.id);
    hold.current = released.state;
    source.current = null;
    paint(false, 0);
    applyEffect(released.effect, 'pointer');
  };
  const onPointerCancel = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (pointerId.current !== null && pointerId.current !== event.pointerId) return;
    pointerId.current = null;
    delete event.currentTarget.dataset.pointer;
    if (source.current === 'pointer') dropHold();
  };

  const progress = Math.round(holdView.progress * 100);

  return (
    <section
      className="game-scene"
      id="game-scene"
      data-scene={scene.id}
      data-cue={store.cue.id}
      data-load={loadState}
      data-playing={started && timeline.playing}
      data-time={timeline.time}
      data-hold={holdView.active ? holdView.progress.toFixed(2) : ''}
    >
      <div className="cutscene-frame">
        <Stage store={store} stage={stage} game={overlay} />
      </div>
      {(!failed || intro) && (
        <div className="cutscene-controls" id="cutscene-controls" data-input={inputMode} data-failed={failed}>
          {!failed && (
            <button
              type="button"
              className="cutscene-next"
              id="cutscene-next"
              tabIndex={-1}
              data-holding={holdView.active}
              aria-label={t(holdView.active ? 'game:cutscene.holdAria' : 'game:cutscene.nextAria')}
              onPointerDown={onPointerDown}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onLostPointerCapture={(event) => {
                if (pointerId.current !== event.pointerId) return;
                onPointerCancel(event);
              }}
              onClick={(event) => event.preventDefault()}
            >
              <span className="cutscene-input" id="cutscene-input">
                {t(`game:cutscene.input.${inputKey(inputMode)}`)}
              </span>
              <span className="cutscene-next-text">
                <span className="cutscene-next-action" id="cutscene-next-action">
                  {holdView.active ? (
                    <>
                      <span className="cutscene-hold-full" id="cutscene-hold-full">
                        {t('game:cutscene.holdActive')}
                      </span>
                      <span className="cutscene-hold-short" id="cutscene-hold-short">
                        {t('game:cutscene.holdActiveShort')}
                      </span>
                      <span className="cutscene-hold-percent" id="cutscene-hold-percent">
                        {' · '}
                        {progress}%
                      </span>
                    </>
                  ) : (
                    t('game:cutscene.next')
                  )}
                </span>
                <span className="cutscene-next-hold" id="cutscene-next-hold">
                  {holdView.active ? t('game:cutscene.holdRelease') : t('game:cutscene.hold')}
                </span>
              </span>
              <span className="cutscene-hold" id="cutscene-hold" aria-hidden={!holdView.active}>
                <span
                  className="cutscene-hold-track"
                  id="cutscene-hold-track"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                  aria-label={t('game:cutscene.holdActive')}
                >
                  <span id="cutscene-hold-bar" style={{ width: `${progress}%` }} />
                </span>
              </span>
            </button>
          )}
          {!failed && (
            <span className="sr-only" id="cutscene-hold-label" role="status">
              {holdView.active ? t('game:cutscene.holdStatus') : ''}
            </span>
          )}
          {intro && (
            <button className="cutscene-skip" id="skip-intro" data-pad-default data-pad-back onClick={() => adapter.skip()}>
              {t('game:intro.skip')}
            </button>
          )}
        </div>
      )}
      {store.error === 'audio' && (
        <div className="game-bar">
          <p className="game-status" id="game-status" role="status">
            {t('game:errors.audio')}
          </p>
        </div>
      )}
    </section>
  );
});

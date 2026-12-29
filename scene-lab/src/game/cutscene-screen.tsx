import { useEffect, useMemo, useRef, useState, type FocusEvent, type PointerEvent as ReactPointerEvent } from 'react';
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
  cutsceneSpaceHeld,
  cutsceneSpaceLatched,
  holdCancel,
  holdPress,
  holdProgress,
  holdRelease,
  holdSample,
  latchCutsceneSpace,
  markCutsceneSpace,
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
  // SVG glyphs inside controls are legitimate targets too: an icon-only button
  // must never arm the picture gesture.
  return (
    target instanceof Element &&
    !!target.closest('button, a[href], input, textarea, select, [contenteditable="true"], [role="button"]')
  );
}

// Pointer events already handle taps and holds on the picture. If a skip
// unmounts the frame before lift, the browser can still synthesize a click
// on the next screen. Cancel that default at the source, leaving controls native.
function bindPictureTouch(frame: HTMLDivElement | null) {
  if (!frame) return;
  const preventClick = (event: TouchEvent) => {
    if (!interactiveTarget(event.target)) event.preventDefault();
  };
  frame.addEventListener('touchstart', preventClick, { passive: false });
  return () => frame.removeEventListener('touchstart', preventClick);
}

function revealPanelAction(event: FocusEvent<HTMLDivElement>): void {
  event.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

interface HoldView {
  active: boolean;
  progress: number;
}

/**
 * Game mode of the existing cutscene player. Every scene, including the intro,
 * starts by itself once its art is loaded. Focus loss pauses, focus return
 * continues from the same frame, and the flow owns every transition after the
 * last frame. A short Space press, South or a tap on the picture pages one
 * cue; holding one of them shows a small hint inside the frame and then skips
 * the current scene. Escape, the corner button, a pad back button or a tap
 * open the compact pause menu, which can resume, skip or exit the route. There is
 * no persistent control row: the idle frame shows only the scene itself.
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
  const menuOpenRef = useRef(false);
  const adapter = useMemo(
    () =>
      new CutsceneAdapter({
        scene,
        services: browserServices,
        autoplay: () => hasFocus() && !menuOpenRef.current,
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
  const pausedRef = useRef(screen.paused);
  const failedRef = useRef(false);
  adapterRef.current = adapter;
  introRef.current = intro;
  tokenRef.current = token;
  pausedRef.current = screen.paused;

  const hold = useRef<HoldState>(createHold());
  const source = useRef<HoldSource | null>(null);
  const pointerId = useRef<number | null>(null);
  const [inputMode, setInputMode] = useState<HoldSource>(initialSource);
  const [holdView, setHoldView] = useState<HoldView>({ active: false, progress: 0 });
  const [menuOpen, setMenuOpen] = useState(false);
  menuOpenRef.current = menuOpen;
  const resumeRef = useRef<HTMLButtonElement>(null);
  const menuSession = useRef(false);

  // The shell reuses this component between an intro and the stage it opens;
  // a consumed hold from the previous launch must not swallow the next press,
  // and the previous launch's menu must not survive into the next one.
  useEffect(() => {
    hold.current = createHold();
    source.current = null;
    pointerId.current = null;
    setHoldView({ active: false, progress: 0 });
    setMenuOpen(false);
    menuSession.current = false;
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
    if (current.finished || pausedRef.current || menuOpenRef.current) return false;
    return introRef.current || current.store.loadState === 'ready';
  };

  // A paused, failed or still-loading chapter must not paint a progress bar for
  // a gesture that could never skip. The intro stays skippable while it loads
  // or fails: the hold gesture is its only way out besides the recovery actions
  // and the pause menu, which blocks the gesture while it is open.
  const canArmHold = () => {
    if (pausedRef.current || menuOpenRef.current) return false;
    if (introRef.current) return true;
    const current = adapterRef.current;
    if (current.finished || failedRef.current) return false;
    return current.store.loadState === 'ready';
  };

  const performSkip = () => {
    if (!canSkipNow()) {
      hold.current = createHold();
      source.current = null;
      paint(false, 0);
      return;
    }
    if (cutsceneSpaceHeld()) latchCutsceneSpace();
    adapterRef.current.skip();
  };

  const performAdvance = () => {
    if (pausedRef.current || adapterRef.current.store.loadState !== 'ready') return;
    adapterRef.current.nextCue();
  };

  const applyEffect = (effect: HoldEffect) => {
    if (effect === 'advance') performAdvance();
    else if (effect === 'skip') performSkip();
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

  // The compact pause menu. Opening it stops the playback through the flow and
  // keeps the frame where it is. A Space held for the skip gesture stays owned until its release, so
  // the menu cannot be closed or the story relaunched by the same press.
  const openMenu = () => {
    if (menuOpenRef.current || adapterRef.current.finished) return;
    actions.current.dropHold();
    if (cutsceneSpaceHeld()) latchCutsceneSpace();
    setMenuOpen(true);
    dispatchRef.current({ type: intro ? 'intro-pause' : 'stage-pause', token: tokenRef.current });
  };

  const closeMenu = () => {
    if (!menuOpenRef.current) return;
    setMenuOpen(false);
    dispatchRef.current({ type: intro ? 'intro-resume' : 'stage-resume', token: tokenRef.current });
  };

  const skipScene = () => {
    if (cutsceneSpaceHeld()) latchCutsceneSpace();
    closeMenu();
    adapterRef.current.skip();
  };

  const quitToMenu = () => {
    // The main menu must not inherit the gesture: a Space held for the skip
    // would release onto a focused menu item and start a new run.
    if (cutsceneSpaceHeld()) latchCutsceneSpace();
    dispatchRef.current({ type: 'quit-to-menu', token: tokenRef.current });
  };

  const menuActions = useRef({ openMenu, closeMenu, quitToMenu });
  useEffect(() => {
    menuActions.current = { openMenu, closeMenu, quitToMenu };
  });

  // A closed panel hands focus back to the picture: the scene gesture owns
  // Space again exactly as before the pause, and the corner control stays one
  // Shift+Tab away for the keyboard. An opened one selects «Продолжить».
  // Until a menu session exists the current focus stays, so a mount or a
  // fresh launch steals nothing.
  useEffect(() => {
    if (menuOpen) {
      menuSession.current = true;
      resumeRef.current?.focus({ preventScroll: true });
      return;
    }
    if (!menuSession.current) return;
    stage.current?.focus({ preventScroll: true });
  }, [menuOpen]);

  useEffect(() => {
    adapter.setSound(soundEnabled);
  }, [adapter, soundEnabled]);

  // The flow pause and the open menu both own the playback: either keeps the
  // adapter stopped at its frame, and closing both continues from there. A
  // blur racing the last frame leaves the cutscene end unaccepted until the
  // resume.
  const paused = screen.paused;
  useEffect(() => {
    if (paused || menuOpen) {
      adapter.pause();
      return;
    }
    if (kind === 'cutscene' && adapter.finished) dispatchRef.current({ type: 'scene-end', token });
    else adapter.resume();
  }, [adapter, kind, paused, menuOpen, token]);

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
        actions.current.performSkip();
        actions.current.paint(false, 0);
      } else if (hold.current.phase === 'intent') actions.current.paint(true, holdProgress(hold.current, now));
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
      // The opened menu owns the pause: a focus return must not resume behind it.
      if (menuOpenRef.current) return;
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
      markCutsceneSpace(true);
      if (interactiveTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      if (event.repeat || cutsceneSpaceLatched() || hold.current.phase !== 'idle' || !canArmHold()) return;
      setInputMode('keyboard');
      source.current = 'keyboard';
      hold.current = holdPress(hold.current, performance.now(), tokenRef.current, adapterRef.current.store.cue.id);
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      markCutsceneSpace(false);
      if (interactiveTarget(event.target)) return;
      event.preventDefault();
      if (source.current !== 'keyboard') return;
      const released = holdRelease(hold.current, performance.now(), adapterRef.current.store.cue.id);
      hold.current = released.state;
      source.current = null;
      actions.current.paint(false, 0);
      actions.current.applyEffect(released.effect);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [adapter]);

  // Escape toggles the compact pause menu; a held Escape belongs to the same
  // press and opens it exactly once.
  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      if (menuOpenRef.current) menuActions.current.closeMenu();
      else menuActions.current.openMenu();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, []);

  const { loadState, started, timeline } = store;
  const loading = loadState === 'loading';
  const failed = loadState === 'error';
  failedRef.current = failed;

  // The intro keeps its gesture skip even on a failed launch: the hold is the
  // agreed way out while the art never arrives, beside the Retry action.
  useEffect(() => {
    if (failed && !intro) return;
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
      }
      if (snapshot.released.includes('light') && source.current === 'pad') {
        const released = holdRelease(hold.current, now, adapterRef.current.store.cue.id);
        hold.current = released.state;
        source.current = null;
        actions.current.paint(false, 0);
        actions.current.applyEffect(released.effect);
      }
    };
    bindCutscenePad(onPad);
    return () => bindCutscenePad(null);
  }, [adapter, failed, intro]);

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

  const overlay = loading ? (
    <p className="game-load" role="status">
      {t('game:load.art')}
    </p>
  ) : null;

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // Only a press on the picture arms the scene gesture.
    if (interactiveTarget(event.target)) return;
    event.preventDefault();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Pointer already gone. */ }
    pointerId.current = event.pointerId;
    event.currentTarget.dataset.pointer = String(event.pointerId);
    if (cutsceneSpaceLatched() || hold.current.phase !== 'idle' || !canArmHold()) return;
    setInputMode('pointer');
    source.current = 'pointer';
    hold.current = holdPress(hold.current, performance.now(), token, store.cue.id);
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (pointerId.current !== event.pointerId) return;
    pointerId.current = null;
    delete event.currentTarget.dataset.pointer;
    if (source.current !== 'pointer' && hold.current.phase === 'idle') return;
    const released = holdRelease(hold.current, performance.now(), store.cue.id);
    hold.current = released.state;
    source.current = null;
    paint(false, 0);
    applyEffect(released.effect);
  };
  const onPointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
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
      data-menu={menuOpen ? 'open' : 'closed'}
    >
      <div
        className="cutscene-frame"
        id="cutscene-frame"
        ref={bindPictureTouch}
        inert={menuOpen}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={(event) => {
          if (pointerId.current !== event.pointerId) return;
          onPointerCancel(event);
        }}
      >
        {/* The compact pause entry stays above the loading and error overlays,
            so mouse, touch and pad can always reach the menu. */}
        <button
          type="button"
          className="cutscene-menu-toggle"
          id="cutscene-menu-toggle"
          aria-label={t('game:cutscene.menuToggle')}
          data-tip={t('game:cutscene.menuToggle')}
          data-pad-back={menuOpen ? undefined : true}
          hidden={menuOpen}
          onClick={openMenu}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M9 5v14M15 5v14" />
          </svg>
        </button>
        <Stage store={store} stage={stage} game={overlay} frameLabel={t('game:cutscene.frame')} />
        <div className="cutscene-hint" id="cutscene-hint" hidden={!holdView.active}>
          <span className="cutscene-hint-glyph" id="cutscene-hint-glyph">
            {t(`game:cutscene.input.${inputKey(inputMode)}`)}
          </span>
          <span className="cutscene-hint-text" id="cutscene-hint-text">
            {t('game:cutscene.holdHint')}
          </span>
          <span
            className="cutscene-hint-track"
            id="cutscene-hint-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            aria-label={t('game:cutscene.holdStatus')}
          >
            <span id="cutscene-hint-bar" style={{ width: `${progress}%` }} />
          </span>
        </div>
        <p className="sr-only" id="cutscene-scene-help">
          {t('game:cutscene.help')}
        </p>
        <span className="sr-only" id="cutscene-hold-label" role="status">
          {holdView.active ? t('game:cutscene.holdStatus') : ''}
        </span>
      </div>
      {menuOpen ? (
        <div className="cutscene-panel" id="cutscene-menu" role="group" aria-label={t('game:cutscene.menuTitle')} onFocus={revealPanelAction}>
          <div className="cutscene-panel-actions">
            <button type="button" className="primary" id="cutscene-resume" ref={resumeRef} data-pad-default data-pad-back onClick={closeMenu}>
              {t('game:cutscene.resume')}
            </button>
            {(intro || !loading) && (
              <button type="button" className="text-button" id="cutscene-menu-skip" onClick={skipScene}>
                {t('game:cutscene.skip')}
              </button>
            )}
            <button type="button" className="text-button" id="cutscene-quit" onClick={quitToMenu}>
              {t('game:cutscene.quit')}
            </button>
          </div>
        </div>
      ) : failed ? (
        <div className="cutscene-panel cutscene-recovery" onFocus={revealPanelAction}>
          <div className="cutscene-panel-actions">
            <p className="game-error" role="alert">{t('game:errors.artLoad')}</p>
            <button type="button" className="primary" id="retry" data-pad-default onClick={() => dispatch({ type: intro ? 'intro-retry' : 'stage-retry' })}>
              {t('common:actions.retry')}
            </button>
            <button type="button" className="text-button" id="cutscene-recovery-skip" onClick={skipScene}>
              {t('game:cutscene.skip')}
            </button>
            <button type="button" className="text-button" id="quit" data-pad-back onClick={quitToMenu}>
              {t('common:actions.menu')}
            </button>
          </div>
        </div>
      ) : null}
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

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

export interface GameFullscreen {
  /** Native fullscreen is exposed by this browser. */
  supported: boolean;
  /** The game root is the current fullscreen element. */
  expanded: boolean;
  /** A request or exit is in flight; repeated activation is ignored. */
  pending: boolean;
  /** The last request or exit failed; the shell stays viewport-sized. */
  failed: boolean;
  toggle(): void;
}

/**
 * Native fullscreen for the persistent game root. State mirrors
 * `fullscreenchange` so a system exit is never mistaken for the expanded state;
 * a missing API hides the control and a rejected request leaves the shell fully
 * usable inside the viewport.
 */
export function useGameFullscreen(root: RefObject<HTMLElement | null>): GameFullscreen {
  const [supported] = useState(
    () => typeof document !== 'undefined' &&
      document.fullscreenEnabled !== false &&
      typeof Element !== 'undefined' &&
      typeof Element.prototype.requestFullscreen === 'function',
  );
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const pendingRequest = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const sync = (): void => {
      if (!alive.current) return;
      const element = root.current;
      const active = !!element && document.fullscreenElement === element;
      setExpanded(active);
      if (active) setFailed(false);
    };
    document.addEventListener('fullscreenchange', sync);
    sync();
    return () => {
      alive.current = false;
      document.removeEventListener('fullscreenchange', sync);
    };
  }, [root]);

  const toggle = useCallback((): void => {
    if (pendingRequest.current) return;
    const element = root.current;
    if (!element) return;
    const settle = (): void => {
      pendingRequest.current = false;
      if (alive.current) setPending(false);
    };
    if (document.fullscreenElement === element) {
      if (typeof document.exitFullscreen !== 'function') return;
      pendingRequest.current = true;
      setPending(true);
      try {
        void document.exitFullscreen().catch(() => {
          if (alive.current) setFailed(true);
        }).finally(settle);
      } catch {
        settle();
        setFailed(true);
      }
      return;
    }
    if (!supported || typeof element.requestFullscreen !== 'function') {
      setFailed(true);
      return;
    }
    pendingRequest.current = true;
    setPending(true);
    setFailed(false);
    try {
      void element.requestFullscreen().then(() => {
        if (!alive.current) return;
        setExpanded(document.fullscreenElement === element);
      }, () => {
        if (!alive.current) return;
        setExpanded(document.fullscreenElement === element);
        setFailed(document.fullscreenElement !== element);
      }).finally(settle);
    } catch {
      settle();
      setFailed(true);
    }
  }, [root, supported]);

  return { supported, expanded, pending, failed, toggle };
}

import type { PadSnapshot } from './gamepad.ts';

/** Buttons and links that can currently receive focus, in DOM order. */
export function visibleFocusables(root: ParentNode = document): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('button, a[href]')).filter(element => {
    if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') return false;
    if (element.closest('[hidden]') || element.closest('[aria-hidden="true"]')) return false;
    if (!element.getClientRects().length) return false;
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
}

const REPEAT_DELAY = 420;
const REPEAT_INTERVAL = 200;

export type PadGridDirection = 'left' | 'right' | 'up' | 'down';

export interface PadNavigationOptions {
  items: () => HTMLElement[];
  /** Element that East activates when the screen has a way out. */
  back?: () => HTMLElement | null;
  /**
   * Spatial step used by the workshop. Menus and fight overlays omit it and
   * keep the flat list, so a diagonal there still moves one step.
   */
  gridStep?: (items: HTMLElement[], direction: PadGridDirection) => HTMLElement | null;
}

/** One axis per poll. A diagonal must not walk two cells in the workshop. */
export function primaryPadDirection(
  directions: { left: boolean; right: boolean; up: boolean; down: boolean },
): PadGridDirection | 0 {
  const horizontal = directions.left ? 'left' : directions.right ? 'right' : 0;
  const vertical = directions.up ? 'up' : directions.down ? 'down' : 0;
  if (horizontal && vertical) return horizontal;
  return horizontal || vertical;
}

interface NavState {
  handle(snapshot: PadSnapshot, now: number): void;
  reset(): void;
}

/**
 * Menu/overlay navigation with deterministic one-press transitions. Directions
 * repeat only after an explicit delay; confirmation never repeats.
 */
export function createPadNavigation(options: PadNavigationOptions): NavState {
  const gridStep = options.gridStep;
  if (gridStep) return gridPadNavigation({ ...options, gridStep });
  let direction = 0;
  let nextRepeat = 0;

  const step = (items: HTMLElement[], delta: number): void => {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const index = active ? items.indexOf(active) : -1;
    if (index < 0) { defaultItem(items)?.focus({ preventScroll: true }); return; }
    items[(index + delta + items.length) % items.length]?.focus({ preventScroll: true });
  };

  return {
    handle(snapshot, now) {
      const items = options.items();
      if (!items.length || snapshot.status !== 'ready') { direction = 0; return; }
      const axis = snapshot.directions.down || snapshot.directions.right ? 1
        : snapshot.directions.up || snapshot.directions.left ? -1 : 0;
      if (!axis) direction = 0;
      else if (axis !== direction) {
        direction = axis;
        step(items, axis);
        nextRepeat = now + REPEAT_DELAY;
      } else if (now >= nextRepeat) {
        step(items, axis);
        nextRepeat = now + REPEAT_INTERVAL;
      }
      if (snapshot.pressed.includes('light')) {
        const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const item = active && items.includes(active) ? active : items.find(element => element.hasAttribute('data-pad-default')) ?? null;
        item?.click();
      }
      if (snapshot.pressed.includes('leadKick')) options.back?.()?.click();
    },
    reset() { direction = 0; },
  };
}

function defaultItem(items: HTMLElement[]): HTMLElement | null {
  return items.find(item => item.hasAttribute('data-pad-default')) ?? items[0] ?? null;
}

function gridPadNavigation(options: PadNavigationOptions & {
  gridStep: (items: HTMLElement[], direction: PadGridDirection) => HTMLElement | null;
}): NavState {
  let direction: PadGridDirection | 0 = 0;
  let nextRepeat = 0;
  const focus = (element: HTMLElement | null): void => {
    if (!element) return;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const move = (items: HTMLElement[], axis: PadGridDirection): void => {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    focus(active && items.includes(active) ? options.gridStep(items, axis) : defaultItem(items));
  };
  return {
    handle(snapshot, now) {
      const items = options.items();
      if (!items.length || snapshot.status !== 'ready') { direction = 0; return; }
      const axis = primaryPadDirection(snapshot.directions);
      if (!axis) direction = 0;
      else if (axis !== direction) {
        direction = axis;
        move(items, axis);
        nextRepeat = now + REPEAT_DELAY;
      } else if (now >= nextRepeat) {
        move(items, axis);
        nextRepeat = now + REPEAT_INTERVAL;
      }
      if (snapshot.pressed.includes('light')) {
        const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const item = active && items.includes(active) ? active : defaultItem(items);
        item?.click();
      }
      if (snapshot.pressed.includes('leadKick')) options.back?.()?.click();
    },
    reset() { direction = 0; },
  };
}

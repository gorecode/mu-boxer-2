/**
 * Spatial focus for the workshop grid. Columns come from the live boxes, so a
 * 3-, 2- or 1-column layout moves the same way it looks. One direction per
 * key: a diagonal must not advance two cells.
 */

export type GridDirection = 'left' | 'right' | 'up' | 'down';

export interface GridRect {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface GridKeyEvent {
  key: string;
  repeat: boolean;
  timeStamp: number;
  preventDefault(): void;
}

export interface GridKeyboard {
  handle(event: GridKeyEvent): void;
  reset(): void;
}

const REPEAT_DELAY = 420;
const REPEAT_INTERVAL = 200;
const ARROWS: Readonly<Record<string, GridDirection>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

function center(rect: GridRect): { x: number; y: number } {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/** Nearest panel in one direction, or null at the edge of the current layout. */
export function gridNeighbor(
  items: readonly GridRect[],
  currentId: string | null,
  direction: GridDirection,
): string | null {
  if (!items.length) return null;
  const current = currentId ? items.find((item) => item.id === currentId) : undefined;
  if (!current) return items[0]!.id;
  const origin = center(current);
  let best: { id: string; primary: number; secondary: number } | null = null;
  for (const item of items) {
    if (item.id === current.id) continue;
    const point = center(item);
    const dx = point.x - origin.x;
    const dy = point.y - origin.y;
    const primary = direction === 'right' ? dx : direction === 'left' ? -dx : direction === 'down' ? dy : -dy;
    const secondary = direction === 'left' || direction === 'right' ? Math.abs(dy) : Math.abs(dx);
    if (primary <= 1) continue;
    const slack = Math.max(current.width, current.height) * 0.35;
    if (secondary > primary * 1.25 + slack) continue;
    if (
      !best ||
      secondary < best.secondary - 0.5 ||
      (Math.abs(secondary - best.secondary) <= 0.5 && primary < best.primary)
    ) {
      best = { id: item.id, primary, secondary };
    }
  }
  return best?.id ?? null;
}

export function elementRect(element: HTMLElement): GridRect {
  const box = element.getBoundingClientRect();
  return { id: element.id, left: box.left, top: box.top, width: box.width, height: box.height };
}

/** Move focus by the painted grid. A missing target keeps the current panel. */
export function moveGridFocus(items: readonly HTMLElement[], direction: GridDirection): void {
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const current = active && items.includes(active) ? active.id : null;
  const nextId = gridNeighbor(items.map(elementRect), current, direction);
  if (!nextId) {
    if (!current) items[0]?.focus({ preventScroll: true });
    return;
  }
  const next = items.find((item) => item.id === nextId);
  if (!next || next === active) return;
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** Pad adapter: the element to focus, or null to stay on an edge. */
export function gridStep(items: readonly HTMLElement[], direction: GridDirection): HTMLElement | null {
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (!active || !items.includes(active)) return null;
  const nextId = gridNeighbor(items.map(elementRect), active.id, direction);
  if (!nextId) return null;
  const next = items.find((item) => item.id === nextId) ?? null;
  return next === active ? null : next;
}

/** Arrow keys follow the grid. A held Enter must not activate the link again. */
export function createGridKeyboard(move: (direction: GridDirection) => void): GridKeyboard {
  let axis: GridDirection | 0 = 0;
  let nextRepeat = 0;
  return {
    handle(event) {
      const direction = ARROWS[event.key];
      if (direction) {
        event.preventDefault();
        if (!event.repeat || axis !== direction) {
          axis = direction;
          move(direction);
          nextRepeat = event.timeStamp + REPEAT_DELAY;
        } else if (event.timeStamp >= nextRepeat) {
          move(direction);
          nextRepeat = event.timeStamp + REPEAT_INTERVAL;
        }
        return;
      }
      if ((event.key === 'Enter' || event.key === ' ') && event.repeat) event.preventDefault();
    },
    reset() {
      axis = 0;
      nextRepeat = 0;
    },
  };
}

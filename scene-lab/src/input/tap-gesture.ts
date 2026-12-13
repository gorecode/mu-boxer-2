/**
 * Shared gesture of the technique buttons a finger can scroll: the press is
 * recorded at touch-down, but only a clean lift commits it. A drag past the tap
 * slop, a cancelled pointer or a lost capture drops the pending press instead
 * of queueing it, so a swipe scrolls the panel without starting a move.
 */
export const TAP_SLOP_PX = 10;

interface PendingTap<T> {
  value: T;
  x: number;
  y: number;
  scrolled: boolean;
}

/** The pointers still waiting on a technique button, in the order they went down. */
export class TechniqueTaps<T> {
  private readonly taps = new Map<number, PendingTap<T>>();

  /** One finger went down on a technique: remember what it would commit. */
  press(pointerId: number, value: T, x: number, y: number): void {
    this.taps.set(pointerId, { value, x, y, scrolled: false });
  }

  /**
   * One finger travelled: return the pending press on the move that turns it
   * into a scroll, and `null` while it stays within the tap slop.
   */
  move(pointerId: number, x: number, y: number): T | null {
    const tap = this.taps.get(pointerId);
    if (!tap || tap.scrolled) return null;
    if (Math.hypot(x - tap.x, y - tap.y) <= TAP_SLOP_PX) return null;
    tap.scrolled = true;
    return tap.value;
  }

  /**
   * The finger ended. Returns `null` when it was not a technique press at all,
   * otherwise whether the lift is a clean tap and the pending value.
   */
  release(pointerId: number): { tap: boolean; value: T } | null {
    const tap = this.taps.get(pointerId);
    if (!tap) return null;
    this.taps.delete(pointerId);
    return { tap: !tap.scrolled, value: tap.value };
  }

  /** Values of the fingers that are still a clean tap, for the pressed styling. */
  pendingValues(): T[] {
    return [...this.taps.values()].filter(tap => !tap.scrolled).map(tap => tap.value);
  }

  clear(): void {
    this.taps.clear();
  }
}

/** True while the button lives in the technique list, the part of the panel a finger scrolls. */
export function isTechniqueButton(button: Element): boolean {
  return button.closest('.technique-controls') !== null;
}

/**
 * True when a technique button sits in a panel a finger can actually scroll:
 * the technique list itself or a scroll container above it. Fixed rows and a
 * list with nothing to scroll keep their press on touch-down.
 */
export function isScrollableTechniqueButton(button: Element): boolean {
  if (!isTechniqueButton(button)) return false;
  for (let node = button.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight + 1) return true;
    if (node.classList.contains('touch-controls')) return false;
  }
  return false;
}

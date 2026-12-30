/**
 * Shared gesture of the technique buttons a finger can scroll: the press is
 * recorded at touch-down with its original contact, but only a clean lift
 * inside the same owner scope commits it. A drag past the tap slop, a
 * cancellation, a lost capture or a scope change drops the pending press
 * instead of queueing it, so a swipe scrolls the panel without starting a move
 * and a release from an earlier screen never acts in the current one.
 */
export const TAP_SLOP_PX = 10;

/** One deferred tap: the value it would commit, its contact and the owner scope. */
interface PendingTap<T> {
  value: T;
  x: number;
  y: number;
  /** Owner generation at the original contact; a later scope cannot complete it. */
  scope: number;
  /** Set by a drag past the slop or by retiring the scope. */
  cancelled: boolean;
}

/** The lift of a recorded press; only a clean one still belongs to the live owner. */
export interface TapLift<T> {
  value: T;
  /** The original contact point of the press. */
  x: number;
  y: number;
  /** False when the press was dragged, cancelled or retired before the lift. */
  clean: boolean;
}

/**
 * The deferred taps of one input owner. The layer owns the whole lifetime: the
 * pointer, the original contact point, the tap slop, the owner generation it
 * belongs to, and the value captured at the contact (a host stores its chord
 * there). Completion is idempotent — the first lift or cancellation removes the
 * record, and every later event for that pointer returns `null`. `retire()`
 * starts a new owner generation: presses from the previous scope can no longer
 * commit, while their pointers stay recorded until the finger lifts so a host's
 * release gate still sees them.
 */
export class TechniqueTaps<T> {
  private readonly taps = new Map<number, PendingTap<T>>();
  private generation = 0;

  /** The owner generation new presses belong to. */
  get scope(): number {
    return this.generation;
  }

  /** One finger went down on a technique: remember what it would commit and where it touched. */
  press(pointerId: number, value: T, x = 0, y = 0): void {
    this.taps.set(pointerId, { value, x, y, scope: this.generation, cancelled: false });
  }

  /**
   * One finger travelled: on the move that turns the press into a drag the
   * pending commit is dropped and its value is returned once, so the host can
   * drop the pressed styling. A later move back over the button stays a drag.
   */
  move(pointerId: number, x: number, y: number): T | null {
    const tap = this.taps.get(pointerId);
    if (!tap || tap.cancelled) return null;
    if (Math.hypot(x - tap.x, y - tap.y) <= TAP_SLOP_PX) return null;
    tap.cancelled = true;
    return tap.value;
  }

  /**
   * The finger ended. Returns `null` when the pointer was never a deferred tap
   * or has already completed, otherwise the recorded value and whether this
   * lift is still a clean tap of the live owner scope.
   */
  release(pointerId: number): TapLift<T> | null {
    const tap = this.taps.get(pointerId);
    if (!tap) return null;
    this.taps.delete(pointerId);
    return { value: tap.value, x: tap.x, y: tap.y, clean: !tap.cancelled && tap.scope === this.generation };
  }

  /** The gesture ended without a clean lift; returns the dropped value, if any. */
  cancel(pointerId: number): T | null {
    const tap = this.taps.get(pointerId);
    if (!tap) return null;
    this.taps.delete(pointerId);
    return tap.value;
  }

  /** A scope change retires every pending commit; pointers stay recorded until their lift. */
  retire(): void {
    this.generation += 1;
    for (const tap of this.taps.values()) tap.cancelled = true;
  }

  /** Values still waiting for a clean lift, for the pressed styling. */
  pendingValues(): T[] {
    return [...this.taps.values()].filter(tap => !tap.cancelled).map(tap => tap.value);
  }

  /** Pointer ids the layer still records, clean or retired. */
  pointerIds(): number[] {
    return [...this.taps.keys()];
  }

  clear(): void {
    this.taps.clear();
  }
}

/** True while the button lives in the technique list, the part of the panel a finger scrolls. */
export function isTechniqueButton(button: Element): boolean {
  return button.closest('.technique-controls') !== null;
}

// In Free Practice the basic attacks share the scrolling technique list.
// Movement and block must still respond as soon as the finger lands.
export function isScrollableAttackButton(button: Element): boolean {
  const basic = button.matches('.practice-page[data-practice-mode="free"] .attack-controls [data-input]:not([data-input="block"])');
  if (!basic && !isTechniqueButton(button)) return false;
  for (let node = button.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight + 1) return true;
    if (node.classList.contains('touch-controls')) return false;
  }
  return false;
}

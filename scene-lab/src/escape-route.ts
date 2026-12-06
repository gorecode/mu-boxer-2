/**
 * The Escape route shared by the DEV pages and the scene viewer.
 *
 * The contract: the first Escape goes to the page's real inner layer (an open
 * disclosure, the expanded view); Escape aimed from a field or an active
 * submode does nothing; at the top level Escape only shows the local return
 * actions — it never navigates by itself.
 */

/** An inner layer that may consume the first Escape before the panel. */
export interface EscapeLayer {
  /** True when the layer is open right now and can take the Escape. */
  isActive(): boolean;
  close(): void;
}

export type EscapeDecision = 'close-panel' | 'close-layer' | 'ignore' | 'open-panel';

/** Pure priority of one Escape press: panel, then the inner layer, then the field guard. */
export function escapeDecision(route: {
  panelOpen: boolean;
  layerOpen: boolean;
  inField: boolean;
}): EscapeDecision {
  if (route.panelOpen) return 'close-panel';
  if (route.layerOpen) return 'close-layer';
  if (route.inField) return 'ignore';
  return 'open-panel';
}

/** Text entry and value widgets keep their own Escape; controls like buttons,
 * links and summaries do not consume it, so the top level stays reachable. */
const FIELD_SELECTOR = 'input, select, textarea, label, [contenteditable]';

export function isFormField(target: EventTarget | null): boolean {
  // Structural closest(): the same code runs in the node unit tests, where the
  // DOM classes do not exist.
  return typeof (target as HTMLElement | null)?.closest === 'function'
    && (target as HTMLElement).closest(FIELD_SELECTOR) !== null;
}

export interface EscapeRouteOptions {
  panelOpen: boolean;
  layerOpen: boolean;
  /** A held key's OS autorepeat: one press, one action, repeats act as nothing. */
  repeat?: boolean;
  openPanel(): void;
  closePanel(): void;
  closeLayer(): void;
}

/** Resolves one Escape press through {@link escapeDecision}; true when consumed.
 * A repeat keydown is not a press: it never opens, closes or jumps a layer. */
export function routeEscapeKey(target: EventTarget | null, options: EscapeRouteOptions): boolean {
  if (options.repeat) return false;
  const decision = escapeDecision({
    panelOpen: options.panelOpen,
    layerOpen: options.layerOpen,
    inField: isFormField(target),
  });
  if (decision === 'ignore') return false;
  if (decision === 'open-panel') options.openPanel();
  if (decision === 'close-panel') options.closePanel();
  if (decision === 'close-layer') options.closeLayer();
  return true;
}

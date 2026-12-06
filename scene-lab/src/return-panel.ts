/**
 * The local return panel of the DEV pages and the scene viewer: the fixed card
 * the shared Escape route shows at the top level. The actions are ordinary
 * links, so leaving for the menu never depends on browser history. An outside
 * pointer press dismisses the card, and a keyboard close hands the focus back
 * to the element focused before the panel opened.
 */
import './return-panel.css';
import { type EscapeLayer, routeEscapeKey } from './escape-route.ts';

export { type EscapeLayer, escapeDecision, isFormField, routeEscapeKey } from './escape-route.ts';

export interface ReturnAction {
  label: string;
  href: string;
}

export interface ReturnPanel {
  open(): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

/** Builds the fixed return card and appends it to the body. */
export function createReturnPanel(doc: Document, options: {
  title?: string;
  actions: readonly ReturnAction[];
}): ReturnPanel {
  const root = doc.createElement('div');
  root.className = 'return-panel';
  root.id = 'return-panel';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', options.title ?? 'Возврат');
  root.hidden = true;
  const title = doc.createElement('p');
  title.className = 'return-title';
  title.textContent = options.title ?? 'Возврат';
  root.append(title);
  for (const action of options.actions) {
    const link = doc.createElement('a');
    link.className = 'return-action';
    link.href = action.href;
    link.textContent = action.label;
    root.append(link);
  }
  doc.body.append(root);
  // The element to hand the focus back to when the panel closes; hiding the
  // card would otherwise drop the focus on BODY (issue #351).
  let returnFocus: HTMLElement | null = null;
  const open = (): void => {
    returnFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
    root.hidden = false;
    root.querySelector('a')?.focus({ preventScroll: true });
  };
  const close = (): void => {
    if (root.hidden) return;
    root.hidden = true;
    const target = returnFocus;
    returnFocus = null;
    // Focus returns to the element focused before the panel; a removed or
    // non-focusable one keeps the browser default (the page itself).
    target?.focus({ preventScroll: true });
  };
  const dismiss = (event: PointerEvent): void => {
    if (root.hidden) return;
    if (event.target instanceof Node && root.contains(event.target)) return;
    close();
  };
  doc.addEventListener('pointerdown', dismiss, true);
  return {
    open,
    close,
    isOpen: () => !root.hidden,
    dispose: () => {
      doc.removeEventListener('pointerdown', dismiss, true);
      root.remove();
    },
  };
}

/**
 * Wires the shared Escape route to a fresh panel. Native fullscreen keeps the
 * browser-owned Escape. Returns the disposer that removes the listeners and
 * the panel itself.
 */
export function installEscapeReturnPanel(options: {
  title?: string;
  actions: readonly ReturnAction[];
  layers?: readonly EscapeLayer[];
  doc?: Document;
}): () => void {
  const doc = options.doc ?? document;
  const panel = createReturnPanel(doc, { title: options.title, actions: options.actions });
  const layers = options.layers ?? [];
  const key = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    if (doc.fullscreenElement) return;
    const active = layers.find(layer => layer.isActive());
    const consumed = routeEscapeKey(event.target, {
      repeat: event.repeat,
      panelOpen: panel.isOpen(),
      layerOpen: active !== undefined,
      openPanel: () => panel.open(),
      closePanel: () => panel.close(),
      closeLayer: () => active?.close(),
    });
    if (consumed) event.preventDefault();
  };
  doc.addEventListener('keydown', key);
  return () => {
    doc.removeEventListener('keydown', key);
    panel.dispose();
  };
}

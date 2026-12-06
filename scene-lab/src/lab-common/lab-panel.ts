/**
 * The shared advanced pane of the A/B labs.
 *
 * The pane is a <details> disclosure: on the wide/landscape layout it is opened
 * so the settings sit next to the panes, on portrait phones it starts closed and
 * its body scrolls inside the panel. An explicit open/close choice survives a
 * viewport or orientation change.
 */
import type { EscapeLayer } from '../escape-route.ts';

const PANEL_MEDIA = '(min-width: 1180px), (min-width: 760px) and (orientation: landscape)';

export function initLabPanel(root: ParentNode = document): void {
  const panel = root.querySelector<HTMLDetailsElement>('details.lab-panel');
  if (!panel) return;
  const wide = matchMedia(PANEL_MEDIA);
  let chosen: boolean | null = null;
  let applied = false;
  const apply = (): void => {
    applied = chosen ?? wide.matches;
    panel.open = applied;
  };
  panel.addEventListener('toggle', () => {
    // Programmatic opens fire toggle asynchronously too; only a real change is a choice.
    if (panel.open !== applied) {
      chosen = panel.open;
      applied = panel.open;
    }
  });
  wide.addEventListener('change', apply);
  apply();
}

/**
 * The pane as an Escape layer list, only where it is a real disclosure: on the
 * wide layout the summary is hidden and the body always shows, so there is
 * nothing for the Escape to close. Closing through the route counts as the
 * explicit choice, like a click on the summary.
 */
export function labPanelEscapeLayers(root: ParentNode = document): readonly EscapeLayer[] {
  const panel = root.querySelector<HTMLDetailsElement>('details.lab-panel');
  if (!panel) return [];
  const wide = matchMedia(PANEL_MEDIA);
  return [{
    isActive: () => panel.open && !wide.matches,
    close: () => {
      panel.open = false;
    },
  }];
}

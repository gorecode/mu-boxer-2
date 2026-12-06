/**
 * Keyboard selection for the title screen menu: the focused item is the
 * selected one. Arrows move with a controlled repeat; Enter confirms exactly
 * once (held key repeats are swallowed). Space keeps native button activation
 * and never reaches cutscene or fight handlers. The title screen wires this to
 * the document because the corner fullscreen control sits beside the menu.
 */

export interface MenuKeyEvent {
  key: string;
  repeat: boolean;
  timeStamp: number;
  preventDefault(): void;
}

export interface MenuKeyboard {
  handle(event: MenuKeyEvent): void;
  reset(): void;
}

/** Same rhythm as the pad navigator: one move now, repeats after a pause. */
const REPEAT_DELAY = 420;
const REPEAT_INTERVAL = 200;

const FORWARD = new Set(['ArrowDown', 'ArrowRight']);
const BACK = new Set(['ArrowUp', 'ArrowLeft']);

export function createMenuKeyboard(move: (delta: 1 | -1) => void): MenuKeyboard {
  let axis: 0 | 1 | -1 = 0;
  let nextRepeat = 0;
  return {
    handle(event) {
      const direction = FORWARD.has(event.key) ? 1 : BACK.has(event.key) ? -1 : 0;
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
      // A held confirmation must not fire the native button activation again.
      if (event.key === 'Enter' && event.repeat) event.preventDefault();
    },
    reset() {
      axis = 0;
      nextRepeat = 0;
    },
  };
}

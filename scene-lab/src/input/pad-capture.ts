/**
 * Settings capture ownership for pad buttons.
 *
 * One request at a time: the settings screen arms it for the device that
 * belongs to the chosen place (`page` for the solo reader, a seat for the
 * routed pair pads) and resolves or cancels it. Readers poll `padCaptureSink`
 * before every read, so a capture travels with the current reader — including
 * a device that reconnects mid-capture. While a capture is armed, pad menus
 * pause their handling: nothing behind the settings may click or resume.
 */

/** Whose device a capture listens to. */
export type PadCaptureScope = 'page' | 'p1' | 'p2';

/** Receives the captured Standard button index, one capture per arming. */
export type PadCaptureSink = (button: number) => void;

interface ArmedCapture {
  scope: PadCaptureScope;
  sink: PadCaptureSink;
  /** Stable identity for one arming, so readers can compare references. */
  deliver: PadCaptureSink;
}

let armed: ArmedCapture | null = null;

/**
 * Arms one capture; `false` when another capture is already in flight. The
 * request resolves itself when the captured front arrives, so the sink never
 * has to clean the shared state up.
 */
export function armPadCapture(scope: PadCaptureScope, sink: PadCaptureSink): boolean {
  if (armed) return false;
  armed = {
    scope,
    sink,
    deliver: button => {
      const pending = armed?.sink;
      armed = null;
      pending?.(button);
    },
  };
  return true;
}

/** Drops the request; the reader drops its probe on the next poll. */
export function cancelPadCapture(): void {
  armed = null;
}

/**
 * The live sink for one scope; `null` keeps the reader in normal reading. The
 * stable wrapper clears the request before calling the sink, so an arming
 * press can never record twice and menus resume with the first captured
 * button. The reference stays the same while the request lives.
 */
export function padCaptureSink(scope: PadCaptureScope): PadCaptureSink | null {
  return armed?.scope === scope ? armed.deliver : null;
}

/** True while any capture is armed: pad menus and pause edges hold off. */
export const padCaptureActive = (): boolean => armed !== null;

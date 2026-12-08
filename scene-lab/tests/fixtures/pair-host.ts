import { attachPairKeyboard, createPairInput, type PairEvent } from '../../src/input/pair-input.ts';
import type { PairDeviceId } from '../../src/input/pair-seats.ts';
import type { Seat } from '../../src/fight/types.ts';

/**
 * Dev-server-only host for the pair input specs: real keyboard events plus a
 * spec-controlled `navigator.getGamepads` stub. The spec drives the adapter
 * through `window.pairHost`; the page itself ships nowhere.
 */

interface PairHostState {
  joins: string[];
  declines: string[];
  losts: string[];
  pauses: number;
}

const state: PairHostState = { joins: [], declines: [], losts: [], pauses: 0 };
const control = new AbortController();
let active = true;
const adapter = createPairInput({ active: () => active, signal: control.signal });

function deviceName(device: PairDeviceId): string {
  return device.kind === 'keys' ? device.group : device.kind === 'pad' ? `pad${device.uid}` : 'touch';
}

function note(event: PairEvent): void {
  if (event.type === 'join') {
    state.joins.push(`${event.seat}:${deviceName(event.device)}`);
  } else if (event.type === 'declined') {
    state.declines.push(`${event.device.kind === 'keys' ? event.device.group : event.device.kind === 'pad' ? 'pad' : 'touch'}:${event.reason}`);
  } else if (event.type === 'seatLost') {
    state.losts.push(event.seat);
  } else {
    state.pauses += 1;
  }
}

function render(): void {
  for (const status of adapter.seatStatuses()) {
    const node = document.querySelector<HTMLElement>(`#seat-${status.seat}`)!;
    node.dataset.device = status.device === null ? '' : status.device.kind === 'keys' ? status.device.group : status.device.kind;
    node.dataset.lost = String(status.lost);
  }
}

const host = {
  state,
  seats: () => adapter.seatStatuses(),
  /** Consumes the presses recorded for the seat, like the model step would. */
  input: (seat: Seat) => adapter.input(seat),
  /** One adapter frame over the (stubbed) pad list, then the events go to the journal. */
  poll: () => {
    adapter.pollPads();
    adapter.drainEvents().forEach(note);
    render();
  },
  drain: () => {
    adapter.drainEvents().forEach(note);
    render();
  },
  clear: () => adapter.clear(),
  setActive: (value: boolean) => { active = value; },
  dispose: () => control.abort(),
};

declare global {
  interface Window { pairHost: typeof host }
}

window.pairHost = host;

attachPairKeyboard(document, adapter, control.signal);
// Host lifecycle mirrors the fight app: blur and a hidden tab clear held input.
window.addEventListener('blur', () => adapter.clear(), { signal: control.signal });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) adapter.clear();
}, { signal: control.signal });
control.signal.addEventListener('abort', render, { once: true });

// The journal sees keyboard-triggered joins without an explicit poll; pad work stays explicit.
const frame = (): void => {
  if (!control.signal.aborted) {
    adapter.drainEvents().forEach(note);
    render();
    requestAnimationFrame(frame);
  }
};
requestAnimationFrame(frame);

for (const [id, action] of [
  ['host-poll', () => host.poll()],
  ['host-clear', () => host.clear()],
  ['host-active', () => host.setActive(!active)],
  ['host-dispose', () => host.dispose()],
] as const) {
  document.getElementById(id)?.addEventListener('click', action);
}

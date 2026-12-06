import type { PadSnapshot } from '../input/gamepad.ts';

/** Technical hold before a cutscene skip. Not a combat timing value. */
export const CUTSCENE_HOLD_MS = 800;
/**
 * A hold longer than this is recognized as a skip intent: the in-frame hint
 * appears and an early release cancels instead of paging. Smaller than the
 * skip threshold, large enough that ordinary taps never flash the hint.
 * Our UI value, not a measured AAA number.
 */
export const CUTSCENE_HOLD_HINT_MS = 400;

export type HoldPhase = 'idle' | 'holding' | 'intent' | 'consumed';
export type HoldEffect = 'none' | 'advance' | 'skip';

export interface HoldState {
  phase: HoldPhase;
  token: number | null;
  cueId: string | null;
  startedAt: number | null;
}

export function createHold(): HoldState {
  return { phase: 'idle', token: null, cueId: null, startedAt: null };
}

/** The first press only arms the gesture. Repeats and a consumed hold do not. */
export function holdPress(state: HoldState, now: number, token: number, cueId: string): HoldState {
  if (state.phase !== 'idle' || !Number.isFinite(now)) return state;
  return { phase: 'holding', token, cueId, startedAt: now };
}

export function holdProgress(state: HoldState, now: number): number {
  if ((state.phase !== 'holding' && state.phase !== 'intent') || state.startedAt === null) return 0;
  const elapsed = now - state.startedAt;
  if (!Number.isFinite(elapsed) || elapsed <= 0) return 0;
  return Math.min(1, elapsed / CUTSCENE_HOLD_MS);
}

/**
 * Crossing the skip threshold consumes the hold and skips once. Crossing the
 * smaller hint threshold only recognizes the intent: the screen shows the
 * in-frame hint while the phase stays `intent`. A token change drops the
 * hold: it must not finish on the next screen, and time spent hidden never
 * reaches here because the screen cancels the hold first.
 */
export function holdSample(state: HoldState, now: number, token: number): { state: HoldState; effect: HoldEffect } {
  if ((state.phase !== 'holding' && state.phase !== 'intent') || state.startedAt === null) return { state, effect: 'none' };
  if (state.token !== token) return { state: createHold(), effect: 'none' };
  const elapsed = now - state.startedAt;
  if (!Number.isFinite(elapsed)) return { state, effect: 'none' };
  if (elapsed >= CUTSCENE_HOLD_MS) {
    return {
      state: { phase: 'consumed', token: state.token, cueId: state.cueId, startedAt: state.startedAt },
      effect: 'skip',
    };
  }
  if (elapsed >= CUTSCENE_HOLD_HINT_MS && state.phase === 'holding') {
    return { state: { ...state, phase: 'intent' }, effect: 'none' };
  }
  return { state, effect: 'none' };
}

/**
 * Before the hint threshold a release is an ordinary tap: it advances once,
 * unless playback already left the cue that was current at the press, and a
 * release at the full threshold still skips. After the recognition an early
 * release cancels the skip: it hides the hint and does not page the cue.
 * Releasing after a consumed skip does nothing.
 */
export function holdRelease(state: HoldState, now: number, cueId: string): { state: HoldState; effect: HoldEffect } {
  if (state.phase === 'consumed') return { state: createHold(), effect: 'none' };
  if ((state.phase !== 'holding' && state.phase !== 'intent') || state.startedAt === null) {
    return { state: createHold(), effect: 'none' };
  }
  const elapsed = now - state.startedAt;
  if (Number.isFinite(elapsed) && elapsed >= CUTSCENE_HOLD_MS) return { state: createHold(), effect: 'skip' };
  if (state.phase === 'intent') return { state: createHold(), effect: 'none' };
  if (!Number.isFinite(elapsed)) return { state: createHold(), effect: 'none' };
  if (cueId !== state.cueId) return { state: createHold(), effect: 'none' };
  return { state: createHold(), effect: 'advance' };
}

/** Blur, hide, pointer cancel and pad loss. A skip that already fired stays latched. */
export function holdCancel(state: HoldState): HoldState {
  if (state.phase === 'consumed') return state;
  return createHold();
}

type PadSink = (snapshot: PadSnapshot, now: number) => void;

let padSink: PadSink | null = null;

/** The shell's single pad poller delivers snapshots here while a cutscene wants South. */
export function bindCutscenePad(sink: PadSink | null): void {
  padSink = sink;
}

export function cutscenePadBound(): boolean {
  return padSink !== null;
}

export function feedCutscenePad(snapshot: PadSnapshot, now: number): void {
  padSink?.(snapshot, now);
}

let spaceLatched = false;
let spaceHeld = false;
let latchDown: ((event: KeyboardEvent) => void) | null = null;
let latchUp: ((event: KeyboardEvent) => void) | null = null;

/** True while a cutscene skip still owns the physical Space key. */
export function cutsceneSpaceLatched(): boolean {
  return spaceLatched;
}

/** True from the raw keydown to the raw keyup, whatever grabbed the gesture meanwhile. */
export function cutsceneSpaceHeld(): boolean {
  return spaceHeld;
}

/**
 * The scene shell reports every physical Space edge here, before any target
 * check: a press that began on the picture and ended on a menu button must
 * still count as held, so the opened menu can latch the key away.
 */
export function markCutsceneSpace(down: boolean): void {
  spaceHeld = down;
}

/**
 * After a skip, Space stays owned until keyup so the next screen cannot treat
 * the held key as a new press. Cleared on that keyup.
 */
export function latchCutsceneSpace(): void {
  if (spaceLatched) return;
  spaceLatched = true;
  if (typeof window === 'undefined') return;
  latchDown = (event: KeyboardEvent) => {
    if (event.code !== 'Space') return;
    event.preventDefault();
    event.stopPropagation();
  };
  latchUp = (event: KeyboardEvent) => {
    if (event.code !== 'Space') return;
    event.preventDefault();
    releaseCutsceneSpace();
  };
  window.addEventListener('keydown', latchDown, true);
  window.addEventListener('keyup', latchUp, true);
}

export function releaseCutsceneSpace(): void {
  spaceLatched = false;
  spaceHeld = false;
  if (typeof window === 'undefined' || !latchDown || !latchUp) {
    latchDown = null;
    latchUp = null;
    return;
  }
  window.removeEventListener('keydown', latchDown, true);
  window.removeEventListener('keyup', latchUp, true);
  latchDown = null;
  latchUp = null;
}

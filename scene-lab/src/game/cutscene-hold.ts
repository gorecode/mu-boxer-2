import type { PadSnapshot } from '../input/gamepad.ts';

/** Technical hold before a cutscene skip. Not a combat timing value. */
export const CUTSCENE_HOLD_MS = 800;

export type HoldPhase = 'idle' | 'holding' | 'consumed';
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
  if (state.phase !== 'holding' || state.startedAt === null) return 0;
  const elapsed = now - state.startedAt;
  if (!Number.isFinite(elapsed) || elapsed <= 0) return 0;
  return Math.min(1, elapsed / CUTSCENE_HOLD_MS);
}

/**
 * Crossing the threshold skips once. A token change drops the hold: it must
 * not finish on the next screen, and time spent hidden never reaches here
 * because the screen cancels the hold first.
 */
export function holdSample(state: HoldState, now: number, token: number): { state: HoldState; effect: HoldEffect } {
  if (state.phase !== 'holding' || state.startedAt === null) return { state, effect: 'none' };
  if (state.token !== token) return { state: createHold(), effect: 'none' };
  const elapsed = now - state.startedAt;
  if (!Number.isFinite(elapsed) || elapsed < CUTSCENE_HOLD_MS) return { state, effect: 'none' };
  return {
    state: { phase: 'consumed', token: state.token, cueId: state.cueId, startedAt: state.startedAt },
    effect: 'skip',
  };
}

/**
 * A short release advances once, unless playback already left the cue that
 * was current at the press. Releasing after the skip does not advance.
 * Reaching the threshold on release still skips, even if the cue moved.
 */
export function holdRelease(state: HoldState, now: number, cueId: string): { state: HoldState; effect: HoldEffect } {
  if (state.phase === 'consumed') return { state: createHold(), effect: 'none' };
  if (state.phase !== 'holding' || state.startedAt === null) return { state: createHold(), effect: 'none' };
  const elapsed = now - state.startedAt;
  if (Number.isFinite(elapsed) && elapsed >= CUTSCENE_HOLD_MS) return { state: createHold(), effect: 'skip' };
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
let latchDown: ((event: KeyboardEvent) => void) | null = null;
let latchUp: ((event: KeyboardEvent) => void) | null = null;

/** True while a cutscene skip still owns the physical Space key. */
export function cutsceneSpaceLatched(): boolean {
  return spaceLatched;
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

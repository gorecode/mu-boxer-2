import { seatRuntime, seatSlot } from './state.ts';
import type { Fight, Seat, SeatRuntime } from './types.ts';

/**
 * Defender-side budget of one uninterrupted forced-reaction sequence (#818).
 *
 * The state rides in the defender's own seat runtime, separate from `combo`,
 * `comboActive`, the attacker's cancel-chain index and the HUD. `total` counts
 * accepted control-denying contacts of the current sequence across every source
 * (melee hits and guard refreshes, clod stun, gun, folder, one shepherd bite);
 * `airborne` counts the contacts that would launch the defender upward. A
 * sequence survives landings without control, changes of execution or move,
 * side switches and display-counter resets, and ends only through the terminal
 * knockdown or one full unfrozen control step the defender finished free.
 */
export interface SequenceState {
  /** Accepted control-denying contacts of the current uninterrupted sequence. */
  total: number;
  /** Accepted contacts of this sequence that would launch the defender upward. */
  airborne: number;
  /** Protected hand-back after the terminal knockdown, until the release step completes. */
  handback: boolean;
}

/**
 * Accepted control-denying contacts an uninterrupted sequence may reach: the
 * contact that fills the budget is the terminal one. The design's starting
 * value, checked against the longest authored routes.
 */
export const SEQUENCE_CONTACTS = 8;
/** Accepted lift-causing contacts before the terminal one; the fourth would-be launch knocks down instead. */
export const AIRBORNE_CONTACTS = 3;
/** Descending lift factors of the successive airborne contacts: authored, then the design's 75% and 50% starting stages. */
export const LIFT_STAGES = [1, .75, .5] as const;

export function freshSequence(): SequenceState {
  return { total: 0, airborne: 0, handback: false };
}

/** What one accepted clean contact does to this defender: staged lift, or the terminal knockdown. */
export interface ContactPlan {
  /** The contact applies damage and hit feedback once and sends a surviving defender into the shared knockdown without a new launch. */
  terminal: boolean;
  /** Factor applied to the move's authored lift; 0 when the contact is terminal. */
  liftScale: number;
}

/**
 * Plans one clean contact against the defender's open sequence. A guarded
 * contact never plans a terminal knockdown: a qualifying block keeps its usual
 * HP and guard-meter outcome.
 */
export function planContact(sequence: SequenceState, lift: number): ContactPlan {
  const terminal = sequence.total + 1 >= SEQUENCE_CONTACTS || (lift > 0 && sequence.airborne + 1 > AIRBORNE_CONTACTS);
  return {
    terminal,
    liftScale: terminal ? 0 : LIFT_STAGES[Math.min(sequence.airborne, LIFT_STAGES.length - 1)]!,
  };
}

/** Accepts one clean contact into the sequence; the terminal contact closes it into the protected hand-back. */
export function acceptContact(sequence: SequenceState, plan: ContactPlan, lift: number): void {
  if (plan.terminal) {
    sequence.total = 0; sequence.airborne = 0; sequence.handback = true;
    return;
  }
  sequence.total++;
  if (lift > 0) sequence.airborne++;
}

/**
 * A guarded contact that still denies the defensive turn — a no-gap blockstun
 * or guard-break refresh — joins the same budget without ending it and keeps
 * its ordinary outcome.
 */
export function acceptGuardRefresh(sequence: SequenceState): void {
  sequence.total++;
}

/** Whether the defender is inside the protected hand-back of a terminal knockdown. */
export function handback(sequence: SequenceState): boolean {
  return sequence.handback;
}

/** The sequence runtime of one defender slot. */
export function sequenceOf(s: Fight, id: 'player' | 'worker'): SequenceState {
  return seatRuntime(s, id === 'player' ? 'p1' : 'p2').sequence;
}

/**
 * Whether this seat's defender stands fully free at this instant: grounded,
 * unstunned, without a reaction, getup, pending transfer or leftover hitstop.
 * A hand-back step must start and finish in exactly this state.
 */
export function defenderFree(s: Fight, seat: Seat): boolean {
  const id = seatSlot[seat], f = s[id];
  if (f.hp <= 0 || f.stun > 0 || f.reaction !== null || f.y > 0 || f.stop > 0) return false;
  if (s.transfer?.victim === id) return false;
  return seatRuntime(s, seat).getup.state === null;
}

/** Per-seat freedom captured before the step runs: a hand-back step must start free. */
export function captureFreeSeats(s: Fight): { p1: boolean; p2: boolean } {
  return { p1: defenderFree(s, 'p1'), p2: defenderFree(s, 'p2') };
}

/**
 * Ends the protected hand-back and an ordinary sequence after one full unfrozen
 * control step: the world was not frozen, the seat started the step free and the
 * defender still stands free without a renewed forced reaction. A step spent
 * airborne, frozen, in getup or in an active hold is not a hand-back, so the
 * terminal state can never outlive its one finite release step.
 */
export function settleSequences(s: Fight, frozen: boolean, startedFree: { p1: boolean; p2: boolean }): void {
  for (const seat of ['p1', 'p2'] as const) {
    if (frozen || !startedFree[seat] || !defenderFree(s, seat)) continue;
    const runtime: SeatRuntime = seatRuntime(s, seat);
    runtime.sequence = freshSequence();
  }
}

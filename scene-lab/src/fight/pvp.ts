import { FightSession } from './session.ts';
import { createFightState, legacyMatch } from './state.ts';
import { CHARACTER_IDS, humanProfile } from './character.ts';
import type { FightInput } from './control-input.ts';
import type { CharacterId, Seat } from './types.ts';

/** Composition of a round: which character each seat runs; both seats are human. */
export interface RoundMatchup { p1: CharacterId; p2: CharacterId }
/** One step of a round: an independent sample per seat. */
export interface RoundStepInput { p1: FightInput; p2: FightInput }
/** Result of a finished round by seat; `winner: null` is a draw (double KO or equal time-out). */
export interface RoundOutcome { winner: Seat | null; reason: 'ko' | 'time' }

/**
 * Headless single round for two human players: one simulation, two seats, an independent
 * `FightInput` per seat. The composition is fixed at creation and never changes mid-step.
 * The final menu/device/match integration is out of scope; this is the core those tasks bind to.
 */
export class PvPRound {
  private readonly session: FightSession;
  constructor(matchup: RoundMatchup) {
    if (!CHARACTER_IDS.includes(matchup.p1) || !CHARACTER_IDS.includes(matchup.p2)) {
      throw new RangeError(`Unknown round composition: ${JSON.stringify(matchup)}`);
    }
    // An incomplete human profile never enters a match: the error names the character, not the seat.
    humanProfile(matchup.p1);
    humanProfile(matchup.p2);
    const match = legacyMatch();
    match.p1 = matchup.p1;
    match.p2 = matchup.p2;
    match.controllers.p2 = 'human';
    this.session = new FightSession('street', false, createFightState('street', false, match));
  }
  get state() { return this.session.state; }
  view() { return this.session.state; }
  start(): void { this.session.start(); }
  pause(): void { this.session.pause(); }
  resume(): void { this.session.resume(); }
  clearInput(): void { this.session.clearInput(); }
  dispose(): void { this.session.dispose(); }
  /**
   * Advances one tick with both samples. Both inputs are fully validated and copied before
   * the world changes: a bad p2 sample throws without leaving p1's press executed.
   */
  stepFrame(frames: RoundStepInput): void { this.session.stepRound(frames); }
  /** The finished round's outcome by seat; null while the round still runs. */
  outcome(): RoundOutcome | null {
    const ending = this.session.state.ending;
    if (!ending) return null;
    return { winner: ending.result === 'win' ? 'p1' : ending.result === 'loss' ? 'p2' : null, reason: ending.reason };
  }
}

/** Convenience factory mirroring the ordinary host entry. */
export function createPvPRound(matchup: RoundMatchup): PvPRound { return new PvPRound(matchup); }

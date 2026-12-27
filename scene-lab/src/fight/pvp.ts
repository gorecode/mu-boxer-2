import { FightSession, type RoundSeeds } from './session.ts';
import { legacyMatch } from './state.ts';
import { humanProfile } from './character.ts';
import { FIGHTERS, type FighterRegistry } from './fighters.ts';
import { idleFightInput, type FightInput } from './control-input.ts';
import type { CharacterId, ControllerKind, Seat } from './types.ts';

/** Composition of a round: which character each seat runs and who drives each seat. */
export interface RoundMatchup {
  p1: CharacterId;
  p2: CharacterId;
  /** Controller of seat p2; defaults to 'human'. */
  p2Controller?: ControllerKind;
  /** Full per-seat controllers; overrides `p2Controller`. */
  controllers?: { p1: ControllerKind; p2: ControllerKind };
}
/** One step of a round: an independent sample per seat. */
export interface RoundStepInput { p1: FightInput; p2: FightInput }
/** Result of a finished round by seat; `winner: null` is a draw (double KO or equal time-out). */
export interface RoundOutcome { winner: Seat | null; reason: 'ko' | 'time' }

/**
 * Headless single round: one simulation, two seats, an independent `FightInput` for each
 * human seat. The composition is fixed at creation and never changes mid-step. Every
 * registered fighter may sit either seat; a CPU seat runs the seat character's own
 * named policy, and the descriptor registry's generic neutral policy keeps a brain-less
 * fighter safely idle (#510/#512): it takes no second sample, reads no human buttons and
 * needs no virtual device. Either seat can be the CPU seat; the other seat's sample is
 * the only input the round takes.
 */
export class PvPRound {
  private readonly session: FightSession;
  /** The resolved controller of each seat; fixed at creation. */
  readonly controllers: Readonly<{ p1: ControllerKind; p2: ControllerKind }>;
  readonly p1Controller: ControllerKind;
  /** The resolved controller of seat p2; kept for existing callers. */
  readonly p2Controller: ControllerKind;
  constructor(matchup: RoundMatchup, fighters: FighterRegistry = FIGHTERS, seed?: RoundSeeds | (() => number)) {
    if (!fighters.has(matchup.p1) || !fighters.has(matchup.p2)) {
      throw new RangeError(`Unknown round composition: ${JSON.stringify(matchup)}`);
    }
    const raw = matchup.controllers ?? { p1: 'human', p2: matchup.p2Controller ?? 'human' };
    const controllerOf = (kind: ControllerKind | undefined, seat: Seat): ControllerKind => {
      if (kind !== 'human' && kind !== 'ai') {
        throw new RangeError(`Unknown ${seat} controller: ${JSON.stringify(kind)}`);
      }
      return kind;
    };
    const p1Controller = controllerOf(raw.p1, 'p1');
    const p2Controller = controllerOf(raw.p2, 'p2');
    // A CPU seat runs its own character's brain — or the neutral policy the
    // session starts for a fighter without one. An unregistered character is a
    // named error above, never a silent fallback.
    if (p1Controller === 'human') humanProfile(matchup.p1, fighters);
    if (p2Controller === 'human') humanProfile(matchup.p2, fighters);
    this.controllers = Object.freeze({ p1: p1Controller, p2: p2Controller });
    this.p1Controller = p1Controller;
    this.p2Controller = p2Controller;
    const match = legacyMatch();
    match.p1 = matchup.p1;
    match.p2 = matchup.p2;
    match.controllers.p1 = p1Controller;
    match.controllers.p2 = p2Controller;
    this.session = new FightSession('street', false, undefined, undefined, match, fighters, seed);
  }
  get state() { return this.session.state; }
  view() { return this.session.state; }
  start(): void { this.session.start(); }
  pause(): void { this.session.pause(); }
  resume(): void { this.session.resume(); }
  clearInput(): void { this.session.clearInput(); }
  dispose(): void { this.session.dispose(); }
  /**
   * Advances one tick with both samples of a two-human round. Both inputs are fully
   * validated and copied before the world changes: a bad p2 sample throws without leaving
   * p1's press executed.
   */
  stepFrame(frames: RoundStepInput): void {
    if (this.p1Controller !== 'human' || this.p2Controller !== 'human') {
      throw new Error('The CPU seat takes no second sample: step a CPU round with stepCpuRound');
    }
    this.session.stepRound(frames);
  }
  /**
   * Advances one tick of a CPU round by the human seat's sample alone. No second
   * parameter exists: human keys cannot reach the CPU seat, and the brain plays
   * by its usual tolerances. The sample always belongs to the one human seat,
   * whether the CPU occupies p1 or p2.
   */
  stepCpuRound(frame: FightInput): void {
    if (this.p1Controller === 'human' && this.p2Controller === 'ai') {
      this.session.stepFrame(frame);
      return;
    }
    if (this.p1Controller === 'ai' && this.p2Controller === 'human') {
      this.session.stepRound({ p1: idleFightInput(), p2: frame });
      return;
    }
    throw new Error('stepCpuRound requires a CPU seat and one human seat');
  }
  /** The finished round's outcome by seat; null while the round still runs. */
  outcome(): RoundOutcome | null {
    const ending = this.session.state.ending;
    if (!ending) return null;
    return { winner: ending.result === 'win' ? 'p1' : ending.result === 'loss' ? 'p2' : null, reason: ending.reason };
  }
  /** The live shot contract of one seat: cartridges left and whether the shared gate would start it now (#520). */
  shotOf(seat: Seat): { ammo: number; available: boolean } { return this.session.shotOf(seat); }
  /** The seat's voluntary shot request: one shared-gate revalidation, then the action (#520). */
  requestShot(seat: Seat): boolean { return this.session.requestShot(seat); }
  /** The seat's voluntary downward-shot request: the same gate, the descending aim (#522). */
  requestShotDown(seat: Seat): boolean { return this.session.requestShotDown(seat); }
  /** The live dog-call contract of one seat: whether the shared gate would start it (#568, #644). */
  dogOf(seat: Seat): { available: boolean } { return this.session.dogOf(seat); }
  /** The seat's voluntary dog-call request: one shared-gate revalidation, then the call sequence (#568). */
  requestDogSummon(seat: Seat): boolean { return this.session.requestDogSummon(seat); }
  /** The live Case Closed contract of one seat: whether the gate would start it and whether a pass is live (#733). */
  folderOf(seat: Seat): { available: boolean; live: boolean } { return this.session.folderOf(seat); }
  /** The seat's voluntary folder request: one shared-gate revalidation, then the throw (#733). */
  requestFolder(seat: Seat): boolean { return this.session.requestFolder(seat); }
}

/** Convenience factory mirroring the ordinary host entry. */
export function createPvPRound(matchup: RoundMatchup, fighters: FighterRegistry = FIGHTERS, seed?: RoundSeeds | (() => number)): PvPRound {
  return new PvPRound(matchup, fighters, seed);
}

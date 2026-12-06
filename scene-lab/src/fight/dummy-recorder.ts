import { copyFightInput, type FightInput } from './control-input.ts';
import { CHARACTER_IDS } from './character.ts';
import { SIMULATION_HZ } from './time.ts';
import type { CharacterId, DirectionFrame, InputEvent, PressButton } from './types.ts';

/**
 * One-slot in-memory recording and playback of a training dummy's input, for the free
 * practice host (#291 mechanism, #292 integration). The mechanism is pure: it never sees
 * devices, wall clocks, DOM or the session, and the host drives it exactly once per
 * executed fixed step — never per rAF frame. Frames, taps and presses are recorded as
 * semantic values, so a change of physical bindings cannot break a recording.
 *
 * Host contract (recording a take):
 *   recorder.startRecording(dummyCharacter);
 *   // for every executed fixed step of the round, after the step:
 *   recorder.record(dummySeatInput, dummyFacingBeforeStep);
 *   recorder.finishRecording();            // or cancelRecording() to keep the old slot
 *
 * Host contract (playing the slot into the dummy seat):
 *   recorder.startPlayback(dummyCharacter, { loop: true });
 *   // for every executed fixed step, before the step:
 *   const frame = recorder.info.state === 'playing' ? recorder.sample(dummyFacingBeforeStep) : idleFightInput();
 *   session.stepRound({ p1: humanInput, p2: frame });
 *
 * `record` accepts the ordinary screen-space `FightInput` the dummy's controller produced
 * and stores horizontal directions relative to the dummy's facing before the executed
 * step — the facing the model consumed the input with; `sample` converts them back to
 * screen space with the same pre-step facing, so "forward" and "back" keep their meaning
 * from either side and across a side swap inside a step (#311).
 * Scenario `attack` injections are diagnostics, not user input: `record` refuses them and
 * playback therefore always goes through the ordinary command recognizer.
 *
 * State machine: `idle` → (startRecording) → `recording` → (finish | cancel) → `idle`
 * and `idle` → (startPlayback) → `playing` → (stop | slot exhausted) → `idle`. Every
 * `sample` returns a complete frame; the last sample of a non-looping playback releases
 * the mode, and the host resets the dummy seat through `session.training.clearDummyInput()`
 * or an idle frame. Looping restarts at step 0 without any hidden seat reset. A failed or
 * cancelled take never damages the finished slot; the finished slot is replaced only by an
 * atomic successful finish. There is deliberately no serialization, no slot library and no UI.
 */

/** Semantic horizontal direction of one frame, relative to a fighter's facing. */
export type RelativeAxis = 'neutral' | 'forward' | 'back' | 'both';

/** Directions of one step with the horizontal axis stored relative to a facing. */
export interface SemanticFrame {
  readonly horizontal: RelativeAxis;
  readonly down: boolean;
  readonly up: boolean;
  readonly block: boolean;
}

/** One recorded input event: a relative directions frame or an ordered button press. */
export type SemanticEvent =
  | { type: 'directions'; frame: SemanticFrame }
  | { type: 'press'; button: PressButton };

interface RecordedStep {
  held: SemanticFrame;
  events: SemanticEvent[];
  jump: boolean;
  dodge: boolean;
}

interface Slot {
  character: CharacterId;
  steps: RecordedStep[];
}

/** Recording length limit: one model minute of fixed steps; longer takes fail loudly. */
export const MAX_DUMMY_RECORDING_STEPS = SIMULATION_HZ * 60;

export type DummySlotState = 'idle' | 'recording' | 'playing';

/** Read-only slot metadata for the host UI and the integrating task. */
export interface DummySlotInfo {
  state: DummySlotState;
  /** Character the finished slot was recorded for; null while empty. */
  character: CharacterId | null;
  /** Recorded steps of the finished slot; 0 while empty or recording. */
  steps: number;
  /** Whether the active playback repeats from step 0; false outside playback. */
  loop: boolean;
  /** Index of the next `sample()` within the slot; 0 outside playback. */
  position: number;
}

/** Converts a screen-space directions frame into semantic form for a facing. */
export function semanticFrame(frame: DirectionFrame, facing: 1 | -1): SemanticFrame {
  const forward = facing === 1 ? frame.right && !frame.left : frame.left && !frame.right;
  const back = facing === 1 ? frame.left && !frame.right : frame.right && !frame.left;
  const horizontal: RelativeAxis = forward ? 'forward' : back ? 'back' : frame.left && frame.right ? 'both' : 'neutral';
  return { horizontal, down: frame.down, up: frame.up, block: frame.block };
}

/** Converts a semantic frame back to screen space for a facing; `both` and `neutral` round-trip. */
export function screenFrame(semantic: SemanticFrame, facing: 1 | -1): DirectionFrame {
  const forward = semantic.horizontal === 'forward';
  const back = semantic.horizontal === 'back';
  const both = semantic.horizontal === 'both';
  return {
    left: both || (facing === 1 ? back : forward),
    right: both || (facing === 1 ? forward : back),
    down: semantic.down, up: semantic.up, block: semantic.block,
  };
}

function facingOf(facing: number): 1 | -1 {
  if (facing !== 1 && facing !== -1) throw new RangeError('Facing must be exactly 1 or -1');
  return facing;
}

/**
 * The single recording slot of one host. Instances are independent; the mechanism owns no
 * clock and no session, so pause and focus loss consume neither recorded nor played steps.
 */
export class DummyRecorder {
  private mode: DummySlotState = 'idle';
  private slot: Slot | null = null;
  private take: Slot | null = null;
  private position = 0;
  private loop = false;

  get info(): DummySlotInfo {
    return {
      state: this.mode,
      character: this.slot?.character ?? null,
      steps: this.slot?.steps.length ?? 0,
      loop: this.mode === 'playing' ? this.loop : false,
      position: this.mode === 'playing' ? this.position : 0,
    };
  }

  private requireIdle(operation: string): void {
    if (this.mode !== 'idle') throw new Error(`${operation} requires an idle slot, not "${this.mode}"`);
  }

  /** Begins a new take for a character; the finished slot stays untouched until a successful finish. */
  startRecording(character: CharacterId): void {
    this.requireIdle('startRecording');
    if (!CHARACTER_IDS.includes(character)) throw new RangeError(`Unknown character ${JSON.stringify(character)}`);
    this.take = { character, steps: [] };
    this.mode = 'recording';
  }

  /**
   * Records the input of one executed fixed step and the dummy's facing before that
   * step — the facing the model consumed the input with. The frame is validated and
   * copied; scenario `attack` injections are refused. Exceeding
   * `MAX_DUMMY_RECORDING_STEPS` throws and cancels this take; the finished slot
   * and an in-progress take survive any invalid input.
   */
  record(frame: FightInput, facing: number): void {
    if (this.mode !== 'recording' || !this.take) throw new Error('Recording has not started');
    if (this.take.steps.length >= MAX_DUMMY_RECORDING_STEPS) {
      this.take = null;
      this.mode = 'idle';
      throw new RangeError(`A dummy recording is limited to ${MAX_DUMMY_RECORDING_STEPS} steps`);
    }
    const side = facingOf(facing);
    const owned = copyFightInput(frame);
    const step: RecordedStep = {
      held: semanticFrame(owned.held, side),
      events: [],
      jump: owned.jump,
      dodge: owned.dodge,
    };
    for (const event of owned.events) {
      if (event.type === 'directions') step.events.push({ type: 'directions', frame: semanticFrame(event.frame, side) });
      else if (event.type === 'press') step.events.push({ type: 'press', button: event.button });
      else throw new RangeError('Scenario attack injections are diagnostics and are not recordable');
    }
    this.take.steps.push(step);
  }

  /** Promotes the take to the finished slot; an empty take is refused and discarded. */
  finishRecording(): void {
    if (this.mode !== 'recording' || !this.take) throw new Error('Recording has not started');
    const take = this.take;
    this.take = null;
    this.mode = 'idle';
    if (!take.steps.length) throw new RangeError('A dummy recording needs at least one recorded step');
    this.slot = take;
  }

  /** Discards the take; the finished slot keeps its previous recording. */
  cancelRecording(): void {
    if (this.mode !== 'recording' || !this.take) throw new Error('Recording has not started');
    this.take = null;
    this.mode = 'idle';
  }

  /** Drops the finished slot; refuse while a take or playback is active. */
  clear(): void {
    this.requireIdle('clear');
    this.slot = null;
  }

  /** Starts playback on a dummy of the same character; an empty or foreign slot is refused. */
  startPlayback(character: CharacterId, options: { loop?: boolean } = {}): void {
    this.requireIdle('startPlayback');
    if (!this.slot) throw new RangeError('The dummy slot is empty: record a take first');
    if (character !== this.slot.character) {
      throw new RangeError(`The recording belongs to ${this.slot.character} and cannot play on ${JSON.stringify(character)}`);
    }
    this.loop = options.loop === true;
    this.position = 0;
    this.mode = 'playing';
  }

  /** Stops playback; the slot keeps its recording for another run. */
  stopPlayback(): void {
    if (this.mode !== 'playing') throw new Error('Playback is not active');
    this.mode = 'idle';
    this.position = 0;
  }

  /**
   * Consumes exactly one fixed step: converts the current slot entry with the dummy's
   * current facing, advances the cursor and returns a fresh owned frame. Loops restart at
   * step 0; a non-looping playback releases the mode after its last sample. Call exactly
   * once per executed step — never per rAF frame, so several steps of one frame consume
   * distinct samples and a paused host consumes none.
   */
  sample(facing: number): FightInput {
    if (this.mode !== 'playing' || !this.slot) throw new Error('Playback is not active');
    const side = facingOf(facing);
    const entry = this.slot.steps[this.position]!;
    this.position++;
    if (this.position >= this.slot.steps.length) {
      this.position = 0;
      if (!this.loop) this.mode = 'idle';
    }
    const events = entry.events.map((event): InputEvent => event.type === 'directions'
      ? { type: 'directions', frame: screenFrame(event.frame, side) }
      : { type: 'press', button: event.button });
    return { held: screenFrame(entry.held, side), events, jump: entry.jump, dodge: entry.dodge };
  }
}

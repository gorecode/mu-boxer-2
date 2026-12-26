import { copyFightInput, type FightInput } from './control-input.ts';
import { FIGHTERS, UnknownFighterError, type FighterRegistry } from './fighters.ts';
import type { Attack } from './moves.ts';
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
 * Touch technique macros arrive as scenario `attack` injections (#313): `record` encodes
 * each of them as the semantic directions and presses of its move command, so playback
 * always goes through the ordinary command recognizer and performs the same move again.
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
  /** The directions the dodge press captured at its edge, stored relative to the recorded facing (#770). */
  dodgeContext?: SemanticFrame;
}

interface Slot {
  character: CharacterId;
  steps: RecordedStep[];
}

/** Recording length limit: one model minute of fixed steps; longer takes fail loudly. */
export const MAX_DUMMY_RECORDING_STEPS = SIMULATION_HZ * 60;

/** The take exceeded `MAX_DUMMY_RECORDING_STEPS`; the mechanism cancelled it and kept the finished slot. */
export class DummyRecordingLimitError extends RangeError {}

/** The step input is not storable as semantic input; the mechanism cancelled the take and kept the finished slot. */
export class DummyRecordingInputError extends RangeError {}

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

const REL: SemanticFrame = { horizontal: 'neutral', down: false, up: false, block: false };
const REL_FORWARD: SemanticFrame = { horizontal: 'forward', down: false, up: false, block: false };
const REL_BACK: SemanticFrame = { horizontal: 'back', down: false, up: false, block: false };
const REL_DOWN: SemanticFrame = { horizontal: 'neutral', down: true, up: false, block: false };
const REL_DOWN_BACK: SemanticFrame = { horizontal: 'back', down: true, up: false, block: false };
const REL_DOWN_FORWARD: SemanticFrame = { horizontal: 'forward', down: true, up: false, block: false };
const REL_UP: SemanticFrame = { horizontal: 'neutral', down: false, up: true, block: false };
const relDir = (frame: SemanticFrame): SemanticEvent => ({ type: 'directions', frame });
const relPress = (button: PressButton): SemanticEvent => ({ type: 'press', button });
/** Two release/press forward edges in one step: both taps stay inside the recognizer windows whatever was held. */
const DOUBLE_FORWARD: readonly SemanticEvent[] =
  [relDir(REL), relDir(REL_FORWARD), relDir(REL), relDir(REL_FORWARD)];
/** Back→forward: the release clears a held back so both edges land inside the direction window. */
const BACK_FORWARD: readonly SemanticEvent[] = [relDir(REL), relDir(REL_BACK), relDir(REL_FORWARD)];
/** Down→back: the release clears a held down so both edges land inside the direction window (#1188). */
const DOWN_BACK: readonly SemanticEvent[] = [relDir(REL_DOWN), relDir(REL), relDir(REL_BACK)];
/** Forward→back: the release clears a held forward so both edges land inside the direction window (#522). */
const FORWARD_BACK: readonly SemanticEvent[] = [relDir(REL), relDir(REL_FORWARD), relDir(REL_BACK)];
/**
 * The semantic command of every attack injection: the directions and presses the model's own
 * command recognizer resolves back to the injected move kind. One exhaustive entry per kind,
 * so a new move cannot skip the encoding (#313); a blocked injection stores nothing at all,
 * exactly like the model skips it.
 */
const COMMAND_EVENTS: Record<Attack, readonly SemanticEvent[]> = {
  jab: [relPress('light')], cross: [relPress('light')], heavy: [relPress('heavy')],
  low: [relDir(REL_DOWN), relPress('light')], upper: [relDir(REL_DOWN), relPress('heavy')],
  rising: [relDir(REL_UP), relPress('light')], overhand: [relDir(REL_UP), relPress('heavy')],
  backfist: [relDir(REL_BACK), relPress('heavy')],
  long: [...DOUBLE_FORWARD, relPress('heavy')],
  ram: [...DOUBLE_FORWARD, relPress('light')],
  counter: [...BACK_FORWARD, relPress('light')],
  leadKick: [relPress('leadKick')], rearKick: [relPress('rearKick')],
  doublePiston: [...DOUBLE_FORWARD, relPress('leadKick')],
  heelSlide: [...BACK_FORWARD, relPress('leadKick')],
  crouchKick: [relDir(REL_DOWN), relPress('leadKick')],
  crouchSweep: [relDir(REL_DOWN_BACK), relPress('leadKick')],
  poke: [relPress('light')], shove: [relPress('heavy')],
  sweep: [relPress('leadKick')], overhead: [relPress('rearKick')],
  lowHigh: [relDir(REL_DOWN), relPress('heavy')],
  thrust: [...DOUBLE_FORWARD, relPress('light')],
  folder: [...DOUBLE_FORWARD, relPress('light')],
  spin: [...DOUBLE_FORWARD, relPress('heavy')],
  dirtFlick: [...BACK_FORWARD, relPress('light')],
  shot: [...BACK_FORWARD, relPress('light')],
  shotDown: [...FORWARD_BACK, relPress('light')],
  baton: [relPress('heavy')],
  batonReturn: [relPress('heavy')],
  batonUpper: [relDir(REL_DOWN), relPress('heavy')],
  batonUpperStand: [relDir(REL_UP), relPress('light')],
  batonLunge: [...DOUBLE_FORWARD, relPress('heavy')],
  lightLeft: [relPress('light')],
  lightRight: [relPress('light')],
  officerCrouchKick: [relDir(REL_DOWN), relPress('leadKick')],
  officerSweep: [relDir(REL_DOWN_BACK), relPress('leadKick')],
  officerLeadKick: [relPress('leadKick')],
  officerRearKick: [relPress('rearKick')],
  officerCrouchPunch: [relDir(REL_DOWN), relPress('light')],
  animatorLightLeft: [relPress('heavy')],
  animatorLightRight: [relPress('heavy')],
  animatorCrouchKick: [relDir(REL_DOWN), relPress('leadKick')],
  animatorHighKick: [relPress('rearKick')],
  animatorAirWheel: [...DOUBLE_FORWARD, relPress('leadKick')],
  // The brick toss (#891) rides the same held relative direction as its
  // recognizer: grounded held Back + Heavy, exactly like the Boxer backfist's
  // held-Back heavy press.
  animatorBrickPocket: [relDir(REL_BACK), relPress('heavy')],
  animatorClawPounce: [relDir(REL_UP), relPress('light')],
  // The Light bites (#908) ride the same Light button as their recognizer:
  // the plain press is the standing bite, held Down + Light the crouching one.
  animatorStandingBite: [relPress('light')],
  animatorCrouchingBite: [relDir(REL_DOWN), relPress('light')],
  // The off-screen claw jump (#896) rides the same held relative direction as
  // its recognizer: grounded held Forward + Heavy, from the stance or the held
  // crouch alike, toward the opponent.
  animatorEdgeReturn: [relDir(REL_FORWARD), relPress('heavy')],
  // The two crouch-jump bites (#917) ride the held-Down chords of the Rear
  // Kick button: Down + relative Forward the forward dart, Down with horizontal
  // neutral the rising snap — one cumulative held frame each, the same
  // convention the crouching sweep encodes.
  animatorHopDart: [relDir(REL_DOWN_FORWARD), relPress('rearKick')],
  animatorHopRise: [relDir(REL_DOWN), relPress('rearKick')],
  sliderJabLeft: [relPress('light')],
  sliderJabRight: [relPress('light')],
  // The standing double-palm Encore (#962) rides its recognizer's plain Heavy press.
  sliderEncore: [relPress('heavy')],
  // The Normie Nightmare scream (#970) rides the same relative back → forward
  // taps its recognizer reads, asked with the Heavy button: one cumulative tap
  // each, exactly like the dirt flick's encoding.
  sliderScream: [...BACK_FORWARD, relPress('heavy')],
  // The crouching rock-horns jab (#964) rides its recognizer's held-Down Light press.
  sliderCrouchJab: [relDir(REL_DOWN), relPress('light')],
  // The Underfoot knee slide (#973) rides the same Back → Forward + Lead Kick
  // chord as the Boxer heel slide.
  sliderKneeSlide: [...BACK_FORWARD, relPress('leadKick')],
  // The Mane Windmill (#977) rides the same double-forward taps + Heavy chord
  // as the Boxer long lunge and the Animator Air Wheel.
  sliderManeWindmill: [...DOUBLE_FORWARD, relPress('heavy')],
  // Hair Whirl (#975) rides Forward → Back + Heavy.
  sliderHairWhirl: [...FORWARD_BACK, relPress('heavy')],
  // Double Plunge (#979) rides Forward → Forward + Lead Kick.
  sliderDoublePlunge: [...DOUBLE_FORWARD, relPress('leadKick')],
  // The standing knee normal (#981) rides its recognizer's plain neutral Lead
  // Kick press.
  sliderKnee: [relPress('leadKick')],
  // The jumping knee normal (#982) rides its recognizer's plain neutral Rear
  // Kick press.
  sliderKneeJump: [relPress('rearKick')],
  // The near-hand light palm (#1027) rides its recognizer's plain neutral
  // Light press.
  grandmaNearPalm: [relPress('light')],
  // The Grandma far palm (#1028) rides its recognizer's plain neutral Light press.
  grandmaFarPalm: [relPress('light')],
  // The standing heavy double-palm (#1029) rides its recognizer's plain
  // neutral Heavy press.
  grandmaDoublePalm: [relPress('heavy')],
  // The Grandma scuff (#1030) rides its recognizer's plain neutral Lead Kick press.
  grandmaScuff: [relPress('leadKick')],
  // The Grandma boot (#1031) rides its recognizer's plain neutral Rear Kick press.
  grandmaBoot: [relPress('rearKick')],
  // The crouching light palm (#1032) rides its recognizer's held-Down Light press.
  grandmaLowPalm: [relDir(REL_DOWN), relPress('light')],
  // The crouching Lead Kick (#1034) rides its recognizer's held-Down Lead Kick press.
  grandmaLowNudge: [relDir(REL_DOWN), relPress('leadKick')],
  // The crouching heavy palm (#1033) rides its recognizer's held-Down Heavy press.
  grandmaLowRise: [relDir(REL_DOWN), relPress('heavy')],
  // The crouching sweep (#1035) rides its recognizer's held-Down Rear Kick press.
  grandmaLowSweep: [relDir(REL_DOWN), relPress('rearKick')],
  // The Bandit near-hand (#1051) and far-hand (#1052) light straights ride
  // the recognizer's plain neutral Light press; the downward heavy (#1053)
  // rides the plain neutral Heavy press, the standing Lead Kick (#1054)
  // rides the plain neutral Lead Kick press and the standing Rear Kick
  // (#1055) rides the plain neutral Rear Kick press.
  banditNearStraight: [relPress('light')],
  // The Angelika near-hand shooing slap (#1093) rides its recognizer's plain
  // neutral Light press.
  angelikaNearPalm: [relPress('light')],
  // The Angelika far-hand backhand (#1094) rides its recognizer's plain
  angelikaFarBackhand: [relPress('light')],
  banditFarStraight: [relPress('light')],
  banditHeavyDrop: [relPress('heavy')],
  banditShoeNudge: [relPress('leadKick')],
  banditShoePress: [relPress('rearKick')],
  // The Angelika standing Lead Kick (#1096) rides its recognizer's plain neutral Lead Kick press.
  angelikaToeNudge: [relPress('leadKick')],
  // Angelika's rehearsal kick (#1097) rides her recognizer's plain neutral Rear Kick press.
  angelikaRehearsalKick: [relPress('rearKick')],
  // The Bandit crouching rising heavy (#1057) rides its recognizer's held-Down Heavy press.
  banditLowRising: [relDir(REL_DOWN), relPress('heavy')],
  // The Ticket No. 111 special (#1036) rides its recognizer's relative
  // Back → Forward + Light chord.
  grandmaTicket: [...BACK_FORWARD, relPress('light')],
  // The Queue Starts Here special (#1037) rides its recognizer's relative
  // Forward → Forward + Heavy chord.
  grandmaQueue: [...DOUBLE_FORWARD, relPress('heavy')],
  // The Stool Backflip special (#1142) rides its recognizer's relative Forward → Back + Heavy chord.
  grandmaStoolBackflip: [...FORWARD_BACK, relPress('heavy')],
  // The Low Tumble special (#1144) rides its recognizer's relative Forward → Forward + Light chord.
  grandmaLowTumble: [...DOUBLE_FORWARD, relPress('light')],
  // The Bandit crouching light straight (#1056) rides its recognizer's held-Down Light press.
  banditLowStraight: [relDir(REL_DOWN), relPress('light')],
  // The Bandit crouching Lead Kick (#1058) rides its recognizer's held-Down Lead Kick press.
  banditLowShoe: [relDir(REL_DOWN), relPress('leadKick')],
  // The Bandit crouching Rear Kick sweep (#1059) rides its recognizer's held-Down Rear Kick press.
  banditLowSweep: [relDir(REL_DOWN), relPress('rearKick')],
  // The Belly Shove special (#1123) rides its recognizer's relative Back → Forward + Light chord.
  banditBellyShove: [...BACK_FORWARD, relPress('light')],
  // The Umbrella Pop special (#1139) rides its recognizer's relative Forward → Back + Light chord.
  grandmaUmbrellaPop: [...FORWARD_BACK, relPress('light')],
  // The Trolley Ride special (#1137) rides its recognizer's relative Forward → Forward + Lead Kick chord.
  grandmaTrolleyRide: [...DOUBLE_FORWARD, relPress('leadKick')],
  // The Trolley Wrap special (#1138) rides its recognizer's relative Back → Forward + Heavy chord.
  grandmaTrolleyWrap: [...BACK_FORWARD, relPress('heavy')],
  // The Running Headbutt special (#1125) rides its recognizer's relative Forward → Forward + Heavy chord.
  banditHeadlong: [...DOUBLE_FORWARD, relPress('heavy')],
  // The Tumble special (#1128) rides its recognizer's relative Forward → Forward + Lead Kick chord.
  banditTumble: [...DOUBLE_FORWARD, relPress('leadKick')],
  // The Ground Wave special (#1126) rides its recognizer's relative Back → Forward + Heavy chord.
  // The Ground Wave special (#1126) rides its recognizer's relative Back → Forward + Heavy chord.
  banditGroundWave: [...BACK_FORWARD, relPress('heavy')],
  // The Floor slab special (#1129) rides its recognizer's relative Back → Forward + Rear Kick chord.
  banditFloorTile: [...BACK_FORWARD, relPress('rearKick')],
  // The Close grab and side throw special (#1124) rides its relative Forward → Back + Light chord.
  banditSideThrow: [...FORWARD_BACK, relPress('light')],
  // Angelika's Back to Your Mark special (#1178) rides its recognizer's relative Forward → Forward + Light chord.
  angelikaBackToMark: [...DOUBLE_FORWARD, relPress('light')],
  // Angelika's Starlight Entrance special (#1184) rides its recognizer's relative Back → Forward + Rear Kick chord.
  angelikaStarlight: [...BACK_FORWARD, relPress('rearKick')],
  // The Sky Belly special (#1127) rides its recognizer's relative Forward → Back + Rear Kick chord.
  banditSkyBelly: [...FORWARD_BACK, relPress('rearKick')],
  // Red '9' can (#1130) rides its recognizer's relative Forward → Back + Heavy chord.
  banditNineCan: [...FORWARD_BACK, relPress('heavy')],
  // The Umbrella Flight special (#1143) rides its recognizer's relative Forward → Back + Rear Kick chord.
  grandmaUmbrellaFlight: [...FORWARD_BACK, relPress('rearKick')],
  // The Umbrella Poke special (#1140) rides its recognizer's relative Back → Forward + Lead Kick chord.
  grandmaUmbrellaPoke: [...BACK_FORWARD, relPress('leadKick')],
  // The Umbrella Boomerang special (#1141) rides its recognizer's relative Back → Forward + Rear Kick chord.
  grandmaUmbrellaBoomerang: [...BACK_FORWARD, relPress('rearKick')],
  // Angelika's crouching light palm shove (#1098) rides its recognizer's held-Down Light press.
  angelikaCrouchShoo: [relDir(REL_DOWN), relPress('light')],
  // Angelika's crouching rising elbow (#1099) rides its recognizer's held-Down Heavy press.
  angelikaCrouchElbow: [relDir(REL_DOWN), relPress('heavy')],
  // Angelika's crouching Lead Kick (#1100) rides its recognizer's held-Down Lead Kick press.
  angelikaCrouchSlipNudge: [relDir(REL_DOWN), relPress('leadKick')],
  // Angelika's crouching rear-kick sweep (#1101) rides its recognizer's held-Down Rear Kick press.
  angelikaCrouchSweep: [relDir(REL_DOWN), relPress('rearKick')],
  // Angelika's standing Heavy shoulder bump (#1095) rides its recognizer's plain neutral Heavy press.
  angelikaShoulderBump: [relPress('heavy')],
  // Angelika's Hot Set special (#1180) rides its recognizer's relative Back → Forward + Lead Kick chord.
  angelikaHotSet: [...BACK_FORWARD, relPress('leadKick')],
  // Angelika's Take It from the Top (#1179) rides its relative Back → Forward + Heavy chord.
  angelikaStartAgain: [...BACK_FORWARD, relPress('heavy')],
  // Angelika's Overhead Crack (#1185) rides its recognizer's plain neutral Heavy press.
  angelikaOverheadCrack: [relPress('heavy')],
  // Angelika's Lash Backhand (#1186) rides its recognizer's held relative Back + Heavy press.
  angelikaLashBackhand: [relDir(REL_BACK), relPress('heavy')],
  // Angelika's Last Dance (#1188) rides its recognizer's relative Down → Back + Heavy chord.
  angelikaLastDance: [...DOWN_BACK, relPress('heavy')],
};

/** The command encoding of an injected move: one exhaustive entry per kind, so a new move cannot skip the encoding (#313). */
const commandEvents = (kind: Attack): readonly SemanticEvent[] => {
  const command = COMMAND_EVENTS[kind];
  if (!command) throw new RangeError(`Attack kind "${String(kind)}" has no command encoding`);
  return command;
};

/**
 * The recording seat's step input (#349): every attack injection is expanded into the
 * screen-space events of its move command for `facing`, so the seat's own recognizer
 * resolves the move exactly like a playback step and a foreign kind cannot bypass
 * recognition through touch. An injection under a held block stays itself: the model
 * skips it like any press under block and the storage keeps nothing for it. The
 * diagnostic `trace` rides the resolving press; a step without injections returns as is.
 */
export function routedDummySeatInput(frame: FightInput, facing: number): FightInput {
  const side = facingOf(facing);
  if (!frame.events.some(event => event.type === 'attack')) return frame;
  const events: InputEvent[] = [];
  let tracked = frame.held;
  for (const event of frame.events) {
    if (event.type !== 'attack') {
      if (event.type === 'directions') tracked = event.frame;
      events.push(event);
      continue;
    }
    if (tracked.block) { events.push(event); continue; }
    const command = commandEvents(event.kind);
    for (let index = 0; index < command.length; index++) {
      const semantic = command[index]!;
      if (semantic.type === 'directions') {
        events.push({ type: 'directions', frame: screenFrame(semantic.frame, side) });
      } else {
        events.push(event.trace === undefined
          ? { type: 'press', button: semantic.button }
          : { type: 'press', button: semantic.button, trace: event.trace });
      }
    }
  }
  return { ...frame, events };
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
  /** The descriptor registry every recorded and played identity resolves against (#517). */
  private readonly fighters: FighterRegistry;

  constructor(fighters: FighterRegistry = FIGHTERS) {
    this.fighters = fighters;
  }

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
    // The slot keeps the stable registry identity of its dummy (#516): an
    // unregistered id is the named registry error, never a silent slot.
    if (!this.fighters.has(character)) {
      throw new UnknownFighterError(`Unknown fighter ${JSON.stringify(character)}: the descriptor registry does not declare this character`);
    }
    this.take = { character, steps: [] };
    this.mode = 'recording';
  }

  /**
   * Records the input of one executed fixed step and the dummy's facing before that
   * step — the facing the model consumed the input with. The frame is validated and
   * copied; an `attack` injection is stored as the semantic command of its move kind.
   * Exceeding `MAX_DUMMY_RECORDING_STEPS` throws `DummyRecordingLimitError`, an
   * unrecordable input throws `DummyRecordingInputError`; either cancels this take
   * and keeps the finished slot (#313), so a take never outlives a refused step.
   */
  record(frame: FightInput, facing: number): void {
    if (this.mode !== 'recording' || !this.take) throw new Error('Recording has not started');
    if (this.take.steps.length >= MAX_DUMMY_RECORDING_STEPS) {
      this.take = null;
      this.mode = 'idle';
      throw new DummyRecordingLimitError(`A dummy recording is limited to ${MAX_DUMMY_RECORDING_STEPS} steps`);
    }
    let step: RecordedStep;
    try {
      step = this.encodeStep(copyFightInput(frame), facingOf(facing));
    } catch (error) {
      this.take = null;
      this.mode = 'idle';
      throw error instanceof DummyRecordingInputError ? error
        : new DummyRecordingInputError('The step input is invalid and is not recordable', { cause: error });
    }
    this.take.steps.push(step);
  }

  /** Encodes one step: real directions and presses as themselves, an attack injection as its command. */
  private encodeStep(owned: FightInput, side: 1 | -1): RecordedStep {
    const step: RecordedStep = {
      held: semanticFrame(owned.held, side),
      events: [],
      jump: owned.jump,
      dodge: owned.dodge,
      ...(owned.dodge && owned.dodgeContext ? { dodgeContext: semanticFrame(owned.dodgeContext, side) } : {}),
    };
    // The model reads the events in order against the frames they carry: the same
    // tracked frame decides here whether an injection was blocked and must stay out.
    let frame = owned.held;
    for (const event of owned.events) {
      if (event.type === 'directions') {
        frame = event.frame;
        step.events.push({ type: 'directions', frame: semanticFrame(event.frame, side) });
      } else if (event.type === 'press') {
        step.events.push({ type: 'press', button: event.button });
      } else if (!frame.block) {
        step.events.push(...commandEvents(event.kind));
      }
    }
    return step;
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

  /** Starts playback on a dummy of the same character; an empty, unknown or foreign slot is refused. */
  startPlayback(character: CharacterId, options: { loop?: boolean } = {}): void {
    this.requireIdle('startPlayback');
    if (!this.slot) throw new RangeError('The dummy slot is empty: record a take first');
    if (!this.fighters.has(character)) {
      throw new UnknownFighterError(`Unknown fighter ${JSON.stringify(character)}: the descriptor registry does not declare this character`);
    }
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
    return {
      held: screenFrame(entry.held, side), events, jump: entry.jump, dodge: entry.dodge,
      ...(entry.dodge && entry.dodgeContext ? { dodgeContext: screenFrame(entry.dodgeContext, side) } : {}),
    };
  }
}

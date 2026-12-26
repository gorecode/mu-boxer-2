import { FightSession, idleInput, directionFrame, sessionOf, type Fight, type Fighter, type Input } from '../fight/model.ts';
import { createFightState, opponentSeat, seatRuntime, seatSlot } from '../fight/state.ts';
import { celAt, moves, strikeAt, type Attack } from '../fight/moves.ts';
import { combatData } from '../fight/combat-data.ts';
import { actorSprite } from '../fight/boxer-animation.ts';
import {
  contactDistance, clodFlightSeconds, PREVIEW_ACTOR_X, PREVIEW_TAIL_SECONDS, previewSteps,
  stepIsolatedScene, type IsolatedScene,
} from '../fight/scene-preview.ts';
import { STEP_SECONDS } from '../fight/time.ts';
import { officerSummonCel } from '../fight/dog-animation.ts';
import { dogCallTiming } from '../fight/difficulty.ts';
import { FIGHTERS, fighterControlFamily, type FighterRegistry } from '../fight/fighters.ts';
import { characterById, foreignMoveFor, sceneById, type OutcomeId, type SceneMeta, type SceneMatchup } from './catalog.ts';
import { describeSeriesOutcome, recordSceneFacts } from './outcome-contract.ts';
import type { CharacterId, InputEvent, Seat } from '../fight/types.ts';
import type { FightInput } from '../fight/control-input.ts';

/** Public step name of the viewer scripts; the value is the catalog's simulation step. */
export const STEP = STEP_SECONDS;
/** Дальняя отметка состояний: на этой дистанции не достаёт низкий удар, которым показывают низкий блок. */
const WHIFF_DISTANCE = 1100;
/** Полная ширина арены: самое большое законное расстояние между телами одного предпросмотра. */
const ARENA_SPAN = combatData.arena.maxX - combatData.arena.minX;

/**
 * One isolated preview session. The viewed actor sits on the declared seat of
 * the scene's own match — never on a slot picked from the character name — and
 * scripted actions ride the trusted diagnostics channels: seat p1 through the
 * legacy event list, seat p2 through the dummy playback frame (#514).
 */
export interface Scene extends IsolatedScene {
  readonly character: CharacterId;
  readonly meta: SceneMeta;
  readonly outcome: OutcomeId | null;
  /** The declared seat of the viewed actor inside this scene's match. */
  readonly actorSeat: Seat;
  readonly partner: CharacterId;
  /** The descriptor registry the session and every lookup resolve by. */
  readonly source: FighterRegistry;
  readonly steps: number;
  readonly note: string;
  setup(): Fight;
  /** Seat p1 frame: held input plus the trusted event list of the p1 owner. */
  input(step: number): Input;
}

/** The slot fighter of the scene's actor seat: actors resolve by declared seat, not by name. */
const actorOf = (fight: Fight, scene: Pick<Scene, 'actorSeat'>): Fighter => fight[seatSlot[scene.actorSeat]];

/** The match of one preview session: the actor on its declared family seat, the partner opposite, an AI dummy behind. */
function matchOf(character: CharacterId, matchup: SceneMatchup): { p1: CharacterId; p2: CharacterId; controllers: { p1: 'human'; p2: 'ai' } } {
  return {
    p1: matchup.actorSeat === 'p1' ? character : matchup.partner,
    p2: matchup.actorSeat === 'p2' ? character : matchup.partner,
    controllers: { p1: 'human', p2: 'ai' },
  };
}

/** A fresh isolated session with the declared lineup, already fighting. */
function previewFight(character: CharacterId, matchup: SceneMatchup, source: FighterRegistry): Fight {
  const state = createFightState('street', true, matchOf(character, matchup), source);
  new FightSession('street', true, state, undefined, undefined, source);
  state.phase = 'fighting';
  return state;
}

/** Places the pair: the actor on its mark, the partner opposite at `distance`. */
function placePair(fight: Fight, actorSeat: Seat, distance: number): void {
  const actor = fight[seatSlot[actorSeat]], partner = fight[seatSlot[opponentSeat(actorSeat)]];
  actor.x = PREVIEW_ACTOR_X; actor.facing = 1;
  partner.x = Math.min(1385, PREVIEW_ACTOR_X + distance); partner.facing = -1;
}

/**
 * Widest legal pair of the arena: the actor on the near wall, the target on the
 * far one. A whiff staged here stays outside the full travel and reach of any
 * move that cannot cross the whole arena (#554).
 */
function placeAcrossArena(fight: Fight, actorSeat: Seat): void {
  const actor = fight[seatSlot[actorSeat]], partner = fight[seatSlot[opponentSeat(actorSeat)]];
  actor.x = combatData.arena.minX; actor.facing = 1;
  partner.x = combatData.arena.maxX; partner.facing = -1;
}

/** Staging view handed to state scenarios; every coordinate is seat-relative. */
interface Stage {
  readonly fight: Fight;
  readonly actorSeat: Seat;
  readonly actor: Fighter;
  readonly partner: Fighter;
  place(distance: number): void;
}

const stageOf = (fight: Fight, actorSeat: Seat): Stage => ({
  fight, actorSeat,
  actor: fight[seatSlot[actorSeat]],
  partner: fight[seatSlot[opponentSeat(actorSeat)]],
  place: distance => placePair(fight, actorSeat, distance),
});

/** One trusted attack injection of the declaring owner. */
const attackEvent = (kind: Attack): InputEvent => ({ type: 'attack', kind });
/** Seat p1 frame with the injection on its first step. */
const injectedInput = (step: number, kind: Attack, held?: Partial<Input>): Input =>
  ({ ...idleInput(), ...held, events: step === 0 ? [attackEvent(kind)] : [] });
/** Seat p2 playback frame: held directions plus the injection of the p2 owner. */
const dummyFrame = (input: Input, events: readonly InputEvent[] = []): FightInput =>
  ({ held: directionFrame(input), events: [...events], jump: !!input.jump, dodge: !!input.dodge });

const phaseNames = { windup: 'Замах', active: 'Контакт', settle: 'Выдержка', recovery: 'Возврат' } as const;

/**
 * The brick whiff spacing (#891): the target stands one body plus one contact
 * radius closer than the registered release origin, so the spawned brick
 * starts beyond them and its committed arc never comes back.
 */
function brickWhiffDistance(): number {
  return combatData.brickToss.launch.ahead - 65 - combatData.brickToss.radius - 10;
}

/** The registered call cel of the viewed idle-fallback actor; other fighters keep their ordinary drawing. */
function summonCelOf(fight: Fight, actor: Fighter, scene: Scene): number | null {
  if (scene.source.descriptor(scene.character).art.spriteSet !== 'officer') return null;
  if (actor.hp <= 0 || actor.stun > 0 || actor.reaction) return null;
  return officerSummonCel(fight.dogSummon, scene.actorSeat === 'p1' ? 'player' : 'worker',
    dogCallTiming(fight.difficulty, fight.match.controllers[scene.actorSeat] === 'ai'));
}

function attackScene(character: CharacterId, meta: SceneMeta, outcome: OutcomeId, matchup: SceneMatchup, source: FighterRegistry): Scene {
  // A finite series stages its opening link and resolves every following link
  // through the model's own hit-confirm corridor; a single move keeps its path.
  const links = meta.series ?? [meta.move!];
  const move = links[0]!, kind = moves[move];
  const actorLeads = matchup.actorSeat === 'p1';
  const miss = outcome === 'whiff';
  // The descending shot (#522) demonstrates at the preview-like spacing its query
  // was authored for; every other move keeps its own contact distance. A series
  // stands where every link reaches, so the chained hand meets the target too.
  // The brick's arc spans the whole arena (#891), so an arena-span target is
  // still reached; its honest whiff is the distance case — the target stands
  // closer than the release point, so the brick leaves past them without contact.
  // The raised crouching palm (#1033) keeps the pair inside its measured reach:
  // the generic floor assumes a mid-band surface ~50 ahead of the target root,
  // and the dummy's upper-band surface sits deeper, so the floored 160 lands
  // one step past the contact window and the honest hit stands at 150. The
  // short-range crouching slipper nudge (#1100) has a low floor-height zone
  // whose measured reach is 154.3, so the same legal body gap 150 keeps its
  // drawn slipper contact inside the target's low hurt band. The sweeping
  // slipper (#1101) keeps the same measured correction: the floor-level tip
  // stays under the crouched body line, so the floored 160 parks the pair past
  // the marked contact. The honest hit stands at the body-gap 140 — the
  // closest spacing real separation allows — where the marked slipper tip
  // meets the target's low band, exactly like the real minimum-separation
  // exchange.
  const distance = miss
    ? move === 'animatorBrickPocket' ? brickWhiffDistance() : ARENA_SPAN
    : move === 'shotDown' ? 415
      : move === 'grandmaLowRise' || move === 'angelikaCrouchSlipNudge' ? 150
      : move === 'grandmaUmbrellaPop' ? 300
      : move === 'grandmaUmbrellaPoke' ? 500
      : move === 'grandmaUmbrellaBoomerang' ? (outcome === 'block' ? 600 : 740)
      : move === 'angelikaHotSet' ? (outcome === 'block' ? 620 : 740)
      : move === 'grandmaLowTumble' ? 640
      : move === 'grandmaTrolleyRide' ? 550
      // Trolley Wrap's cart rolls out, waits off-screen, returns and is caught; the
      // viewer stays long enough to show the full independent route. The block
      // outcome meets the cart while the low push cel still holds the dummy's
      // crouching guard; hit and whiff show the mid-range outbound lane.
      : move === 'grandmaTrolleyWrap' ? (outcome === 'block' ? 500 : 700)
      : move === 'angelikaCrouchSweep' ? 140
      // Take It from the Top (#1179) retreats -175 wu then returns to +30 wu net root offset before its palm active window.
      : move === 'angelikaStartAgain' ? 330
      // Running Headbutt (#1125) travels its calibrated run budget before its one
      // forehead contact; staging inside the run's own connecting start band
      // lets hit and block meet at the terminal stop instead of body-gap brake.
      : move === 'banditHeadlong' ? 480
      // Ground Wave (#1126) travels along the floor after knuckle release; staging at 520 px
      // puts contact inside the slam-hit/settle cels while the dummy still holds its low guard.
      : move === 'banditGroundWave' ? 520
      // Floor slab (#1129) flies its low arc from the open wrists to meet the target in mid torso height.
      : move === 'banditFloorTile' ? 680
      // Sky Belly (#1127) snapshots the target's X at exit and drops onto it from above.
      : move === 'banditSkyBelly' ? 320
      // Tumble (#1128) rolls its shared curve into one mid body contact inside its clean-hit band.
      : move === 'banditTumble' ? 430
      // Side throw (#1124) catches close in front and throws the victim to the opposite side.
      : move === 'banditSideThrow' ? 190
      // Back to Your Mark (#1178) catches close in front and releases the rival to the opposite side.
      : move === 'angelikaBackToMark' ? 210
      : meta.series
        ? (links[0] === 'sliderJabLeft' || links[0] === 'sliderJabRight' ? 230 : Math.min(...links.map(contactDistance)))
        : contactDistance(move);
  // A leading actor guards the dummy seat through the verified recipe; a seated
  // actor is guarded by the p1 dummy through the real held-input path.
  const dummyGuards = outcome === 'block' && actorLeads;
  const heldGuard = outcome === 'block' && !actorLeads;
  // Связка низ→верх: низкий блок держит первый удар, но не второй — держим низ до его замаха.
  const lastActive = kind.cels.findLastIndex(cel => cel.phase === 'active');
  const standUpStep = kind.strikes && lastActive > 0
    ? Math.ceil(kind.cels.slice(0, lastActive).reduce((sum, cel) => sum + cel.duration, 0) / STEP) : Number.POSITIVE_INFINITY;
  const simpleLow = !kind.strikes && kind.level === 'low';
  // Дальняя атака (#261): сцена живёт дольше приёма — до реального исхода летящего комка.
  const dirtFlight = kind.cels.every(cel => !cel.hit.length) && move !== 'banditGroundWave' && move !== 'banditFloorTile' && move !== 'banditNineCan' && move !== 'angelikaHotSet' ? clodFlightSeconds(distance) : 0;
  const hotSetFlight = move === 'angelikaHotSet' ? 1.1 : 0;
  const waveFlight = move === 'banditGroundWave' ? 1.25 : 0;
  const tileFlight = move === 'banditFloorTile' ? 1.0 : 0;
  // The double's second plain Light lands after the opening hit; its own step
  // inside the ordinary hit-confirm corridor queues the chained hand (#652).
  const secondPress = meta.series ? previewSteps(kind.windup + kind.active) : -1;
  const scriptedEvents = (step: number): InputEvent[] => meta.series
    ? step === 0 || step === secondPress ? [{ type: 'press', button: 'light' }] : []
    : step === 0 ? [attackEvent(move)] : [];
  const sequence = meta.series
    ? links.reduce((sum, link) => sum + moves[link].windup + moves[link].active + moves[link].recovery, 0)
      + combatData.commands.combo.delay * (links.length - 1)
    : kind.windup + kind.active + kind.recovery;
  const wrapFlight = move === 'grandmaTrolleyWrap' ? 1.1 : 0;
  const boomerangFlight = move === 'grandmaUmbrellaBoomerang' ? 1.25 : 0;
  const steps = previewSteps(sequence + PREVIEW_TAIL_SECONDS + dirtFlight + wrapFlight + boomerangFlight + hotSetFlight + waveFlight + tileFlight + (outcome === 'block' ? .35 : 0) + (move === 'banditTumble' ? .35 : 0));
  // The crouching rock-horns jab (#964), Bandit's crouching light straight
  // (#1056), Bandit's crouching rising heavy (#1057), Bandit's crouching
  // Lead Kick (#1058), Bandit's crouching Rear Kick sweep (#1059),
  // Angelika's crouching palm shove (#1098), her crouching rising elbow
  // Lead Kick (#1058), Bandit's crouching Rear Kick sweep (#1059),
  // Angelika's crouching palm shove (#1098), her crouching rising elbow
  // (#1099), her crouching slipper nudge (#1100) and her crouching rear-kick
  // sweep (#1101) are held-crouch routes: the viewer keeps Down through the
  // clip so the declared crouch → prep → hit → recover → crouch sequence
  // stays visible after the trusted injection.
  const holdCrouch = move === 'sliderCrouchJab' || move === 'banditLowStraight' || move === 'banditLowRising' || move === 'banditLowShoe' || move === 'banditLowSweep' || move === 'angelikaCrouchShoo' || move === 'angelikaCrouchElbow' || move === 'angelikaCrouchSlipNudge' || move === 'angelikaCrouchSweep';
  const actorHold = holdCrouch ? { ...idleInput(), down: true } : idleInput();
  const staged: Scene = {
    character, meta, outcome, actorSeat: matchup.actorSeat, partner: matchup.partner, source, steps,
    note: (meta.hand === 'left' ? 'Левая рука.' : meta.hand === 'right' ? 'Правая рука.' : '')
      + (miss && move === 'animatorBrickPocket' ? ' Цель ближе точки выпуска: кирпич уходит дальше без контакта.' : ''),
    setup(): Fight {
      const fight = previewFight(character, matchup, source);
      fight.training.dummy = dummyGuards ? 'guard' : 'idle';
      if (miss && move === 'angelikaHotSet') {
        // A Hot Set whiff stages the target behind the owner's committed bearing:
        // the fan leaves past the empty forward lane while the target stays untouched.
        const actor = fight[seatSlot[matchup.actorSeat]], partner = fight[seatSlot[opponentSeat(matchup.actorSeat)]];
        actor.x = 900; actor.facing = 1; partner.x = 400; partner.facing = 1;
      } else if (miss && move === 'grandmaUmbrellaBoomerang') {
        // The boomerang whiff stands the target on the far side of the owner's
        // bearing: the arc and the returning catch stay out of its reach.
        const actor = fight[seatSlot[matchup.actorSeat]], partner = fight[seatSlot[opponentSeat(matchup.actorSeat)]];
        actor.x = 900; actor.facing = 1; partner.x = combatData.arena.minX; partner.facing = 1;
      } else if (miss && move === 'grandmaTrolleyWrap') {
        // A wrap whiff is shown with the target behind the committed bearing:
        // the cart passes down its lane and returns while the target is untouched.
        const actor = fight[seatSlot[matchup.actorSeat]], partner = fight[seatSlot[opponentSeat(matchup.actorSeat)]];
        actor.x = 900; actor.facing = 1; partner.x = 500; partner.facing = -1;
      } else if (miss && move === 'banditGroundWave') {
        // A Ground Wave whiff stands the target behind the committed heading: the wave travels
        // forward to its wall/range and despawns without touching the fighter behind.
        const actor = fight[seatSlot[matchup.actorSeat]], partner = fight[seatSlot[opponentSeat(matchup.actorSeat)]];
        actor.x = 900; actor.facing = 1; partner.x = 500; partner.facing = -1;
      } else if (miss && move === 'banditSkyBelly') {
        // The honest whiff of a locked-marker overhead is the defensive walk-out: the target
        // keeps moving after X locks at exit and clears the landing zone before touchdown.
        const actor = fight[seatSlot[matchup.actorSeat]], partner = fight[seatSlot[opponentSeat(matchup.actorSeat)]];
        actor.x = 400; actor.facing = 1; partner.x = 640; partner.facing = -1;
      } else if (miss && move !== 'animatorBrickPocket') placeAcrossArena(fight, matchup.actorSeat);
      else placePair(fight, matchup.actorSeat, distance);
      // The demonstrated hand is the seat's own alternation state; the action itself rides the trusted channel.
      if (meta.hand) seatRuntime(fight, matchup.actorSeat).heavyHand = meta.hand;
      // The right-first Slider pair starts from the already alternated hand (#948).
      if (meta.series?.[0] === 'sliderJabRight') seatRuntime(fight, matchup.actorSeat).lightHand = 'cross';
      return fight;
    },
    input(step: number): Input {
      if (actorLeads) {
        return meta.series ? { ...idleInput(), events: scriptedEvents(step) } : injectedInput(step, move, holdCrouch ? { down: true } : undefined);
      }
      if (miss && move === 'banditSkyBelly') return { ...idleInput(), right: true };
      if (heldGuard) {
        const holdLow = Number.isFinite(standUpStep) ? step < standUpStep : simpleLow;
        return { ...idleInput(), block: true, down: holdLow };
      }
      return idleInput();
    },
    // The seated actor drives its own command source through the dummy playback
    // boundary: one trusted injection for a single move, plain presses for a series.
    ...(actorLeads ? {} : { dummyInput: (step: number) => dummyFrame(actorHold, scriptedEvents(step)) }),
  };
  if (!meta.series) return staged;
  // The double's sentence is the copy of the variant the recording actually
  // produced. A script that does not match its advertised outcome fails here.
  const described = describeSeriesOutcome(outcome, recordSceneFacts(staged), [links[0]!, links[1]!]);
  return { ...staged, outcome: described.outcome, note: described.note };
}

const holdAt = (...keys: ('left' | 'right' | 'down' | 'block')[]) => (): Input => {
  const input = idleInput();
  for (const key of keys) input[key] = true;
  return input;
};
const pressAt = (step: number, key: 'jump' | 'dodge'): Input => {
  const input = idleInput();
  if (step === 2) input[key] = true;
  return input;
};

/** A foreign move staged on the partner seat: the pair at the move's reach, the injection on the partner's channel. */
function foreignSpec(move: Attack): Partial<StateSpec> & Pick<StateSpec, 'inject'> {
  return {
    setup: stage => stage.place(contactDistance(move)),
    inject: { seat: 'partner', kind: move },
  };
}

interface StateSpec {
  steps: number;
  note?: string;
  setup?(stage: Stage): void;
  /** Held input of seat p1. */
  input?(step: number): Input;
  /** Held frame of seat p2; its presence routes stepping through the playback boundary. */
  dummy?(step: number): FightInput;
  /** A scripted action staged on the named seat, injected on the scene's first step. */
  inject?: { seat: 'actor' | 'partner'; kind: Attack };
}

const finishAt = (stage: Stage, result: 'win' | 'loss'): void => {
  const fight = stage.fight, defeated = stage.actor;
  fight.training.enabled = false;
  fight.phase = 'ending';
  fight.ending = { result, reason: 'ko', stage: 'fall', elapsed: 0 };
  for (const f of [fight.player, fight.worker]) { f.blocking = false; f.velocity = 0; f.crouch = false; f.dodge = 0; }
  Object.assign(defeated, { action: null, hp: 0, y: .1, vy: 420, reaction: 'down' as const });
};

/** Curated demonstrations of the two shipped characters, staged by seat instead of by name. */
const CURATED_STATES: Readonly<Record<string, Readonly<Record<string, StateSpec>>>> = {
  boxer: {
    idle: { steps: 1.2 },
    walkFwd: { steps: 1.2, setup: stage => { stage.partner.x = 1200; }, input: holdAt('right') },
    walkBack: { steps: 1.2, setup: stage => { stage.partner.x = 1200; }, input: holdAt('left') },
    blockStand: { steps: 1.2, setup: stage => { stage.partner.x = 900; }, input: holdAt('block') },
    blockCrouch: { steps: 1.2, setup: stage => { stage.partner.x = 900; }, input: holdAt('block', 'down') },
    crouch: { steps: 1.2, setup: stage => { stage.partner.x = 900; }, input: holdAt('down') },
    jump: { steps: 1.35, setup: stage => { stage.partner.x = 1100; }, input: step => pressAt(step, 'jump') },
    dodge: { steps: .95, setup: stage => { stage.partner.x = 950; }, input: step => pressAt(step, 'dodge') },
    hurtLight: { steps: 1.3, note: 'Тычок Рабочего нанесён с фиксированной отметки.', setup: foreignSpec('poke').setup, inject: { seat: 'partner', kind: 'poke' } },
    hurtHeavy: { steps: 1.5, note: 'Выпад Рабочего с его настоящим движением корня.', setup: foreignSpec('thrust').setup, inject: { seat: 'partner', kind: 'thrust' } },
    down: {
      steps: 2.3, note: 'Подсечка Рабочего; подъём происходит сам после оглушения, отдельной анимации вставания нет.',
      setup: foreignSpec('sweep').setup, inject: { seat: 'partner', kind: 'sweep' },
    },
    ko: {
      steps: 3,
      note: 'Стадии падения, K.O. и затемнения воспроизводятся боевым завершением; начальное состояние зафиксировано как после решающего попадания.',
      setup: stage => finishAt(stage, 'loss'),
    },
  },
  worker: {
    idle: { steps: 1.2 },
    walkFwd: {
      steps: 1.5, note: 'Настоящий подход AI: Боксёр отступает, Рабочий догоняет.',
      setup(stage: Stage): void {
        stage.fight.training.dummy = 'cpu';
        stage.partner.x = 700; stage.actor.x = 1300; stage.actor.facing = -1;
        stage.fight.aiWait = 0; stage.fight.brain.decisions = 4;
      },
      input: holdAt('left'),
    },
    walkBack: {
      steps: 1.7, note: 'Настоящее отступление: начинается, когда Боксёр подходит вплотную.',
      setup(stage: Stage): void {
        stage.fight.training.dummy = 'cpu';
        stage.partner.x = 700; stage.actor.x = 1020; stage.actor.facing = -1;
        stage.fight.aiWait = 999;
      },
      input: holdAt('right'),
    },
    guard: { steps: 1.2, setup: stage => { stage.fight.training.dummy = 'guard'; stage.partner.x = 900; } },
    lowGuard: {
      steps: 1.3, note: 'Рабочий приседает под низкий удар, который не достаёт: настоящий низкий блок.',
      setup(stage: Stage): void {
        stage.fight.training.dummy = 'guard';
        stage.place(WHIFF_DISTANCE);
      },
      inject: { seat: 'partner', kind: 'low' },
    },
    hurtLight: { steps: 1.2, note: 'Джеб Боксёра нанесён с фиксированной отметки.', setup: foreignSpec('jab').setup, inject: { seat: 'partner', kind: 'jab' } },
    hurtHeavy: { steps: 1.4, setup: foreignSpec('heavy').setup, inject: { seat: 'partner', kind: 'heavy' } },
    launch: { steps: 2.1, note: 'Апперкот подбрасывает; полёт и падение — физика боя.', setup: foreignSpec('upper').setup, inject: { seat: 'partner', kind: 'upper' } },
    down: {
      steps: 2.3, note: 'Подсечка с опорой; после оглушения Рабочий встаёт сам.',
      setup: foreignSpec('crouchSweep').setup, inject: { seat: 'partner', kind: 'crouchSweep' },
    },
    ko: {
      steps: 3,
      note: 'Стадии падения, K.O. и затемнения воспроизводятся боевым завершением; начальное состояние зафиксировано как после решающего попадания.',
      setup: stage => finishAt(stage, 'win'),
    },
  },
};

/**
 * Declaration-derived state scenarios for every other registered fighter. The
 * actor sits on its declared seat; a seated actor holds directions through the
 * playback frame, a leading actor through seat p1 input. A reaction state
 * stages the family's foreign demonstration move on the partner channel.
 */
function genericStateSpec(stateId: string, family: 'boxer' | 'worker', matchup: SceneMatchup): StateSpec | null {
  const actorLeads = matchup.actorSeat === 'p1';
  const heldBy = (keys: ('left' | 'right' | 'down' | 'block')[]): Partial<StateSpec> =>
    actorLeads ? { input: holdAt(...keys) } : { dummy: () => dummyFrame(holdAt(...keys)()) };
  const partnerInject = (kind: Attack): Partial<StateSpec> => ({ inject: { seat: 'partner', kind } });
  switch (stateId) {
    case 'idle':
      return { steps: 1.2 };
    case 'walkFwd':
    case 'walkBack': {
      const keys: ('left' | 'right')[] = stateId === 'walkFwd' ? ['right'] : ['left'];
      return {
        steps: 1.2,
        note: 'Ходьба из заявленного клипа: цикл ведёт модель на реальном перемещении, вперёд и назад.',
        setup: stage => { stage.partner.x = 1200; },
        ...heldBy(keys),
      };
    }
    case 'blockStand':
    case 'blockCrouch': {
      const keys: ('block' | 'down')[] = stateId === 'blockStand' ? ['block'] : ['block', 'down'];
      return { steps: 1.2, setup: stage => { stage.partner.x = 900; }, ...heldBy(keys) };
    }
    case 'guard':
    case 'lowGuard':
      return {
        steps: stateId === 'lowGuard' ? 1.3 : 1.2,
        setup: stage => { stage.fight.training.dummy = 'guard'; stage.partner.x = 900; },
        ...(stateId === 'lowGuard' ? partnerInject('low') : {}),
      };
    case 'crouch':
      return { steps: 1.2, setup: stage => { stage.partner.x = 900; }, ...heldBy(['down']) };
    case 'jump':
      return { steps: 1.35, setup: stage => { stage.partner.x = 1100; }, ...(actorLeads ? { input: (step: number) => pressAt(step, 'jump') } : { dummy: (step: number) => dummyFrame(pressAt(step, 'jump')) }) };
    case 'dodge':
      return { steps: .95, setup: stage => { stage.partner.x = 950; }, ...(actorLeads ? { input: (step: number) => pressAt(step, 'dodge') } : { dummy: (step: number) => dummyFrame(pressAt(step, 'dodge')) }) };
    case 'hurtLight':
    case 'hurtHeavy':
    case 'launch':
    case 'down': {
      const move = foreignMoveFor(stateId, family);
      if (!move) return null;
      return {
        steps: stateId === 'down' ? 2.3 : stateId === 'launch' ? 2.1 : 1.3,
        note: 'Чужой приём нанесён с фиксированной отметки через доверенный диагностический канал.',
        setup: foreignSpec(move).setup,
        ...partnerInject(move),
      };
    }
    case 'ko':
      return {
        steps: 3,
        note: 'Стадии падения, K.O. и затемнения воспроизводятся боевым завершением; начальное состояние зафиксировано как после решающего попадания.',
        setup: stage => finishAt(stage, family === 'boxer' ? 'loss' : 'win'),
      };
    default:
      return null;
  }
}

/** State scenario lookup: the character's curated demonstrations first, the declaration-derived ones second. */
function stateSpec(character: CharacterId, stateId: string, family: 'boxer' | 'worker', matchup: SceneMatchup): StateSpec | null {
  return CURATED_STATES[character]?.[stateId] ?? genericStateSpec(stateId, family, matchup);
}

/**
 * The approved shepherd call (#569): the granted Officer starts the real call in
 * the setup, the p1 partner holds its ordinary hit stance, its guard or an
 * invulnerable pose, and the whole run, contact, hold and leave play on the
 * model clocks. The p2 brain sleeps through the dummy boundary, so only the
 * staged call moves the dog.
 */
function summonScene(character: CharacterId, meta: SceneMeta, outcome: OutcomeId, matchup: SceneMatchup, source: FighterRegistry): Scene {
  const distance = outcome === 'whiff' ? 600 : 520;
  const notes: Record<OutcomeId, string> = {
    hit: 'Стоящая цель без блока: хват за голень, обычная поза получения удара и вспышка, удержание до конца рывка.',
    block: 'Удержанный блок: короткий щелчок у защиты и пробег мимо; здоровье не меняется.',
    whiff: 'Цель неуязвима: овчарка пробегает мимо и уходит за край; вызов всё равно потрачен.',
  };
  return {
    character, meta, outcome, actorSeat: matchup.actorSeat, partner: matchup.partner, source,
    steps: previewSteps(3.4),
    note: notes[outcome],
    setup(): Fight {
      const fight = previewFight(character, matchup, source);
      placePair(fight, matchup.actorSeat, distance);
      if (outcome === 'whiff') fight.player.invulnerable = 4;
      if (!sessionOf(fight)?.requestDogSummon(matchup.actorSeat)) throw new Error('The summon scene could not stage the granted Officer call');
      return fight;
    },
    input: (): Input => outcome === 'block' ? { ...idleInput(), block: true } : idleInput(),
    dummyInput: () => dummyFrame(idleInput()),
  };
}

function buildStateScene(character: CharacterId, meta: SceneMeta, matchup: SceneMatchup, spec: StateSpec, source: FighterRegistry): Scene {
  const actorSeat = matchup.actorSeat;
  // A partner-seat injection rides the dummy playback channel; an actor-seat or
  // leading-seat injection rides seat p1's trusted event list.
  const p2Injection = spec.inject?.seat === 'partner' && matchup.actorSeat === 'p1';
  const p1Injection = spec.inject && !p2Injection;
  return {
    character, meta, outcome: null, actorSeat, partner: matchup.partner, source,
    steps: previewSteps(spec.steps),
    note: spec.note ?? '',
    setup(): Fight {
      const fight = previewFight(character, matchup, source);
      placePair(fight, actorSeat, 300);
      spec.setup?.(stageOf(fight, actorSeat));
      return fight;
    },
    input(step: number): Input {
      const held = spec.input?.(step) ?? idleInput();
      return p1Injection && step === 0 ? { ...held, events: [attackEvent(spec.inject!.kind)] } : held;
    },
    ...(p2Injection || spec.dummy ? {
      dummyInput: (step: number): ReturnType<typeof dummyFrame> => {
        const base = spec.dummy?.(step) ?? dummyFrame(idleInput());
        return p2Injection && step === 0 ? { ...base, events: [attackEvent(spec.inject!.kind)] } : base;
      },
    } : {}),
  };
}

/**
 * The outcome a scene can actually demonstrate: states have no outcome controls,
 * and an absent or unsupported attack outcome falls back to the first supported
 * one instead of producing a session outside the catalog contract (#553).
 */
function sceneOutcome(meta: SceneMeta, outcome: OutcomeId | null): OutcomeId | null {
  if (meta.kind !== 'attack' && meta.kind !== 'summon') return null;
  return outcome !== null && meta.outcomes.includes(outcome) ? outcome : meta.outcomes[0]!;
}

/** The scene of one catalog entry; the outcome only applies to attack scenes with a supported outcome. */
export function buildScene(characterId: string, meta: SceneMeta, outcome: OutcomeId | null, source: FighterRegistry = FIGHTERS): Scene {
  const catalog = characterById(characterId, source);
  const character = catalog.id;
  const resolved = sceneOutcome(meta, outcome);
  if (meta.kind === 'attack' && meta.move && resolved) return attackScene(character, meta, resolved, catalog.matchup, source);
  if (meta.kind === 'summon' && resolved) return summonScene(character, meta, resolved, catalog.matchup, source);
  const family = fighterControlFamily(character, source);
  const spec = stateSpec(character, meta.id, family, catalog.matchup);
  if (!spec) throw new Error(`Нет сценария состояния: ${character}/${meta.id}`);
  return buildStateScene(character, meta, catalog.matchup, spec, source);
}

/** Сцена по идентификаторам из адреса страницы; невалидные значения дают первый доступный предпросмотр. */
export function resolveScene(characterId: string, sceneId: string, outcome: OutcomeId | null, source: FighterRegistry = FIGHTERS): Scene {
  const character = characterById(characterId, source);
  return buildScene(character.id, sceneById(character, sceneId), outcome, source);
}

export interface Mark { step: number; kind: 'cel' | 'sprite' | 'strike' | 'strikeEnd'; label: string }

/** Границы фаз, смен рисунка и контактные окна, снятые с настоящего выбора рисунков рендера. */
export function sceneMarks(scene: Scene): Mark[] {
  const fight = scene.setup();
  const marks: Mark[] = [];
  let previousSprite = '', previousPhase = '', previousStrike = false;
  for (let step = 0; step <= scene.steps; step++) {
    const actor = actorOf(fight, scene);
    const selection = actorSprite(actor, scene.actorSeat === 'p2', scene.character, fight.time, scene.source, undefined, summonCelOf(fight, actor, scene));
    const selectionText = `${selection.category}-${selection.index}`;
    if (selectionText !== previousSprite) marks.push({ step, kind: 'sprite', label: selectionText });
    const phase = describePhase(fight, actor);
    if (phase !== previousPhase) marks.push({ step, kind: 'cel', label: phase });
    const strike = !!actor.action && strikeAt(actor.action.kind, actor.action.time) >= 0;
    if (strike && !previousStrike) marks.push({ step, kind: 'strike', label: 'Контактное окно' });
    if (!strike && previousStrike) marks.push({ step, kind: 'strikeEnd', label: '' });
    previousSprite = selectionText; previousPhase = phase; previousStrike = strike;
    if (step < scene.steps) stepIsolatedScene(fight, scene, step);
  }
  return marks;
}

export interface PlaybackInfo {
  phase: string;
  sprite: string;
  rootDx: number;
  rootY: number;
}

export function describeInfo(scene: Scene, fight: Fight): PlaybackInfo {
  const actor = actorOf(fight, scene);
  const selection = actorSprite(actor, scene.actorSeat === 'p2', scene.character, fight.time, scene.source, undefined, summonCelOf(fight, actor, scene));
  return {
    phase: describePhase(fight, actor),
    sprite: `${selection.category}-${selection.index}`,
    rootDx: Math.round(actor.x - PREVIEW_ACTOR_X),
    rootY: Math.round(actor.y),
  };
}

function describePhase(fight: Fight, actor: Fighter): string {
  if (fight.ending) return { fall: 'Падение', ko: 'K.O.', fade: 'Затемнение' }[fight.ending.stage];
  if (actor.reaction === 'down') return actor.stun > 0 ? 'Сбит с ног' : 'Подъём';
  if (actor.reaction === 'getup') return 'Подъём';
  if (actor.reaction || actor.hurt > 0) return 'Получение удара';
  if (actor.action) {
    const { cel, index } = celAt(actor.action.kind, actor.action.time);
    const rootMove = ['thrust', 'spin', 'ram', 'counter', 'heelSlide', 'sliderKneeSlide', 'sliderKneeJump', 'sliderDoublePlunge', 'animatorAirWheel', 'animatorClawPounce', 'animatorHopDart', 'animatorHopRise', 'banditHeadlong', 'banditSkyBelly', 'banditTumble'].includes(actor.action.kind);
    const base = `${phaseNames[cel.phase]}${rootMove ? ' · движение корня' : ''}`;
    return moves[actor.action.kind].strikes ? `${base} · фаза ${index + 1}/${moves[actor.action.kind].cels.length}` : base;
  }
  if (actor.dodge > 0) return 'Отскок';
  if (actor.blocking) return actor.crouch ? 'Низкий блок' : 'Блок';
  if (actor.crouch) return 'Присяд';
  if (actor.y > 0) return 'В воздухе';
  if (Math.abs(actor.velocity) > 1) return 'Ходьба';
  return 'Стойка';
}

import { combatData } from './combat-data.ts';
import { commandState } from './commands.ts';
import { initialScreamState } from './scream.ts';
import { difficultyProfiles, type Difficulty } from './difficulty.ts';
import { initialDirtFlickMemory } from './dirt-flick-policy.ts';
import { initialDashMemory } from './dash-policy.ts';
import { FIGHTERS, fighterGetupPolicy, fighterVitals, type FighterRegistry } from './fighters.ts';
import { initialShotState } from './shot.ts';
import { initialBanditNineCanState } from './bandit-nine-can.ts';
import { initialFolderState } from './folder.ts';
import { initialBrickState } from './bricks.ts';
import { initialCooldownState } from './cooldowns.ts';
import { initialUmbrellaState } from './umbrella.ts';
import { initialUmbrellaFlightState } from './umbrella-flight.ts';
import { initialUmbrellaBoomerangState } from './umbrella-boomerang.ts';
import { initialHotSetState } from './hot-set.ts';
import { initialTrolleyState } from './trolley.ts';
import { initialSideThrowState } from './bandit-side-throw.ts';
import { initialBackToMarkState } from './angelika-back-to-mark.ts';
import { initialLastDanceState } from './angelika-last-dance.ts';
import { freshSequence } from './sequence.ts';
import type { AngelikaPolicyMemory, AnimatorPolicyMemory, BanditPolicyMemory, GrandmaPolicyMemory, Fight, Fighter, Input, DirectionFrame, MatchConfig, Seat, SeatRuntime, SliderPolicyMemory } from './types.ts';
export const endingTiming = combatData.round.ending;
export const idleInput = (): Input => ({ left: false, right: false, down: false, block: false, jump: false, light: false, heavy: false });
export function directionFrame(input: Input): DirectionFrame {
  return { left: input.left, right: input.right, down: input.down, up: !!input.up, block: input.block };
}
function fighter(x: number, hp: number, facing: 1 | -1): Fighter {
  return {
    x, y: 0, vy: 0, velocity: 0, facing, hp, maxHp: hp, guard: 100, crouch: false, blocking: false,
    guardDelay: 0, dodge: 0, dodgeCooldown: 0, dodgeDirection: 0, stun: 0, invulnerable: 0, action: null, dash: null, dashCooldown: 0,
    travel: 0, walk: null, hurt: 0, stop: 0, knockback: 0, reaction: null, lowHurt: false, sliderJabReact: false, hairWhirlSpin: 0, blind: 0
  };
}
/** The DTO slot that carries a seat's fighter; the names are legacy, the seat decides who plays. */
export const seatSlot: Record<Seat, 'player' | 'worker'> = { p1: 'player', p2: 'worker' };
export const opponentSeat = (seat: Seat): Seat => seat === 'p1' ? 'p2' : 'p1';
/** Per-seat runtime view: p1 keeps the legacy top-level fields, p2 mirrors them. */
export function seatRuntime(s: Fight, seat: Seat): SeatRuntime { return seat === 'p1' ? s : s.p2; }
export function seatCharacter(s: Fight, seat: Seat) { return s.match[seat]; }
export function seatController(s: Fight, seat: Seat) { return s.match.controllers[seat]; }
/** Fresh volatile seat runtime without the getup; used for creation and for resetting inert AI-side bookkeeping. */
export function seatRuntimeState(): Omit<SeatRuntime, 'getup'> {
  return {
    commands: commandState(), comboQueue: [], series: [], lightHand: 'jab', heavyHand: 'left', held: idleInput(),
    buffered: null, linkDelay: 0, combo: 0, comboTime: 0, comboDamage: 0, comboActive: false, hits: 0, blocked: 0, dashRequested: false, dogRequested: false,
    sequence: freshSequence(),
  };
}
/**
 * Advances one seat's knockdown → delay/getup → ready sequence; true while the seat
 * has no control. The human seat passes its held down-direction; an AI seat passes
 * none, so a downed dummy takes the natural rise instead of lying forever (#285).
 * Both control paths share this one progression.
 */
export function stepSeatGetup(s: Fight, seat: Seat, downHeld: boolean, dt: number): boolean {
  const p = s[seatSlot[seat]];
  const getup = seatRuntime(s, seat).getup, policy = getup.policy, state = getup.state;
  if (!state) return false;
  if (!policy || p.hp <= 0 || s.ending || p.reaction !== 'down' && p.reaction !== 'getup') { getup.state = null; return false; }
  const beginRise = (): void => { state.phase = 'getup'; state.progress = 0; p.reaction = 'getup'; };
  if (state.phase === 'airborne') return true;
  if (state.phase === 'down') {
    if (state.landing !== null && s.time - state.landing <= policy.window && downHeld) state.armed = true;
    if (p.stun > 0 || p.y > 0) return true;
    if (state.armed && downHeld) { state.phase = 'delay'; state.deadline = s.time + policy.max; return true; }
    beginRise(); return true;
  }
  if (state.phase === 'delay') {
    if (downHeld && (state.deadline === null || s.time < state.deadline)) return true;
    beginRise(); return true;
  }
  state.progress = Math.min(1, state.progress + dt / policy.getup);
  if (state.progress < 1 - 1e-9) return true;
  getup.state = null; p.reaction = null;
  return false;
}
/**
 * Issues execution ids to the live executions that carry none (#446). The model gives every
 * started execution its id in `ActionComponent.play`; an execution that entered the state by
 * hand — a hand-authored moment, a scenario or a fixture — gets its id here, before anything
 * observes it, so the brain's whiff window can always name the execution it saw.
 */
export function identifyLiveExecutions(s: Fight): void {
  for (const f of [s.player, s.worker]) if (f.action && f.action.exec === undefined) f.action.exec = ++s.actionSeq;
}
export const legacyMatch = (): MatchConfig => ({ p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } });
/** Fresh per-seat dog state: no live summon on either side (#568); the call itself needs no count (#644). */
export function initialDogSummonState(): Fight['dogSummon'] {
  return {
    active: { player: null, worker: null },
  };
}
/** Fresh dirt-flick policy state facing the opponent from the opening positions. */
function brainDirt(): Fight['brain']['dirt'] {
  const sign = Math.sign(combatData.fighters.player.x - combatData.fighters.worker.x) || 1;
  return { memory: initialDirtFlickMemory(sign as 1 | -1, 1), intent: 'defer', approachSpeed: 0, pendingAction: null };
}
/** A new round starts without the previous Animator's repeat guards, exchange, burst budget, special pacing, selector state or adaptive outcome history (#932). */
export function initialAnimatorMemory(): Fight['animator'] {
  const ready = (): AnimatorPolicyMemory => ({ threatEpisode: null, recoverEpisode: null,
    crouchEpisode: null, episodeDecisions: 0, wasActing: false, lastWasPounce: false, lastWasBrick: false, lastBite: null, lastBiteSetup: null, exchange: 'neutral', attackPause: 0, burstUsed: 0, lastWasAirWheel: false, airWheelPause: 0, lastWasEdgeReturn: false, edgeReturnPause: 0, lastWasHopDart: false, lastWasHopRise: false, hopPause: 0, targetFreeSteps: 0, seed: 0, rngState: 0, recentFamilies: [], approach: null, outcomes: [], pending: [] });
  return { p1: ready(), p2: ready() };
}
/** A new round starts without the previous Slider pause, burst, pair count, guarded streak or Encore reuse pause (#949, #962). */
export function initialSliderMemory(): Fight['slider'] {
  const ready: SliderPolicyMemory = { attackPause: 0, burstUsed: 0, confirmedHits: 0, guardedStreak: 0, liveExec: 0, liveChain: 0, countedExec: 0, lastKind: null, lastResult: null, encorePause: 0, slidePause: 0, slideCrossed: false, screamPause: 0, whirlPause: 0, plungePause: 0, windmillPause: 0 };
  return { p1: { ...ready }, p2: { ...ready } };
}
/** A new round starts without the previous Bandit pause, burst, guard streak, reuse timers or draw state (#1050). */
export function initialBanditMemory(): Fight['bandit'] {
  const ready: BanditPolicyMemory = { duckCounter: 0, duckResponse: 0, attackPause: 0, burstUsed: 0, guardedStreak: 0, liveExec: 0, lastKind: null, lastResult: null, heavyPause: 0, sweepPause: 0, shovePause: 0, shoveResponse: 0, crowdTime: 0, lightPresses: 0, lightExchange: 0, lastLightExec: 0, headlongPause: 0, headlongResponse: 0, retreatTime: 0, wavePause: 0, waveResponse: 0, waveStandoff: 0, waveDefeats: 0, waveThink: 0, skyPause: 0, skyResponse: 0, skyLull: 0, skyStill: 0, skyDefeats: 0, skyThink: 0, tumblePause: 0, tumbleResponse: 0, tumbleValue: 0, tumbleThink: 0, tumbleDefeats: 0, approachPause: 0, approachUses: 0, tilePause: 0, tileResponse: 0, tileStandoff: 0, tileDefeats: 0, tileThink: 0, canStandoff: 0, canThink: 0, canResponse: 0, throwPause: 0, throwResponse: 0, throwRead: 0, throwThink: 0, throwDefeats: 0, throwSeenAction: false, specialUses: 0, specialResponse: 0, jumpReads: 0, jumpWindow: 0, jumpAirborne: false, seed: 0, rngState: 0 };
  return { p1: { ...ready }, p2: { ...ready } };
}
/** A new round starts without the previous Grandma pause, burst, guard streak, reuse timers or draw state (#1026). */
export function initialGrandmaMemory(): Fight['grandma'] {
  const ready: GrandmaPolicyMemory = { attackPause: 0, burstUsed: 0, guardedStreak: 0, liveExec: 0, lastKind: null, lastResult: null, heavyPause: 0, sweepPause: 0, specialPause: 0, seed: 0, rngState: 0 };
  return { p1: { ...ready }, p2: { ...ready } };
}
/** A new round starts without the previous Angelika pause, burst, guard streak, reuse timers, shooing streak, draw state or cue episode (#1091). */
export function initialAngelikaMemory(): Fight['angelika'] {
  const ready: AngelikaPolicyMemory = { attackPause: 0, burstUsed: 0, guardedStreak: 0, liveExec: 0, lastKind: null, lastResult: null, heavyPause: 0, sweepPause: 0, hotSetPause: 0, hotSetResponse: 0, hotSetDefeats: 0, shooStreak: 0, seed: 0, rngState: 0, threatExec: 0, threatLevel: null, threatSince: 0, threatDecided: false, threatRespond: false, cueDecisions: 0, markPause: 0, markGuardTime: 0, lastDancePause: 0, lastDanceRead: 0, markUses: 0, markLastAt: -1, markExec: 0, markCaught: null, startAgainPause: 0, startAgainResponse: 0, rushCount: 0, rushWindow: 0, rushReleaseLeft: 0, approachTime: 0, approachLullLeft: 0, starlightPause: 0, starlightUses: 0 };
  return { p1: { ...ready }, p2: { ...ready } };
}
export function initialTactics(): Fight['tactics'] {
  const seat = () => ({
    plan: 0, turn: 0, live: 0, last: null, resetUntil: 0,
    incoming: 0, family: null, low: false, streak: 0, expires: 0, guardUntil: 0, replyUntil: 0,
  });
  return { p1: seat(), p2: seat() };
}
export function createFightState(difficulty: Difficulty = 'street', training = false, match: MatchConfig = legacyMatch(), fighters: FighterRegistry = FIGHTERS): Fight {
  return {
    phase: 'menu', resume: 'countdown', difficulty, ending: null, match,
    player: fighter(combatData.fighters.player.x, fighterVitals(match.p1, fighters).hp, combatData.fighters.player.facing), worker: fighter(combatData.fighters.worker.x, fighterVitals(match.p2, fighters).hp, combatData.fighters.worker.facing),
    time: 0, remaining: combatData.round.seconds, countdown: combatData.round.countdown, hitstop: 0, aiWait: .65, aiTurn: 0, combo: 0, comboTime: 0, comboDamage: 0, linkDelay: 0, series: [],
    hits: 0, blocked: 0, events: [], transfer: null, dashResidual: false, getup: { policy: fighterGetupPolicy(match.p1, fighters), state: null },
    dirtFlick: { pending: { player: null, worker: null }, active: [], faceStun: { player: null, worker: null } },
    ticket: { pending: { player: null, worker: null }, active: [] },
    queue: { pending: { player: null, worker: null }, active: [] },
    stool: { ground: { player: null, worker: null }, active: [] },
    banditWave: { active: [], seq: 0, lastExec: { player: 0, worker: 0 } },
    banditTile: { active: [], seq: 0, lastExec: { player: 0, worker: 0 }, cooldownUntil: { player: 0, worker: 0 } },
    sideThrow: initialSideThrowState(),
    backToMark: initialBackToMarkState(),
    lastDance: initialLastDanceState(),
    banditNineCan: initialBanditNineCanState(),
    umbrella: initialUmbrellaState(),
    umbrellaFlight: initialUmbrellaFlightState(),
    umbrellaBoomerang: initialUmbrellaBoomerangState(),
    hotSet: initialHotSetState(),
    trolley: initialTrolleyState(),
    shot: initialShotState(),
    folder: initialFolderState(),
    brickToss: initialBrickState(),
    scream: initialScreamState(),
    dogSummon: initialDogSummonState(),
    cooldowns: initialCooldownState(),
    animator: initialAnimatorMemory(),
    tactics: initialTactics(),
    slider: initialSliderMemory(),
    bandit: initialBanditMemory(),
    grandma: initialGrandmaMemory(),
    angelika: initialAngelikaMemory(),
    hairWhirl: { live: null, locked: { player: false, worker: false } },
    training: { enabled: training, dummy: 'idle', firstHit: false, gap: false }, brain: { timer: difficultyProfiles[difficulty].decideEvery, decisions: 0, intent: 'wait', defendUntil: 0, counter: false, stage: 1, stageTime: 0, pressure: 0, crouching: 0, waiting: 0, observedCrouch: false, observedClosing: false, observedIdle: false, observedRetreat: false, response: null, low: false, observedAttack: null, observedDistance: 740, recovering: false, observedOutcome: null, observedExec: null, punishUntil: 0, jabStreak: 0, recoverStreak: 0, thrustCooldown: 0, retreatMemory: 0, dirt: brainDirt(), history: [], prepared: null, hitSeq: 0, dash: initialDashMemory() }, actionSeq: 0, comboQueue: [], commands: commandState(), lightHand: 'jab', heavyHand: 'left', held: idleInput(), buffered: null, comboActive: false, dashRequested: false, dogRequested: false, sequence: freshSequence(),
    p2: { ...seatRuntimeState(), getup: { policy: fighterGetupPolicy(match.p2, fighters), state: null } },
  };
}

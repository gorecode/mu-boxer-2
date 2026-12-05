import { combatData } from './combat-data.ts';
import { commandState } from './commands.ts';
import { difficultyProfiles, type Difficulty } from './difficulty.ts';
import { initialDirtFlickMemory } from './dirt-flick-policy.ts';
import { characterGetupPolicy, characterHp } from './character.ts';
import type { Fight, Fighter, Input, DirectionFrame, MatchConfig, Seat, SeatRuntime } from './types.ts';
export const endingTiming = combatData.round.ending;
export const idleInput = (): Input => ({ left: false, right: false, down: false, block: false, jump: false, light: false, heavy: false });
export function directionFrame(input: Input): DirectionFrame {
  return { left: input.left, right: input.right, down: input.down, up: !!input.up, block: input.block };
}
function fighter(x: number, hp: number, facing: 1 | -1): Fighter {
  return {
    x, y: 0, vy: 0, velocity: 0, facing, hp, maxHp: hp, guard: 100, crouch: false, blocking: false,
    guardDelay: 0, dodge: 0, dodgeCooldown: 0, dodgeDirection: 0, stun: 0, invulnerable: 0, action: null, travel: 0, walk: null, hurt: 0, stop: 0, knockback: 0, reaction: null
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
    buffered: null, linkDelay: 0, combo: 0, comboTime: 0, comboDamage: 0, comboActive: false, hits: 0, blocked: 0,
  };
}
export const legacyMatch = (): MatchConfig => ({ p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } });
/** Fresh dirt-flick policy state facing the opponent from the opening positions. */
function brainDirt(): Fight['brain']['dirt'] {
  const sign = Math.sign(combatData.fighters.player.x - combatData.fighters.worker.x) || 1;
  return { memory: initialDirtFlickMemory(sign as 1 | -1, 1), intent: 'defer', approachSpeed: 0, pendingAction: null };
}
export function createFightState(difficulty: Difficulty = 'street', training = false, match: MatchConfig = legacyMatch()): Fight {
  return {
    phase: 'menu', resume: 'countdown', difficulty, ending: null, match,
    player: fighter(combatData.fighters.player.x, characterHp(match.p1), combatData.fighters.player.facing), worker: fighter(combatData.fighters.worker.x, characterHp(match.p2), combatData.fighters.worker.facing),
    time: 0, remaining: combatData.round.seconds, countdown: combatData.round.countdown, hitstop: 0, aiWait: .65, aiTurn: 0, combo: 0, comboTime: 0, comboDamage: 0, linkDelay: 0, series: [],
    hits: 0, blocked: 0, events: [], transfer: null, getup: { policy: characterGetupPolicy(match.p1), state: null },
    dirtFlick: { pending: { player: null, worker: null }, active: [], faceStun: { player: null, worker: null } },
    training: { enabled: training, dummy: 'idle', firstHit: false, gap: false }, brain: { timer: difficultyProfiles[difficulty].decideEvery, decisions: 0, intent: 'wait', defendUntil: 0, counter: false, stage: 1, stageTime: 0, pressure: 0, crouching: 0, waiting: 0, observedCrouch: false, observedClosing: false, observedIdle: false, observedRetreat: false, response: null, low: false, observedAttack: null, observedDistance: 740, recovering: false, jabStreak: 0, recoverStreak: 0, thrustCooldown: 0, retreatMemory: 0, dirt: brainDirt() }, comboQueue: [], commands: commandState(), lightHand: 'jab', heavyHand: 'left', held: idleInput(), buffered: null, comboActive: false,
    p2: { ...seatRuntimeState(), getup: { policy: characterGetupPolicy(match.p2), state: null } },
  };
}

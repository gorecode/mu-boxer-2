import { combatData } from './combat-data.ts';
import { commandState } from './commands.ts';
import { difficultyProfiles, type Difficulty } from './difficulty.ts';
import type { Fight, Fighter, Input, DirectionFrame, GetupPolicy } from './types.ts';
export const endingTiming = combatData.round.ending;
/** The adopted getup policy of an ordinary fight; every session gets its own mutable copy. */
export function defaultGetupPolicy(): GetupPolicy | null {
  const { enabled, window, max, getup } = combatData.getup;
  return enabled ? { window, max, getup } : null;
}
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
export function createFightState(difficulty: Difficulty = 'street', training = false): Fight {
  return {
    phase: 'menu', resume: 'countdown', difficulty, ending: null, player: fighter(combatData.fighters.player.x, combatData.fighters.player.hp, combatData.fighters.player.facing), worker: fighter(combatData.fighters.worker.x, combatData.fighters.worker.hp, combatData.fighters.worker.facing),
    time: 0, remaining: combatData.round.seconds, countdown: combatData.round.countdown, hitstop: 0, aiWait: .65, aiTurn: 0, combo: 0, comboTime: 0, comboDamage: 0, linkDelay: 0, series: [],
    hits: 0, blocked: 0, events: [], transfer: null, getup: { policy: defaultGetupPolicy(), state: null },
    training: { enabled: training, dummy: 'idle', firstHit: false, gap: false }, brain: { timer: difficultyProfiles[difficulty].decideEvery, decisions: 0, intent: 'wait', defendUntil: 0, counter: false, stage: 1, stageTime: 0, pressure: 0, crouching: 0, waiting: 0, observedCrouch: false, observedClosing: false, observedIdle: false, response: null, low: false, observedAttack: null, observedDistance: 740, recovering: false, jabStreak: 0, recoverStreak: 0 }, comboQueue: [], commands: commandState(), lightHand: 'jab', heavyHand: 'left', held: idleInput(), buffered: null, comboActive: false
  };
}

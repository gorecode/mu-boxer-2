import type { CommandState } from './commands.ts';
import type { Difficulty } from './difficulty.ts';
import type { Attack, Move } from './moves.ts';
export type Outcome = 'win' | 'loss' | 'draw';
export type Phase = 'menu' | 'countdown' | 'fighting' | 'ending' | 'paused' | Outcome;
export interface Ending { result: Outcome; reason: 'ko' | 'time'; stage: 'fall' | 'ko' | 'fade'; elapsed: number }
export type PressButton = 'light' | 'heavy' | 'leadKick' | 'rearKick';
export interface DirectionFrame { left: boolean; right: boolean; down: boolean; up: boolean; block: boolean }
/**
 * Ordered device input since the previous model step. Presses resolve through one command path.
 * The optional diagnostic `trace` id links a press to its latency episode; the model never reads it
 * for behavior, it only echoes consumed traces back through the session's input trace report.
 */
export type InputEvent =
  | { type: 'directions'; frame: DirectionFrame }
  | { type: 'press'; button: PressButton; trace?: number }
  | { type: 'attack'; kind: Attack; trace?: number };
export interface Input { left: boolean; right: boolean; down: boolean; block: boolean; jump: boolean; light: boolean; heavy: boolean; up?: boolean; dodge?: boolean; long?: boolean; overhand?: boolean; backfist?: boolean; ram?: boolean; counter?: boolean; leadKick?: boolean; rearKick?: boolean; doublePiston?: boolean; heelSlide?: boolean; crouchKick?: boolean; crouchSweep?: boolean; events?: InputEvent[]; attackPresses?: ('light' | NonNullable<Input['attackPressed']>)[]; attackPressed?: 'cross' | 'jab' | 'heavy' | 'low' | 'upper' | 'long' | 'overhand' | 'backfist' | 'ram' | 'counter' | 'rising' | 'leadKick' | 'rearKick' | 'doublePiston' | 'heelSlide' | 'crouchKick' | 'crouchSweep' }
export interface Fighter {
  x: number; y: number; vy: number; velocity: number; facing: 1 | -1;
  hp: number; maxHp: number; guard: number; crouch: boolean; blocking: boolean;
  guardDelay: number; dodge: number; dodgeCooldown: number; dodgeDirection: number; stun: number; invulnerable: number; action: { kind: Attack; time: number; connected: boolean; contacts?: number[]; result?: 'hit' | 'block'; opening?: 'hit' | 'block'; chain?: number; lunge?: number; hand?: 'left' | 'right' } | null;
  travel: number; walk: number | null; hurt: number; stop: number; knockback: number; reaction: Move['reaction'] | 'guard' | 'getup' | null;
}
export interface FightEvent { type: 'hit' | 'block' | 'break' | 'miss' | 'jump' | 'land' | 'start' | 'finish'; target: 'player' | 'worker'; x: number; y: number; power: number; attack?: Attack; direction?: number; strike?: number }
/** One heel-slide throw: the victim visibly flies over the attacker and lands behind it. */
export interface Transfer {
  victim: 'player' | 'worker'; time: number; duration: number;
  startX: number; startY: number; endX: number; peak: number; shift: number;
}
/**
 * Getup timing of the hero after a non-lethal knockdown; `policy: null` keeps the pre-#143 wake-up.
 * Holding screen-down within `window` seconds after landing arms a delay; the delay lasts while down is held,
 * at most `max` seconds past the natural getup moment, then the rise takes `getup` seconds without control.
 */
export interface GetupPolicy { window: number; max: number; getup: number }
/** `airborne`: falling with a knockdown reaction; `down`: lying until the natural moment; `delay`: lying by choice; `getup`: rising. */
export interface GetupState { phase: 'airborne' | 'down' | 'delay' | 'getup'; armed: boolean; landing: number | null; deadline: number | null; progress: number }
export interface Getup { policy: GetupPolicy | null; state: GetupState | null }
export interface Fight {
  phase: Phase; resume: 'countdown' | 'fighting' | 'ending'; difficulty: Difficulty; ending: Ending | null;
  player: Fighter; worker: Fighter; time: number; remaining: number; countdown: number;
  hitstop: number; aiWait: number; aiTurn: number; combo: number; comboTime: number; comboDamage: number; linkDelay: number;
  /** Kinds landed by the hero in the current hash-confirmed series; the next link must extend a recipe prefix. */
  series: Attack[];
  hits: number; blocked: number; events: FightEvent[]; transfer: Transfer | null; getup: Getup;
  training: { enabled: boolean; dummy: 'idle' | 'guard' | 'after-hit' | 'cpu'; firstHit: boolean; gap: boolean };
  brain: {
    timer: number; decisions: number; intent: 'retreat' | 'guard' | 'attack' | 'punish' | 'wait';
    defendUntil: number; counter: boolean; stage: 1 | 2 | 3; stageTime: number; pressure: number; crouching: number; waiting: number;
    observedCrouch: boolean; observedClosing: boolean; observedIdle: boolean; response: 'thrust' | 'sweep' | 'spin' | null; low: boolean; observedAttack: Attack | null; observedDistance: number; recovering: boolean;
    jabStreak: number; recoverStreak: number
  };
  comboQueue: Attack[]; commands: CommandState; lightHand: 'jab' | 'cross'; heavyHand: 'left' | 'right'; held: Input; buffered: { kind: Attack | 'jump' | 'dodge'; remaining: number } | null; comboActive: boolean;
}

export type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;
export type FightView = DeepReadonly<Fight>;
export type FighterView = DeepReadonly<Fighter>;

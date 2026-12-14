import { stepFight, sessionOf, type Fight, type Input } from './model.ts';
import { directionFrame } from './state.ts';
import { moves, type Attack } from './moves.ts';
import { combatData } from './combat-data.ts';
import { STEP_SECONDS } from './time.ts';
import type { FightInput } from './control-input.ts';

/**
 * Deterministic playback of one isolated fight scene. Both the pause guide and
 * the DEV animation viewer step a fresh fight from the same clean start and
 * rebuild it for backward seeks, so an isolated preview never touches the live
 * fight. Browser events, sound, marks and catalogs stay in the consumers.
 */
export interface IsolatedScene {
  readonly steps: number;
  /** Fresh initial state; every rebuild starts from it. */
  setup(): Fight;
  /** Input of one step index; depends only on the index, so playback stays deterministic. */
  input(step: number): Input;
  /**
   * Trusted diagnostic frame of seat p2, present only when a scene stages
   * something on that seat — a held direction of the seated fighter or an
   * injected action with a declared owner. With it, a step routes through the
   * session's dummy playback boundary, so seat p2's own command source consumes
   * the frame; seat p1 then rides the device path and carries held input only.
   */
  dummyInput?(step: number): FightInput;
}

/**
 * One playback step of an isolated scene. Scenes without a p2 frame step the
 * plain legacy path; scenes with one stage their p2 operations through the
 * dummy playback boundary, so both seats run their own command sources.
 */
export function stepIsolatedScene(fight: Fight, scene: IsolatedScene, step: number): void {
  const dummy = scene.dummyInput?.(step);
  if (!dummy) { stepFight(fight, scene.input(step), STEP_SECONDS); return; }
  const frame = scene.input(step);
  // The viewer's staged injections are the trusted diagnostic channel on both
  // seats (#716): the seated actor's `attack` staging keeps its fixture path.
  sessionOf(fight).stepDummyPlayback({
    p1: { held: directionFrame(frame), events: [], jump: !!frame.jump, dodge: !!frame.dodge },
    p2: dummy,
  }, true);
}

/** Attacker stance of both previews; the pair is placed around it. */
export const PREVIEW_ACTOR_X = 600;
/** Tail after the move: the return to stance and the target flying away stay visible. */
export const PREVIEW_TAIL_SECONDS = .55;

/** Contact distance like the viewer's hit outcome: every active zone of the move reaches the target. */
export function contactDistance(move: Attack): number {
  const zones = moves[move].cels.filter(cel => cel.hit.length);
  // A ranged move (#261) has no strike zone: the preview pair stands inside the clod's flight instead.
  return zones.length ? Math.max(160, Math.min(...zones.map(cel => cel.hit[0].right + 65)) - 15) : RANGED_PREVIEW_DISTANCE;
}

/** Where the ranged preview pair stands so the clod meets the target mid-flight (#261). */
export const RANGED_PREVIEW_DISTANCE = 700;

/** Seconds the clod needs from its spawn point to the ranged preview distance (#261). */
export function clodFlightSeconds(distance: number): number {
  const tuning = combatData.projectile.dirtFlick;
  return (distance - tuning.launchAhead) / tuning.forwardSpeed;
}

/** Steps a scene duration occupies at the fixed simulation rate. */
export function previewSteps(seconds: number): number {
  return Math.ceil(seconds / STEP_SECONDS);
}

export interface StepNotice {
  /** Step index after the model step. */
  readonly step: number;
  /** Rebuild of a seek/loop: these steps already played their events forward and stay quiet. */
  readonly silent: boolean;
}

export interface PlaybackPolicy {
  /** Leftover frame time across a loop or seek rebuild: `carry` keeps the phase, `reset` starts clean. */
  readonly remainder: 'carry' | 'reset';
  /** Clean state was rebuilt at step 0, before seek/load replays its steps. */
  onRebuild?(fight: Fight): void;
  /** Runs before the model step applies `scene.input(step)`; the lesson harness stages its Worker here. */
  onBeforeStep?(fight: Fight, step: number): void;
  /** One model step; silent steps must not repeat sound or visual events. */
  onStep?(fight: Fight, notice: StepNotice): void;
}

export class ScenePlayback {
  loop = true;
  private scene: IsolatedScene;
  private fight: Fight;
  private step = 0;
  private acc = 0;
  private _playing = true;
  private readonly policy: PlaybackPolicy;

  constructor(scene: IsolatedScene, policy: PlaybackPolicy) {
    this.scene = scene;
    this.policy = policy;
    this.fight = scene.setup();
    this.policy.onRebuild?.(this.fight);
  }

  get state(): Fight { return this.fight; }
  get totalSteps(): number { return this.scene.steps; }
  get currentStep(): number { return this.step; }
  get playing(): boolean { return this._playing; }

  play(): void {
    if (this.step >= this.scene.steps && this.loop) this.seek(0);
    if (this.step < this.scene.steps) this._playing = true;
  }

  pause(): void { this._playing = false; }

  /** `speed` scales scene time for DEV playback; invalid or non-positive values fall back to 1. */
  advance(dtReal: number, speed = 1): void {
    if (!this._playing) return;
    this.acc += frameSeconds(dtReal) * (Number.isFinite(speed) && speed > 0 ? speed : 1);
    let guard = 0;
    while (this.acc >= STEP_SECONDS && guard++ < 900) {
      this.acc -= STEP_SECONDS;
      this.takeStep(false);
      if (this.step >= this.scene.steps) {
        if (!this.loop) { this._playing = false; break; }
        this.rewind();
      }
    }
  }

  /** Exact rebuild on any step; NaN becomes 0, the rest clamps to the scene. */
  seek(target: number): void {
    const step = Number.isNaN(target) ? 0 : Math.max(0, Math.min(this.scene.steps, Math.round(target)));
    if (step === this.step) { this.acc = 0; return; }
    this._playing = this._playing && step < this.scene.steps;
    if (this.policy.remainder === 'reset') this.acc = 0;
    this.rebuild(step);
  }

  /** Replaces the scene source and restarts playing from the clean start. */
  load(scene: IsolatedScene): void {
    this.scene = scene;
    this.acc = 0;
    this._playing = true;
    this.rebuild(0);
  }

  private rewind(): void {
    this.rebuild(0);
    if (this.policy.remainder === 'reset') this.acc = 0;
  }

  private rebuild(target: number): void {
    this.fight = this.scene.setup();
    this.step = 0;
    this.policy.onRebuild?.(this.fight);
    while (this.step < target) this.takeStep(true);
  }

  private takeStep(silent: boolean): void {
    this.policy.onBeforeStep?.(this.fight, this.step);
    stepIsolatedScene(this.fight, this.scene, this.step);
    this.step++;
    this.policy.onStep?.(this.fight, { step: this.step, silent });
  }
}

/** Frames are clamped like the hosts do; a non-finite delta contributes nothing instead of poisoning the accumulator. */
function frameSeconds(dtReal: number): number {
  if (!Number.isFinite(dtReal)) return 0;
  return Math.min(.25, Math.max(0, dtReal));
}

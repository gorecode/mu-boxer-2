import { createFight, idleInput, type Fighter, type Fight, type Input } from '../fight/model.ts';
import { STEP_SECONDS } from '../fight/time.ts';

/**
 * Shared scripted-scenario helpers for the DEV labs (camera-lab, lighting-lab).
 *
 * The module owns only the beat mechanics: applying fixture operations on a
 * tick, deriving the per-tick input, preparing a scripted pair and resetting
 * it. Scenario data, light keyframes, camera settings, renderers, HUD and UI
 * stay with their labs; there is no DOM, WebGL, camera or light knowledge
 * here. This is a DEV module: production code must not import it.
 *
 * Reset policy (kept from the pre-refactor labs): `resetPair` always restores
 * vitals, clears transient fighter state, hitstop and queued input and
 * re-places the pair facing each other. Combo counters are a policy choice:
 * lighting-lab clears them, camera-lab keeps them (do not "fix" one lab to
 * match the other without a separate task).
 */

export const STEP = STEP_SECONDS;

export interface ScriptBeat {
  at: number;
  to?: number;
  input?: Partial<Input>;
  apply?: (fight: Fight) => void;
}

export interface ScenarioScript {
  id: string;
  label: string;
  note: string;
  duration: number;
  /** Training fights run against the idle dummy; a finishing scenario turns training off. */
  training?: boolean;
  setup: (fight: Fight) => void;
  beats: ScriptBeat[];
}

function fighting(training: boolean): Fight {
  const fight = createFight('street', training);
  fight.phase = 'fighting'; fight.countdown = 0; fight.remaining = 90;
  fight.training.dummy = 'idle';
  fight.aiWait = 999; fight.brain.timer = 999;
  return fight;
}

export function place(fight: Fight, playerX: number, workerX: number): void {
  fight.player.x = playerX; fight.worker.x = workerX;
  fight.player.facing = workerX >= playerX ? 1 : -1;
  fight.worker.facing = workerX >= playerX ? -1 : 1;
}

function calm(f: Fighter): void {
  f.action = null; f.reaction = null; f.stun = 0; f.hurt = 0; f.stop = 0; f.knockback = 0;
  f.y = 0; f.vy = 0; f.velocity = 0; f.blocking = false; f.crouch = false; f.dodge = 0;
  f.invulnerable = 0; f.travel = 0; f.walk = null;
}

export interface ResetPolicy {
  /** Lighting-lab zeroes the combo counters on reset; camera-lab keeps them. */
  clearCombo?: boolean;
}

export function resetPair(playerX: number, workerX: number, policy: ResetPolicy = {}): (fight: Fight) => void {
  return fight => {
    calm(fight.player); calm(fight.worker);
    fight.player.hp = fight.player.maxHp; fight.player.guard = 100;
    fight.worker.hp = fight.worker.maxHp; fight.worker.guard = 100;
    fight.hitstop = 0; fight.comboQueue = []; fight.buffered = null; fight.held = idleInput();
    if (policy.clearCombo) { fight.combo = 0; fight.comboTime = 0; fight.comboActive = false; }
    place(fight, playerX, workerX);
  };
}

export function createScenarioFight(scenario: ScenarioScript): Fight {
  const fight = fighting(scenario.training ?? true);
  scenario.setup(fight);
  return fight;
}

export function appliesAt(scenario: ScenarioScript, tick: number): ScriptBeat[] {
  return scenario.beats.filter(beat => beat.apply && Math.round(beat.at / STEP) === tick);
}

export function scriptedInput(scenario: ScenarioScript, tick: number): Input {
  const input = idleInput();
  for (const beat of scenario.beats) {
    if (!beat.input) continue;
    const first = Math.round(beat.at / STEP);
    const active = beat.to === undefined ? tick === first : tick >= first && tick < Math.round(beat.to / STEP);
    if (active) Object.assign(input, beat.input);
  }
  return input;
}

export function durationTicks(scenario: ScenarioScript): number {
  return Math.max(1, Math.round(scenario.duration / STEP));
}

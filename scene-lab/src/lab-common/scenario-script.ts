import { FightSession, idleInput, type Fighter, type Fight, type Input } from '../fight/model.ts';
import { FIGHTERS, fighterCanScore, type FighterRegistry, type VoluntaryAbility } from '../fight/fighters.ts';
import { createFightState } from '../fight/state.ts';
import type { CharacterId, MatchConfig, Seat } from '../fight/types.ts';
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
 * Lineup (#515): every scripted fight is created from the registry through a
 * declared lineup. The default lineup is the shipped matchup, so the authored
 * scenarios and their recorded projections keep running unchanged. A scenario
 * declares the voluntary abilities its beats rely on per seat (plus the
 * scoring condition) in `requires`; `missingRequirements` resolves the
 * declaration against the selected lineup before a lab activates the scenario
 * or seeks into it. Voluntary input stays behind the session's ability gate —
 * a fighter without the grant simply keeps his stance — while scripted setup
 * (`apply` beats) stages trusted diagnostics and stays separate from it.
 * The get-up lab keeps its own distinct scenario path; this module stays
 * beat-script only.
 *
 * Reset policy (kept from the pre-refactor labs): `resetPair` always restores
 * vitals, clears transient fighter state, hitstop and queued input and
 * re-places the pair facing each other. Combo counters are a policy choice:
 * lighting-lab clears them, camera-lab keeps them (do not "fix" one lab to
 * match the other without a separate task).
 */

export const STEP = STEP_SECONDS;

/** One registered character per seat; the labs stage both panes from one lineup. */
export interface LabLineup { p1: CharacterId; p2: CharacterId }
/** The shipped matchup every authored scenario and recorded projection targets. */
export const DEFAULT_LINEUP: LabLineup = { p1: 'boxer', p2: 'worker' };
/** The labs drive seat p1 themselves; the opposite seat stays the scripted AI dummy. */
export function lineupMatch(lineup: LabLineup): MatchConfig {
  return { p1: lineup.p1, p2: lineup.p2, controllers: { p1: 'human', p2: 'ai' } };
}

/** A capability condition per seat: voluntary abilities the beats rely on, and whether someone must be able to score. */
export interface ScenarioRequirements {
  readonly p1?: readonly VoluntaryAbility[];
  readonly p2?: readonly VoluntaryAbility[];
  /** The opponent seat (p2) runs the production Worker brain: a beat provokes its sweep response, any other policy cannot stage the knockdown (#551). */
  readonly workerBrain?: boolean;
  /** At least one seat owns a way to score; a finishing scenario needs it. */
  readonly scoring?: boolean;
}
export type RequirementSeat = Extract<Seat, 'p1' | 'p2'>;
/** One unmet condition: the seat that cannot stage it and the missing ability, brain or the scoring condition. */
export type ScenarioCondition = VoluntaryAbility | 'scoring' | 'workerBrain';
export interface MissingRequirement { seat: RequirementSeat; ability: ScenarioCondition }

/**
 * Resolves a scenario's declared requirements against the selected lineup:
 * an empty list means the lineup may run the scenario as authored. Declaration
 * order is kept, so the first entry is the stable explanation candidate.
 */
export function missingRequirements(lineup: LabLineup, requires: ScenarioRequirements, fighters: FighterRegistry = FIGHTERS): MissingRequirement[] {
  const missing: MissingRequirement[] = [];
  for (const seat of ['p1', 'p2'] as const) {
    for (const ability of requires[seat] ?? []) {
      if (!fighters.descriptor(lineup[seat]).grants.includes(ability)) missing.push({ seat, ability });
    }
  }
  if (requires.workerBrain && fighters.descriptor(lineup.p2).policy !== 'worker') {
    missing.push({ seat: 'p2', ability: 'workerBrain' });
  }
  if (requires.scoring && !fighterCanScore(lineup.p1, fighters) && !fighterCanScore(lineup.p2, fighters)) {
    missing.push({ seat: 'p1', ability: 'scoring' });
  }
  return missing;
}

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
  /** The capabilities the beats rely on; resolved against the lineup before activation or seek. */
  requires: ScenarioRequirements;
  setup: (fight: Fight) => void;
  beats: ScriptBeat[];
}

function fighting(training: boolean, lineup: LabLineup, fighters: FighterRegistry): Fight {
  const fight = createFightState('street', training, lineupMatch(lineup), fighters);
  new FightSession('street', training, fight, undefined, undefined, fighters);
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

export function createScenarioFight(scenario: ScenarioScript, lineup: LabLineup = DEFAULT_LINEUP, fighters: FighterRegistry = FIGHTERS): Fight {
  const fight = fighting(scenario.training ?? true, lineup, fighters);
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

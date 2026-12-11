import { FightSession, directionFrame, idleInput, stepFight, type Attack, type DirectionFrame, type Fight, type GetupPolicy, type Input, type PressButton } from '../fight/model.ts';
import { combatData } from '../fight/combat-data.ts';
import { celAt } from '../fight/moves.ts';
import { createFightState } from '../fight/state.ts';
import { STEP_SECONDS } from '../fight/time.ts';
import { DEFAULT_LINEUP, lineupMatch, type LabLineup, type ScenarioRequirements } from '../lab-common/scenario-script.ts';
import { FIGHTERS, type FighterRegistry } from '../fight/fighters.ts';

/** Public step name of the lab scripts; the value is the catalog's simulation step. */
export const STEP = STEP_SECONDS;
/** `approved`: the rule is off (the pre-#143 wake-up); `normal`: the adopted rule is on, the hero never holds down; `delayed`: the hero holds down. */
export type Variant = 'approved' | 'normal' | 'delayed';
const holds = (variant: Variant): boolean => variant === 'delayed';
/**
 * Starting values of the technical stand, read from the fight catalog. The stand only varies them in memory:
 * the window covers most of the sweep's 650 ms knockdown stun, the limit leaves room for one Worker poke (640 ms)
 * to pass over the body.
 */
export const GETUP_DEFAULTS: GetupPolicy = { window: combatData.getup.window, max: combatData.getup.max, getup: combatData.getup.getup };

/** The requirement-free scenario an incompatible lineup falls back to (#515); no knockdown, no scripted strikes. */
export const NEUTRAL_SCENARIO_ID = 'preview';

/** One simulated fight of a scenario: the fixture actions and the hero input are applied per tick by `tick()`. */
export interface LabFight {
  readonly fight: Fight;
  /** Applies this tick's fixture actions and returns the hero input for the model step that follows. */
  tick(): Input;
}
export interface Scenario {
  id: string;
  label: string;
  note: string;
  duration: number;
  /** The hero (p1) and opponent (p2) capabilities the script relies on, resolved against the lineup (#515). */
  requires: ScenarioRequirements;
  run(variant: Variant, policy: GetupPolicy, lineup?: LabLineup, fighters?: FighterRegistry): LabFight;
}

export type Stage = 'wait' | 'down' | 'rising' | 'ready' | 'answered';
export interface Memory { stage: Stage; readyAt: number; sweepAt: number }

const free = (fight: Fight): boolean => {
  const w = fight.worker;
  return w.action === null && w.stun <= 0 && w.reaction === null && w.y === 0;
};
/** A scripted Worker decision: the existing move with its unchanged timing, range and damage. */
function start(fight: Fight, kind: Attack): void {
  if (free(fight)) fight.worker.action = { kind, time: 0, connected: false };
}
function press(input: Input, button: PressButton): void {
  input.events = [{ type: 'directions', frame: directionFrame(input) }, { type: 'press', button }];
}
function directions(input: Input, frame: DirectionFrame): void {
  input.events = [{ type: 'directions', frame }];
}
/** A training fight at the given marks; the Worker is a still dummy unless `ai` lets the production brain act. */
export function arena(variant: Variant, policy: GetupPolicy | null, lineup: LabLineup = DEFAULT_LINEUP, heroX = 600, workerX = 900, ai = false, fighters: FighterRegistry = FIGHTERS): Fight {
  const state = createFightState('street', true, lineupMatch(lineup), fighters);
  new FightSession('street', true, state, undefined, undefined, fighters);
  const fight = state;
  fight.phase = 'fighting'; fight.countdown = 0;
  fight.player.x = heroX; fight.worker.x = workerX; fight.player.facing = 1; fight.worker.facing = -1;
  fight.training.dummy = ai ? 'cpu' : 'idle';
  if (!ai) { fight.aiWait = 999; fight.brain.timer = 999; }
  fight.getup.policy = variant === 'approved' || policy === null ? null : { ...policy };
  return fight;
}
/** Each `first(key, …)` fires exactly once, at the first tick where the condition holds. */
class Director {
  private readonly done = new Set<string>();
  private readonly fight: Fight;
  constructor(fight: Fight) { this.fight = fight; }
  get time(): number { return this.fight.time; }
  first(key: string, condition: boolean): boolean {
    if (!condition || this.done.has(key)) return false;
    this.done.add(key);
    return true;
  }
}
const standing = (fight: Fight): boolean => fight.player.reaction === null && fight.player.stun <= 0;

/**
 * The hero's part shared by the pressure scenarios: wait for the knockdown, lie through the pressure or get up
 * normally, guard from the first free step, answer with one strike at `answerAt`. A second knockdown starts over.
 * `release` decides when a delayed hero lets go of down.
 */
export function pressureHero(variant: Variant, fight: Fight, release: () => boolean, answerAt: () => number, answer: PressButton): () => Input {
  const director = new Director(fight);
  const memory: Memory = { stage: 'wait', readyAt: 0, sweepAt: 0 };
  return (): Input => {
    const input = idleInput(), p = fight.player, t = fight.time;
    const lying = p.reaction === 'down' || p.reaction === 'getup';
    if (memory.stage !== 'down' && lying) memory.stage = 'down';
    if (memory.stage === 'wait' || memory.stage === 'answered') return input;
    // The model, not the script, decides when the rise begins: a release or the limit both show as `getup`.
    if (memory.stage === 'down' && (p.reaction === 'getup' || !lying || holds(variant) && release())) {
      if (holds(variant) && release()) input.down = false;
      memory.stage = 'rising';
    } else if (memory.stage === 'down' && holds(variant)) input.down = true;
    if (memory.stage === 'rising' && standing(fight)) { memory.stage = 'ready'; memory.readyAt = t; }
    // The guard is held through the rise already: the model ignores it until the first free step.
    if (memory.stage === 'ready' && director.first('answer', t >= Math.max(answerAt(), memory.readyAt + .05))) {
      press(input, answer); memory.stage = 'answered';
    } else if (memory.stage === 'ready' || memory.stage === 'rising') input.block = true;
    return input;
  };
}

/** Sweep → poke → poke: the first poke meets a normal wake-up unless guarded within 170 ms. */
const wake: Scenario = {
  id: 'wake',
  label: 'Подсечка → тычок → тычок',
  note: 'Рабочий подсекает и тычет сразу после возврата подсечки, затем ещё раз. Обычный подъём попадает под первый тычок: успевает только заранее готовый блок. Задержка лежит под первым тычком, встаёт под второй и блокирует его.',
  requires: { p1: ['block', 'jab'], p2: ['sweep', 'poke'] },
  duration: 3.6,
  run(variant, policy, lineup = DEFAULT_LINEUP, fighters = FIGHTERS) {
    // 230 px: after the sweep's knockback the hero stays inside the poke's 320 px reach.
    const fight = arena(variant, policy, lineup, 670, 900, false, fighters), director = new Director(fight);
    const hero = pressureHero(variant, fight, () => director.first('poke1 done', fight.time >= 2 && fight.worker.action === null), () => 3.1, 'light');
    return {
      fight,
      tick(): Input {
        const input = hero(), t = fight.time;
        if (director.first('sweep', t >= .3)) start(fight, 'sweep');
        if (director.first('poke1', t >= 1.4 && free(fight))) start(fight, 'poke');
        if (director.first('poke2', t >= 2.35 && free(fight))) start(fight, 'poke');
        return input;
      },
    };
  },
};

/** Sweep → overhead timed at a delayed rise: a rise the opponent can predict is a free hit. */
const meaty: Scenario = {
  id: 'meaty',
  label: 'Подсечка → сверху на подъёме',
  note: 'Тот же разгон, но Рабочий бьёт сверху по предсказуемой задержке: удар активен ровно тогда, когда Боксёр встаёт. Обычный подъём блокирует удар; отложенный попадает под него без управления.',
  requires: { p1: ['block', 'rearKick'], p2: ['sweep', 'overhead'] },
  duration: 3.6,
  run(variant, policy, lineup = DEFAULT_LINEUP, fighters = FIGHTERS) {
    const fight = arena(variant, policy, lineup, 670, 900, false, fighters), director = new Director(fight);
    const hero = pressureHero(variant, fight, () => director.first('release', fight.time >= 1.9), () => 3.2, 'rearKick');
    return {
      fight,
      tick(): Input {
        const input = hero(), t = fight.time;
        if (director.first('sweep', t >= .3)) start(fight, 'sweep');
        if (director.first('overhead', t >= 1.45 && free(fight))) start(fight, 'overhead');
        return input;
      },
    };
  },
};

/** Sweep → overhead timed at the limit: a hero who never lets go rises exactly when the opponent expects. */
const forced: Scenario = {
  id: 'forced',
  label: 'Держим до предела',
  note: 'Боксёр держит вниз до принудительного подъёма. Предел известен противнику: удар сверху активен в момент вынужденного вставания. Обычный подъём блокирует тот же удар.',
  requires: { p1: ['block', 'rearKick'], p2: ['sweep', 'overhead'] },
  duration: 3.8,
  run(variant, policy, lineup = DEFAULT_LINEUP, fighters = FIGHTERS) {
    const fight = arena(variant, policy, lineup, 670, 900, false, fighters), director = new Director(fight);
    const hero = pressureHero(variant, fight, () => false, () => 3.4, 'rearKick');
    return {
      fight,
      tick(): Input {
        const input = hero(), t = fight.time;
        if (director.first('sweep', t >= .3)) start(fight, 'sweep');
        if (director.first('overhead', t >= 1.7 && free(fight))) start(fight, 'overhead');
        return input;
      },
    };
  },
};

/** The production Worker brain: a long crouch provokes its sweep; what it does afterwards is its own decision. */
const ai: Scenario = {
  id: 'ai',
  label: 'Настоящий Рабочий (AI)',
  note: 'AI без правок: долгий присед рядом провоцирует подсечку, дальше Рабочий решает сам. Оба Боксёра блокируют первую атаку Рабочего после подсечки и отвечают; обычный подъём встаёт сразу, задержка лежит до начала этой атаки и встаёт под её замах. Успевает ли, видно по счётчикам.',
  // The provocation is the Worker brain's own answer, and the knockdown is its sweep: without either the opponent sits out (#551).
  requires: { p1: ['block', 'rearKick'], p2: ['sweep'], workerBrain: true },
  duration: 6,
  run(variant, policy, lineup = DEFAULT_LINEUP, fighters = FIGHTERS) {
    const fight = arena(variant, policy, lineup, 600, 900, true, fighters);
    const memory: { stage: Stage; sweep: Fight['worker']['action']; followup: boolean } = { stage: 'wait', sweep: null, followup: false };
    const followup = (w: Fight['worker']): boolean => w.action !== null && w.action !== memory.sweep;
    const lowThreat = (w: Fight['worker']): boolean => w.action !== null &&
      (w.action.kind === 'sweep' || w.action.kind === 'lowHigh' && celAt('lowHigh', w.action.time).index < 3);
    return {
      fight,
      tick(): Input {
        const input = idleInput(), p = fight.player, w = fight.worker;
        const lying = p.reaction === 'down' || p.reaction === 'getup';
        if (memory.stage === 'wait') {
          input.down = true;
          if (lying) { memory.stage = 'down'; memory.sweep = w.action; }
          return input;
        }
        if (memory.stage !== 'down' && lying) memory.stage = 'down';
        if (memory.stage === 'down') {
          if (followup(w)) memory.followup = true;
          // Lie until the Worker starts its next attack, then rise under its windup.
          if (holds(variant) && lying && !memory.followup && p.reaction !== 'getup') input.down = true;
          else memory.stage = 'rising';
        } else if (memory.stage === 'rising' && standing(fight)) { memory.stage = 'ready'; memory.followup = false; }
        // Down is the delay key: while rising only the guard is held, the low guard starts from the first free step.
        if (memory.stage === 'rising') input.block = true;
        if (memory.stage === 'ready') {
          if (followup(w)) memory.followup = true;
          if (memory.followup && w.action === null) { press(input, 'rearKick'); memory.stage = 'answered'; }
          else { input.block = true; input.down = lowThreat(w); }
        }
        return input;
      },
    };
  },
};

/** Heel slide (#46) swaps the sides; the mirrored hero holds screen-space down near the wall. */
const wall: Scenario = {
  id: 'wall',
  label: 'После подката у стены',
  note: 'Боксёр проходит подкатом пяткой и оказывается справа, лицом влево; Рабочий встаёт и подсекает у стены. Вниз остаётся экранным: та же клавиша задерживает подъём зеркального Боксёра.',
  requires: { p1: ['block', 'rearKick', 'heelSlide'], p2: ['sweep', 'poke'] },
  duration: 5.6,
  run(variant, policy, lineup = DEFAULT_LINEUP, fighters = FIGHTERS) {
    const fight = arena(variant, policy, lineup, 1000, 1240, false, fighters), director = new Director(fight);
    const memory: { phase: 'command' | 'pressure'; slide: boolean; sweepAt: number; poke1: boolean } = { phase: 'command', slide: false, sweepAt: 0, poke1: false };
    const hero = pressureHero(variant, fight, () => memory.poke1 && fight.worker.action === null, () => memory.sweepAt + 2.75, 'rearKick');
    return {
      fight,
      tick(): Input {
        const input = hero(), t = fight.time;
        if (memory.phase === 'command') {
          // back → forward + N: the production command of the heel slide, through the real direction history.
          if (director.first('back', t >= .1)) directions(input, { left: true, right: false, down: false, up: false, block: false });
          else if (director.first('back up', t >= .14)) directions(input, { left: false, right: false, down: false, up: false, block: false });
          else if (director.first('forward', t >= .18)) directions(input, { left: false, right: true, down: false, up: false, block: false });
          else if (director.first('forward up', t >= .22)) directions(input, { left: false, right: false, down: false, up: false, block: false });
          else if (director.first('kick', t >= .26)) press(input, 'leadKick');
          if (fight.player.action?.kind === 'heelSlide') memory.slide = true;
          if (memory.slide && fight.player.action === null && fight.player.y === 0) memory.phase = 'pressure';
          return input;
        }
        if (director.first('sweep', fight.worker.reaction === null && free(fight))) { memory.sweepAt = t; start(fight, 'sweep'); }
        if (memory.sweepAt > 0 && director.first('poke1', t >= memory.sweepAt + 1.1 && free(fight))) { memory.poke1 = true; start(fight, 'poke'); }
        if (memory.sweepAt > 0 && director.first('poke2', t >= memory.sweepAt + 2.05 && free(fight))) start(fight, 'poke');
        return input;
      },
    };
  },
};

/** The neutral preview: the selected pair stands and walks, nothing is staged, the counters stay quiet (#515). */
const preview: Scenario = {
  id: 'preview',
  label: 'Нейтральный прогон',
  note: 'Стойка и ходьба выбранной пары без нокдаунов и сценариев давления: лаборатория показывает настоящих бойцов, когда авторский сценарий им недоступен.',
  requires: {},
  duration: 4.2,
  run(variant, policy, lineup = DEFAULT_LINEUP, fighters = FIGHTERS) {
    const fight = arena(variant, policy, lineup, 600, 900, false, fighters);
    return {
      fight,
      tick(): Input {
        // The walks ride the voluntary gate: a fighter without the grant keeps his stance.
        const input = idleInput();
        return fight.time >= .4 && fight.time < 1.7 ? { ...input, right: true }
          : fight.time >= 2.2 && fight.time < 3.4 ? { ...input, left: true } : input;
      },
    };
  },
};

export const scenarios: Scenario[] = [wake, meaty, forced, ai, wall, preview];

/** The fallback target for an incompatible lineup: the selected pair stays visible (#515). */
export function neutralScenario(): Scenario {
  return scenarios.find(s => s.id === NEUTRAL_SCENARIO_ID)!;
}

export interface Observation {
  scenario: string; variant: Variant;
  /** Fight time of the knockdown hit, of the rise start and of the first free step after it. */
  knockdownAt: number | null; riseAt: number | null; readyAt: number | null;
  /** The rise began at the limit while down was still held. */
  forced: boolean;
  hits: number; damage: number; hitAt: number[]; blocks: number;
  /** Worker attacks that ended without touching the hero after the knockdown. */
  whiffs: number;
  answer: 'hit' | 'block' | 'none';
}
/** Runs one scenario variant to its end and measures what the hero could and could not do. */
export function observe(scenario: Scenario, variant: Variant, policy: GetupPolicy, ticks = Math.round(scenario.duration / STEP), lineup: LabLineup = DEFAULT_LINEUP, fighters: FighterRegistry = FIGHTERS): Observation {
  const lab = scenario.run(variant, policy, lineup, fighters), fight = lab.fight;
  const result: Observation = { scenario: scenario.id, variant, knockdownAt: null, riseAt: null, readyAt: null, forced: false, hits: 0, damage: 0, hitAt: [], blocks: 0, whiffs: 0, answer: 'none' };
  for (let tick = 0; tick < ticks; tick++) {
    const before = fight.getup.state?.phase, lying = fight.player.reaction === 'down', input = lab.tick();
    stepFight(fight, input, STEP);
    if (result.knockdownAt === null && !lying && fight.player.reaction === 'down') result.knockdownAt = fight.time;
    if (before !== 'getup' && fight.getup.state?.phase === 'getup' && result.riseAt === null) { result.riseAt = fight.time; result.forced = !!input.down; }
    if (result.knockdownAt !== null && result.readyAt === null && standing(fight)) result.readyAt = fight.time;
    for (const event of fight.events) {
      if (event.type === 'hit' && event.target === 'player') { result.hits++; result.damage += event.power; result.hitAt.push(fight.time); }
      if (event.type === 'block' && event.target === 'player') result.blocks++;
      if (event.type === 'miss' && event.target === 'worker' && result.knockdownAt !== null) result.whiffs++;
      if (result.readyAt !== null && event.target === 'worker' && (event.type === 'hit' || event.type === 'block') && result.answer === 'none') result.answer = event.type;
    }
  }
  return result;
}
export const observeAll = (scenario: Scenario, policy: GetupPolicy, lineup: LabLineup = DEFAULT_LINEUP, fighters: FighterRegistry = FIGHTERS): Observation[] =>
  (['approved', 'normal', 'delayed'] as const).map(variant => observe(scenario, variant, policy, undefined, lineup, fighters));

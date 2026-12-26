import { FightSession } from './model.ts';
import { createFightState } from './state.ts';
import { trainingBoundary } from './lessons.ts';
import { stageFreePracticeMarks } from './training-controls.ts';
import { FIGHTERS, type FighterRegistry } from './fighters.ts';
import type { CharacterId, Fight, FightView } from './types.ts';

/**
 * Free practice (#285): one live training session against a dummy seat, with the
 * composition chosen from the registered fighters (#513). The model layer owns
 * the fresh session shape, the safe-boundary rule and the deferred-arrangement
 * bookkeeping; the practice page only reads the view and calls the narrow
 * session operations.
 */

/** Who trains and who holds the dummy seat; both come from the registered fighters. */
export interface FreePracticeMatchup { player: CharacterId; dummy: CharacterId }

/**
 * A fresh free session: training semantics, an AI dummy seat, no round limit and
 * no ending. Every registered fighter stages in either place; the CPU dummy runs
 * its own declared policy or the generic neutral default. A defensive recipe the
 * dummy seat cannot hold still stages — the recipe verifies its requirements at
 * execution and resolves the unsupported choice to the shared idle fallback
 * (#513), so an ability-less fighter never breaks the session.
 */
export function prepareFreePractice(matchup: FreePracticeMatchup, dummy: Fight['training']['dummy'], fighters: FighterRegistry = FIGHTERS): Fight {
  const state = createFightState('street', true, {
    p1: matchup.player, p2: matchup.dummy, controllers: { p1: 'human', p2: 'ai' },
  }, fighters);
  new FightSession('street', true, state, undefined, undefined, fighters);
  state.phase = 'fighting'; state.resume = 'fighting'; state.countdown = 0; state.time = 0;
  state.training.dummy = dummy; state.training.firstHit = false; state.training.gap = false;
  stageFreePracticeMarks(state, false);
  return state;
}

/**
 * Safe free-practice boundary: the training exchange boundary plus a dead sky.
 * Vitals restore and a requested staging wait for it, so a flying clod or a live
 * face stun is never cut mid-flight.
 */
export function freePracticeBoundary(fight: FightView): boolean {
  return trainingBoundary(fight)
    && fight.dirtFlick.active.length === 0
    && !fight.dirtFlick.pending.player && !fight.dirtFlick.pending.worker
    && !fight.dirtFlick.faceStun.player && !fight.dirtFlick.faceStun.worker
    && fight.brickToss.active.length === 0
    && !fight.brickToss.pending.player && !fight.brickToss.pending.worker
    && fight.stool.active.length === 0 && !fight.stool.ground.player && !fight.stool.ground.worker
    && !fight.trolley.wraps.player && !fight.trolley.wraps.worker
    && !fight.umbrellaFlight.slots.player && !fight.umbrellaFlight.slots.worker
    && fight.banditWave.active.length === 0
    && !fight.umbrellaBoomerang.routes.player && !fight.umbrellaBoomerang.routes.worker
    && fight.banditTile.active.length === 0
    && fight.hotSet.groups.player === null && fight.hotSet.groups.worker === null
    && fight.sideThrow.live === null
    && fight.backToMark.live === null;
}

/** The part of the live session the free trainer needs; `session.training` satisfies it. */
export interface FreePracticeRuntime {
  readonly state: FightView;
  readonly training: { restoreVitals(): void; stageFreePractice(swap: boolean): void };
}

/**
 * Free-session bookkeeping kept out of the UI: a requested mark arrangement is
 * applied only at the next safe boundary, and spent vitals come back between
 * completed exchanges. No scoring and no deadline — the fight just keeps running.
 */
export class FreePracticeTrainer {
  private swap = false;
  private pending: boolean | null = null;
  /** Current staged arrangement: `false` — the controlled seat holds the left mark. */
  get swapped(): boolean { return this.swap; }
  /** Asks for a clean re-stage; the argument names the wanted arrangement. */
  request(swap: boolean): void { this.pending = swap; }
  /** Applies requests and vitals restore only at a safe boundary. */
  afterStep(runtime: FreePracticeRuntime): void {
    const fight = runtime.state;
    if (!freePracticeBoundary(fight)) return;
    if (this.pending !== null) {
      this.swap = this.pending;
      this.pending = null;
      runtime.training.stageFreePractice(this.swap);
      return;
    }
    const spent = [fight.player, fight.worker].some(f => f.hp < f.maxHp || f.guard < 100);
    if (spent) runtime.training.restoreVitals();
  }
}

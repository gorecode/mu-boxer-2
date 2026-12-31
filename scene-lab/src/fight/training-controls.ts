import type { CombatContext, FighterId } from './context.ts';
import type { Fighter, Fight } from './types.ts';
import { risingHop, type Attack } from './moves.ts';
import { stoolBackflipHeight } from './grandma-stool.ts';
import { previewUmbrellaFlight, resetUmbrellaFlightState } from './umbrella-flight.ts';
import { previewSkyBelly } from './sky-belly.ts';
import { commandState } from './commands.ts';
import { fighterMoveSeat } from './fighters.ts';
import { idleInput } from './state.ts';
import { freshSequence } from './sequence.ts';
import { resetShotState } from './shot.ts';
import { resetFolderState } from './folder.ts';
import { resetBrickState } from './bricks.ts';
import { resetScreamState } from './scream.ts';
import { resetDogSummonState } from './dog.ts';
import { resetHairWhirlState } from './hair-whirl.ts';
import { resetCooldownState } from './cooldowns.ts';
import { resetUmbrellaState } from './umbrella.ts';
import { resetUmbrellaBoomerangState } from './umbrella-boomerang.ts';
import { resetTrolleyState } from './trolley.ts';
import { STEP_SECONDS } from './time.ts';
import type { LessonAttempt } from './lessons.ts';
import { resetBanditTileState } from './bandit-floor-tile.ts';
import { resetHotSetState } from './hot-set.ts';
import { resetSideThrowState } from './bandit-side-throw.ts';
import { resetBackToMarkState } from './angelika-back-to-mark.ts';
import { clearBlindness } from './angelika-starlight.ts';
import { resetLastDanceState } from './angelika-last-dance.ts';
import { resetBanditNineCanState } from './bandit-nine-can.ts';

/** Explicit staging parameters of free practice (#285); the code is their only home. */
export const FREE_PRACTICE_MARK_X = 600;
/** Matches the combo lesson's mark: basic strikes land from the marks without closing first. */
export const FREE_PRACTICE_GAP = 230;

/** Authoring operations over the owning session; UI never receives mutable fighters. */
export class TrainingControls {
  private readonly context: CombatContext;
  private readonly requireAlive: () => void;
  constructor(context: CombatContext, requireAlive: () => void) { this.context = context; this.requireAlive = requireAlive; }
  beforeLessonStep(attempt: LessonAttempt): void {
    this.requireAlive();
    if (!this.context.state.training.enabled) throw new Error('Requires training');
    attempt.beforeStep(this.context.state);
  }
  setDummy(dummy: Fight['training']['dummy']): void {
    this.requireAlive();
    if (!['idle', 'guard', 'after-hit', 'cpu'].includes(dummy)) throw new RangeError('Unknown training dummy');
    const s = this.context.state;
    if (!s.training.enabled) throw new Error('Requires training');
    // The CPU mode accepts every registered fighter (#513): the session runs the
    // seat's own named policy, or the generic neutral default without one.
    // A fresh dummy stance starts without a stale sequence budget (#818).
    s.p2.sequence = freshSequence();
    resetSideThrowState(s);
    resetBackToMarkState(s);
    clearBlindness(s);
    resetLastDanceState(s);
    s.training.dummy = dummy; s.training.firstHit = false; s.training.gap = false; s.transfer = null;
    const droppedStoolAction = s.worker.action?.kind === 'grandmaStoolBackflip';
    const droppedFlightAction = s.worker.action?.kind === 'grandmaUmbrellaFlight' || s.worker.action?.kind === 'banditSkyBelly';
    delete s.worker.interruptedKickPose;
    Object.assign(s.worker, { action: null, reaction: null, stun: 0, stop: 0, blocking: false, crouch: false, lowHurt: false, sliderJabReact: false, dash: null, dashCooldown: 0 });
    if (droppedStoolAction) { s.worker.y = 0; s.worker.vy = 0; s.stool.ground.worker = null; }
    if (droppedFlightAction) { s.worker.y = 0; s.worker.vy = 0; s.umbrellaFlight.slots.worker = null; }
  }
  previewAction(kind: Attack, index: number): void {
    this.requireAlive();
    const s = this.context.state, m = this.context.moves[kind];
    if (!s.training.enabled || s.phase !== 'fighting') throw new Error('Requires active training');
    if (!m || !Number.isInteger(index) || !m.cels[index]) throw new RangeError('Unknown move phase');
    // Ownership, not the move family (#511): the preview stages the move on the
    // seat whose occupant declares it, and refuses a move nobody in the lineup
    // executes instead of freezing an idle-only fighter into foreign art.
    const seat = fighterMoveSeat(s.match, kind, this.context.fighters);
    if (!seat) throw new RangeError(`No fighter in the current lineup owns the move "${kind}"`);
    const actorId: FighterId = seat === 'p2' ? 'worker' : 'player';
    this.context.state.commands = commandState(); this.context.state.comboQueue = []; this.context.state.buffered = null; this.context.state.held = idleInput();
    const time = m.cels.slice(0, index).reduce((sum, c) => sum + c.duration, 0);
    for (const [i, f] of [s.player, s.worker].entries()) {
      delete f.interruptedKickPose;
      Object.assign(f, { x: i ? 900 : kind === 'shove' ? 700 : kind === 'dirtFlick' ? 250 : 600, y: 0, vy: 0, facing: i ? -1 : 1, action: null, reaction: null, stun: 0, stop: 0, hurt: 0, invulnerable: 0, knockback: 0, velocity: 0, walk: null, dodge: 0, dash: null, dashCooldown: 0, blocking: false, crouch: false, lowHurt: false, sliderJabReact: false });
    }
    // The preview owns the whole stage: both seats leave their sequence budgets with it (#818).
    s.sequence = freshSequence(); s.p2.sequence = freshSequence();
    const actor = this.context.fighter(actorId);
    // The preview owns the whole stage: a leftover clod must not block the ranged launch or keep flying from an old scene.
    const dirt = s.dirtFlick;
    dirt.pending.player = null; dirt.pending.worker = null;
    dirt.active.length = 0; dirt.faceStun.player = null; dirt.faceStun.worker = null;
    const st = this.context.state.stool;
    st.ground.player = null; st.ground.worker = null; st.active.length = 0;
    s.banditWave.active.length = 0;
    resetBanditTileState(s);
    resetHotSetState(s);
    resetSideThrowState(s);
    resetBackToMarkState(s);
    clearBlindness(s);
    resetLastDanceState(s);
    resetTrolleyState(s);
    resetUmbrellaFlightState(s);
    resetUmbrellaBoomerangState(s);
    actor.action.play(kind, { time: time + (kind === 'spin' && index === 1 ? m.active * .2 : Math.min(STEP_SECONDS, m.cels[index].duration / 2)) });
    if (kind === 'rising') actor.state.y = risingHop(actor.state.action!.time, this.context.moves);
    if (kind === 'grandmaStoolBackflip') actor.state.y = stoolBackflipHeight(actor.state.action!.time);
    if (kind === 'grandmaUmbrellaFlight') previewUmbrellaFlight(s, actorId, actor.state.action!.time, this.context.moves);
    if (kind === 'banditSkyBelly') previewSkyBelly(s, actorId, actor.state.action!.time, this.context.moves);
    if (kind === 'ram' && index >= 2) Object.assign(actor.state.action!, { contacts: [0], connected: true, result: 'hit', opening: 'hit' });
    s.training.dummy = 'idle'; s.training.firstHit = false; s.training.gap = false; s.transfer = null;
    s.combo = 0; s.comboActive = false; s.comboDamage = 0; s.series = []; s.linkDelay = 0; s.hitstop = 0; s.events = [];
  }
  restoreVitals(): void {
    this.requireAlive();
    if (!this.context.state.training.enabled || this.context.state.phase !== 'fighting') throw new Error('Requires active training');
    for (const f of [this.context.fighter('player'), this.context.fighter('worker')]) { f.vitality.restore(); f.defense.restore(); }
    const s = this.context.state;
    // A practice reset returns both seats to a fresh exchange: the sequence budgets clear with it (#818).
    s.sequence = freshSequence(); s.p2.sequence = freshSequence();
    s.training.firstHit = false; s.training.gap = false; s.combo = 0; s.comboActive = false; s.comboDamage = 0;
    s.banditWave.active.length = 0;
    resetBanditTileState(s);
    resetHotSetState(s);
    resetSideThrowState(s);
    resetBackToMarkState(s);
    clearBlindness(s);
    resetLastDanceState(s);
  }
  /**
   * Safe reset of the dummy seat's input runtime only (seat p2: commands, queue, buffer,
   * held, series). The player seat keeps its own commands and buffer; use it after dummy
   * playback stops or loops off (#291) so no recorded held direction survives.
   */
  clearDummyInput(): void {
    this.requireAlive();
    const s = this.context.state;
    if (!s.training.enabled) throw new Error('Requires training');
    s.p2.commands = commandState(); s.p2.comboQueue = []; s.p2.buffered = null; s.p2.held = idleInput(); s.p2.series = []; s.p2.linkDelay = 0;
  }
  /**
   * Narrow scenario entry for the dirt clod (#259): the release window starts for the given fighter.
   * Works in any fighting-phase session — headless fixtures verify ending behavior on real HP —
   * while the fight catalog gains the action itself in #261.
   */
  launchDirtFlick(owner: FighterId): void {
    this.requireAlive();
    if (this.context.state.phase !== 'fighting') throw new Error('Requires an active fight');
    this.context.projectiles.launch(owner);
  }
  /**
   * Narrow scenario entry for the queue barrier (#1037): the cast window arms
   * for the given fighter, so headless fixtures can verify the barrier's
   * warning, contact and fade lifecycle on real HP.
   */
  launchQueue(owner: FighterId): void {
    this.requireAlive();
    if (this.context.state.phase !== 'fighting') throw new Error('Requires an active fight');
    this.context.projectiles.launchQueueForAction(owner, 0);
  }
  /** Puts both fighters back on the exercise marks without rebuilding the session. */
  stageExchange(gap: number, openingHand?: Fight['lightHand']): void {
    this.requireAlive();
    const s = this.context.state;
    if (!s.training.enabled || s.phase !== 'fighting') throw new Error('Requires active training');
    if (!Number.isFinite(gap) || gap <= 0) throw new RangeError('Unknown exercise gap');
    if (openingHand) s.lightHand = openingHand;
    delete s.player.interruptedKickPose;
    delete s.worker.interruptedKickPose;
    Object.assign(s.player, { x: 600, y: 0, vy: 0, facing: 1, velocity: 0, walk: null, knockback: 0, action: null, reaction: null, stun: 0, stop: 0, dash: null, dashCooldown: 0 });
    Object.assign(s.worker, { x: 600 + gap, y: 0, vy: 0, facing: -1, velocity: 0, walk: null, knockback: 0, action: null, reaction: null, stun: 0, stop: 0, blocking: false, crouch: false, lowHurt: false, sliderJabReact: false, dash: null, dashCooldown: 0 });
    // A fresh exchange starts with a fresh AI memory (#407): history and the prepared answer reset with the marks.
    s.brain.history.length = 0; s.brain.prepared = null; s.brain.hitSeq = 0;
    s.sequence = freshSequence(); s.p2.sequence = freshSequence();
    resetSideThrowState(s);
    resetBackToMarkState(s);
    clearBlindness(s);
    resetLastDanceState(s);
    s.transfer = null; s.getup.state = null; s.hitstop = 0;
  }
  /**
   * Free practice (#285): re-stages both fighters on the marks and clears every
   * exchange tail, vitals included. Only a safe boundary may call it.
   */
  stageFreePractice(swap: boolean): void {
    this.requireAlive();
    const s = this.context.state;
    if (!s.training.enabled || s.phase !== 'fighting') throw new Error('Requires active training');
    stageFreePracticeMarks(s, swap);
    this.restoreVitals();
  }
}

/**
 * Puts both fighters back on the free-practice marks without rebuilding the session.
 * The controlled seat owns the left mark unless swapped. Every tail of the finished
 * exchange dies here: buffers, command history, series, combo counters, knockdown
 * and transfer, hitstop and the whole dirt-clod sky. Exported for the fresh free
 * session factory, which stages the same marks before its first step.
 */
export function stageFreePracticeMarks(s: Fight, swapped: boolean): void {
  const left: { x: number; facing: 1 | -1 } = { x: FREE_PRACTICE_MARK_X, facing: 1 };
  const right: { x: number; facing: 1 | -1 } = { x: FREE_PRACTICE_MARK_X + FREE_PRACTICE_GAP, facing: -1 };
  const marks: Array<[Fighter, typeof left]> = [
    [s.player, swapped ? right : left],
    [s.worker, swapped ? left : right],
  ];
  for (const [f, mark] of marks) {
    delete f.interruptedKickPose;
    Object.assign(f, { ...mark, y: 0, vy: 0, velocity: 0, walk: null, knockback: 0,
      action: null, reaction: null, stun: 0, stop: 0, hurt: 0, invulnerable: 0, guardDelay: 0,
      blocking: false, crouch: false, lowHurt: false, sliderJabReact: false, dodge: 0, dodgeCooldown: 0, dodgeDirection: 0, dash: null, dashCooldown: 0 });
  }
  s.commands = commandState(); s.p2.commands = commandState();
  s.held = idleInput(); s.p2.held = idleInput();
  s.comboQueue = []; s.buffered = null; s.series = []; s.linkDelay = 0;
  s.combo = 0; s.comboTime = 0; s.comboDamage = 0; s.comboActive = false;
  s.p2.comboQueue = []; s.p2.buffered = null; s.p2.series = []; s.p2.linkDelay = 0;
  s.p2.combo = 0; s.p2.comboTime = 0; s.p2.comboDamage = 0; s.p2.comboActive = false;
  s.sequence = freshSequence(); s.p2.sequence = freshSequence();
  resetSideThrowState(s);
  resetBackToMarkState(s);
  clearBlindness(s);
  resetLastDanceState(s);
  s.transfer = null; s.getup.state = null; s.p2.getup.state = null; s.hitstop = 0;
  // A fresh exchange starts with a fresh AI memory (#407): history and the prepared answer reset with the marks.
  s.brain.history.length = 0; s.brain.prepared = null; s.brain.hitSeq = 0;
  s.dirtFlick.pending.player = null; s.dirtFlick.pending.worker = null;
  s.dirtFlick.active.length = 0;
  s.dirtFlick.faceStun.player = null; s.dirtFlick.faceStun.worker = null;
  s.stool.ground.player = null; s.stool.ground.worker = null; s.stool.active.length = 0;
  s.banditWave.active.length = 0;
    resetBanditTileState(s);
  resetHotSetState(s);
  resetBanditNineCanState(s);
  resetShotState(s);
  resetFolderState(s);
  resetBrickState(s);
  resetScreamState(s);
  resetDogSummonState(s);
  resetHairWhirlState(s);
  resetSideThrowState(s);
  resetBackToMarkState(s);
  clearBlindness(s);
  resetLastDanceState(s);
  resetCooldownState(s);
  resetUmbrellaState(s);
  resetUmbrellaBoomerangState(s);
  resetTrolleyState(s);
  s.training.firstHit = false; s.training.gap = false;
}

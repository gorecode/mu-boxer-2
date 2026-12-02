import { commandState } from './commands.ts';
import { canWalk, walkStride } from './boxer-animation.ts';
import { createMoveCatalog, snapshotCels, editCel, freeze, moves as baselineMoves, type Attack, type Cel, type MoveCatalog, type CelsSnapshot } from './moves.ts';
import { validateCelsSnapshot } from './profile.ts';
import { TrainingControls } from './training-controls.ts';
import { STEP_SECONDS, validateStep } from './time.ts';
import { copyFightInput, heldInput, type FightInput } from './control-input.ts';
import { createFightState, idleInput } from './state.ts';
import type { Difficulty } from './difficulty.ts';
import type { Fight, FightEvent, Input, FightView } from './types.ts';
import type { CombatContext, FighterId } from './context.ts';
import { FighterEntity } from './fighter.ts';
import { PlayerCommandSource } from './player-controller.ts';
import { WorkerBrain } from './worker-brain.ts';
import { ContactResolver } from './contacts.ts';
import { RoundLifecycle } from './round.ts';

export type { DeepReadonly, FightView } from './types.ts';

/** Owns one simulation and its fixed phase order. State is the serializable DTO shared by its components. */
export class FightSession {
  private readonly mutable: Fight;
  get state(): FightView { return this.mutable; }
  readonly training: TrainingControls;
  private definitions: MoveCatalog;
  get moves(): MoveCatalog { return this.definitions; }
  private readonly player: FighterEntity;
  private readonly worker: FighterEntity;
  private readonly commands: PlayerCommandSource;
  private readonly brain: WorkerBrain;
  private readonly contacts: ContactResolver;
  private readonly round: RoundLifecycle;
  private disposed = false;
  constructor(difficulty: Difficulty = 'street', training = false, state?: Fight, catalog?: MoveCatalog) {
    this.mutable = state ?? createFightState(difficulty, training);
    this.definitions = catalog ? freeze(createMoveCatalog(validateCelsSnapshot(snapshotCels(catalog)))) : baselineMoves;
    const stateOf = () => this.mutable, movesOf = () => this.moves, contactsOf = () => this.contacts;
    const context: CombatContext = {
      get state() { return stateOf(); }, get moves() { return movesOf(); },
      fighter: id => this.fighter(id), get contacts() { return contactsOf(); },
      emit: (type, target, power) => this.emit(type, target, power),
    };
    this.player = new FighterEntity('player', this.mutable.player, context);
    this.worker = new FighterEntity('worker', this.mutable.worker, context);
    this.commands = new PlayerCommandSource(context); this.brain = new WorkerBrain(context);
    this.contacts = new ContactResolver(context); this.round = new RoundLifecycle(context);
    this.training = new TrainingControls(context, () => this.alive());
    sessions.set(this.mutable, { session: this, player: this.mutable.player, worker: this.mutable.worker });
  }
  private fighter(id: FighterId): FighterEntity { return id === 'player' ? this.player : this.worker; }
  private emit(type: FightEvent['type'], target: FighterId, power = 0): void {
    const f = this.mutable[target]; this.mutable.events.push({ type, target, x: f.x, y: f.y, power });
  }
  private alive(): void { if (this.disposed) throw new Error('FightSession is disposed'); }
  start(): void { this.alive(); if (this.mutable.phase === 'menu') this.mutable.phase = 'countdown'; }
  clearInput(): void {
    this.alive();
    const s = this.mutable;
    s.commands = commandState(); s.comboQueue = []; s.buffered = null; s.held = idleInput(); s.series = []; s.linkDelay = 0;
  }
  pause(): void {
    this.alive(); const s = this.mutable;
    if (s.phase === 'fighting' || s.phase === 'countdown' || s.phase === 'ending') {
      s.resume = s.phase; s.phase = 'paused'; this.clearInput();
      for (const f of [s.player, s.worker]) { f.blocking = false; f.velocity = 0; }
    }
  }
  resume(): void { this.alive(); if (this.mutable.phase === 'paused') this.mutable.phase = this.mutable.resume; }
  /** Practice hosts: leave an attempt without a fight outcome; the next start prepares a fresh fight. */
  halt(): void {
    this.alive(); const s = this.mutable;
    if (s.phase === 'fighting' || s.phase === 'countdown') { s.phase = 'menu'; this.clearInput(); }
  }
  profile(): CelsSnapshot { return snapshotCels(this.moves); }
  applyProfile(snapshot: CelsSnapshot): void {
    this.alive();
    const validated = validateCelsSnapshot(snapshot);
    this.definitions = freeze(createMoveCatalog(validated));
  }
  editCel(kind: Attack, index: number, patch: Partial<Pick<Cel, 'duration' | 'pose' | 'hit'>>): void {
    this.alive();
    const next = createMoveCatalog(this.profile()); editCel(kind, index, patch, next); this.applyProfile(snapshotCels(next));
  }
  resetProfile(): void { this.alive(); this.applyProfile(snapshotCels(baselineMoves)); }
  view(): FightView { return this.mutable; }
  dispose(): void { if (this.disposed) return; this.clearInput(); this.mutable.events = []; this.disposed = true; }
  stepFrame(frame: FightInput): void {
    this.alive();
    const input = copyFightInput(frame);
    this.advance(heldInput(input), STEP_SECONDS, () => this.commands.sample(input, STEP_SECONDS));
  }
  step(input: Input, dt: number): void {
    this.advance(input, dt, () => this.commands.sampleLegacy(input, dt));
  }
  private advance(input: Input, dt: number, sample: () => void): void {
    this.alive();
    const s = this.mutable;
    validateStep(dt);
    s.events = [];
    if (!dt || s.phase === 'menu' || s.phase === 'paused' || s.phase === 'win' || s.phase === 'loss' || s.phase === 'draw') return;
    if (s.phase === 'ending') { this.round.stepEnding(dt); return; }
    if (s.phase === 'countdown') {
      s.countdown = Math.max(0, s.countdown - dt);
      if (!s.countdown) { s.phase = 'fighting'; this.emit('start', 'player'); }
      return;
    }
    sample();
    const beforeWalk = s.player.x, frozen = s.hitstop > 0;
    s.hitstop = Math.max(0, s.hitstop - dt);
    if (!frozen) { s.time += dt; if (!s.training.enabled) s.remaining = Math.max(0, s.remaining - dt); s.comboTime = Math.max(0, s.comboTime - dt); }
    const playerReady = this.player.step(dt), workerReady = this.worker.step(dt);
    if (s.worker.stun <= 0 && s.worker.stop <= 0) s.comboActive = false;
    if (playerReady) this.commands.act(input, dt);
    if (workerReady) this.brain.step(dt);
    this.contacts.separate();
    if (playerReady) {
      const p = s.player, delta = p.x - beforeWalk;
      p.walk = canWalk(p) && Math.abs(p.velocity) > 1 && Math.abs(delta) > 1e-9
        ? (((p.walk ?? 0) + delta * p.facing) % walkStride + walkStride) % walkStride : null;
    }
    this.contacts.resolve();
    s.hitstop = Math.max(s.player.stop, s.worker.stop);
    this.contacts.separate(); this.round.finish();
    if (!canWalk(s.player) || s.ending) s.player.walk = null;
  }
}

// Legacy function API and DTO-only fixtures rehydrate through this boundary, never inside components.
const sessions = new WeakMap<FightView, { session: FightSession; player: Fight['player']; worker: Fight['worker'] }>();
export function sessionOf(state: FightView): FightSession {
  const binding = sessions.get(state);
  if (binding && binding.player === state.player && binding.worker === state.worker) return binding.session;
  return new FightSession(state.difficulty, state.training.enabled, state as Fight, binding?.session.moves);
}

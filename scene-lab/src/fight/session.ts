import { commandState } from './commands.ts';
import { canWalk, walkStride } from './boxer-animation.ts';
import { createMoveCatalog, snapshotCels, editCel, freeze, moves as baselineMoves, type Attack, type Cel, risingHop, workerAttacks, type MoveCatalog, type CelsSnapshot } from './moves.ts';
import { parseMovesProfile, serializeMovesProfile } from './profile.ts';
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
export class FightSession implements CombatContext {
  readonly state: Fight;
  private definitions: MoveCatalog;
  get moves(): MoveCatalog { return this.definitions; }
  readonly player: FighterEntity;
  readonly worker: FighterEntity;
  readonly commands: PlayerCommandSource;
  readonly brain: WorkerBrain;
  readonly contacts: ContactResolver;
  readonly round: RoundLifecycle;
  private disposed = false;
  constructor(difficulty: Difficulty = 'street', training = false, state?: Fight, catalog?: MoveCatalog) {
    this.state = state ?? createFightState(difficulty, training);
    this.definitions = catalog ? freeze(createMoveCatalog(parseMovesProfile(serializeMovesProfile(snapshotCels(catalog))))) : baselineMoves;
    this.player = new FighterEntity('player', this.state.player, this);
    this.worker = new FighterEntity('worker', this.state.worker, this);
    this.commands = new PlayerCommandSource(this); this.brain = new WorkerBrain(this);
    this.contacts = new ContactResolver(this); this.round = new RoundLifecycle(this);
    sessions.set(this.state, this);
  }
  fighter(id: FighterId): FighterEntity { return id === 'player' ? this.player : this.worker; }
  emit(type: FightEvent['type'], target: FighterId, power = 0): void {
    const f = this.state[target]; this.state.events.push({ type, target, x: f.x, y: f.y, power });
  }
  private alive(): void { if (this.disposed) throw new Error('FightSession is disposed'); }
  start(): void { this.alive(); if (this.state.phase === 'menu') this.state.phase = 'countdown'; }
  clearInput(): void {
    this.alive();
    const s = this.state;
    s.commands = commandState(); s.comboQueue = []; s.buffered = null; s.held = idleInput();
  }
  pause(): void {
    this.alive(); const s = this.state;
    if (s.phase === 'fighting' || s.phase === 'countdown' || s.phase === 'ending') {
      s.resume = s.phase; s.phase = 'paused'; this.clearInput();
      for (const f of [s.player, s.worker]) { f.blocking = false; f.velocity = 0; }
    }
  }
  resume(): void { this.alive(); if (this.state.phase === 'paused') this.state.phase = this.state.resume; }
  profile(): CelsSnapshot { return snapshotCels(this.moves); }
  applyProfile(snapshot: CelsSnapshot): void {
    this.alive();
    const validated = parseMovesProfile(serializeMovesProfile(snapshot));
    this.definitions = freeze(createMoveCatalog(validated));
  }
  editCel(kind: Attack, index: number, patch: Partial<Pick<Cel, 'duration' | 'pose' | 'hit'>>): void {
    this.alive();
    const next = createMoveCatalog(this.profile()); editCel(kind, index, patch, next); this.applyProfile(snapshotCels(next));
  }
  resetProfile(): void { this.alive(); this.applyProfile(snapshotCels(baselineMoves)); }
  setDummy(dummy: Fight['training']['dummy']): void {
    this.alive();
    if (!['idle', 'guard', 'after-hit', 'cpu'].includes(dummy)) throw new RangeError('Unknown training dummy');
    const s = this.state;
    if (!s.training.enabled) throw new Error('Requires training');
    s.training.dummy = dummy; s.training.firstHit = false; s.training.gap = false; s.transfer = null;
    Object.assign(s.worker, { action: null, reaction: null, stun: 0, stop: 0, blocking: false, crouch: false });
  }
  previewAction(kind: Attack, index: number): void {
    this.alive();
    const s = this.state, m = this.moves[kind];
    if (!s.training.enabled || s.phase !== 'fighting') throw new Error('Requires active training');
    if (!m || !Number.isInteger(index) || !m.cels[index]) throw new RangeError('Unknown move phase');
    this.clearInput();
    const time = m.cels.slice(0, index).reduce((sum, c) => sum + c.duration, 0);
    for (const [i, f] of [s.player, s.worker].entries()) {
      Object.assign(f, { x: i ? 900 : kind === 'shove' ? 700 : 600, y: 0, vy: 0, facing: i ? -1 : 1, action: null, reaction: null, stun: 0, stop: 0, hurt: 0, invulnerable: 0, knockback: 0, velocity: 0, walk: null, dodge: 0, blocking: false, crouch: false });
    }
    const actor = workerAttacks.includes(kind) ? s.worker : s.player;
    this.fighter(workerAttacks.includes(kind) ? 'worker' : 'player').action.play(kind, { time: time + (kind === 'spin' && index === 1 ? m.active * .2 : Math.min(1 / 120, m.cels[index].duration / 2)) });
    if (kind === 'rising') actor.y = risingHop(actor.action!.time, this.moves);
    if (kind === 'ram' && index >= 2) Object.assign(actor.action!, { contacts: [0], connected: true, result: 'hit', opening: 'hit' });
    s.training.dummy = 'idle'; s.training.firstHit = false; s.training.gap = false; s.transfer = null;
    s.combo = 0; s.comboActive = false; s.hitstop = 0; s.events = [];
  }
  restoreVitals(): void {
    this.alive();
    if (!this.state.training.enabled || this.state.phase !== 'fighting') throw new Error('Requires active training');
    for (const f of [this.player, this.worker]) { f.vitality.restore(); f.defense.restore(); }
    const s = this.state; s.training.firstHit = false; s.training.gap = false; s.combo = 0; s.comboActive = false;
  }
  view(): FightView { return this.state; }
  dispose(): void { if (this.disposed) return; this.clearInput(); this.state.events = []; this.disposed = true; }
  step(input: Input, dt: number): void {
    this.alive();
    const s = this.state;
    if (!Number.isFinite(dt) || dt < 0 || dt > .05) throw new RangeError('Fight step must be between 0 and 50 ms');
    s.events = [];
    if (!dt || s.phase === 'menu' || s.phase === 'paused' || s.phase === 'win' || s.phase === 'loss' || s.phase === 'draw') return;
    if (s.phase === 'ending') { this.round.stepEnding(dt); return; }
    if (s.phase === 'countdown') {
      s.countdown = Math.max(0, s.countdown - dt);
      if (!s.countdown) { s.phase = 'fighting'; this.emit('start', 'player'); }
      return;
    }
    this.commands.sample(input, dt);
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
const sessions = new WeakMap<Fight, FightSession>();
export function sessionOf(state: Fight): FightSession {
  const session = sessions.get(state);
  if (session && session.player.state === state.player && session.worker.state === state.worker) return session;
  return new FightSession(state.difficulty, state.training.enabled, state, session?.moves);
}

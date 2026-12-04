import { combatData } from './combat-data.ts';
import type { CombatContext } from './context.ts';
import type { Fight, Input, InputEvent, DeepReadonly, PressButton, DirectionFrame } from './types.ts';
import type { Attack } from './moves.ts';
import type { InputTraceReport } from './input-latency.ts';
import { clamp } from './math.ts';
import { heldInput, type FightInput } from './control-input.ts';
import { legacyRequests } from './legacy-input.ts';
import { idleInput, directionFrame } from './state.ts';
import { observeDirections, heavyCommand, lightCommand, kickCommand, rebaseDirections, continuesRecipe, startsRecipe, comboWindup, maxChain } from './commands.ts';
const BUFFER_TIME = combatData.commands.buffer;

/** Mutable per-step trace bookkeeping; the readonly report is computed from it on read. */
interface TraceState {
  started: number | null;
  replaced: number[];
  blocked: number[];
  dropped: { trace: number; reason: string }[];
}

export class PlayerCommandSource {
  private readonly context: CombatContext;
  /** Diagnostic shadow: which latency receipt rode the buffered request and each queued link. */
  private bufferedTrace: number | null = null;
  private queueTraces: Array<number | null> = [];
  private sampleFacing: number | null = null;
  private trace: TraceState = { started: null, replaced: [], blocked: [], dropped: [] };
  constructor(context: CombatContext) { this.context = context; }

  /** How the last consumed sample disposed every traced press; null before the first sample. */
  get lastTrace(): InputTraceReport | null {
    if (this.trace.started === null && !this.trace.replaced.length && !this.trace.blocked.length && !this.trace.dropped.length &&
      this.bufferedTrace === null && !this.queueTraces.length) return null;
    return {
      buffered: this.bufferedTrace,
      queue: this.queueTraces.filter((entry): entry is number => entry !== null),
      started: this.trace.started,
      replaced: [...this.trace.replaced],
      blocked: [...this.trace.blocked],
      dropped: this.trace.dropped.map(drop => ({ ...drop })),
    };
  }

  private dropTrace(trace: number | null, reason: string): void {
    if (trace !== null) this.trace.dropped.push({ trace, reason });
  }

  private replaceTrace(trace: number | null): void {
    if (trace !== null) this.trace.replaced.push(trace);
  }

  /** Begins one consumed sample: fresh trace bookkeeping, stale shadow entries are discarded requests. */
  private beginSample(s: Fight): void {
    this.trace = { started: null, replaced: [], blocked: [], dropped: [] };
    const reason = this.sampleFacing !== null && s.player.facing !== this.sampleFacing ? 'facing' : 'input-cleared';
    if (this.queueTraces.length !== s.comboQueue.length) {
      for (const entry of this.queueTraces) this.dropTrace(entry, reason);
      this.queueTraces = s.comboQueue.map(() => null);
    }
    if ((this.bufferedTrace === null) !== (s.buffered === null)) {
      this.dropTrace(this.bufferedTrace, reason);
      this.bufferedTrace = null;
    }
    this.sampleFacing = s.player.facing;
  }

  private acceptAttack(s: Fight, requested: Attack | 'light' | 'jump' | 'dodge', trace: number | null = null): void {
    if (requested === 'jump' || requested === 'dodge') {
      for (const entry of this.queueTraces) this.dropTrace(entry, 'queue-cleared');
      this.queueTraces = [];
      s.comboQueue = [];
    }
    const a = s.player.action;
    const planned = s.comboQueue.at(-1) ?? (a ? undefined : s.buffered?.kind);
    const kind = requested === 'light' ? planned === 'jab' ? 'cross' : planned === 'cross' ? 'jab' : s.lightHand : requested;
    if (kind === 'jump' || kind === 'dodge') {
      if (s.buffered) this.replaceTrace(this.bufferedTrace);
      s.buffered = { kind, remaining: BUFFER_TIME };
      this.bufferedTrace = trace;
      return;
    }
    // The landed prefix plus the still-planned links; a continuation must extend one recipe.
    const pending: Attack[] = s.buffered && s.buffered.kind !== 'jump' && s.buffered.kind !== 'dodge' ? [s.buffered.kind] : [];
    const prefix: Attack[] = a ? [...s.series, ...s.comboQueue] : [...pending, ...s.comboQueue];
    const slots = maxChain - (a?.chain ?? 0);
    if (prefix.length > 0 && s.comboQueue.length < slots && continuesRecipe(prefix, kind) &&
      (!a || a.result !== 'block' && a.time <= this.context.moves[a.kind].windup + this.context.moves[a.kind].active + combatData.commands.cancelWindow)) {
      s.comboQueue.push(kind);
      this.queueTraces.push(trace);
    } else {
      if (s.buffered) this.replaceTrace(this.bufferedTrace);
      s.buffered = { kind, remaining: BUFFER_TIME };
      this.bufferedTrace = trace;
    }
  }
  private commandFor(s: Fight, button: PressButton, held: Input): Attack | 'light' {
    if (button === 'light') return lightCommand(s.commands, held, s.player.facing, s.time, s.player.y === 0);
    if (button === 'heavy') {
      return heavyCommand(s.commands, { ...held, down: held.down && s.player.y === 0 }, s.player.facing, s.time, s.player.y === 0);
    }
    return kickCommand(s.commands, held, s.player.facing, s.time, s.player.y === 0, button === 'rearKick');
  }
  private frameInput(frame: DirectionFrame): Input {
    return { ...idleInput(), ...frame };
  }
  private readEvents(s: Fight, events: readonly DeepReadonly<InputEvent>[], input: Input): number {
    let frame = directionFrame(input);
    let sampled = false;
    let accepted = 0;
    for (const event of events) {
      if (event.type === 'directions') {
        frame = event.frame;
        observeDirections(s.commands, this.frameInput(frame), s.player.facing, s.time);
        sampled = true;
        continue;
      }
      if (frame.block) {
        if (event.trace !== undefined) this.trace.blocked.push(event.trace);
        continue;
      }
      this.acceptAttack(s, event.type === 'press' ? this.commandFor(s, event.button, this.frameInput(frame)) : event.kind, event.trace ?? null);
      accepted++;
    }
    if (sampled && (frame.left !== input.left || frame.right !== input.right || frame.down !== input.down ||
      frame.up !== !!input.up || frame.block !== input.block)) {
      observeDirections(s.commands, input, s.player.facing, s.time);
    }
    return accepted;
  }
  private prepare(input: Input, dt: number): void {
    const s = this.context.state;
    rebaseDirections(s.commands, input, s.player.facing);
    if (s.buffered && s.player.stop <= 0) {
      s.buffered.remaining -= dt;
      if (s.buffered.remaining <= 0) {
        this.dropTrace(this.bufferedTrace, 'buffer-expired');
        this.bufferedTrace = null;
        s.buffered = null;
      }
    }
    const a = s.player.action;
    if (!a) s.series = [];
    if (input.block || s.player.stun > 0 || s.player.reaction ||
      a && (a.result === 'block' || a.time > this.context.moves[a.kind].windup + this.context.moves[a.kind].active + combatData.commands.cancelWindow) ||
      !a && !s.buffered) {
      if (s.comboQueue.length) for (const entry of this.queueTraces) this.dropTrace(entry, 'queue-cleared');
      this.queueTraces = [];
      s.comboQueue = [];
    }
  }
  sample(frame: FightInput, dt: number): void {
    const input = heldInput(frame), s = this.context.state;
    this.beginSample(s);
    this.prepare(input, dt);
    this.consume(frame, input);
    s.held = input;
  }
  private consume(frame: FightInput, input: Input): void {
    const s = this.context.state;
    const accepted = this.readEvents(s, frame.events, input);
    if (frame.dodge) this.acceptAttack(s, 'dodge');
    else if (!accepted && frame.jump) this.acceptAttack(s, 'jump');
  }
  sampleLegacy(input: Input, dt: number): void {
    const s = this.context.state;
    this.beginSample(s);
    this.prepare(input, dt);
    if (input.events) {
      this.consume({ held: directionFrame(input), events: input.events,
        jump: input.jump && !s.held.jump, dodge: !!input.dodge && !s.held.dodge }, input);
    } else {
      observeDirections(s.commands, input, s.player.facing, s.time);
      for (const kind of legacyRequests(s, input, button => this.commandFor(s, button, input))) this.acceptAttack(s, kind);
    }
    s.held = { ...input, events: undefined };
  }
  /** Starts the rising animation of the hero: hittable with a crouching profile, without control. */
  private beginRise(s: Fight): void {
    const state = s.getup.state!;
    state.phase = 'getup'; state.progress = 0; s.player.reaction = 'getup';
  }
  /** Advances the experimental knockdown → delay/getup → ready sequence; true while the hero has no control. */
  private stepGetup(s: Fight, input: Input, dt: number): boolean {
    const p = s.player, policy = s.getup.policy, state = s.getup.state;
    if (!state) return false;
    if (!policy || p.hp <= 0 || s.ending || p.reaction !== 'down' && p.reaction !== 'getup') { s.getup.state = null; return false; }
    if (state.phase === 'airborne') return true;
    if (state.phase === 'down') {
      if (state.landing !== null && s.time - state.landing <= policy.window && input.down) state.armed = true;
      if (p.stun > 0 || p.y > 0) return true;
      if (state.armed && input.down) { state.phase = 'delay'; state.deadline = s.time + policy.max; return true; }
      this.beginRise(s); return true;
    }
    if (state.phase === 'delay') {
      if (input.down && (state.deadline === null || s.time < state.deadline)) return true;
      this.beginRise(s); return true;
    }
    state.progress = Math.min(1, state.progress + dt / policy.getup);
    if (state.progress < 1 - 1e-9) return true;
    s.getup.state = null; p.reaction = null;
    return false;
  }
  act(input: Input, dt: number): void {
    const s = this.context.state;
    const p = s.player;
    if (this.stepGetup(s, input, dt)) { p.blocking = false; p.crouch = false; return; }
    if (p.stun > 0 || p.reaction) { p.blocking = p.reaction === 'guard' && input.block && p.y === 0; if (p.reaction !== 'guard') p.crouch = false; return; }
    p.crouch = input.down && p.y === 0;
    p.blocking = input.block && p.y === 0 && !p.action;
    s.linkDelay = Math.max(0, s.linkDelay - dt);
    if (p.dodge > 0) { p.blocking = false; p.crouch = false; this.context.fighter('player').motion.move(p.dodgeDirection * 500, dt); return; }
    const queued = !!p.action && s.comboQueue.length > 0;
    const requested = queued ? s.comboQueue[0] : s.buffered?.kind;
    if (requested && !p.blocking) {
      if (requested === 'dodge') {
        if (p.y === 0 && !p.action && p.dodgeCooldown <= 0) {
          p.dodge = .18; p.dodgeCooldown = .65; p.dodgeDirection = -p.facing; p.invulnerable = Math.max(p.invulnerable, .08);
          p.crouch = false; s.buffered = null;
        }
      } else if (requested === 'jump') {
        if (p.y === 0 && !p.action) {
          p.vy = 950; p.y = .1; p.crouch = false; this.context.emit('jump', 'player'); s.buffered = null;
        }
      } else if (p.y === 0 || !['long', 'overhand', 'backfist', 'ram', 'counter', 'rising', 'leadKick', 'rearKick', 'doublePiston', 'heelSlide', 'crouchKick', 'crouchSweep'].includes(requested)) {
        const a = p.action;
        const cancel = a?.result === 'hit' && a.time <= this.context.moves[a.kind].windup + this.context.moves[a.kind].active + combatData.commands.cancelWindow &&
          (a.chain ?? 0) < maxChain && s.linkDelay === 0 && s.series.length > 0 && continuesRecipe(s.series, requested);
        if (!a || cancel) {
          const chain = cancel && a ? (a.chain ?? 0) + 1 : 0;
          const lunge = requested === 'upper' || requested === 'rising' ? 0 : cancel && p.y === 0 && s.worker.y === 0 && (s.worker.x - p.x) * p.facing > 0
            ? clamp(Math.abs(s.worker.x - p.x) + Math.abs(s.worker.knockback) / 12 - this.context.moves[requested].range + 45, 24, 120)
            : requested === 'long' && p.y === 0 && (s.worker.x - p.x) * p.facing > 0
              ? clamp(Math.abs(s.worker.x - p.x) - 220, 0, 110)
              : 0;
          if (requested === 'jab' || requested === 'cross') s.lightHand = requested === 'jab' ? 'cross' : 'jab';
          const hand = requested === 'heavy' ? s.heavyHand : undefined;
          if (requested === 'heavy') {
            s.heavyHand = s.heavyHand === 'left' ? 'right' : 'left';
          }
          if (chain === 0) s.series = startsRecipe([requested]) ? [requested] : [];
          else s.series = [...s.series, requested];
          // A continuation enters mid-windup: its linked startup replaces the ordinary one, the poses stay the same.
          const lead = chain > 0 ? comboWindup(requested) : undefined;
          const time = lead === undefined ? 0 : Math.max(0, this.context.moves[requested].windup - lead);
          this.context.fighter('player').action.play(requested, { chain, lunge, time, ...(hand ? { hand } : {}) });
          const startedTrace = queued ? this.queueTraces[0] ?? null : this.bufferedTrace;
          if (queued) {
            s.comboQueue.shift();
            this.queueTraces.shift();
          }
          if (this.bufferedTrace !== null) {
            // The buffered slot is consumed by this start or taken over by the queued link.
            if (queued) this.dropTrace(this.bufferedTrace, 'queued-start');
            this.bufferedTrace = null;
          }
          if (startedTrace !== null) this.trace.started = startedTrace;
          s.buffered = null;
        }
      }
    }
    if (p.action?.kind === 'rising' || p.action?.kind === 'leadKick' || p.action?.kind === 'rearKick' || p.action?.kind === 'doublePiston') p.crouch = false;
    if (p.action?.kind === 'crouchKick' || p.action?.kind === 'crouchSweep') p.crouch = true;
    if (p.action?.kind === 'heelSlide') { this.context.fighter('player').motion.slide(dt); return; }
    if (p.action?.kind === 'ram' || p.action?.kind === 'counter') {
      p.crouch = false;
      const a = p.action, cels = this.context.moves[a.kind].cels;
      const end = (index: number) => cels.slice(0, index).reduce((sum, c) => sum + c.duration, 0);
      const progress = (t: number, from: number, to: number) => clamp((t - from) / (to - from), 0, 1);
      const offset = (t: number) => a.kind === 'counter'
        ? -80 * progress(t, 0, end(1)) + 160 * progress(t, end(1), end(3)) + 100 * progress(t, end(5), end(7))
        : 250 * progress(t, end(1), end(2)) + (a.opening === 'hit' ? 190 * progress(t, end(2), end(6)) : 0) + (a.contacts?.includes(0) ? 27 * progress(t, end(3), end(4)) : 0);
      const before = p.x, delta = offset(a.time) - offset(Math.max(0, a.time - dt));
      this.context.fighter('player').motion.move(p.facing * delta / dt, dt);
      if (a.kind === 'ram' && a.opening === 'hit' && !a.contacts?.includes(1) && s.worker.stop <= 0 && s.worker.stun > 0 && s.worker.reaction !== 'down') {
        const push = 190 * (progress(a.time, end(2), end(6)) - progress(Math.max(0, a.time - dt), end(2), end(6)));
        this.context.fighter('worker').motion.move(p.facing * Math.min(push, Math.max(0, (p.x - before) * p.facing)) / dt, dt);
      }
      return;
    }
    const direction = Number(input.right) - Number(input.left);
    const stepTime = (p.action?.chain ?? 0) > 0 ? .08 : p.action?.kind === 'long' ? .16 : .12;
    // A continuation starts mid-windup; its lunge still spans the full step window from that start.
    const windup = p.action ? this.context.moves[p.action.kind].windup : 0;
    const lead = p.action && (p.action.chain ?? 0) > 0 ? comboWindup(p.action.kind) : undefined;
    const elapsed = p.action ? p.action.time - (lead === undefined ? 0 : Math.max(0, windup - lead)) : 0;
    const follow = p.action && (p.action.lunge ?? 0) > 0 && elapsed < stepTime;
    this.context.fighter('player').motion.move(follow ? p.facing * p.action!.lunge! / stepTime : p.action || p.blocking || p.crouch ? 0 : direction * (p.y > 0 ? 245 : 355),
      follow ? Math.min(dt, stepTime - elapsed) : dt);
  }
}

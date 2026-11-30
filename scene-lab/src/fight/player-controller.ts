import type { CombatContext } from './context.ts';
import type { Fight, Input, InputEvent, PressButton, DirectionFrame } from './types.ts';
import type { Attack } from './moves.ts';
import { clamp } from './math.ts';
import { idleInput, directionFrame } from './state.ts';
import { observeDirections, heavyCommand, lightCommand, kickCommand, rebaseDirections } from './commands.ts';
const BUFFER_TIME = .12;
const cancelTargets: Partial<Record<Attack, Attack[]>> = { jab: ['cross', 'heavy', 'backfist'], cross: ['heavy', 'backfist'], long: ['heavy'], heavy: ['upper'], low: ['upper'] };
export class PlayerCommandSource {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }
  private acceptAttack(s: Fight, requested: Attack | 'light' | 'jump' | 'dodge'): void {
    if (requested === 'jump' || requested === 'dodge') s.comboQueue = [];
    const a = s.player.action;
    const planned = s.comboQueue.at(-1) ?? (a ? undefined : s.buffered?.kind);
    const kind = requested === 'light' ? planned === 'jab' ? 'cross' : planned === 'cross' ? 'jab' : s.lightHand : requested;
    const previous = s.comboQueue.at(-1) ?? a?.kind ?? s.buffered?.kind;
    const slots = 2 - (a?.chain ?? 0);
    if (kind !== 'jump' && kind !== 'dodge' && previous && previous !== 'jump' && previous !== 'dodge' &&
      s.comboQueue.length < slots && cancelTargets[previous]?.includes(kind) &&
      (!a || a.result !== 'block' && a.time <= this.context.moves[a.kind].windup + this.context.moves[a.kind].active + .12)) {
      s.comboQueue.push(kind);
    } else {
      s.buffered = { kind, remaining: BUFFER_TIME };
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
  private readEvents(s: Fight, events: InputEvent[], input: Input): number {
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
      if (frame.block) continue;
      this.acceptAttack(s, event.type === 'press' ? this.commandFor(s, event.button, this.frameInput(frame)) : event.kind);
      accepted++;
    }
    if (sampled && (frame.left !== input.left || frame.right !== input.right || frame.down !== input.down ||
      frame.up !== !!input.up || frame.block !== input.block)) {
      observeDirections(s.commands, input, s.player.facing, s.time);
    }
    return accepted;
  }
  sample(input: Input, dt: number): void {
    const s = this.context.state;
    rebaseDirections(s.commands, input, s.player.facing);
    if (s.buffered && s.player.stop <= 0) {
      s.buffered.remaining -= dt;
      if (s.buffered.remaining <= 0) s.buffered = null;
    }
    const a = s.player.action;
    if (input.block || s.player.stun > 0 || s.player.reaction ||
      a && (a.result === 'block' || a.time > this.context.moves[a.kind].windup + this.context.moves[a.kind].active + .12) ||
      !a && !s.buffered) s.comboQueue = [];
    const dodge = !!input.dodge && !s.held.dodge;
    const jump = !!input.jump && !s.held.jump;
    let accepted = 0;
    if (input.events) {
      accepted = this.readEvents(s, input.events, input);
    } else {
      observeDirections(s.commands, input, s.player.facing, s.time);
      let kind: Attack | 'jump' | 'dodge' | undefined;
      if (jump) kind = 'jump';
      const crouch = input.down && s.player.y === 0;
      if (input.light && !s.held.light) {
        const command = lightCommand(s.commands, input, s.player.facing, s.time, s.player.y === 0);
        kind = command === 'light' ? s.lightHand : command;
      }
      if (input.heavy && !s.held.heavy) kind = heavyCommand(s.commands, { ...input, down: crouch }, s.player.facing, s.time, s.player.y === 0);
      if (input.leadKick && !s.held.leadKick) kind = kickCommand(s.commands, input, s.player.facing, s.time, s.player.y === 0);
      if (input.rearKick && !s.held.rearKick) kind = kickCommand(s.commands, input, s.player.facing, s.time, s.player.y === 0, true);
      for (const move of ['long', 'overhand', 'backfist', 'ram', 'counter', 'doublePiston', 'heelSlide', 'crouchKick', 'crouchSweep'] as const) if (input[move] && !s.held[move]) kind = move;
      if (input.attackPressed) kind = input.attackPressed;
      if (dodge) kind = 'dodge';
      const presses = input.attackPresses?.slice(0, 3);
      if (kind === 'dodge') this.acceptAttack(s, kind);
      else if (presses?.length) { for (const press of presses) this.acceptAttack(s, press); accepted = presses.length; }
      else if (kind === 'jump') this.acceptAttack(s, kind);
      else if (kind && !input.block) { this.acceptAttack(s, kind); accepted = 1; }
    }
    if (input.events) {
      if (dodge) this.acceptAttack(s, 'dodge');
      else if (!accepted && jump) this.acceptAttack(s, 'jump');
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
        const cancel = a?.result === 'hit' && (a.chain ?? 0) < 2 &&
          a.time <= this.context.moves[a.kind].windup + this.context.moves[a.kind].active + .12 && cancelTargets[a.kind]?.includes(requested);
        if (!a || cancel) {
          const chain = cancel && a ? (a.chain ?? 0) + 1 : 0;
          const lunge = requested === 'upper' || requested === 'rising' ? 0 : cancel && p.y === 0 && s.worker.y === 0 && (s.worker.x - p.x) * p.facing > 0
            ? clamp(Math.abs(s.worker.x - p.x) + Math.abs(s.worker.knockback) / 12 - this.context.moves[requested].range + 20, 24, 120)
            : requested === 'long' && p.y === 0 && (s.worker.x - p.x) * p.facing > 0
              ? clamp(Math.abs(s.worker.x - p.x) - 220, 0, 110)
              : 0;
          if (requested === 'jab' || requested === 'cross') s.lightHand = requested === 'jab' ? 'cross' : 'jab';
          const hand = requested === 'heavy' ? s.heavyHand : undefined;
          if (requested === 'heavy') {
            s.heavyHand = s.heavyHand === 'left' ? 'right' : 'left';
          }
          this.context.fighter('player').action.play(requested, { chain, lunge, ...(hand ? { hand } : {}) });
          if (queued) s.comboQueue.shift();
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
    const follow = p.action && (p.action.lunge ?? 0) > 0 && p.action.time < stepTime;
    this.context.fighter('player').motion.move(follow ? p.facing * p.action!.lunge! / stepTime : p.action || p.blocking || p.crouch ? 0 : direction * (p.y > 0 ? 245 : 355),
      follow ? Math.min(dt, stepTime - p.action!.time) : dt);
  }
}

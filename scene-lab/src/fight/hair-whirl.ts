import { combatData } from './combat-data.ts';
import { clamp } from './math.ts';
import { defenderFree } from './sequence.ts';
import { seatRuntime } from './state.ts';
import type { CombatContext, FighterId } from './context.ts';
import type { Fight, HairWhirlState, Seat } from './types.ts';

/** Hair Whirl capture clocks stay on the unfrozen fight clock; the named Slider policy selects the grab (#976). */
export const HAIR_WHIRL_PULL = 0.18;
export const HAIR_WHIRL_SPIN = 0.92;
export const HAIR_WHIRL_PULL_PX = 42;
export const HAIR_WHIRL_BODY_GAP = 140;
export const HAIR_WHIRL_WINDOW = HAIR_WHIRL_PULL + HAIR_WHIRL_SPIN;

const SLOTS = ['player', 'worker'] as const;
const seatOf = (id: FighterId): Seat => id === 'player' ? 'p1' : 'p2';

export function initialHairWhirlState(): HairWhirlState {
  return {
    live: null,
    locked: { player: false, worker: false },
  };
}

export function resetHairWhirlState(s: Fight): void {
  s.hairWhirl = initialHairWhirlState();
  s.player.hairWhirlSpin = 0;
  s.worker.hairWhirlSpin = 0;
}

export function hairWhirlBusy(s: Fight, id: FighterId): boolean {
  const live = s.hairWhirl.live;
  return !!live && (live.owner === id || live.target === id);
}

/** Standing grounded capture only: crouch, air, KO, lock and a live grab refuse. */
export function hairWhirlCanGrab(s: Fight, owner: FighterId, target: FighterId): boolean {
  const a = s[owner], b = s[target];
  if (s.hairWhirl.live) return false;
  if (s.hairWhirl.locked[target]) return false;
  if (a.hp <= 0 || b.hp <= 0) return false;
  if (b.y > 0 || b.crouch || b.reaction === 'down' || b.reaction === 'getup') return false;
  if (a.y > 0) return false;
  return true;
}

export function startHairWhirl(s: Fight, owner: FighterId, target: FighterId): boolean {
  if (!hairWhirlCanGrab(s, owner, target)) return false;
  const attacker = s[owner], victim = s[target];
  const facing: 1 | -1 = victim.x === attacker.x ? attacker.facing : victim.x > attacker.x ? 1 : -1;
  const gap = Math.abs(victim.x - attacker.x);
  const pull = Math.min(HAIR_WHIRL_PULL_PX, Math.max(0, gap - HAIR_WHIRL_BODY_GAP));
  const pullTo = clamp(victim.x - facing * pull, combatData.arena.minX, combatData.arena.maxX);
  s.hairWhirl.live = {
    owner, target, phase: 'pull', time: 0,
    pullFrom: victim.x, pullTo, facing,
  };
  victim.action = null; victim.dash = null; victim.blocking = false; victim.crouch = false;
  victim.lowHurt = false; victim.sliderJabReact = false; victim.reaction = 'heavy';
  victim.knockback = 0; victim.velocity = 0; victim.walk = null;
  victim.stun = Math.max(victim.stun, HAIR_WHIRL_WINDOW);
  victim.invulnerable = Math.max(victim.invulnerable, HAIR_WHIRL_WINDOW);
  victim.hairWhirlSpin = 0;
  const rt = seatRuntime(s, seatOf(target));
  rt.series = []; rt.comboQueue = []; rt.buffered = null; rt.dashRequested = false;
  return true;
}

export class HairWhirls {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }

  step(dt: number): void {
    const s = this.context.state;
    this.releaseLocks(s);
    const live = s.hairWhirl.live;
    if (!live) return;
    const victim = s[live.target], attacker = s[live.owner];
    if (s.ending || victim.hp <= 0 || attacker.hp <= 0 || victim.reaction === 'down') {
      this.clearLive(s, false);
      return;
    }
    if (dt <= 0) {
      this.hold(s);
      return;
    }
    live.time += dt;
    if (live.phase === 'pull') {
      const progress = Math.min(1, live.time / HAIR_WHIRL_PULL);
      victim.x = live.pullFrom + (live.pullTo - live.pullFrom) * progress;
      victim.x = clamp(victim.x, combatData.arena.minX, combatData.arena.maxX);
      if (live.time + 1e-9 >= HAIR_WHIRL_PULL) {
        live.phase = 'spin';
        live.time = 0;
        victim.x = live.pullTo;
        victim.hairWhirlSpin = HAIR_WHIRL_SPIN;
      }
    } else {
      victim.hairWhirlSpin = Math.max(0, HAIR_WHIRL_SPIN - live.time);
      if (live.time + 1e-9 >= HAIR_WHIRL_SPIN) {
        this.clearLive(s, true);
        return;
      }
    }
    this.hold(s);
  }

  clearForRound(): void {
    resetHairWhirlState(this.context.state);
  }

  private hold(s: Fight): void {
    const live = s.hairWhirl.live;
    if (!live) return;
    const victim = s[live.target];
    const remaining = live.phase === 'pull'
      ? Math.max(0, HAIR_WHIRL_PULL - live.time) + HAIR_WHIRL_SPIN
      : Math.max(0, HAIR_WHIRL_SPIN - live.time);
    victim.stun = Math.max(victim.stun, remaining);
    victim.invulnerable = Math.max(victim.invulnerable, remaining);
    victim.reaction = victim.hp > 0 ? 'heavy' : victim.reaction;
    victim.velocity = 0; victim.knockback = 0; victim.blocking = false; victim.crouch = false;
    victim.action = null;
    if (live.phase === 'spin') victim.hairWhirlSpin = remaining;
  }

  private clearLive(s: Fight, lock: boolean): void {
    const live = s.hairWhirl.live;
    if (!live) return;
    const victim = s[live.target];
    victim.hairWhirlSpin = 0;
    if (victim.hp > 0 && victim.reaction === 'heavy') {
      victim.stun = 0; victim.invulnerable = 0; victim.reaction = null;
    }
    if (lock && victim.hp > 0) s.hairWhirl.locked[live.target] = true;
    s.hairWhirl.live = null;
  }

  private releaseLocks(s: Fight): void {
    for (const slot of SLOTS) {
      if (!s.hairWhirl.locked[slot]) continue;
      if (defenderFree(s, seatOf(slot))) s.hairWhirl.locked[slot] = false;
    }
  }
}


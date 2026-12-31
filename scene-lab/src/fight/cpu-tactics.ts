import { characterWalkSpeed } from './character.ts';
import { combatData } from './combat-data.ts';
import type { CombatContext } from './context.ts';
import type { CpuPolicyKey } from './cpu-policy-keys.ts';
import { hitBaseCommand } from './hit-memory.ts';
import type { Attack } from './moves.ts';
import { opponentSeat, seatSlot } from './state.ts';
import type { Fight, Seat } from './types.ts';

export const GRANDMA_SPACING = 540;
const REPEAT_MEMORY = 1.65;

const footwork = {
  worker:   { range: 390, reset: .38, burst: 2 },
  officer:  { range: 650, reset: .54, burst: 1 },
  animator: { range: 440, reset: .54, burst: 3 },
  slider:   { range: 430, reset: .29, burst: 2 },
  grandma:  { range: GRANDMA_SPACING, reset: .57, burst: 2 },
  angelika: { range: 570, reset: .56, burst: 2 },
  bandit:   { range: 300, reset: .26, burst: 3 },
} satisfies Record<CpuPolicyKey, { range: number; reset: number; burst: number }>;

export function observeExchange(s: Fight, seat: Seat, policy: CpuPolicyKey): void {
  const me = s[seatSlot[seat]], read = s.tactics[seat];
  if (me.action) {
    const exec = me.action.exec ?? 0;
    if (exec && exec !== read.live) {
      read.last = me.action.kind;
      read.live = exec;
      read.turn++;
      read.resetUntil = read.replyUntil = read.guardUntil = 0;
    }
  } else if (read.live) {
    read.live = 0;
    const profile = footwork[policy];
    if (!me.reaction && read.turn >= 2 && s.difficulty === 'street' && (read.turn + read.plan) % profile.burst === 0) {
      read.resetUntil = s.time + profile.reset;
    }
  }
}

export function readContact(s: Fight, seat: Seat, kind: Attack, exec: number, low: boolean, blocked: boolean): void {
  if (s.match.controllers[seat] !== 'ai' || (s.training.enabled && s.training.dummy !== 'cpu')) return;
  const read = s.tactics[seat];
  if (!exec || read.incoming === exec) return;
  read.incoming = exec;
  read.resetUntil = 0;
  const family = hitBaseCommand(kind);
  read.streak = read.family === family && s.time < read.expires ? Math.min(8, read.streak + 1) : 1;
  read.family = family;
  read.expires = s.time + REPEAT_MEMORY;
  read.low = low;
  read.replyUntil = read.guardUntil = 0;
  const threshold = s.difficulty === 'street' ? 2 : 4;
  if (read.streak < threshold) return;
  if (blocked) {
    read.replyUntil = s.time + .46;
    read.streak = s.difficulty === 'street' ? 1 : 0;
  } else {
    read.guardUntil = s.time + (s.difficulty === 'street' ? .85 : .64);
  }
}

// An anticipated repeat can be baited. Commit to the level already seen, even if the player switches.
export function answerPressure(context: CombatContext, seat: Seat, dt: number, counter: (gap: number) => boolean, exposed = false): boolean {
  const s = context.state, read = s.tactics[seat], slot = seatSlot[seat], me = s[slot];
  const p = s[seatSlot[opponentSeat(seat)]], gap = (p.x - me.x) * me.facing;
  if (gap <= 0 || p.hp <= 0 || me.blind > 0 || me.stun > 0 || me.reaction || me.y > 0 || me.dash) return false;
  // The repeated strike might fall short. Only drop the prediction once
  // that same family visibly enters recovery on a new execution.
  const attack = p.action;
  if (s.time < read.guardUntil && attack && attack.exec !== read.incoming && !attack.connected
    && hitBaseCommand(attack.kind) === read.family) {
    const move = context.moves[attack.kind];
    if (attack.time >= move.windup + move.active) {
      read.guardUntil = 0;
      read.replyUntil = s.time + .32;
      // Waiting out a predicted punch protects the feet. Its miss still confirms the pattern.
      if (exposed && s.difficulty === 'street') read.expires = s.time + REPEAT_MEMORY;
      me.crouch = false;
    }
  }
  if (s.match[seat] === 'grandma' && read.family === 'jab' && s.difficulty === 'street' && s.time < read.guardUntil && gap <= 365
    && context.abilities.declares(s.match[seat], 'crouch')) {
    if (context.abilities.request(s, seat, 'crouch', () => {
      me.crouch = true;
      me.blocking = false;
      context.fighter(slot).motion.move(0, dt);
    })) return true;
  }
  if (s.time < read.replyUntil && p.y === 0 && !p.reaction && !p.invulnerable) {
    if (counter(gap)) {
      read.replyUntil = 0;
      return true;
    }
  }
  if (read.low && !context.abilities.declares(s.match[seat], 'crouch')) return false;
  if (s.time >= read.guardUntil || me.guard < 20) return false;
  // A long boot can still connect across a full body width beyond the root reach.
  const reach = read.family ? context.moves[read.family].range : 0;
  if (!exposed && gap > Math.max(460, reach + 160)) return false;
  return context.abilities.request(s, seat, 'block', () => {
    me.blocking = true;
    me.crouch = read.low;
    context.fighter(slot).motion.move(0, dt);
  });
}

export function resetDistance(context: CombatContext, seat: Seat, policy: CpuPolicyKey, dt: number): boolean {
  const s = context.state, slot = seatSlot[seat], me = s[slot], p = s[seatSlot[opponentSeat(seat)]];
  const gap = (p.x - me.x) * me.facing;
  if (s.time >= s.tactics[seat].resetUntil || me.stun > 0 || me.reaction || me.y > 0 || me.dash || p.action || p.blocking || gap <= 0 || gap >= footwork[policy].range) return false;
  const space = me.facing > 0 ? me.x - combatData.arena.minX : combatData.arena.maxX - me.x;
  if (space < 4) return false;
  return context.abilities.request(s, seat, 'walk', () => {
    context.fighter(slot).motion.move(-me.facing * characterWalkSpeed(s.match[seat], context.fighters), dt);
  });
}

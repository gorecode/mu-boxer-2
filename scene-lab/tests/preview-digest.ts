import type { Fight, Fighter } from '../src/fight/types.ts';

/** Compact stable projection of one fighter for cross-version preview baselines. */
export function fighterDigest(fighter: Fighter): Record<string, unknown> {
  return {
    x: round(fighter.x), y: round(fighter.y), hp: round(fighter.hp), guard: round(fighter.guard),
    facing: fighter.facing, vy: round(fighter.vy), velocity: round(fighter.velocity),
    reaction: fighter.reaction, stun: round(fighter.stun), crouch: fighter.crouch, blocking: fighter.blocking,
    action: fighter.action
      ? {
        kind: fighter.action.kind, time: round(fighter.action.time), hand: fighter.action.hand ?? null,
        connected: fighter.action.connected, contacts: fighter.action.contacts ?? null, opening: fighter.action.opening ?? null,
      }
      : null,
  };
}

/** State and ending of one isolated preview at a seek position. */
export function fightDigest(fight: Fight): Record<string, unknown> {
  return {
    phase: fight.phase,
    time: round(fight.time),
    ending: fight.ending ? { result: fight.ending.result, stage: fight.ending.stage, elapsed: round(fight.ending.elapsed) } : null,
    player: fighterDigest(fight.player),
    worker: fighterDigest(fight.worker),
  };
}

/** Distances and timings feed the digest at three decimals; the rest stays exact. */
function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

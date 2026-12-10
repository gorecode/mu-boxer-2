import { difficultyProfiles } from './difficulty.ts';
import type { Fight } from './types.ts';
import { combatData } from './combat-data.ts';
import { celAt, strikeMove, type Attack, type MoveCatalog, type MoveDefinition } from './moves.ts';

/**
 * Hit-history memory of the Worker brain (#407).
 *
 * Every confirmed unblocked damaging contact of the opponent lands in a rolling
 * six-cell history carried by the AI state. Cells group into applications by the
 * identity of the move execution that delivered them (#410): every contact of one
 * started action carries the execution id issued to that action when it began
 * (#446) — including the phases after an unrelated projectile hit — while a
 * projectile, recorded at its damaging contact apart from its launch, and the first
 * contact of every new execution start a new application, whichever phases hit. When
 * one base command
 * (jab and cross merged) has hit in enough distinct applications for the
 * difficulty, the newest hit arms one prepared defense: a short window in which
 * the brain holds the stance the repeated threat requires instead of its regular
 * answers. While the window is armed, the visible phase of an observed
 * same-command execution refines the stance's level to the nearest contact that
 * execution can still deliver (#411). A miss, a block and a guard break without
 * damage record nothing; the first contact of any kind ends the armed window,
 * and only a fresh taken hit at the reached threshold arms the next one.
 * For the ranged threat the window lives on physical grounds (#413): the visible
 * windup of a repeat throw and an approaching clod keep it, while a windup turned
 * away, a clod past the Worker and the expired deadline end it as usual; a new
 * windup, even one turned away, never resets an already approaching clod (#427).
 */

/** Cells in the rolling history; the seventh contact displaces the first. */
export const HIT_HISTORY_LIMIT = 6;
/** Reach margin shared with the brain's own `threatened` observation. */
export const HIT_MEMORY_REACH_MARGIN = 60;
/** Speed of the optional step away from a confirmed threat at the reach edge, in px/s. */
export const HIT_MEMORY_BACKSTEP = 190;

export type HitLevel = MoveDefinition['level'];
/** One confirmed damaging opponent contact and the data that separates its application from the next. */
export interface HitMemoryRecord { kind: Attack; level: HitLevel; strike: number; application: number; exec: number | null }
/** The one prepared answer: the familiar threat, the level its block requires and the model-time deadline. */
export interface PreparedDefense { kind: Attack; level: HitLevel; until: number }

/** jab and cross are variants of one base command; every other kind counts as itself. */
export function hitBaseCommand(kind: Attack): Attack { return kind === 'cross' ? 'jab' : kind; }

/** Whether the AI brain actually drives the Worker in this fight: never under a human seat or a non-CPU dummy. */
export function aiWorkerControlled(s: Fight): boolean {
  return s.match.p2 === 'worker' && s.match.controllers.p2 === 'ai' && (!s.training.enabled || s.training.dummy === 'cpu');
}

/** Distinct applications of one base command inside the current history. */
export function repeatApplications(history: readonly HitMemoryRecord[], base: Attack): number {
  const seen = new Set<number>();
  for (let i = history.length - 1; i >= 0; i--) if (hitBaseCommand(history[i]!.kind) === base) seen.add(history[i]!.application);
  return seen.size;
}

/** Drops the prepared window: its first contact, deadline or leaving threat always ends it. */
export function clearPreparedDefense(s: Fight): void { s.brain.prepared = null; }

/**
 * Whether the player's dirt threat is physically live against the Worker right now (#413):
 * a visible windup of a repeat throw whose release would fly toward him inside the arena,
 * or an airborne clod still approaching his position. Either source threatens alone (#427):
 * a new windup, even one turned away, never hides an approaching clod. The thrower's facing
 * and the arena bounds decide: a windup turned away from him or launched beyond the bounds,
 * a clod already past him, flying away or outside the arena is no threat at all.
 */
export function inboundDirtThreat(s: Fight): boolean {
  const p = s.player, w = s.worker, tuning = combatData.projectile.dirtFlick;
  const left = combatData.arena.minX - tuning.radius, right = combatData.arena.maxX + tuning.radius;
  const gone = (x: number): boolean => x < left || x > right;
  for (const clod of s.dirtFlick.active) {
    if (clod.owner !== 'player' || clod.facing * (w.x - clod.x) <= 0 || gone(clod.x)) continue;
    return true;
  }
  const windup = s.dirtFlick.pending.player;
  if (windup) {
    if (p.facing * (w.x - p.x) <= 0) return false;
    return !gone(p.x + p.facing * tuning.launchAhead);
  }
  return false;
}

/** The level of the nearest contact the execution at `time` can still deliver: the visible phase decides. */
export function upcomingStrikeLevel(kind: Attack, time: number, catalog: MoveCatalog): HitLevel {
  const m = catalog[kind];
  if (!m.strikes) return m.level;
  const current = celAt(kind, time, catalog).index;
  let strike = 0;
  for (let i = 0; i < m.cels.length; i++) {
    if (m.cels[i]!.phase !== 'active') continue;
    if (i >= current) return strikeMove(kind, strike, catalog).level;
    strike++;
  }
  return strikeMove(kind, strike - 1, catalog).level;
}

/** Refines the armed window's stance: the visible phase of an observed same-command execution sets the level. */
export function observePreparedStance(s: Fight, kind: Attack, time: number, catalog: MoveCatalog): void {
  const prepared = s.brain.prepared;
  if (prepared && hitBaseCommand(kind) === hitBaseCommand(prepared.kind)) prepared.level = upcomingStrikeLevel(kind, time, catalog);
}

/**
 * Records one confirmed unblocked damaging opponent contact: the newest cell wins, the
 * seventh displaces the first, and a hit by a base command whose distinct applications
 * reached the difficulty threshold arms the prepared-defense window on this hit.
 * `exec` is the id of the started action that delivered the contact, null for a projectile.
 */
export function recordOpponentHit(s: Fight, kind: Attack, level: HitLevel, strike: number, exec: number | null): void {
  const brain = s.brain, profile = difficultyProfiles[s.difficulty].hitMemory;
  // The contact being recorded is itself the first contact: any armed window ends here.
  brain.prepared = null;
  // The delivering execution owns the application: its later contacts resume it even after an
  // unrelated projectile hit, while any other contact — a fresh execution or a projectile —
  // opens the next application, whichever phases of either move hit (#410).
  const own = exec === null ? undefined : brain.history.find(r => r.exec === exec);
  const application = own ? own.application : brain.hitSeq + 1;
  if (!own) brain.hitSeq = application;
  // The execution counter never runs behind an id the history carries, whatever path recorded the contact.
  if (exec !== null && exec > s.actionSeq) s.actionSeq = exec;
  brain.history.push({ kind, level, strike, application, exec });
  if (brain.history.length > HIT_HISTORY_LIMIT) brain.history.shift();
  if (repeatApplications(brain.history, hitBaseCommand(kind)) >= profile.repeatHits)
    brain.prepared = { kind, level, until: s.time + profile.window };
}

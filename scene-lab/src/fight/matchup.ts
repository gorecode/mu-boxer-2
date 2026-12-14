import type { FighterRegistry } from './fighters.ts';
import type { CharacterId, ControllerKind, Seat } from './types.ts';

/**
 * One resolved matchup (#715): the immutable combat context a session binds to
 * once at its entry. It owns both registered seats, the resolved controller of
 * each seat and the source registry every rule read resolves by. A session —
 * the versus round and the training session alike — reads its own resolved
 * rules from here, and the moment codec reuses the same context later.
 */
export interface ResolvedMatchup {
  readonly p1: CharacterId;
  readonly p2: CharacterId;
  /** The resolved controller of each seat; nothing derives a fresh one later. */
  readonly controllers: Readonly<{ p1: ControllerKind; p2: ControllerKind }>;
  /** The descriptor registry both seats resolve by. */
  readonly fighters: FighterRegistry;
}

export interface MatchupSource {
  p1: CharacterId;
  p2: CharacterId;
  /** Controller of seat p2; a missing answer is the two-human game. Seat p1 stays human. */
  p2Controller?: ControllerKind;
  /** Full per-seat controllers of a session that owns both; overrides `p2Controller`. */
  controllers?: { p1: ControllerKind; p2: ControllerKind };
}

const controllerKind = (value: ControllerKind | undefined, seat: Seat): ControllerKind => {
  if (value !== 'human' && value !== 'ai') {
    throw new RangeError(`Unknown ${seat} controller: ${JSON.stringify(value)}`);
  }
  return value;
};

/**
 * Resolves the matchup once at the combat entry: registered seats, the resolved
 * controller of each seat and the source registry, frozen against later
 * mutation. The registry is required — only entry adapters hold the stock
 * default (#715) — so an unknown seat or an unsupported controller is a named
 * error before any live round changes.
 */
export function resolveMatchup(source: MatchupSource, fighters: FighterRegistry): ResolvedMatchup {
  if (!fighters.has(source.p1) || !fighters.has(source.p2)) {
    throw new RangeError(`Unknown round composition: ${JSON.stringify({ p1: source.p1, p2: source.p2 })}`);
  }
  const controllers = source.controllers
    ? { p1: controllerKind(source.controllers.p1, 'p1'), p2: controllerKind(source.controllers.p2, 'p2') }
    : { p1: 'human' as const, p2: controllerKind(source.p2Controller ?? 'human', 'p2') };
  return Object.freeze({ p1: source.p1, p2: source.p2, controllers: Object.freeze(controllers), fighters });
}

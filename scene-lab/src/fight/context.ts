import type { Fight, FightEvent } from './types.ts';
import type { MoveCatalog } from './moves.ts';
import type { FighterEntity } from './fighter.ts';
import type { ContactResolver } from './contacts.ts';
import type { Projectiles } from './projectiles.ts';
export type FighterId = 'player' | 'worker';
export interface CombatContext {
  readonly state: Fight; readonly moves: MoveCatalog;
  fighter(id: FighterId): FighterEntity;
  readonly contacts: ContactResolver;
  readonly projectiles: Projectiles;
  emit(type: FightEvent['type'], target: FighterId, power?: number): void;
}

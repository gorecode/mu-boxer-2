import type { Fight, FightSignal } from './types.ts';
import type { MoveCatalog } from './moves.ts';
import type { FighterEntity } from './fighter.ts';
import type { ContactResolver } from './contacts.ts';
import type { Projectiles } from './projectiles.ts';
import type { Shots } from './shot.ts';
import type { Folders } from './folder.ts';
import type { Bricks } from './bricks.ts';
import type { DogSummons } from './dog.ts';
import type { HairWhirls } from './hair-whirl.ts';
import type { SideThrows } from './bandit-side-throw.ts';
import type { BackToMarks } from './angelika-back-to-mark.ts';
import type { Screams } from './scream.ts';
import type { AbilityGate } from './abilities.ts';
import type { FighterRegistry } from './fighters.ts';
export type FighterId = 'player' | 'worker';
export interface CombatContext {
  readonly state: Fight; readonly moves: MoveCatalog;
  readonly abilities: AbilityGate;
  /** The descriptor registry the owning session resolves both seats by. */
  readonly fighters: FighterRegistry;
  fighter(id: FighterId): FighterEntity;
  readonly contacts: ContactResolver;
  readonly projectiles: Projectiles;
  readonly shots: Shots;
  readonly folders: Folders;
  readonly bricks: Bricks;
  readonly dogs: DogSummons;
  readonly hairWhirl: HairWhirls;
  readonly sideThrow: SideThrows;
  readonly backToMark: BackToMarks;
  readonly screams: Screams;
  emit(type: FightSignal, target: FighterId, power?: number): void;
}

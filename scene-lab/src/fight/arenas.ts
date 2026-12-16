import { freeze } from './combat-data.ts';
import type { ControllerKind } from './types.ts';

/**
 * Stable arena identity. Content entries extend the shared catalog by data
 * alone: a localized name key, approved art paths and availability metadata
 * reach every renderer and mode flow without an id branch in either.
 */
export type ArenaId = string;

/** Consumer modes whose presentation entry may select an arena. */
export type ArenaMode = 'story' | 'versus' | 'standalone' | 'practice';

/** Stage extras a fight renderer may opt into; fight-wide cues and overlays stay shared. */
export type ArenaExtra = 'warm-glow' | 'motes';

export interface ArenaAvailability {
  /** Modes whose entry points may resolve this arena; catalog order drives mode lists. */
  readonly modes: readonly ArenaMode[];
  /** p2 controllers whose Versus matches may bind the arena; only present with `versus`. */
  readonly versusControllers?: readonly ControllerKind[];
}

/**
 * One arena of the shared catalog. The descriptor is pure data: its localized
 * name key and public art paths resolve in the presentation layer, and the
 * availability metadata belongs to the catalog rather than to a fighter or a
 * controller.
 */
export interface ArenaDescriptor {
  /** Stable unique registry id; modes and recordings persist this identity. */
  readonly id: ArenaId;
  /** Presentation-only name reference: suffix of the `hud:arenas.` i18n key. */
  readonly name: { readonly key: string };
  /** Approved 1600 × 900 full plate path, relative to the host asset base. */
  readonly image: string;
  /** Approved 16:9 thumbnail path, relative to the host asset base. */
  readonly thumbnail: string;
  /** Availability metadata for mode consumers. */
  readonly availability: ArenaAvailability;
  /** Opt-in stage extras over the shared fight presentation; absent draws only the shared layers. */
  readonly extras?: readonly ArenaExtra[];
}

/** One validated, frozen catalog entry. */
export type RegisteredArena = ArenaDescriptor;

/** Authoring a descriptor failed validation; the message names the descriptor and the field. */
export class ArenaDescriptorError extends Error {}
/** A mode, recording or tool asked for an arena no catalog declares. */
export class UnknownArenaError extends Error {}
/** A declared arena exists but its availability metadata does not admit the requested mode/controller. */
export class ArenaUnavailableError extends Error {}

const MODES: readonly ArenaMode[] = ['story', 'versus', 'standalone', 'practice'];
const CONTROLLERS: readonly ControllerKind[] = ['human', 'ai'];
const EXTRAS: readonly ArenaExtra[] = ['warm-glow', 'motes'];
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME_KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const fail = (id: string, field: string, why: string): never => {
  throw new ArenaDescriptorError(`Invalid arena descriptor ${JSON.stringify(id)}: ${field} — ${why}`);
};
const uniqueList = <T extends string>(id: string, field: string, value: unknown, allowed: readonly T[]): T[] => {
  if (!Array.isArray(value) || value.some(entry => !allowed.includes(entry as T))) {
    return fail(id, field, `must list values of ${allowed.join(', ')}`);
  }
  if (new Set(value).size !== value.length) return fail(id, field, 'repeats a value');
  return value as T[];
};
const pathOf = (id: string, field: string, value: unknown): string => {
  if (typeof value !== 'string' || !value.length || value.length > 256 || value.startsWith('/')
    || value.includes('..') || value.includes('?') || value.includes('#') || value.includes('\\')) {
    return fail(id, field, 'must be a relative public asset path');
  }
  return value;
};

/** Validates one descriptor against the catalog contract; the result is frozen. */
function validateArenaDescriptor(value: ArenaDescriptor): RegisteredArena {
  const d = value as unknown as Record<string, unknown>;
  if (!d || typeof d !== 'object') throw new ArenaDescriptorError('Invalid arena descriptor: a descriptor object is required');
  if (typeof d.id !== 'string' || !ID.test(d.id) || d.id.length > 64) {
    throw new ArenaDescriptorError('Invalid arena descriptor: id must be a lowercase slug of at most 64 characters');
  }
  const id = d.id;
  const name = d.name as unknown as Record<string, unknown>;
  if (!name || typeof name !== 'object' || typeof name.key !== 'string' || !NAME_KEY.test(name.key) || name.key.length > 64) {
    return fail(id, 'name.key', 'must be a lowercase translation key suffix');
  }
  const image = pathOf(id, 'image', d.image);
  const thumbnail = pathOf(id, 'thumbnail', d.thumbnail);
  const raw = d.availability as unknown as Record<string, unknown>;
  if (!raw || typeof raw !== 'object') return fail(id, 'availability', 'must declare modes and controllers');
  if (!Array.isArray(raw.modes)) return fail(id, 'availability.modes', 'must be a list of consumer modes');
  const modes = uniqueList(id, 'availability.modes', raw.modes, MODES);
  let versusControllers: ControllerKind[] | undefined;
  if (modes.includes('versus')) {
    if (!Array.isArray(raw.versusControllers) || !raw.versusControllers.length) {
      return fail(id, 'availability.versusControllers', 'must list at least one controller when versus is available');
    }
    versusControllers = uniqueList(id, 'availability.versusControllers', raw.versusControllers, CONTROLLERS);
  } else if (raw.versusControllers !== undefined) {
    return fail(id, 'availability.versusControllers', 'must be absent when versus is unavailable');
  }
  let extras: ArenaExtra[] | undefined;
  if (d.extras !== undefined) extras = uniqueList(id, 'extras', d.extras, EXTRAS);
  const availability: ArenaAvailability = versusControllers
    ? freeze({ modes: freeze(modes), versusControllers: freeze(versusControllers) })
    : freeze({ modes: freeze(modes) });
  return freeze({
    id,
    name: freeze({ key: name.key as string }),
    image,
    thumbnail,
    availability,
    ...(extras ? { extras: freeze(extras) } : {}),
  });
}

/** Whether an arena's catalog metadata admits a consumer mode and, for Versus, its p2 controller. */
export function arenaAvailableIn(
  arena: RegisteredArena,
  mode: ArenaMode,
  controller?: ControllerKind,
): boolean {
  if (!arena.availability.modes.includes(mode)) return false;
  if (mode !== 'versus') return true;
  const controllers = arena.availability.versusControllers ?? [];
  return controller === undefined ? controllers.length > 0 : controllers.includes(controller);
}

/** One validated, immutable lookup of arena descriptors; duplicate ids are an authoring error. */
export interface ArenaRegistry {
  /** Every registered id in declaration order. */
  readonly ids: readonly ArenaId[];
  has(id: string): boolean;
  /** Shared catalog lookup: existence validation only, never mode eligibility. */
  descriptor(id: string): RegisteredArena;
  /** Resolves an explicit id or the one explicit default; unknown ids are a named error. */
  resolve(id?: ArenaId): RegisteredArena;
  /** Mode list in catalog order; Versus may be filtered by its p2 controller. */
  availableIn(mode: ArenaMode, controller?: ControllerKind): readonly RegisteredArena[];
  /** Shared validation plus mode eligibility; unknown and unavailable ids are named errors. */
  resolveFor(mode: ArenaMode, id?: ArenaId, controller?: ControllerKind): RegisteredArena;
}

export function defineArenaRegistry(descriptors: readonly ArenaDescriptor[]): ArenaRegistry {
  const byId = new Map<string, RegisteredArena>();
  for (const descriptor of descriptors) {
    const arena = validateArenaDescriptor(descriptor);
    if (byId.has(arena.id)) {
      throw new ArenaDescriptorError(`Invalid arena descriptor ${JSON.stringify(arena.id)}: duplicate registry id`);
    }
    byId.set(arena.id, arena);
  }
  const resolve = (id?: ArenaId): RegisteredArena => {
    const key = id ?? DEFAULT_ARENA_ID;
    const arena = byId.get(key);
    if (!arena) throw new UnknownArenaError(`Unknown arena ${JSON.stringify(key)}: the arena catalog does not declare this location`);
    return arena;
  };
  return freeze({
    ids: [...byId.keys()],
    has: (id: string): boolean => byId.has(id),
    descriptor: (id: string): RegisteredArena => resolve(id),
    resolve,
    availableIn: (mode: ArenaMode, controller?: ControllerKind): readonly RegisteredArena[] =>
      [...byId.values()].filter(arena => arenaAvailableIn(arena, mode, controller)),
    resolveFor: (mode: ArenaMode, id?: ArenaId, controller?: ControllerKind): RegisteredArena => {
      const arena = resolve(id);
      if (!arenaAvailableIn(arena, mode, controller)) {
        throw new ArenaUnavailableError(
          `Arena ${JSON.stringify(arena.id)} is not available for ${mode}${controller ? `:${controller}` : ''}`,
        );
      }
      return arena;
    },
  });
}

/** The one explicit default for every caller without a selection. */
export const DEFAULT_ARENA_ID: ArenaId = 'courtyard';

const COURTYARD: ArenaDescriptor = {
  id: DEFAULT_ARENA_ID,
  name: { key: 'courtyard' },
  image: 'art/fight/arena.webp',
  thumbnail: 'art/fight/arena-thumb.webp',
  availability: {
    modes: ['story', 'versus', 'standalone', 'practice'],
    versusControllers: ['human', 'ai'],
  },
  extras: ['warm-glow', 'motes'],
};

const PRECINCT_OFFICE: ArenaDescriptor = {
  id: 'precinct-office',
  name: { key: 'precinct-office' },
  image: 'art/fight/precinct-office.webp',
  thumbnail: 'art/fight/precinct-office-thumb.webp',
  availability: {
    modes: ['story', 'versus'],
    versusControllers: ['human', 'ai'],
  },
};

const SHOPFRONT: ArenaDescriptor = {
  id: 'shopfront',
  name: { key: 'shopfront' },
  image: 'art/fight/shopfront.webp',
  thumbnail: 'art/fight/shopfront-thumb.webp',
  availability: {
    modes: ['story', 'versus'],
    versusControllers: ['human', 'ai'],
  },
};

const UNDERPASS: ArenaDescriptor = {
  id: 'underpass',
  name: { key: 'underpass' },
  image: 'art/fight/underpass.webp',
  thumbnail: 'art/fight/underpass-thumb.webp',
  availability: {
    modes: ['story', 'versus'],
    versusControllers: ['human', 'ai'],
  },
};

const MFC_QUEUE: ArenaDescriptor = {
  id: 'mfc-queue',
  name: { key: 'mfc-queue' },
  image: 'art/fight/mfc-queue.webp',
  thumbnail: 'art/fight/mfc-queue-thumb.webp',
  availability: {
    modes: ['story', 'versus'],
    versusControllers: ['human', 'ai'],
  },
};

const DRESSING_ROOM: ArenaDescriptor = {
  id: 'dressing-room',
  name: { key: 'dressing-room' },
  image: 'art/fight/dressing-room.webp',
  thumbnail: 'art/fight/dressing-room-thumb.webp',
  availability: {
    modes: ['story', 'versus'],
    versusControllers: ['human', 'ai'],
  },
};

const MFC_MANAGER_OFFICE: ArenaDescriptor = {
  id: 'mfc-manager-office',
  name: { key: 'mfc-manager-office' },
  image: 'art/fight/mfc-manager-office.webp',
  thumbnail: 'art/fight/mfc-manager-office-thumb.webp',
  availability: {
    modes: ['story', 'versus'],
    versusControllers: ['human', 'ai'],
  },
};

/** The shipped arena catalog: the existing courtyard stays the default location. */
export const ARENAS: ArenaRegistry = defineArenaRegistry([
  COURTYARD, PRECINCT_OFFICE, SHOPFRONT, UNDERPASS, MFC_QUEUE, DRESSING_ROOM, MFC_MANAGER_OFFICE,
]);

/** The explicit default descriptor of a catalog; a catalog without it is a named error. */
export function defaultArena(source: ArenaRegistry = ARENAS): RegisteredArena {
  return source.resolve(DEFAULT_ARENA_ID);
}

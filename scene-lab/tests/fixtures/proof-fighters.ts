import { i18n } from '../../src/i18n/index.ts';
import { FIGHTERS, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../../src/fight/fighters.ts';

/**
 * The test-only fourth fighter of the registration proof (#517).
 *
 * The descriptor registers through the same `defineFighterRegistry` path the
 * shipping fighters use — one validated, frozen registry — and stays here, in
 * the test fixtures: no production package imports this module. «Разведчик» is
 * a distinct identity on every axis the rollout drives: its own id, its own
 * name key, its own idle cel of the Officer sprite set (cel 1 alone, where the
 * Officer breathes between cel 0 and 1), the boxer control family and the
 * officer geometry envelope. It declares no command and no grant: the base
 * variant is a complete idle-only fighter with no walk clip at all.
 */
const SCOUT_IDLE_ONLY: FighterDescriptor = {
  id: 'scout',
  vitals: 'player',
  control: 'boxer',
  geometry: 'officer',
  art: {
    spriteSet: 'officer',
    idle: { poses: [1], durationsMs: [1000] },
    walk: null,
    reactions: 'idle',
  },
  commands: [],
  grants: [],
  policy: undefined,
  getup: 'natural',
  publication: { state: 'released' },
  roster: true,
  name: { key: 'scout' },
  portrait: 'art/fight/officer-0.webp',
};

/**
 * The same fighter extended through data only: the existing Officer walk grant
 * and the existing approved walk C clip, re-declared for the scout. No new art,
 * no engine change — a registry built with this variant must let the scout walk
 * through the ordinary session input path, including the rewind on retreat.
 */
const SCOUT_WALK: FighterDescriptor = {
  ...SCOUT_IDLE_ONLY,
  art: { ...SCOUT_IDLE_ONLY.art, walk: { poses: [2, 3, 4, 5, 6, 7], stride: 389 } },
  grants: ['walk'],
};

/**
 * The proof registry: the three shipping descriptors re-registered unchanged
 * plus the scout variant. This is the one registration path — validated,
 * frozen, duplicate-throwing — every surface under test receives.
 */
export function proofRegistry(variant: 'idle' | 'walk' = 'idle'): FighterRegistry {
  return defineFighterRegistry([
    FIGHTERS.descriptor('boxer'),
    FIGHTERS.descriptor('worker'),
    FIGHTERS.descriptor('officer'),
    variant === 'walk' ? SCOUT_WALK : SCOUT_IDLE_ONLY,
  ]);
}

export const SCOUT_ID = 'scout';
export const SCOUT_WALK_STRIDE = 389;

/**
 * The scoreless tied-pair fixtures of the host-registry acceptance (#633): a
 * custom human seat with no command and no grant, and a jab-only seat behind
 * the Officer policy — a policy that never requests the jab (#626). Neither
 * seat can score, so their tied round must end the match 0:0.
 */
const SPECTATOR: FighterDescriptor = {
  id: 'spectator',
  vitals: 'worker',
  control: 'worker',
  geometry: 'officer',
  art: { spriteSet: 'officer', idle: { poses: [0, 1], durationsMs: [400, 600] }, walk: null, reactions: 'idle' },
  commands: [],
  grants: [],
  getup: 'natural',
  publication: { state: 'released' },
  roster: false,
  name: { key: 'spectator' },
  portrait: 'art/fight/officer-0.webp',
};

const JABBER: FighterDescriptor = {
  ...SPECTATOR,
  id: 'jabber',
  commands: ['light'],
  grants: ['walk', 'jab'],
  policy: 'officer',
  name: { key: 'jabber' },
};

/** The built-in fighters plus the tied-pair fixtures; the tied host resolves this registry. */
export function tiedProofRegistry(): FighterRegistry {
  return defineFighterRegistry([
    FIGHTERS.descriptor('boxer'),
    FIGHTERS.descriptor('worker'),
    FIGHTERS.descriptor('officer'),
    SPECTATOR,
    JABBER,
  ]);
}

export const SPECTATOR_ID = 'spectator';
export const JABBER_ID = 'jabber';

/**
 * The scout's presentation strings for the browser fixture pages. The fixture
 * stays out of the production i18n resources: the test pages add the bundle at
 * runtime, exactly like a host with its own content would.
 */
export function installProofNames(): void {
  for (const [lng, names, characters, genitive] of [
    ['ru', { scout: 'РАЗВЕДЧИК', spectator: 'ЗРИТЕЛЬ', jabber: 'ДЖЕББЕР' },
      { scout: 'Разведчик', spectator: 'Зритель', jabber: 'Джеббер' },
      { scout: 'Разведчика', spectator: 'Зрителя', jabber: 'Джеббера' }],
    ['en', { scout: 'SCOUT', spectator: 'SPECTATOR', jabber: 'JABBER' },
      { scout: 'Scout', spectator: 'Spectator', jabber: 'Jabber' },
      { scout: 'the Scout', spectator: 'the Spectator', jabber: 'the Jabber' }],
  ] as const) {
    i18n.addResourceBundle(lng, 'hud', { names }, true, true);
    i18n.addResourceBundle(lng, 'game', { versus: { characters, charactersGenitive: genitive } }, true, true);
  }
}

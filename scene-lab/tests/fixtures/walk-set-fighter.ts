import { FIGHTERS, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../../src/fight/fighters.ts';

/**
 * The audit fixture for #543: an idle-fallback fighter whose declared walk
 * clip draws from a separate sprite set. The idle cel and the declared state
 * poses come from the Officer set, while the walk clip re-declares the Boxer's
 * four-frame strip (`set: 'walk'`, stride 134), so a live walk drawing must
 * resolve its sprite set and frame index together. The descriptor registers
 * through the same validated `defineFighterRegistry` path the shipping
 * fighters use; no production package imports this module.
 */
const WALKER: FighterDescriptor = {
  id: 'walker',
  vitals: 'player',
  control: 'boxer',
  geometry: 'officer',
  art: {
    spriteSet: 'officer',
    idle: { poses: [1], durationsMs: [1000] },
    walk: { set: 'walk', poses: [0, 1, 2, 3], stride: 134 },
    reactions: 'idle',
    states: { crouch: 11, blockHigh: 12, blockLow: 13, hurt: 14, falling: 15, down: 16 },
  },
  commands: [],
  grants: ['walk', 'crouch', 'block'],
  policy: undefined,
  getup: 'natural',
  publication: { state: 'released' },
  roster: true,
  name: { key: 'walker' },
  portrait: 'art/fight/officer-0.webp',
};

/** The fixture registry: the three shipping fighters unchanged plus the distinct-set walker. */
export function walkSetRegistry(): FighterRegistry {
  return defineFighterRegistry([
    FIGHTERS.descriptor('boxer'),
    FIGHTERS.descriptor('worker'),
    FIGHTERS.descriptor('officer'),
    WALKER,
  ]);
}

export const WALKER_ID = 'walker';
/** The walker's declared walk stride: the Boxer strip's 134 px. */
export const WALKER_WALK_STRIDE = 134;

import { defineArenaRegistry, type ArenaDescriptor, type ArenaRegistry } from '../src/fight/arenas.ts';
import { i18n } from '../src/i18n/index.ts';

/**
 * Test-only arena content: two complete catalog entries reusing the shared
 * resolution and resource path with their own fixture bitmaps. No production
 * page imports this module; the fixture host and unit tests provide the
 * catalog explicitly, exactly like a future content addition provides its own
 * localized catalog entry and art.
 */
export const FIXTURE_YARD_ID = 'fixture-yard';
export const FIXTURE_ALLEY_ID = 'fixture-alley';

export const fixtureArenaDescriptors: readonly ArenaDescriptor[] = [
  {
    id: FIXTURE_YARD_ID,
    name: { key: 'fixture-yard' },
    image: 'tests/fixtures/art/fixture-yard.png',
    thumbnail: 'tests/fixtures/art/fixture-yard-thumb.png',
    availability: { modes: ['story', 'versus', 'standalone', 'practice'], versusControllers: ['human', 'ai'] },
  },
  {
    id: FIXTURE_ALLEY_ID,
    name: { key: 'fixture-alley' },
    image: 'tests/fixtures/art/fixture-alley.png',
    thumbnail: 'tests/fixtures/art/fixture-alley-thumb.png',
    availability: { modes: ['story', 'versus', 'standalone', 'practice'], versusControllers: ['human', 'ai'] },
  },
];

export function fixtureArenas(): ArenaRegistry {
  return defineArenaRegistry(fixtureArenaDescriptors);
}

/** Fixture names mirror the production bundle pattern: added at runtime by the test page. */
export function installProofArenaNames(): void {
  i18n.addResourceBundle('ru', 'hud', { arenas: { [FIXTURE_YARD_ID]: 'Фикстурный двор', [FIXTURE_ALLEY_ID]: 'Фикстурный переулок' } }, true, true);
  i18n.addResourceBundle('en', 'hud', { arenas: { [FIXTURE_YARD_ID]: 'Fixture Yard', [FIXTURE_ALLEY_ID]: 'Fixture Alley' } }, true, true);
}

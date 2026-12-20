import { FIGHTERS, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../../src/fight/fighters.ts';
import { i18n } from '../../src/i18n/index.ts';

/**
 * Test-only longer fighter registry (#900): the five shipped pickable fighters
 * plus four more declared through the same validated path, so the roster strip
 * has to navigate a list longer than the shipped one. The extras reuse the
 * shipped descriptors' art, control and grants under their own ids and names;
 * no production page imports this module.
 */
const SHIPPED = ['boxer', 'worker', 'officer', 'animator', 'slider'] as const;
const EXTRA = ['fixture-extra-one', 'fixture-extra-two', 'fixture-extra-three', 'fixture-extra-four'] as const;

const EXTRA_NAMES: Record<(typeof EXTRA)[number], { ru: string; en: string }> = {
  'fixture-extra-one': { ru: 'Запасной один', en: 'Extra one' },
  'fixture-extra-two': { ru: 'Запасной два', en: 'Extra two' },
  'fixture-extra-three': { ru: 'Запасной три', en: 'Extra three' },
  'fixture-extra-four': { ru: 'Запасной четыре', en: 'Extra four' },
};

/** Every id of the longer registry in declaration order; the last one is the later fighter a pointer must reach. */
export const LONG_ROSTER_IDS: readonly string[] = [...SHIPPED, ...EXTRA];
export const LONG_ROSTER_LAST_ID = EXTRA[EXTRA.length - 1]!;

function clone(base: (typeof SHIPPED)[number], id: string): FighterDescriptor {
  // The registry entry also carries its derived `poseLimit`; validation recomputes it for the new id.
  return { ...FIGHTERS.descriptor(base), id, name: { key: id } };
}

export function longRosterRegistry(): FighterRegistry {
  return defineFighterRegistry([
    ...SHIPPED.map(id => FIGHTERS.descriptor(id)),
    ...EXTRA.map((id, index) => clone(SHIPPED[index % SHIPPED.length]!, id)),
  ]);
}

/** Fixture names mirror the production bundle pattern: added at runtime by the fixture page. */
export function installLongRosterNames(): void {
  for (const language of ['ru', 'en'] as const) {
    i18n.addResourceBundle(language, 'game', {
      versus: {
        characters: Object.fromEntries(EXTRA.map(id => [id, EXTRA_NAMES[id][language]])),
        charactersGenitive: Object.fromEntries(EXTRA.map(id => [id, EXTRA_NAMES[id][language]])),
      },
    }, true, true);
  }
}

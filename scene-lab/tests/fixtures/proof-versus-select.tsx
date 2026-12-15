import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { configure } from 'mobx';
import { I18nextProvider } from 'react-i18next';
import { GameApp } from '../../src/game/app.tsx';
import { defineArenaRegistry, type ArenaDescriptor, type ArenaRegistry } from '../../src/fight/arenas.ts';
import { i18n } from '../../src/i18n/index.ts';
import { FIXTURE_ALLEY_ID, FIXTURE_YARD_ID, fixtureArenaDescriptors, fixtureArenas, installProofArenaNames } from '../arena-fixtures.ts';

/**
 * Test-only Versus-arena host (#781): the real GameApp and shared launch path
 * run against an injected two-entry (or one/zero/long) fixture catalog. No
 * production page imports this file.
 */
configure({ enforceActions: 'always' });
installProofArenaNames();

const longIds = ['fixture-long-one', 'fixture-long-two', 'fixture-long-three', 'fixture-long-four', 'fixture-long-five', 'fixture-long-six'];
const longNames: Record<string, { ru: string; en: string }> = {
  'fixture-long-one': { ru: 'Длинная арена один', en: 'Long arena one' },
  'fixture-long-two': { ru: 'Длинная арена два', en: 'Long arena two' },
  'fixture-long-three': { ru: 'Длинная арена три', en: 'Long arena three' },
  'fixture-long-four': { ru: 'Длинная арена четыре', en: 'Long arena four' },
  'fixture-long-five': { ru: 'Длинная арена пять', en: 'Long arena five' },
  'fixture-long-six': { ru: 'Длинная арена шесть', en: 'Long arena six' },
};
for (const [language, field] of [['ru', 'ru'], ['en', 'en']] as const) {
  i18n.addResourceBundle(language, 'hud', {
    arenas: Object.fromEntries(longIds.map(id => [id, longNames[id]![field]])),
  }, true, true);
}

const longDescriptors: readonly ArenaDescriptor[] = longIds.map((id, index) => ({
  id,
  name: { key: id },
  image: index % 2 === 0 ? 'tests/fixtures/art/fixture-yard.png' : 'tests/fixtures/art/fixture-alley.png',
  thumbnail: index % 2 === 0 ? 'tests/fixtures/art/fixture-yard-thumb.png' : 'tests/fixtures/art/fixture-alley-thumb.png',
  availability: { modes: ['story', 'versus', 'standalone', 'practice'], versusControllers: ['human', 'ai'] },
}));
const manyDescriptors: readonly ArenaDescriptor[] = [...fixtureArenaDescriptors, ...longDescriptors];
const storyOnly: ArenaDescriptor = {
  id: 'fixture-story-only',
  name: { key: 'fixture-yard' },
  image: 'tests/fixtures/art/fixture-yard.png',
  thumbnail: 'tests/fixtures/art/fixture-yard-thumb.png',
  availability: { modes: ['story'] },
};

function catalogFor(name: string): ArenaRegistry {
  if (name === 'one') return defineArenaRegistry([fixtureArenaDescriptors[0]!]);
  if (name === 'zero') return defineArenaRegistry([storyOnly]);
  if (name === 'many') return defineArenaRegistry(manyDescriptors);
  return fixtureArenas();
}

const params = new URLSearchParams(location.search);
const registry = catalogFor(params.get('catalog') ?? 'two');
const random = {
  values: [] as number[],
  calls: 0,
  next(): number {
    random.calls += 1;
    return random.values.length ? random.values.shift()! : 0;
  },
};
const api = {
  catalog: (): readonly string[] => registry.ids,
  setRandom(values: readonly number[]): void {
    random.values = [...values];
    random.calls = 0;
  },
  randomCalls: (): number => random.calls,
  arenaNames: (): Record<string, string> => Object.fromEntries(registry.ids.map(id => [id, i18n.t(`hud:arenas.${registry.descriptor(id).name.key}`)])),
  fixtureIds: { yard: FIXTURE_YARD_ID, alley: FIXTURE_ALLEY_ID },
};
(window as unknown as { proofVersusSelect: typeof api }).proofVersusSelect = api;

createRoot(document.getElementById('app')!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <GameApp renderScale={0.25} arenas={registry} random={() => random.next()} />
    </I18nextProvider>
  </StrictMode>,
);

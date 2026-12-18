import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { createInstance } from 'i18next';
import { ATTACK_IDS } from '../src/fight/combat-data.ts';
import { common as commonRu, game as gameRu, hud as hudRu } from '../src/i18n/resources.ts';
import { common as commonEn, game as gameEn, hud as hudEn } from '../src/i18n/resources.en.ts';
import { changeLocale, i18n, onLocaleChange, readStoredLocale, storeLocale } from '../src/i18n/index.ts';
import { stages } from '../src/game/route.ts';
const catalogs = {
  ru: { common: commonRu, game: gameRu, hud: hudRu },
  en: { common: commonEn, game: gameEn, hud: hudEn },
} as const;

/** Leaf keys of a catalog; nested objects flatten into `a.b` paths. */
function leafKeys(value: unknown, prefix = ''): Set<string> {
  const keys = new Set<string>();
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === 'object') for (const leaf of leafKeys(child, path)) keys.add(leaf);
    else keys.add(path);
  }
  return keys;
}

/**
 * Plural keys carry a `_category` suffix resolved by Intl.PluralRules, so
 * parity compares base keys and requires every plural category of the
 * language to be present.
 */
function resolvedKeys(catalog: Record<string, unknown>, language: string): Set<string> {
  const categories = new Set(Intl.PluralRules.supportedLocalesOf(language).length ? new Intl.PluralRules(language).resolvedOptions().pluralCategories : ['other']);
  const base = new Set<string>();
  for (const namespace of Object.keys(catalog)) {
    for (const raw of leafKeys(catalog[namespace])) {
      const match = raw.match(/^(.*?_(?:one|few|many|two|zero))((?:\..*)?)$/);
      if (match) {
        const stem = match[1].replace(/_(?:one|few|many|two|zero)$/, '');
        for (const category of categories) {
          if (!leafKeys(catalog[namespace]).has(`${stem}_${category}${match[2]}`) && !leafKeys(catalog[namespace]).has(`${stem}${match[2]}`)) {
            throw new Error(`${language}:${namespace} misses plural form ${stem}_${category}${match[2]}`);
          }
        }
        base.add(`${namespace}:${stem}${match[2]}`);
      } else {
        base.add(`${namespace}:${raw}`);
      }
    }
  }
  return base;
}

describe('i18n catalogs', () => {
  it('ru and en expose the same base keys in every namespace', () => {
    assert.deepEqual([...resolvedKeys(catalogs.en, 'en')].sort(), [...resolvedKeys(catalogs.ru, 'ru')].sort());
  });

  it('every combat-catalog attack resolves a live-callout label in both languages', () => {
    // The live fight and Versus callouts render `hud:moves.<kind>` while an
    // action runs; a missing key would print the raw key to the player.
    const ru = i18n.getFixedT('ru', 'hud');
    const en = i18n.getFixedT('en', 'hud');
    for (const kind of ATTACK_IDS) {
      assert.ok(ru(`moves.${kind}`) !== `moves.${kind}`, `missing ru callout label: hud:moves.${kind}`);
      assert.ok(en(`moves.${kind}`) !== `moves.${kind}`, `missing en callout label: hud:moves.${kind}`);
    }
    assert.equal(ru('moves.shot'), 'ВЫСТРЕЛ');
    assert.equal(en('moves.shot'), 'SHOT');
  });

  it('combo message renders correct plural forms in both languages', () => {
    const ru = i18n.getFixedT('ru', 'hud');
    const en = i18n.getFixedT('en', 'hud');
    assert.equal(ru('callout.combo', { count: 2 }), '2 УДАРА ПОДРЯД');
    assert.equal(ru('callout.combo', { count: 5 }), '5 УДАРОВ ПОДРЯД');
    assert.equal(ru('callout.combo', { count: 11 }), '11 УДАРОВ ПОДРЯД');
    assert.equal(ru('callout.combo', { count: 21 }), '21 УДАР ПОДРЯД');
    assert.equal(en('callout.combo', { count: 1 }), '1 HIT IN A ROW');
    assert.equal(en('callout.combo', { count: 5 }), '5 HITS IN A ROW');
  });

  it('the temporary Story opponent notice is localized in both languages', () => {
    assert.equal(i18n.getFixedT('ru', 'hud')('temporaryOpponent'), 'Временный противник: манекен');
    assert.equal(i18n.getFixedT('en', 'hud')('temporaryOpponent'), 'Temporary opponent: dummy');
  });

  it('every story chapter resolves a name for the checkpoint notice', () => {
    for (const language of ['ru', 'en'] as const) {
      const t = i18n.getFixedT(language, 'game');
      for (const stage of stages) {
        const key = stage.id === 'prologue' || stage.id === 'epilogue' ? `game:campaign.${stage.id}` : `game:opponents.${stage.id}`;
        assert.ok(i18n.exists(key, { lng: language }), `missing ${language} chapter name: ${key}`);
      }
      assert.ok(t('campaign.survives', { chapter: t('campaign.prologue') }).includes(t('campaign.prologue')));
      assert.notEqual(t('campaign.survivesNothing'), 'campaign.survivesNothing');
    }
  });

  it('result counters decline with the hit and block counts', () => {
    const ru = i18n.getFixedT('ru', 'hud');
    const en = i18n.getFixedT('en', 'hud');
    assert.equal(ru('stats.hits', { count: 1 }), 'ПОПАДАНИЕ');
    assert.equal(ru('stats.hits', { count: 3 }), 'ПОПАДАНИЯ');
    assert.equal(ru('stats.hits', { count: 7 }), 'ПОПАДАНИЙ');
    assert.equal(ru('stats.blocks', { count: 11 }), 'БЛОКОВ');
    assert.equal(en('stats.hits', { count: 2 }), 'HITS');
    assert.equal(en('stats.blocks', { count: 1 }), 'BLOCK');
  });

  it('messages interpolate parameters without gluing string parts', () => {
    const ru = i18n.getFixedT('ru', 'hud');
    const en = i18n.getFixedT('en', 'common');
    assert.equal(ru('technique.template', { name: 'ДЖЕБ' }), 'ПРИЁМ: ДЖЕБ');
    assert.equal(ru('callout.comboDamage', { damage: 12, percent: 5 }), '−12 HP (5%)');
    assert.equal(en('pad.ready', { family: 'XBOX' }), 'GAMEPAD: XBOX — READY');
    assert.equal(ru('load.image', { name: 'boxer-3.webp' }), 'Не загрузился рисунок: boxer-3.webp');
  });

  it('a missing en key falls back to russian instead of showing a raw key', () => {
    const partial = createInstance({
      lng: 'en',
      fallbackLng: 'ru',
      defaultNS: 'game',
      initAsync: false,
      resources: {
        ru: { game: { completed: { eyebrow: 'ИСТОРИЯ ПРОЙДЕНА' } } },
        en: { game: { completed: { back: 'Main menu' } } },
      },
    });
    partial.init();
    assert.equal(partial.t('game:completed.eyebrow'), 'ИСТОРИЯ ПРОЙДЕНА');
    assert.equal(partial.t('game:completed.back'), 'Main menu');
  });
});

describe('locale storage and switching', () => {
  it('reads a saved choice and ignores unknown codes', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) };
    assert.equal(readStoredLocale(storage), undefined);
    storeLocale('en', storage);
    assert.equal(readStoredLocale(storage), 'en');
    store.set('mu-boxer.locale', 'de');
    assert.equal(readStoredLocale(storage), undefined);
  });

  it('survives unavailable storage', () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    assert.equal(readStoredLocale(broken), undefined);
    assert.doesNotThrow(() => storeLocale('en', broken));
    assert.equal(readStoredLocale(undefined), undefined);
  });

  it('switches language, persists the choice and ignores unknown codes', async () => {
    const store = new Map<string, string>();
    const previous = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    } as Storage;
    try {
      await changeLocale('ru');
      assert.equal(i18n.language, 'ru');
      await changeLocale('en');
      assert.equal(i18n.language, 'en');
      assert.equal(store.get('mu-boxer.locale'), 'en');
      await changeLocale('de');
      assert.equal(i18n.language, 'en');
      await changeLocale('ru');
      assert.equal(i18n.language, 'ru');
    } finally {
      globalThis.localStorage = previous;
    }
  });

  it('locale subscriptions can unsubscribe and do not multiply', async () => {
    await changeLocale('ru');
    let calls = 0;
    const off = onLocaleChange(() => { calls++; });
    off();
    await changeLocale('en');
    assert.equal(calls, 0);
    let batch = 0;
    const offBatch = onLocaleChange(() => { batch++; });
    await changeLocale('ru');
    await changeLocale('en');
    await changeLocale('ru');
    assert.equal(batch, 3);
    offBatch();
    await changeLocale('ru');
  });
});

describe('annotated fight markup', () => {
  const source = (file: string): string => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const annotated = (files: string[]): Set<string> => {
    const referenced = new Set<string>();
    for (const file of files) {
      for (const [, key] of source(file).matchAll(/data-i18n(?:-html|-aria)?="([^"]+)"/g)) {
        // The shell takes the arena aria key from its host; hosts pass literal catalog keys.
        if (!key.includes('${')) referenced.add(key);
      }
    }
    return referenced;
  };
  const assertCatalogued = (referenced: Set<string>): void => {
    for (const key of referenced) {
      assert.ok(i18n.exists(key, { lng: 'ru' }), `missing ru key from markup: ${key}`);
      assert.ok(i18n.exists(key, { lng: 'en' }), `missing en key from markup: ${key}`);
    }
  };

  it('every data-i18n key in the fight host markup exists in both catalogs', () => {
    const referenced = annotated(['fight.html', 'src/fight/shell.ts', 'src/fight/main.ts', 'src/fight/training.ts']);
    assert.ok(referenced.size > 20, 'annotations went missing from the fight host markup');
    assertCatalogued(referenced);
    // Host-passed arena aria keys are the only annotations the shell cannot spell out itself.
    assertCatalogued(new Set(['hud:aria.shell', 'practice:aria.shell']));
  });

  it('every data-i18n key in the practice host markup exists in both catalogs', () => {
    const referenced = annotated(['practice.html', 'src/fight/practice-markup.ts', 'src/practice/main.ts']);
    assert.ok(referenced.size > 5, 'annotations went missing from the practice host markup');
    assertCatalogued(referenced);
  });
});

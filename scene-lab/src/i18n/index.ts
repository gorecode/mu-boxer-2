import { createInstance, type i18n as I18nInstance } from 'i18next';
import { common as commonRu, game as gameRu, hud as hudRu, practice as practiceRu } from './resources.ts';
import { common as commonEn, game as gameEn, hud as hudEn, practice as practiceEn } from './resources.en.ts';

export type Locale = 'ru' | 'en';
export const locales: readonly Locale[] = ['ru', 'en'];
export const defaultLocale: Locale = 'ru';
const storageKey = 'mu-boxer.locale';

const resources = {
  ru: { common: commonRu, game: gameRu, hud: hudRu, practice: practiceRu },
  en: { common: commonEn, game: gameEn, hud: hudEn, practice: practiceEn },
};

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: (typeof resources)['ru'];
  }
}

/** Reads the saved choice; any storage failure or unknown code falls back to RU. */
export function readStoredLocale(storage?: Pick<Storage, 'getItem'>): Locale | undefined {
  try {
    const value = (storage ?? globalThis.localStorage)?.getItem(storageKey) ?? undefined;
    return locales.includes(value as Locale) ? (value as Locale) : undefined;
  } catch {
    return undefined;
  }
}

/** Persists the choice; storage failures never break the running game. */
export function storeLocale(locale: Locale, storage?: Pick<Storage, 'setItem'>): void {
  try {
    (storage ?? globalThis.localStorage)?.setItem(storageKey, locale);
  } catch {
    /* Private mode or a full quota: the choice just stays for this page load. */
  }
}

export const i18n: I18nInstance = createInstance({
  lng: readStoredLocale() ?? defaultLocale,
  fallbackLng: defaultLocale,
  supportedLngs: locales,
  nonExplicitSupportedLngs: false,
  defaultNS: 'common',
  resources,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
  initAsync: false,
});
i18n.init();

/** Only RU/EN exist; an unknown code keeps the current language. */
export function changeLocale(locale: string): Promise<void> {
  if (!locales.includes(locale as Locale) || i18n.language === locale) return Promise.resolve();
  return i18n.changeLanguage(locale).then(() => {
    storeLocale(locale as Locale);
  });
}

/** Language changes never restart the game; the page and adapters subscribe. */
export function onLocaleChange(listener: () => void): () => void {
  i18n.on('languageChanged', listener);
  return () => i18n.off('languageChanged', listener);
}

/** Optional interpolation values stored on the element; corrupt JSON just means none. */
function domParams(element: HTMLElement): Record<string, unknown> | undefined {
  const raw = element.dataset.i18nParams;
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/** Applies catalog strings to explicitly annotated elements only. */
export function applyDomTranslations(root: ParentNode): void {
  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n]')) element.textContent = i18n.t(element.dataset.i18n!, { ...domParams(element) });
  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n-html]')) element.innerHTML = i18n.t(element.dataset.i18nHtml!);
  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n-aria]')) element.setAttribute('aria-label', i18n.t(element.dataset.i18nAria!, { ...domParams(element) }));
}

if (typeof document !== 'undefined') {
  document.documentElement.lang = i18n.language;
  i18n.on('languageChanged', language => {
    document.documentElement.lang = language;
  });
}

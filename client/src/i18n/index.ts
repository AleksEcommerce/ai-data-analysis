// Interface languages. Dictionaries live in ru.ts (reference), en.ts, de.ts; en and de
// are typed as `Messages`, so a missing or extra key fails the TypeScript build.
// Adding a language: a new dictionary file + an entry in LOCALES/TAGS/DICTIONARIES.
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import { ru } from './ru';
import { en } from './en';
import { de } from './de';

export type Messages = typeof ru;
export type Locale = 'ru' | 'en' | 'de';
export const LOCALES: Locale[] = ['ru', 'en', 'de'];
/** Number and date formats: English uses the American style. */
export const TAGS: Record<Locale, string> = { ru: 'ru-RU', en: 'en-US', de: 'de-DE' };
const DICTIONARIES: Record<Locale, Messages> = { ru, en, de };
const STORAGE_KEY = 'puremetics.locale';

/** First visit: the browser language if supported (ru, de), otherwise English. */
export function detectLocale(saved: string | null, browser: readonly string[]): Locale {
  if (saved && (LOCALES as string[]).includes(saved)) return saved as Locale;
  for (const language of browser) {
    const base = language.toLowerCase().split('-')[0];
    if ((LOCALES as string[]).includes(base)) return base as Locale;
  }
  return 'en';
}

function initialLocale(): Locale {
  let saved: string | null = null;
  try { saved = globalThis.localStorage?.getItem(STORAGE_KEY) ?? null; } catch { /* private mode */ }
  const browser = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  return detectLocale(saved, browser);
}

export const localeStore = createStore<{ locale: Locale; setLocale(locale: Locale): void }>()(set => ({
  locale: initialLocale(),
  setLocale: locale => {
    set({ locale });
    try { globalThis.localStorage?.setItem(STORAGE_KEY, locale); } catch { /* keep in memory */ }
    if (typeof document !== 'undefined') document.documentElement.lang = locale;
  },
}));
if (typeof document !== 'undefined') document.documentElement.lang = localeStore.getState().locale;

/** Current dictionary for plain functions; components use useT() to re-render on change. */
export const m = (): Messages => DICTIONARIES[localeStore.getState().locale];
export const tag = (): string => TAGS[localeStore.getState().locale];
export const dictionary = (locale: Locale): Messages => DICTIONARIES[locale];

export function useT(): Messages { return DICTIONARIES[useStore(localeStore, s => s.locale)]; }
export function useLocale() { return useStore(localeStore); }

export { plural } from './plural';

// Default titles (page, sections, template widget) are stored as text in the layout.
// They are shown in the current language until the owner types a title of their own.
const DEFAULT_TITLES: Record<string, (t: Messages) => string> = {
  pageTitle: t => t.defaults.pageTitle,
  overview: t => t.defaults.overview,
  days_1_10: t => t.defaults.days(1, 10),
  days_11_21: t => t.defaults.days(11, 21),
  newSection: t => t.app.newSection,
  returning_orders: t => t.templates.returning_orders,
};
export function displayTitle(title: string, t: Messages = m()): string {
  for (const get of Object.values(DEFAULT_TITLES)) {
    if (LOCALES.some(locale => get(DICTIONARIES[locale]) === title)) return get(t);
  }
  return title;
}

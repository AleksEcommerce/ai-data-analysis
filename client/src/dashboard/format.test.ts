import { afterAll, describe, expect, test } from 'vitest';
import { delta, formatBucket, formatPeriod, formatValue, niceMax } from './format';
import { detectLocale, displayTitle, localeStore, plural } from '../i18n';
import { ru } from '../i18n/ru';
import { en } from '../i18n/en';
import { de } from '../i18n/de';

const nb = (s: string) => s.replace(/[\s ]/g, ' ');
const use = (locale: 'ru' | 'en' | 'de') => localeStore.getState().setLocale(locale);
afterAll(() => use('ru'));

describe('formats per language', () => {
  test('English uses the American style', () => {
    use('en');
    expect(formatValue('money', '38774.67')).toBe('38,774.67');
    expect(formatValue('count', 2668)).toBe('2,668');
    expect(formatValue('ratio', 0.538011)).toBe('53.8%');
    expect(formatValue('money', null)).toBe('n/a');
    expect(delta('count', 508, 461)).toEqual({ text: '+10.2%', direction: 'up' });
    expect(delta('ratio', 0.5, 0.52)).toEqual({ text: '-2.0 pp', direction: 'down' });
    expect(nb(formatPeriod({ from: '2026-11-01', to: '2026-11-10' }))).toBe('Nov 1 – 10, 2026');
    expect(formatBucket('week', '2026-11-02')).toBe('week of Nov 2');
  });
  test('Russian', () => {
    use('ru');
    expect(nb(formatValue('money', '38774.67'))).toBe('38 774,67');
    expect(nb(formatValue('ratio', 0.538011))).toBe('53,8 %');
    expect(nb(delta('count', 508, 461)!.text)).toBe('+10,2 %');
    expect(delta('ratio', 0.5, 0.52)!.text).toBe('-2,0 п.п.');
    expect(nb(formatPeriod({ from: '2026-11-01', to: '2026-11-10' }))).toMatch(/^1\s?[–-]\s?10 нояб\. 2026/);
    expect(formatValue('money', null)).toBe('н/д');
  });
  test('German', () => {
    use('de');
    expect(formatValue('money', '38774.67')).toBe('38.774,67');
    expect(nb(formatValue('ratio', 0.538011))).toBe('53,8 %');
    expect(nb(formatPeriod({ from: '2026-11-01', to: '2026-11-10' }))).toMatch(/^1\.\s?[–-]\s?10\. Nov\. 2026$/);
  });
  test('axis maximum', () => {
    expect(niceMax(87)).toBe(100);
    expect(niceMax(2291)).toBe(2500);
    expect(niceMax(0)).toBe(1);
  });
});

describe('languages', () => {
  test('first visit follows the browser language, saved choice wins', () => {
    expect(detectLocale(null, ['de-DE', 'en'])).toBe('de');
    expect(detectLocale(null, ['ru'])).toBe('ru');
    expect(detectLocale(null, ['fr-FR'])).toBe('en');
    expect(detectLocale('ru', ['de-DE'])).toBe('ru');
    expect(detectLocale('xx', ['de-DE'])).toBe('de');
  });
  test('plurals', () => {
    expect(ru.section.widgetCount(1)).toBe('1 виджет');
    expect(ru.section.widgetCount(3)).toBe('3 виджета');
    expect(ru.section.widgetCount(5)).toBe('5 виджетов');
    expect(en.section.widgetCount(1)).toBe('1 widget');
    expect(en.section.widgetCount(9)).toBe('9 widgets');
    expect(de.section.widgetCount(2)).toBe('2 Widgets');
    expect(plural(21, { one: 'a', few: 'b', many: 'c', other: 'd' }, 'ru-RU')).toBe('a');
  });
  test('every dictionary has the same keys (runtime check in addition to types)', () => {
    const keys = (o: object, prefix = ''): string[] => Object.entries(o).flatMap(([k, v]) =>
      v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]);
    const reference = keys(ru).sort();
    expect(keys(en).sort()).toEqual(reference);
    expect(keys(de).sort()).toEqual(reference);
  });
});

test('default titles follow the language; own titles stay', () => {
  expect(displayTitle('Puremetics: обзор', en)).toBe('Puremetics: overview');
  expect(displayTitle('Days 11–21', ru)).toBe('Дни 11–21');
  expect(displayTitle('Обзор', de)).toBe('Übersicht');
  expect(displayTitle('Мои KPI', en)).toBe('Мои KPI');
});

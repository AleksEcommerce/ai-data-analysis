// Calendar logic in shop days (YYYY-MM-DD). "today" comes from /api/catalog,
// which computes it in the shop time zone; the browser clock is not used.
import type { Compare, DateRange, Granularity, Period, RelativePreset } from './types';
import { m } from '../i18n';
import { formatPeriod } from './format';

const DAY = 86400000;
const parse = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number) => new Date(parse(d) + n * DAY).toISOString().slice(0, 10);
export const dayCount = (p: Period) => Math.round((parse(p.to) - parse(p.from)) / DAY) + 1;
export const isValidDate = (d: unknown): d is string =>
  typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(parse(d)) && new Date(parse(d)).toISOString().slice(0, 10) === d;
const weekStart = (d: string) => addDays(d, -((new Date(parse(d)).getUTCDay() + 6) % 7));
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
const yearStart = (d: string) => `${d.slice(0, 4)}-01-01`;

/** Preset names in the current interface language. */
export const presetLabel = (preset: RelativePreset) => m().presets[preset];
export const PRESETS: RelativePreset[] = ['yesterday', 'last_7_days', 'last_30_days', 'last_90_days', 'this_week', 'last_week', 'this_month', 'last_month', 'this_year'];

/** Relative presets end yesterday: today is incomplete in the source. */
export function resolvePreset(preset: RelativePreset, today: string): Period {
  const yesterday = addDays(today, -1);
  switch (preset) {
    case 'yesterday': return { from: yesterday, to: yesterday };
    case 'last_7_days': return { from: addDays(today, -7), to: yesterday };
    case 'last_30_days': return { from: addDays(today, -30), to: yesterday };
    case 'last_90_days': return { from: addDays(today, -90), to: yesterday };
    case 'this_week': return { from: weekStart(yesterday), to: yesterday };
    case 'last_week': { const from = addDays(weekStart(today), -7); return { from, to: addDays(from, 6) }; }
    case 'this_month': return { from: monthStart(yesterday), to: yesterday };
    case 'last_month': { const to = addDays(monthStart(today), -1); return { from: monthStart(to), to }; }
    case 'this_year': return { from: yearStart(yesterday), to: yesterday };
  }
}

export function resolveRange(range: DateRange, today: string): Period {
  return range.kind === 'fixed' ? { from: range.from, to: range.to } : resolvePreset(range.preset, today);
}

const minusYear = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate(); // Feb 29 -> Feb 28
  return `${y - 1}-${String(m).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
};

export function resolveCompare(compare: Compare, period: Period): Period | null {
  switch (compare.kind) {
    case 'none': return null;
    case 'previous_period': { const to = addDays(period.from, -1); return { from: addDays(to, 1 - dayCount(period)), to }; }
    case 'previous_year': return { from: minusYear(period.from), to: minusYear(period.to) };
    case 'custom': return { from: compare.from, to: compare.to };
  }
}

export function resolveGranularity(granularity: Granularity, period: Period): 'day' | 'week' | 'month' {
  if (granularity !== 'auto') return granularity;
  const days = dayCount(period);
  return days <= 31 ? 'day' : days <= 120 ? 'week' : 'month';
}

export function describeRange(range: DateRange): string {
  return range.kind === 'relative' ? presetLabel(range.preset) : formatPeriod(range);
}

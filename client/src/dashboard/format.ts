// Display formatting in the current interface language (ru-RU, en-US, de-DE).
// Currency is not confirmed by the analyst, so money is shown without a symbol.
import { m, tag } from '../i18n';

export type Unit = 'count' | 'money' | 'ratio';
export type Value = number | string | null;

const num = (v: Value) => v === null ? null : typeof v === 'number' ? v : Number(v);
const fmt = (n: number, digits: number, options: Intl.NumberFormatOptions = {}) =>
  n.toLocaleString(tag(), { minimumFractionDigits: digits, maximumFractionDigits: digits, ...options });

export function formatValue(unit: Unit, value: Value): string {
  const n = num(value);
  if (n === null || !Number.isFinite(n)) return m().common.notAvailable;
  if (unit === 'ratio') return fmt(n, 1, { style: 'percent' });
  if (unit === 'money') return fmt(n, 2);
  return fmt(n, 0);
}

/** Short axis labels: 38.8K, 38,8 тыс., 38,8 Tsd. */
export function formatCompact(unit: Unit, value: number): string {
  if (unit === 'ratio') return fmt(value, 0, { style: 'percent' });
  return value.toLocaleString(tag(), { notation: 'compact', maximumFractionDigits: 1 });
}

export type Delta = { text: string; direction: 'up' | 'down' | 'flat' } | null;

/** Change vs comparison: percentage points for ratios, relative percent otherwise. */
export function delta(unit: Unit, current: Value, previous: Value): Delta {
  const a = num(current), b = num(previous);
  if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  const diff = unit === 'ratio' ? (a - b) * 100 : b === 0 ? null : (a - b) / Math.abs(b) * 100;
  if (diff === null) return null;
  const rounded = Math.round(diff * 10) / 10;
  const direction = rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'flat';
  const text = unit === 'ratio'
    ? `${fmt(rounded, 1, { signDisplay: 'exceptZero' })} ${m().format.percentPoints}`
    : fmt(rounded / 100, 1, { style: 'percent', signDisplay: 'exceptZero' });
  return { text, direction };
}

const toDate = (d: string) => new Date(`${d}T00:00:00Z`);
const dates = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(tag(), { timeZone: 'UTC', ...options });

/** Nov 1 · 1 нояб. · 1. Nov. */
export function formatDay(d: string) { return dates({ day: 'numeric', month: 'short' }).format(toDate(d)); }

/** A period in the language's own range style: Nov 1 – 10, 2026 · 1–10 нояб. 2026 г. · 1.–10. Nov. 2026 */
export function formatPeriod(p: { from: string; to: string }) {
  const format = dates({ day: 'numeric', month: 'short', year: 'numeric' });
  return p.from === p.to ? format.format(toDate(p.from)) : format.formatRange(toDate(p.from), toDate(p.to));
}

/** Point label for a time bucket. */
export function formatBucket(granularity: string, key: string) {
  if (granularity === 'month') return dates({ month: 'short', year: 'numeric' }).format(toDate(key));
  if (granularity === 'week') return m().chart.weekOf(formatDay(key));
  return formatDay(key);
}

export function formatTime(date: Date, withDate = false) {
  return date.toLocaleString(tag(), withDate ? { dateStyle: 'short', timeStyle: 'short' } : { hour: '2-digit', minute: '2-digit' });
}

/** Rounds an axis maximum up to 1, 2, 2.5 or 5 × 10^n. */
export function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find(s => s * power >= value)!;
  return step * power;
}

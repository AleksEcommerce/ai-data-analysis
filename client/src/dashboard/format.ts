// Display formatting (ru-RU). Currency is not confirmed by the analyst, so money
// is shown without a currency symbol.
export type Unit = 'count' | 'money' | 'ratio';
export type Value = number | string | null;

const num = (v: Value) => v === null ? null : typeof v === 'number' ? v : Number(v);
const fmt = (n: number, digits: number) => n.toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function formatValue(unit: Unit, value: Value): string {
  const n = num(value);
  if (n === null || !Number.isFinite(n)) return 'н/д';
  if (unit === 'ratio') return `${fmt(n * 100, 1)} %`;
  if (unit === 'money') return fmt(n, 2);
  return fmt(n, 0);
}

/** Short axis labels: 38,8 тыс. */
export function formatCompact(unit: Unit, value: number): string {
  if (unit === 'ratio') return `${fmt(value * 100, 0)} %`;
  return value.toLocaleString('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });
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
  return { text: `${rounded > 0 ? '+' : ''}${fmt(rounded, 1)}${unit === 'ratio' ? ' п.п.' : ' %'}`, direction };
}

const dayFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('ru-RU', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const toDate = (d: string) => new Date(`${d}T00:00:00Z`);

export function formatDay(d: string) { return dayFormat.format(toDate(d)); }

export function formatPeriod(p: { from: string; to: string }) {
  const year = (d: string) => d.slice(0, 4);
  const from = formatDay(p.from), to = formatDay(p.to);
  if (p.from === p.to) return `${from} ${year(p.to)}`;
  return `${from}${year(p.from) !== year(p.to) ? ` ${year(p.from)}` : ''} – ${to} ${year(p.to)}`;
}

/** Point label for a time bucket. */
export function formatBucket(granularity: string, key: string) {
  if (granularity === 'month') return monthFormat.format(toDate(key));
  if (granularity === 'week') return `нед. с ${formatDay(key)}`;
  return formatDay(key);
}

/** Rounds an axis maximum up to 1, 2, 2.5 or 5 × 10^n. */
export function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find(s => s * power >= value)!;
  return step * power;
}

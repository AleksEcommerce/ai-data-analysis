// Monthly facts for the analyst agent. Every number the agent may quote is computed
// here with the same catalog and aggregation as the dashboard; the model only writes text.
// Pure functions: no I/O, tested on synthetic rows (test/agent-facts.test.js).
import { METRICS, DIMENSIONS } from '../metrics/catalog.js';
import { parseQuery, runQuery } from '../metrics/query.js';
import { toUnits, formatUnits } from '../metrics/decimal.js';
import { addDays, monthStart, monthEnd, dayCount, isValidDate } from '../metrics/dates.js';

const SEGMENT_LABELS = Object.fromEntries(DIMENSIONS.customer_segment.values.map(v => [v.key, v.label]));
const KPI_IDS = ['orders', 'net_sales', 'total_sales', 'net_items_sold', 'aov', 'new_customer_order_share', 'new_customer_sales_share'];
const SPIKE_FACTOR = 2.5; // busy day: more orders than 2.5 x the median day of both periods
const RETURNING_SPIKE_FACTOR = 6; // one-day burst of returning customers (mailing to the base?)
const TOP_CATEGORIES = 8;

const round = (value, digits = 1) => value === null || !Number.isFinite(value) ? null : Math.round(value * 10 ** digits) / 10 ** digits;
const num = value => value === null || value === undefined ? null : Number(value);
/** Relative change in percent, null for a zero or missing base. */
export function pctChange(previous, current) {
  const a = num(previous), b = num(current);
  return a === null || b === null || a === 0 ? null : round((b / a - 1) * 100);
}
/** Change of a 0..1 ratio in percentage points. */
const ppChange = (previous, current) => previous === null || current === null ? null : round((current - previous) * 100);
const perUnit = (a, b) => { const x = num(a), y = num(b); return x === null || !y ? null : round(x / y, 2); };
const moneyDelta = (previous, current) => formatUnits(toUnits(current ?? '0') - toUnits(previous ?? '0'));

export function previousMonth(today) { return monthStart(addDays(monthStart(today), -1)).slice(0, 7); }

/**
 * Current period = the month up to the last complete day; previous = the month before.
 * An incomplete month is compared with the same number of days of the previous month.
 */
export function monthPeriods(month, today) {
  if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month) || !isValidDate(`${month}-01`)) throw new FactsError('Месяц укажите в формате ГГГГ-ММ, например 2026-11.');
  const from = `${month}-01`;
  const lastComplete = addDays(today, -1);
  if (from > lastComplete) throw new FactsError(`За ${month} ещё нет завершённых дней.`);
  const end = monthEnd(from);
  const to = end < lastComplete ? end : lastComplete;
  const complete = to === end;
  const prevFrom = monthStart(addDays(from, -1));
  const prevEnd = monthEnd(prevFrom);
  const sameDays = addDays(prevFrom, dayCount(from, to) - 1);
  const prevTo = complete || sameDays > prevEnd ? prevEnd : sameDays;
  return {
    current: { month, from, to, days: dayCount(from, to), complete },
    previous: { month: prevFrom.slice(0, 7), from: prevFrom, to: prevTo, days: dayCount(prevFrom, prevTo), complete: prevTo === prevEnd },
  };
}

export class FactsError extends Error {}

/** Builds the monthly facts from source rows covering previous.from..current.to. */
export function buildMonthlyFacts(rows, { month, today, shop = 'Puremetics' }) {
  const { current, previous } = monthPeriods(month, today);
  const ranges = [current, previous].map(({ from, to }) => ({ from, to }));
  const run = (body, own = ranges) => runQuery(parseQuery({ ranges: own, ...body }), rows, { today });
  const warnings = new Map();
  const keep = result => { for (const w of result.warnings) if (!warnings.has(w.code)) warnings.set(w.code, w.message); return result; };

  // Key figures, current vs previous period.
  const kpi = keep(run({ metrics: KPI_IDS }));
  const [cur, prev] = kpi.ranges.map(r => r.series[0].totals);
  const kpis = KPI_IDS.map(id => {
    const m = METRICS[id];
    const change = m.unit === 'ratio' ? { pp: ppChange(prev[id], cur[id]) } : { pct: pctChange(prev[id], cur[id]) };
    return { id, label: m.label, unit: m.unit, status: m.status, current: cur[id], previous: prev[id], ...change };
  });
  const derived = [
    { id: 'items_per_order', label: 'Товаров в заказе', current: perUnit(cur.net_items_sold, cur.orders), previous: perUnit(prev.net_items_sold, prev.orders) },
    { id: 'net_sales_per_item', label: 'Чистые продажи на проданную единицу', current: perUnit(cur.net_sales, cur.net_items_sold), previous: perUnit(prev.net_sales, prev.net_items_sold) },
  ].map(d => ({ ...d, pct: pctChange(d.previous, d.current) }));

  // New vs returning customers.
  const seg = keep(run({ metrics: ['orders', 'net_sales', 'aov'], breakdown: 'customer_segment' }));
  const segPoints = seg.ranges.map(r => new Map(r.series[0].points.map(p => [p.key, p.values])));
  const segments = Object.keys(SEGMENT_LABELS).map(key => {
    const c = segPoints[0].get(key) ?? {}, p = segPoints[1].get(key) ?? {};
    return {
      key, label: SEGMENT_LABELS[key],
      orders: { current: c.orders ?? 0, previous: p.orders ?? 0, pct: pctChange(p.orders ?? 0, c.orders ?? 0) },
      net_sales: { current: c.net_sales ?? '0.00', previous: p.net_sales ?? '0.00', pct: pctChange(p.net_sales ?? 0, c.net_sales ?? 0) },
      aov: { current: c.aov ?? null, previous: p.aov ?? null, pct: pctChange(p.aov ?? null, c.aov ?? null) },
    };
  });

  // Entry categories: which ones moved net sales the most.
  const cat = keep(run({ metrics: ['net_sales', 'orders'], breakdown: 'entry_category' }));
  const catPoints = cat.ranges.map(r => new Map(r.series[0].points.map(p => [p.key, p])));
  const growth = toUnits(cur.net_sales) - toUnits(prev.net_sales);
  const categories = [...new Set([...catPoints[0].keys(), ...catPoints[1].keys()])].map(key => {
    const c = catPoints[0].get(key), p = catPoints[1].get(key);
    const cn = c?.values.net_sales ?? '0.00', pn = p?.values.net_sales ?? '0.00';
    const delta = toUnits(cn) - toUnits(pn);
    return {
      key, label: (c ?? p).label,
      net_sales: { current: cn, previous: pn, delta: formatUnits(delta), pct: pctChange(pn, cn) },
      orders: { current: c?.values.orders ?? 0, previous: p?.values.orders ?? 0 },
      share_of_change_pct: growth === 0n ? null : round(Number(delta * 10000n / growth) / 100),
      _abs: delta < 0n ? -delta : delta,
    };
  }).sort((a, b) => (b._abs > a._abs ? 1 : b._abs < a._abs ? -1 : 0));
  const top = categories.slice(0, TOP_CATEGORIES), rest = categories.slice(TOP_CATEGORIES);
  const strip = ({ _abs, ...c }) => c;
  const restSum = field => formatUnits(rest.reduce((s, c) => s + toUnits(c.net_sales[field]), 0n));
  const categoryFacts = {
    note: DIMENSIONS.entry_category.note,
    top_movers: top.map(strip),
    others: rest.length ? { count: rest.length, net_sales: { current: restSum('current'), previous: restSum('previous'), delta: moneyDelta(restSum('previous'), restSum('current')) } } : null,
  };

  // One-day spikes: days far above the median day of both periods.
  const span = { from: previous.from, to: current.to };
  const daily = run({ metrics: ['orders', 'net_sales'], breakdown: 'day', split: 'customer_segment' }, [span]).ranges[0].series;
  const days = daily[0].points.map((point, i) => {
    const bySegment = Object.fromEntries(daily.map(s => [s.key, s.points[i].values]));
    const orders = daily.reduce((s, series) => s + series.points[i].values.orders, 0);
    const net = formatUnits(daily.reduce((s, series) => s + toUnits(series.points[i].values.net_sales), 0n));
    return { day: point.key, orders, net_sales: net, bySegment };
  });
  const medianOf = values => { const v = [...values].sort((a, b) => a - b); return v.length ? (v[Math.floor((v.length - 1) / 2)] + v[Math.ceil((v.length - 1) / 2)]) / 2 : 0; };
  const returningOf = d => d.bySegment['Returning customer']?.orders ?? 0;
  const median = medianOf(days.map(d => d.orders));
  const returningMedian = medianOf(days.map(returningOf));
  const isReturningSpike = d => returningMedian > 0 && returningOf(d) > RETURNING_SPIKE_FACTOR * returningMedian;
  const inPeriod = (d, p) => d.day >= p.from && d.day <= p.to;
  const spikes = days.filter(d => (median > 0 && d.orders > SPIKE_FACTOR * median) || isReturningSpike(d)).map(d => ({
    day: d.day,
    kind: isReturningSpike(d) ? 'returning_burst' : 'busy_day',
    period: inPeriod(d, current) ? 'current' : inPeriod(d, previous) ? 'previous' : 'between',
    orders: d.orders,
    returning_orders: d.bySegment['Returning customer']?.orders ?? 0,
    new_orders: d.bySegment['New customer']?.orders ?? 0,
    net_sales: d.net_sales,
    share_of_period_net_sales_pct: inPeriod(d, current) ? round(Number(toUnits(d.net_sales) * 10000n / (toUnits(cur.net_sales) || 1n)) / 100)
      : inPeriod(d, previous) ? round(Number(toUnits(d.net_sales) * 10000n / (toUnits(prev.net_sales) || 1n)) / 100) : null,
  }));
  const withoutSpikes = (p, totals) => {
    const own = spikes.filter(s => s.kind === 'returning_burst' && s.period === (p === current ? 'current' : 'previous'));
    const orders = totals.orders - own.reduce((s, x) => s + x.orders, 0);
    const net = formatUnits(toUnits(totals.net_sales) - own.reduce((s, x) => s + toUnits(x.net_sales), 0n));
    return { orders, net_sales: net };
  };
  const exSpikeCur = withoutSpikes(current, cur), exSpikePrev = withoutSpikes(previous, prev); // only returning bursts are excluded

  const notes = [];
  if (!current.complete) notes.push(`Месяц ${current.month} неполный: данные по ${current.to} включительно, сравнение с теми же ${current.days} днями месяца ${previous.month}.`);
  notes.push(`Категория входа: ${DIMENSIONS.entry_category.note}`);
  notes.push(`Тип клиента: ${DIMENSIONS.customer_segment.note}`);
  for (const id of ['net_sales', 'aov']) notes.push(`${METRICS[id].label}: ${METRICS[id].note}`);
  notes.push('В витрине BigQuery нет товаров, промокодов, сессий и остатков: их дают инструменты shopify_*, если магазин подключён. Расходов на рекламу нет нигде.');

  return {
    shop,
    currency_note: 'Валюта в источнике не указана, предположительно EUR.',
    periods: { current, previous },
    kpis,
    derived,
    segments,
    categories: categoryFacts,
    daily_median_orders: median,
    spikes: {
      rule: `busy_day: заказов больше, чем ${SPIKE_FACTOR} x медианный день обоих периодов (${median}). returning_burst: заказов повторных клиентов больше, чем ${RETURNING_SPIKE_FACTOR} x их медианный день (${returningMedian}).`,
      days: spikes,
    },
    without_returning_bursts: {
      current: exSpikeCur, previous: exSpikePrev,
      orders_pct: pctChange(exSpikePrev.orders, exSpikeCur.orders), net_sales_pct: pctChange(exSpikePrev.net_sales, exSpikeCur.net_sales),
    },
    warnings: [...warnings.values()],
    notes,
  };
}

// Validates widget queries and aggregates source rows according to the catalog.
// Pure functions: no I/O, so they are tested on synthetic rows.
import { SOURCE, DIMENSIONS, METRICS, BREAKDOWNS, TIME_BREAKDOWNS, LIMITS } from './catalog.js';
import { toUnits, formatUnits, unitsToCount } from './decimal.js';
import { isValidDate, dayCount, eachDay, weekStart, monthStart, monthEnd, addDays } from './dates.js';

// Messages stay in Russian for logs and API users; the dashboard translates by code.
export class QueryError extends Error {
  constructor(message) { super(message); this.status = 400; this.code = 'invalid_query'; }
}

const SEGMENT = 'customer_segment';
const MEASURES = Object.keys(SOURCE.measures);
const emptyMeasures = () => Object.fromEntries(MEASURES.map(field => [field, 0n]));

export function parseQuery(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new QueryError('Ожидается JSON-объект запроса.');
  const metrics = body.metrics;
  if (!Array.isArray(metrics) || metrics.length < 1 || metrics.length > LIMITS.maxMetrics) {
    throw new QueryError(`Укажите от 1 до ${LIMITS.maxMetrics} показателей.`);
  }
  for (const id of metrics) if (typeof id !== 'string' || !Object.hasOwn(METRICS, id)) throw new QueryError(`Неизвестный показатель: ${String(id)}.`);

  const breakdown = body.breakdown ?? 'none';
  if (!BREAKDOWNS.includes(breakdown)) throw new QueryError(`Неизвестный разрез: ${String(breakdown)}.`);
  const split = body.split ?? null;
  if (split !== null && !Object.hasOwn(DIMENSIONS, split)) throw new QueryError(`Неизвестная разбивка: ${String(split)}.`);
  if (split !== null && split === breakdown) throw new QueryError('Разрез и разбивка должны отличаться.');

  const filters = {};
  if (body.filters !== undefined) {
    if (!body.filters || typeof body.filters !== 'object' || Array.isArray(body.filters)) throw new QueryError('Фильтры должны быть объектом.');
    for (const [dimension, values] of Object.entries(body.filters)) {
      if (!Object.hasOwn(DIMENSIONS, dimension)) throw new QueryError(`Неизвестный фильтр: ${dimension}.`);
      if (!Array.isArray(values) || values.length > LIMITS.maxFilterValues || values.some(v => typeof v !== 'string')) {
        throw new QueryError(`Фильтр ${dimension}: ожидается список строк (до ${LIMITS.maxFilterValues}).`);
      }
      if (values.length) filters[dimension] = [...new Set(values)];
    }
  }

  const ranges = body.ranges;
  if (!Array.isArray(ranges) || ranges.length < 1 || ranges.length > LIMITS.maxRanges) {
    throw new QueryError(`Укажите от 1 до ${LIMITS.maxRanges} периодов.`);
  }
  const parsedRanges = ranges.map(range => {
    if (!range || !isValidDate(range.from) || !isValidDate(range.to)) throw new QueryError('Период: укажите существующие даты в формате YYYY-MM-DD.');
    if (range.from > range.to || dayCount(range.from, range.to) > LIMITS.maxDays) throw new QueryError(`Период должен быть от 1 до ${LIMITS.maxDays} дней.`);
    return { from: range.from, to: range.to };
  });

  const unique = [...new Set(metrics)];
  for (const id of unique) {
    const blocked = (METRICS[id].disallowedDimensions ?? []).find(d => d === breakdown || d === split);
    if (blocked) throw new QueryError(`Показатель «${METRICS[id].label}» нельзя делить по измерению «${DIMENSIONS[blocked].label}».`);
  }
  return { metrics: unique, breakdown, split, filters, ranges: parsedRanges };
}

function normalizeRow(row) {
  const result = { report_day: String(row.report_day) };
  for (const d of Object.values(DIMENSIONS)) {
    result[d.field] = row[d.field] == null ? '' : String(row[d.field]);
    if (d.labelField) result[d.labelField] = row[d.labelField] == null ? '' : String(row[d.labelField]);
  }
  for (const field of MEASURES) result[field] = toUnits(row[field]);
  return result;
}

function addInto(target, row) { for (const field of MEASURES) target[field] += row[field]; }

function formatValue(unit, value) {
  if (value === null || value === undefined) return null;
  if (unit === 'ratio') return value;
  if (unit === 'money') return formatUnits(value, 2);
  return unitsToCount(value);
}

function compareValues(a, b) {
  const rank = v => v === null ? -Infinity : typeof v === 'string' ? Number(v) : v;
  return rank(b) - rank(a);
}

/** Builds time or dimension points for one range. */
function pointsFor(breakdown, range, rows, labelOf) {
  if (breakdown === 'none') return { keyOf: () => 'total', points: [{ key: 'total', label: 'Итого' }] };
  if (breakdown === 'day') return { keyOf: r => r.report_day, points: eachDay(range.from, range.to).map(day => ({ key: day, label: day })) };
  if (breakdown === 'week' || breakdown === 'month') {
    const startOf = breakdown === 'week' ? weekStart : monthStart;
    const endOf = breakdown === 'week' ? day => addDays(weekStart(day), 6) : monthEnd;
    const keys = [...new Set(eachDay(range.from, range.to).map(startOf))];
    return {
      keyOf: r => startOf(r.report_day),
      points: keys.map(key => ({ key, label: key, ...((key < range.from || endOf(key) > range.to) ? { partial: true } : {}) })),
    };
  }
  const field = DIMENSIONS[breakdown].field;
  const keys = [...new Set(rows.map(r => r[field]))];
  return { keyOf: r => r[field], points: keys.map(key => ({ key, label: labelOf(breakdown, key) })) };
}

/**
 * Aggregates rows for a parsed query.
 * @param {object} query result of parseQuery
 * @param {object[]} sourceRows rows as returned by the source (numbers or decimal strings)
 * @param {{ today?: string }} context shop calendar day, for freshness warnings
 */
export function runQuery(query, sourceRows, { today } = {}) {
  const rows = sourceRows.map(normalizeRow);
  const segmentFilter = query.filters[SEGMENT] ?? null;
  const otherFilters = Object.entries(query.filters).filter(([dimension]) => dimension !== SEGMENT)
    .map(([dimension, values]) => [DIMENSIONS[dimension].field, new Set(values)]);
  const passes = row => otherFilters.every(([field, values]) => values.has(row[field]));

  const names = new Map(); // dimension -> key -> label (source names win over catalog labels)
  for (const [id, d] of Object.entries(DIMENSIONS)) names.set(id, new Map(d.values.map(v => [v.key, v.label])));
  for (const row of rows) for (const [id, d] of Object.entries(DIMENSIONS)) {
    if (d.labelField && row[d.labelField]) names.get(id).set(row[d.field], row[d.labelField]);
  }
  const unknownValues = new Set();
  const labelOf = (dimension, key) => {
    const label = names.get(dimension).get(key);
    if (label === undefined) { unknownValues.add(`${DIMENSIONS[dimension].label}: ${key}`); return key || '(пусто)'; }
    return label;
  };
  for (const row of rows) for (const id of Object.keys(DIMENSIONS)) labelOf(id, row[DIMENSIONS[id].field]);

  let returnRows = 0;
  const resultRanges = query.ranges.map(range => {
    const inRange = rows.filter(r => r.report_day >= range.from && r.report_day <= range.to && passes(r));
    returnRows += inRange.filter(r => r.orders === 0n || r.net_sales < 0n).length;
    const { keyOf, points } = pointsFor(query.breakdown, range, inRange, labelOf);

    const splitField = query.split ? DIMENSIONS[query.split].field : null;
    let seriesKeys;
    if (!query.split) seriesKeys = ['all'];
    else if (query.split === SEGMENT) seriesKeys = DIMENSIONS[SEGMENT].values.map(v => v.key).filter(k => !segmentFilter || segmentFilter.includes(k));
    else seriesKeys = [...new Set(inRange.map(r => r[splitField]))];
    const seriesOf = r => splitField ? r[splitField] : 'all';

    // Aggregates keyed by series/point, each split by segment so metrics can choose segments.
    const buckets = new Map();
    const bucket = key => { let m = buckets.get(key); if (!m) buckets.set(key, m = new Map()); return m; };
    for (const row of inRange) {
      for (const key of [`${seriesOf(row)}\u0000${keyOf(row)}`, `${seriesOf(row)}\u0000*`, `*\u0000${keyOf(row)}`]) {
        const bySegment = bucket(key);
        if (!bySegment.has(row[SEGMENT])) bySegment.set(row[SEGMENT], emptyMeasures());
        addInto(bySegment.get(row[SEGMENT]), row);
      }
    }

    const valueOf = (metricId, seriesKey, pointKey) => {
      const metric = METRICS[metricId];
      const bySegment = buckets.get(`${seriesKey}\u0000${pointKey}`) ?? new Map();
      const constraints = [];
      if (query.split === SEGMENT && seriesKey !== '*') constraints.push(seriesKey);
      if (query.breakdown === SEGMENT && pointKey !== '*') constraints.push(pointKey);
      const filterApplies = !(metric.ignoresFilters ?? []).includes(SEGMENT);
      const sums = segments => {
        const total = emptyMeasures();
        for (const [segment, measures] of bySegment) {
          if (constraints.some(c => c !== segment)) continue;
          if (segments === null ? (filterApplies && segmentFilter && !segmentFilter.includes(segment)) : !segments.includes(segment)) continue;
          addInto(total, measures);
        }
        return total;
      };
      return formatValue(metric.unit, metric.compute({ sums }));
    };
    const values = (seriesKey, pointKey) => Object.fromEntries(query.metrics.map(id => [id, valueOf(id, seriesKey, pointKey)]));

    if (!TIME_BREAKDOWNS.includes(query.breakdown) && query.breakdown !== 'none') {
      const first = query.metrics[0];
      points.sort((a, b) => compareValues(valueOf(first, '*', a.key), valueOf(first, '*', b.key)) || a.label.localeCompare(b.label));
    }
    return {
      from: range.from, to: range.to, days: dayCount(range.from, range.to),
      series: seriesKeys.map(key => ({
        key, label: query.split ? labelOf(query.split, key) : 'Все',
        totals: values(key, '*'),
        points: points.map(point => ({ ...point, values: values(key, point.key) })),
      })),
    };
  });

  const warnings = [];
  if (today) {
    if (query.ranges.some(r => r.to >= today)) warnings.push({ code: 'today_incomplete', message: 'Период включает сегодняшний день: данные за него неполные.' });
    if (query.ranges.some(r => r.to >= addDays(today, -2))) warnings.push({ code: 'recent_days', message: 'Последние дни могут дополниться: расписание и глубина пересчёта источника не подтверждены.' });
  }
  const affected = query.metrics.filter(id => METRICS[id].returnsAffected);
  if (returnRows && affected.length) warnings.push({
    code: 'returns_present', metrics: affected, params: { count: returnRows },
    message: `В периоде есть строки возвратов (${returnRows}): отрицательные значения учитываются, дата учёта возврата не подтверждена.`,
  });
  if (segmentFilter) {
    const ignoring = query.metrics.filter(id => (METRICS[id].ignoresFilters ?? []).includes(SEGMENT));
    if (ignoring.length) warnings.push({ code: 'filter_ignored', metrics: ignoring, message: 'Фильтр типа клиента не применяется к долям новых клиентов.' });
  }
  if (unknownValues.size) warnings.push({ code: 'unknown_values', params: { values: [...unknownValues] }, message: `Значения без описания в каталоге: ${[...unknownValues].join(', ')}.` });

  return {
    metrics: query.metrics.map(id => ({ id, label: METRICS[id].label, unit: METRICS[id].unit, status: METRICS[id].status, note: METRICS[id].note })),
    breakdown: query.breakdown, split: query.split, filters: query.filters,
    ranges: resultRanges,
    warnings,
  };
}

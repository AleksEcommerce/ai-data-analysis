// Metrics of the BigQuery source (same catalog and aggregation as the dashboard).
import { METRICS, DIMENSIONS, BREAKDOWNS, LIMITS } from '../../metrics/catalog.js';
import { parseQuery, runQuery } from '../../metrics/query.js';
import { buildMonthlyFacts, monthPeriods } from '../facts.js';

const metricIds = Object.keys(METRICS);
const dimensionIds = Object.keys(DIMENSIONS);

/** Facts of a month vs the previous one, from the metrics runtime (BigQuery with the day cache). */
export async function monthFacts(runtime, month) {
  const today = runtime.today();
  const { current, previous } = monthPeriods(month, today);
  const { rows } = await runtime.rowsFor([{ from: previous.from, to: current.to }]);
  return buildMonthlyFacts(rows, { month, today });
}

export function metricsTools(runtime) {
  return [
    {
      name: 'get_month_facts',
      description: 'Готовая сводка за месяц в сравнении с предыдущим (BigQuery-витрина магазина): ключевые показатели, новые и повторные клиенты, категории входа с наибольшим изменением, всплески по дням, оговорки. Используй для вопросов о другом месяце.',
      input_schema: { type: 'object', properties: { month: { type: 'string', description: 'Месяц в формате ГГГГ-ММ, например 2026-10' } }, required: ['month'] },
      run: ({ month }) => monthFacts(runtime, month),
    },
    {
      name: 'query_metrics',
      description: `Показатели BigQuery-витрины за произвольные периоды, с разрезом и фильтрами. Показатели: ${metricIds.map(id => `${id} (${METRICS[id].label})`).join(', ')}. Измерения: ${dimensionIds.map(id => `${id} (${DIMENSIONS[id].label}; значения: ${DIMENSIONS[id].values.map(v => v.key).join(', ')})`).join('; ')}. До ${LIMITS.maxRanges} периодов по ${LIMITS.maxDays} дней. Доли новых клиентов нельзя делить по типу клиента.`,
      input_schema: {
        type: 'object',
        properties: {
          metrics: { type: 'array', items: { type: 'string', enum: metricIds }, minItems: 1, maxItems: LIMITS.maxMetrics },
          breakdown: { type: 'string', enum: BREAKDOWNS, description: 'none, разбивка по времени (day, week, month) или по измерению' },
          split: { type: 'string', enum: dimensionIds, description: 'Дополнительная разбивка на серии по измерению (необязательно)' },
          filters: { type: 'object', description: 'Фильтры: измерение -> список значений', properties: Object.fromEntries(dimensionIds.map(id => [id, { type: 'array', items: { type: 'string' } }])) },
          ranges: { type: 'array', minItems: 1, maxItems: LIMITS.maxRanges, items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'] }, description: 'Периоды с датами ГГГГ-ММ-ДД включительно' },
        },
        required: ['metrics', 'ranges'],
      },
      run: async input => {
        const query = parseQuery(input);
        const { rows } = await runtime.rowsFor(query.ranges);
        const result = runQuery(query, rows, { today: runtime.today() });
        return { ...result, metrics: result.metrics.map(({ note, ...metric }) => metric) };
      },
    },
  ];
}

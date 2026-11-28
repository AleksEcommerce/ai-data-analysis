// Metric catalog: the only place that knows source fields and formulas.
// additive: values can be summed across days and dimension values (shares of a whole make sense).
// Status of a metric or dimension definition:
//   observed     - consistent with the data, not yet confirmed by the analyst;
//   provisional  - formula or meaning is an assumption; the UI marks it "предварительно".
// Open questions: docs/analyst-questions.md. Source card: docs/data-sources/*.yaml.
import { divideUnits, ratio } from './decimal.js';

export const SOURCE = {
  id: 'entry_customer_mix',
  table: 'puremetics-metrics.reporting_looker_studio.puremetics_entry_customer_mix_daily',
  location: 'europe-west3',
  dateField: 'report_day',
  note: 'Только веб-заказы сегментов New Customer Web Orders и Returning Customer Web Orders.',
  segmentField: 'customer_segment',
  measures: {
    orders: 'count', net_items_sold: 'count', aov_order_count: 'count',
    total_sales: 'money', net_sales: 'money', aov_weighted_basis: 'money',
  },
};

const NEW = 'New customer';

export const DIMENSIONS = {
  customer_segment: {
    label: 'Тип клиента', field: 'customer_segment', status: 'provisional',
    note: 'Правило отнесения к новым и повторным клиентам не подтверждено.',
    values: [{ key: 'New customer', label: 'Новые' }, { key: 'Returning customer', label: 'Повторные' }],
  },
  entry_category: {
    label: 'Категория входа', field: 'entry_category_code', labelField: 'entry_category_name', status: 'observed',
    note: 'Категория страницы, с которой начался визит, а не категория купленного товара.',
    values: [
      ['accessoires', 'Accessoires'], ['botanicals_infused_water', 'Botanicals & Infused Water'],
      ['duschen_baden', 'Duschen & Baden'], ['ethereals', 'Ethereals'], ['general_collections', 'General Collections'],
      ['geschenkgutscheine', 'Geschenkgutscheine'], ['gesichtspflege', 'Gesichtspflege'], ['haarpflege', 'Haarpflege'],
      ['home', 'Home'], ['koerperpflege', 'Körperpflege'], ['lippenpflege', 'Lippenpflege'], ['naturseifen', 'Naturseifen'],
      ['other_urls', 'Other Pages'], ['scentmelts', 'Scentmelts'], ['search', 'Search'], ['service_pages', 'Service Entry'],
      ['sets_geschenkboxen', 'Sets & Geschenkboxen'], ['unknown', 'Unknown'],
    ].map(([key, label]) => ({ key, label })),
  },
  entry_group_kind: {
    label: 'Тип страницы входа', field: 'entry_group_kind', status: 'observed',
    note: 'Определяется категорией входа.',
    values: [
      { key: 'PRODUCT_CATEGORY', label: 'Категория товаров' },
      { key: 'GENERAL_LANDING', label: 'Общая страница' },
      { key: 'UNMAPPED', label: 'Не определено' },
    ],
  },
};

// sums(segment => totals) gives measure totals (BigInt units) for the selected segments.
const sum = field => ({ sums }) => sums(null)[field];

export const METRICS = {
  orders: {
    label: 'Заказы', unit: 'count', status: 'observed', additive: true,
    note: 'Веб-заказы. Строки возвратов могут иметь 0 заказов.',
    compute: sum('orders'),
  },
  net_sales: {
    label: 'Чистые продажи', unit: 'money', status: 'provisional', returnsAffected: true, additive: true,
    note: 'Валюта и состав не подтверждены. Возвраты уменьшают значение; дата учёта возврата не подтверждена.',
    compute: sum('net_sales'),
  },
  total_sales: {
    label: 'Общие продажи', unit: 'money', status: 'provisional', returnsAffected: true, additive: true,
    note: 'Отличие от чистых продаж (налоги, доставка, скидки) и валюта не подтверждены.',
    compute: sum('total_sales'),
  },
  net_items_sold: {
    label: 'Проданные товары', unit: 'count', status: 'provisional', returnsAffected: true, additive: true,
    note: 'Возвраты уменьшают значение; дата учёта возврата не подтверждена.',
    compute: sum('net_items_sold'),
  },
  aov: {
    label: 'Средний чек', unit: 'money', status: 'provisional',
    note: 'Σ aov_weighted_basis / Σ aov_order_count. База отличается от чистых продаж; формула Looker не получена.',
    compute: ({ sums }) => { const t = sums(null); return divideUnits(t.aov_weighted_basis, t.aov_order_count); },
  },
  new_customer_order_share: {
    label: 'Доля заказов новых клиентов', unit: 'ratio', status: 'provisional',
    ignoresFilters: ['customer_segment'], disallowedDimensions: ['customer_segment'],
    note: 'Предположительно заказы новых / все заказы. Формула Looker (New Customer Order Share) не получена. Фильтр типа клиента не применяется.',
    compute: ({ sums }) => ratio(sums([NEW]).orders, sums(null).orders),
  },
  new_customer_sales_share: {
    label: 'Доля продаж новых клиентов', unit: 'ratio', status: 'provisional',
    ignoresFilters: ['customer_segment'], disallowedDimensions: ['customer_segment'],
    note: 'Предположительно чистые продажи новых / все чистые продажи. Поле продаж в Looker (New Customer Sales Share) не подтверждено. Фильтр типа клиента не применяется.',
    compute: ({ sums }) => ratio(sums([NEW]).net_sales, sums(null).net_sales),
  },
};

export const TIME_BREAKDOWNS = ['day', 'week', 'month'];
export const BREAKDOWNS = ['none', ...TIME_BREAKDOWNS, ...Object.keys(DIMENSIONS)];
export const LIMITS = { maxDays: 366, maxRanges: 4, maxMetrics: 8, maxFilterValues: 50 };

export function publicCatalog() {
  return {
    source: { id: SOURCE.id, table: SOURCE.table, note: SOURCE.note },
    metrics: Object.entries(METRICS).map(([id, m]) => ({
      id, label: m.label, unit: m.unit, status: m.status, note: m.note, additive: Boolean(m.additive),
      ignores_filters: m.ignoresFilters ?? [], disallowed_dimensions: m.disallowedDimensions ?? [],
    })),
    dimensions: Object.entries(DIMENSIONS).map(([id, d]) => ({ id, label: d.label, status: d.status, note: d.note, values: d.values })),
    breakdowns: BREAKDOWNS,
    limits: LIMITS,
  };
}

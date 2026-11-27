// Default dashboard and widget templates. Templates are prefilled widget
// configurations of the universal widget types.
import { addDays } from './dates';
import { SCHEMA_VERSION, type Page, type Section, type Widget } from './types';

export const newId = () => (globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export type Template = { id: string; label: string; widget: Omit<Widget, 'id' | 'context'> };

export const TEMPLATES: Template[] = [
  { id: 'kpi_orders', label: 'Заказы', widget: { type: 'kpi', view: 'tile', metrics: ['orders'], size: 'S' } },
  { id: 'kpi_net_sales', label: 'Чистые продажи', widget: { type: 'kpi', view: 'tile', metrics: ['net_sales'], size: 'S' } },
  { id: 'kpi_aov', label: 'Средний чек', widget: { type: 'kpi', view: 'tile', metrics: ['aov'], size: 'S' } },
  { id: 'kpi_new_share', label: 'Доля заказов новых клиентов', widget: { type: 'kpi', view: 'tile', metrics: ['new_customer_order_share'], size: 'S' } },
  { id: 'trend_orders_segment', label: 'Заказы: новые и повторные по времени', widget: { type: 'trend', view: 'line', metrics: ['orders'], split: 'customer_segment', size: 'L' } },
  { id: 'trend_sales', label: 'Чистые продажи по времени', widget: { type: 'trend', view: 'bar', metrics: ['net_sales'], size: 'L' } },
  { id: 'returning_orders', label: 'Заказы повторных клиентов', widget: { type: 'trend', view: 'bar', title: 'Заказы повторных клиентов', metrics: ['orders'], size: 'M' } },
  { id: 'sales_by_category', label: 'Продажи по категории входа', widget: { type: 'breakdown', view: 'bar', metrics: ['net_sales'], dimension: 'entry_category', topN: 10, size: 'M' } },
  { id: 'segment_mix', label: 'Заказы: новые и повторные', widget: { type: 'breakdown', view: 'donut', metrics: ['orders'], dimension: 'customer_segment', size: 'M' } },
  { id: 'category_table', label: 'Таблица категорий входа', widget: { type: 'table', view: 'table', metrics: ['orders', 'net_sales', 'aov', 'new_customer_order_share'], dimension: 'entry_category', size: 'XL' } },
];

export function widgetFromTemplate(templateId: string, overrides: Partial<Widget> = {}): Widget {
  const template = TEMPLATES.find(t => t.id === templateId);
  if (!template) throw new Error(`Unknown template ${templateId}`);
  return { ...structuredClone(template.widget), id: newId(), context: {}, ...overrides };
}

/**
 * Two comparison sections for days 1-10 and 11-21: of the current month when
 * the 21st has passed, otherwise of the previous month.
 */
function splitMonthSections(today: string): Section[] {
  const day = Number(today.slice(8, 10));
  const monthStart = day > 21 ? `${today.slice(0, 7)}-01` : `${addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7)}-01`;
  const make = (title: string, from: string, to: string): Section => ({
    id: newId(), title, collapsed: false,
    context: { range: { kind: 'fixed', from, to } },
    widgets: [
      widgetFromTemplate('returning_orders', { context: { filters: { customer_segment: ['Returning customer'] } } }),
      widgetFromTemplate('kpi_orders'),
      widgetFromTemplate('kpi_aov'),
    ],
  });
  return [
    make('Дни 1–10', monthStart, addDays(monthStart, 9)),
    make('Дни 11–21', addDays(monthStart, 10), addDays(monthStart, 20)),
  ];
}

export function defaultPage(today: string): Page {
  return {
    version: SCHEMA_VERSION,
    title: 'Puremetics: обзор',
    context: { range: { kind: 'relative', preset: 'last_30_days' }, compare: { kind: 'none' }, granularity: 'auto', filters: {} },
    sections: [
      {
        id: newId(), title: 'Обзор', collapsed: false, context: {},
        widgets: ['kpi_orders', 'kpi_net_sales', 'kpi_aov', 'kpi_new_share', 'trend_orders_segment', 'segment_mix', 'trend_sales', 'sales_by_category', 'category_table']
          .map(id => widgetFromTemplate(id)),
      },
      ...splitMonthSections(today),
    ],
  };
}

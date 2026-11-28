// Which widget configurations make sense for which metrics. The editor only offers
// valid combinations; normalizeWidget repairs a widget after a type or metric change.
import type { Catalog, CatalogMetric } from './api';
import { DIMENSIONS, VIEWS_BY_TYPE, type DimensionId, type Widget, type WidgetType, type WidgetView } from './types';

export const TYPE_LABELS: Record<WidgetType, string> = { kpi: 'KPI', trend: 'Динамика', breakdown: 'Структура', table: 'Таблица' };
export const VIEW_LABELS: Record<WidgetView, string> = { tile: 'Плитка', line: 'Линия', bar: 'Столбцы', area: 'Область', donut: 'Кольцо', list: 'Список', table: 'Таблица' };
export const MAX_TABLE_METRICS = 8;

const metricsOf = (ids: string[], catalog: Catalog) => ids.map(id => catalog.metrics.find(m => m.id === id)).filter((m): m is CatalogMetric => !!m);

/** Tables show several metrics; other types chart one metric. */
export const isMultiMetric = (type: WidgetType) => type === 'table';

export function allowedDimensions(metricIds: string[], catalog: Catalog): DimensionId[] {
  const blocked = new Set(metricsOf(metricIds, catalog).flatMap(m => m.disallowed_dimensions));
  return DIMENSIONS.filter(d => !blocked.has(d));
}

/** A donut shows parts of a whole, so every metric must be additive. */
export function allowedViews(type: WidgetType, metricIds: string[], catalog: Catalog): WidgetView[] {
  const additive = metricsOf(metricIds, catalog).every(m => m.additive);
  return VIEWS_BY_TYPE[type].filter(v => v !== 'donut' || additive);
}

export function normalizeWidget(widget: Widget, catalog: Catalog): Widget {
  const next: Widget = structuredClone(widget);
  const known = next.metrics.filter(id => catalog.metrics.some(m => m.id === id));
  next.metrics = (known.length ? known : [catalog.metrics[0].id]).slice(0, isMultiMetric(next.type) ? MAX_TABLE_METRICS : 1);
  const dims = allowedDimensions(next.metrics, catalog);
  if (next.type === 'breakdown' || next.type === 'table') {
    if (!next.dimension || !dims.includes(next.dimension)) next.dimension = dims.includes('entry_category') ? 'entry_category' : dims[0];
  } else delete next.dimension;
  if (next.type !== 'trend' || (next.split && !dims.includes(next.split))) delete next.split;
  if (next.type !== 'breakdown') delete next.topN;
  const views = allowedViews(next.type, next.metrics, catalog);
  if (!views.includes(next.view)) next.view = views[0];
  return next;
}

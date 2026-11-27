// Resolves inherited settings and turns a widget into an /api/query request.
import { resolveCompare, resolveGranularity, resolveRange } from './dates';
import { DIMENSIONS, type ContextKey, type DimensionId, type Filters, type Page, type Period, type Section, type Widget } from './types';

export type Level = 'widget' | 'section' | 'page';

export type ResolvedContext = {
  period: Period;
  comparePeriod: Period | null;
  granularity: 'day' | 'week' | 'month';
  /** Effective filters; dimensions with an empty or missing list are not filtered. */
  filters: Partial<Record<DimensionId, string[]>>;
  /** Where each setting came from, for "own setting" badges. */
  origin: Record<Exclude<ContextKey, 'filters'>, Level> & { filters: Partial<Record<DimensionId, Level>> };
};

function pick<K extends Exclude<ContextKey, 'filters'>>(key: K, page: Page, section: Section, widget?: Widget) {
  if (widget?.context[key] !== undefined) return { value: widget.context[key]!, origin: 'widget' as Level };
  if (section.context[key] !== undefined) return { value: section.context[key]!, origin: 'section' as Level };
  return { value: page.context[key], origin: 'page' as Level };
}

/** Filters merge per dimension: the nearest level that defines a dimension wins. */
export function mergeFilters(page: Filters, section: Filters = {}, widget: Filters = {}) {
  const filters: Partial<Record<DimensionId, string[]>> = {};
  const origin: Partial<Record<DimensionId, Level>> = {};
  for (const dimension of DIMENSIONS) {
    const [values, level] = widget[dimension] !== undefined ? [widget[dimension], 'widget' as const]
      : section[dimension] !== undefined ? [section[dimension], 'section' as const]
      : page[dimension] !== undefined ? [page[dimension], 'page' as const] : [undefined, undefined];
    if (level) origin[dimension] = level;
    if (values && values.length) filters[dimension] = values;
  }
  return { filters, origin };
}

export function resolveContext(page: Page, section: Section, widget: Widget | undefined, today: string): ResolvedContext {
  const range = pick('range', page, section, widget);
  const compare = pick('compare', page, section, widget);
  const granularity = pick('granularity', page, section, widget);
  const period = resolveRange(range.value, today);
  const { filters, origin } = mergeFilters(page.context.filters, section.context.filters, widget?.context.filters);
  return {
    period,
    comparePeriod: resolveCompare(compare.value, period),
    granularity: resolveGranularity(granularity.value, period),
    filters,
    origin: { range: range.origin, compare: compare.origin, granularity: granularity.origin, filters: origin },
  };
}

/** Settings the widget defines itself (shown as badges with a reset button). */
export function ownSettings(widget: Widget): ContextKey[] {
  return (['range', 'compare', 'granularity', 'filters'] as ContextKey[]).filter(key =>
    key === 'filters' ? Object.keys(widget.context.filters ?? {}).length > 0 : widget.context[key] !== undefined);
}

export type QueryBody = {
  metrics: string[];
  breakdown: string;
  split?: string;
  filters: Partial<Record<DimensionId, string[]>>;
  ranges: Period[];
};

/** KPI asks for the time series too, so the tile can draw a sparkline from the same response. */
export function buildQuery(widget: Widget, context: ResolvedContext): QueryBody {
  const breakdown = widget.type === 'kpi' || widget.type === 'trend' ? context.granularity : widget.dimension ?? 'entry_category';
  return {
    metrics: widget.metrics,
    breakdown,
    ...(widget.type === 'trend' && widget.split ? { split: widget.split } : {}),
    filters: context.filters,
    ranges: context.comparePeriod ? [context.period, context.comparePeriod] : [context.period],
  };
}

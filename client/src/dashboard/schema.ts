// Validation of saved configuration (localStorage now, server later).
import { z } from 'zod';
import { isValidDate } from './dates';
import { SCHEMA_VERSION, type Page } from './types';

const day = z.string().refine(isValidDate, 'invalid date');
const dimension = z.enum(['customer_segment', 'entry_category', 'entry_group_kind']);
const range = z.union([
  z.object({ kind: z.literal('fixed'), from: day, to: day }).refine(r => r.from <= r.to, 'from > to'),
  z.object({ kind: z.literal('relative'), preset: z.enum(['yesterday', 'last_7_days', 'last_30_days', 'last_90_days', 'this_week', 'last_week', 'this_month', 'last_month', 'this_year']) }),
]);
const compare = z.union([
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('previous_period') }),
  z.object({ kind: z.literal('previous_year') }),
  z.object({ kind: z.literal('custom'), from: day, to: day }).refine(r => r.from <= r.to, 'from > to'),
]);
const granularity = z.enum(['auto', 'day', 'week', 'month']);
const filters = z.object({
  customer_segment: z.array(z.string()).optional(),
  entry_category: z.array(z.string()).optional(),
  entry_group_kind: z.array(z.string()).optional(),
}).strict();
const overrides = z.object({ range: range.optional(), compare: compare.optional(), granularity: granularity.optional(), filters: filters.optional() }).strict();
const widget = z.object({
  id: z.string().min(1),
  type: z.enum(['kpi', 'trend', 'breakdown', 'table']),
  view: z.enum(['tile', 'line', 'bar', 'area', 'donut', 'list', 'table']),
  title: z.string().max(120).optional(),
  metrics: z.array(z.string()).min(1).max(8),
  dimension: dimension.optional(),
  split: dimension.optional(),
  topN: z.number().int().min(1).max(50).optional(),
  size: z.enum(['S', 'M', 'H', 'L', 'T', 'XL']),
  context: overrides,
});
const section = z.object({ id: z.string().min(1), title: z.string().max(120), collapsed: z.boolean(), size: z.enum(['M', 'H', 'L', 'XL']).optional(), context: overrides, widgets: z.array(widget) });
export const pageSchema = z.object({
  version: z.literal(SCHEMA_VERSION),
  title: z.string().max(120),
  context: z.object({ range, compare, granularity, filters }),
  sections: z.array(section),
});

/** Returns a valid page or null (unknown version or damaged data). */
export function parsePage(value: unknown): Page | null {
  const result = pageSchema.safeParse(value);
  return result.success ? (result.data as Page) : null;
}

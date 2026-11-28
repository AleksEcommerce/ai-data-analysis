import { expect, test } from 'vitest';
import { allowedDimensions, allowedViews, normalizeWidget } from './compat';
import type { Catalog } from './api';
import type { Widget } from './types';

const metric = (id: string, unit: 'count' | 'money' | 'ratio', additive: boolean, disallowed: string[] = []) =>
  ({ id, label: id, unit, status: 'observed' as const, note: '', additive, ignores_filters: [], disallowed_dimensions: disallowed });
const catalog = {
  metrics: [metric('orders', 'count', true), metric('aov', 'money', false), metric('new_customer_order_share', 'ratio', false, ['customer_segment'])],
  dimensions: [], today: '2026-11-28', time_zone: 'Europe/Berlin', source: { id: '', table: '', note: '' }, source_mode: { mode: 'fixture' },
} as unknown as Catalog;
const w = (patch: Partial<Widget>): Widget => ({ id: 'w', type: 'kpi', view: 'tile', metrics: ['orders'], size: 'S', context: {}, ...patch });

test('donut only for additive metrics; share metrics cannot use the customer dimension', () => {
  expect(allowedViews('breakdown', ['orders'], catalog)).toContain('donut');
  expect(allowedViews('breakdown', ['aov'], catalog)).not.toContain('donut');
  expect(allowedDimensions(['orders', 'new_customer_order_share'], catalog)).toEqual(['entry_category', 'entry_group_kind']);
});

test('normalize after type and metric changes', () => {
  const table = normalizeWidget(w({ type: 'table', metrics: ['orders', 'aov'] }), catalog);
  expect(table).toMatchObject({ view: 'table', dimension: 'entry_category', metrics: ['orders', 'aov'] });
  const toKpi = normalizeWidget({ ...table, type: 'kpi' }, catalog);
  expect(toKpi.metrics).toEqual(['orders']);
  expect(toKpi.dimension).toBeUndefined();
  expect(toKpi.view).toBe('tile');
  const donut = normalizeWidget(w({ type: 'breakdown', view: 'donut', metrics: ['aov'], dimension: 'customer_segment', topN: 5 }), catalog);
  expect(donut.view).toBe('bar');
  const share = normalizeWidget(w({ type: 'trend', view: 'line', metrics: ['new_customer_order_share'], split: 'customer_segment' }), catalog);
  expect(share.split).toBeUndefined();
  expect(normalizeWidget(w({ metrics: ['unknown'] }), catalog).metrics).toEqual(['orders']);
});

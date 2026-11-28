import { beforeAll, describe, expect, test } from 'vitest';
import { localeStore } from '../i18n';
beforeAll(() => localeStore.getState().setLocale('ru'));
import { resolvePreset, resolveCompare, resolveGranularity } from './dates';
import { buildQuery, mergeFilters, ownSettings, resolveContext } from './model';
import { defaultPage, widgetFromTemplate } from './defaults';
import { createDashboardStore, STORAGE_KEY, type KeyValueStorage } from './store';
import { parsePage } from './schema';
import type { Page, Section } from './types';

const TODAY = '2026-11-27'; // Friday

const memory = (initial: Record<string, string> = {}): KeyValueStorage & { data: Record<string, string> } => {
  const data = { ...initial };
  return { data, getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = v; }, removeItem: k => { delete data[k]; } };
};

function page(): Page {
  return {
    version: 1, title: 't',
    context: { range: { kind: 'relative', preset: 'last_30_days' }, compare: { kind: 'none' }, granularity: 'auto', filters: { entry_group_kind: ['PRODUCT_CATEGORY'] } },
    sections: [
      { id: 'a', title: 'A', collapsed: false, context: { range: { kind: 'fixed', from: '2026-11-01', to: '2026-11-10' }, filters: { customer_segment: ['Returning customer'] } }, widgets: [] },
      { id: 'b', title: 'B', collapsed: false, context: { range: { kind: 'fixed', from: '2026-11-11', to: '2026-11-21' } }, widgets: [] },
    ],
  };
}

describe('dates', () => {
  test('relative presets end yesterday in shop days', () => {
    expect(resolvePreset('last_7_days', TODAY)).toEqual({ from: '2026-11-20', to: '2026-11-26' });
    expect(resolvePreset('this_month', TODAY)).toEqual({ from: '2026-11-01', to: '2026-11-26' });
    expect(resolvePreset('last_month', TODAY)).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(resolvePreset('last_week', TODAY)).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(resolvePreset('this_week', TODAY)).toEqual({ from: '2026-11-23', to: '2026-11-26' });
    expect(resolvePreset('this_month', '2026-12-01')).toEqual({ from: '2026-11-01', to: '2026-11-30' }); // yesterday is in November
  });
  test('comparison periods', () => {
    expect(resolveCompare({ kind: 'previous_period' }, { from: '2026-11-11', to: '2026-11-21' })).toEqual({ from: '2026-10-31', to: '2026-11-10' });
    expect(resolveCompare({ kind: 'previous_year' }, { from: '2028-02-01', to: '2028-02-29' })).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(resolveCompare({ kind: 'none' }, { from: '2026-11-01', to: '2026-11-02' })).toBeNull();
  });
  test('auto granularity', () => {
    expect(resolveGranularity('auto', { from: '2026-11-01', to: '2026-12-01' })).toBe('day');
    expect(resolveGranularity('auto', { from: '2026-08-01', to: '2026-11-01' })).toBe('week');
    expect(resolveGranularity('auto', { from: '2026-01-01', to: '2026-11-01' })).toBe('month');
    expect(resolveGranularity('month', { from: '2026-11-01', to: '2026-11-02' })).toBe('month');
  });
});

describe('inheritance', () => {
  test('widget inherits section range and merges filters per dimension', () => {
    const p = page();
    const w = widgetFromTemplate('kpi_orders', { context: { filters: { entry_category: ['home'] } } });
    const r = resolveContext(p, p.sections[0], w, TODAY);
    expect(r.period).toEqual({ from: '2026-11-01', to: '2026-11-10' });
    expect(r.filters).toEqual({ customer_segment: ['Returning customer'], entry_category: ['home'], entry_group_kind: ['PRODUCT_CATEGORY'] });
    expect(r.origin).toMatchObject({ range: 'section', compare: 'page', filters: { customer_segment: 'section', entry_category: 'widget', entry_group_kind: 'page' } });
  });
  test('an empty list clears an inherited filter; own range wins', () => {
    const p = page();
    const w = widgetFromTemplate('kpi_orders', { context: { range: { kind: 'relative', preset: 'yesterday' }, filters: { customer_segment: [] } } });
    const r = resolveContext(p, p.sections[0], w, TODAY);
    expect(r.period).toEqual({ from: '2026-11-26', to: '2026-11-26' });
    expect(r.filters.customer_segment).toBeUndefined();
    expect(r.origin.range).toBe('widget');
    expect(ownSettings(w)).toEqual(['range', 'filters']);
    expect(mergeFilters({}, {}, {}).filters).toEqual({});
  });
  test('query body per widget type', () => {
    const p = page();
    p.context.compare = { kind: 'previous_period' };
    const s = p.sections[1];
    const trend = buildQuery(widgetFromTemplate('trend_orders_segment'), resolveContext(p, s, undefined, TODAY));
    expect(trend).toMatchObject({ metrics: ['orders'], breakdown: 'day', split: 'customer_segment', ranges: [{ from: '2026-11-11', to: '2026-11-21' }, { from: '2026-10-31', to: '2026-11-10' }] });
    const table = buildQuery(widgetFromTemplate('category_table'), resolveContext(p, s, undefined, TODAY));
    expect(table.breakdown).toBe('entry_category');
    expect(table.split).toBeUndefined();
  });
});

describe('store', () => {
  const setup = (storage = memory()) => {
    const store = createDashboardStore({ today: TODAY, storage });
    store.setState({ page: page() });
    return { store, storage, s: () => store.getState() };
  };
  test('moved widget keeps own settings and inherits the rest from the new section', () => {
    const { s } = setup();
    const w = widgetFromTemplate('kpi_orders', { context: { granularity: 'week' } });
    s().addWidget('a', w);
    s().moveWidget(w.id, 'b', 0);
    const [a, b] = s().page.sections;
    expect(a.widgets).toHaveLength(0);
    const moved = b.widgets[0];
    expect(moved.context).toEqual({ granularity: 'week' });
    const r = resolveContext(s().page, b, moved, TODAY);
    expect(r.period).toEqual({ from: '2026-11-11', to: '2026-11-21' });
    expect(r.filters.customer_segment).toBeUndefined(); // section A filter no longer applies
    expect(r.granularity).toBe('week');
  });
  test('copies are independent', () => {
    const { s } = setup();
    const w = widgetFromTemplate('sales_by_category');
    s().addWidget('a', w);
    const copyId = s().copyWidget(w.id, 'b')!;
    s().updateWidget(copyId, { view: 'donut' });
    s().setWidgetContext(copyId, 'filters', { entry_category: ['home'] });
    expect(s().page.sections[0].widgets[0].view).toBe('bar');
    expect(s().page.sections[0].widgets[0].context).toEqual({});
    const sectionCopy = s().duplicateSection('a', { range: { kind: 'fixed', from: '2026-11-22', to: '2026-11-26' } })!;
    const dup = s().page.sections.find(x => x.id === sectionCopy) as Section;
    expect(dup.widgets[0].id).not.toBe(w.id);
    expect(dup.context.filters).toEqual({ customer_segment: ['Returning customer'] });
    expect(s().page.sections.map(x => x.title)).toEqual(['A', 'A (копия)', 'B']);
  });
  test('reset of own settings and section context', () => {
    const { s } = setup();
    const w = widgetFromTemplate('kpi_orders', { context: { range: { kind: 'relative', preset: 'yesterday' }, granularity: 'day' } });
    s().addWidget('a', w);
    s().resetWidgetContext(w.id, 'range');
    expect(s().page.sections[0].widgets[0].context).toEqual({ granularity: 'day' });
    s().resetWidgetContext(w.id);
    expect(s().page.sections[0].widgets[0].context).toEqual({});
    s().setSectionContext('a', 'range', undefined);
    expect(s().page.sections[0].context.range).toBeUndefined();
  });
  test('persists to storage and restores; damaged data falls back with a notice', () => {
    const { s, storage } = setup();
    s().updateSection('a', { title: 'Saved' });
    const restored = createDashboardStore({ today: TODAY, storage });
    expect(restored.getState().page.sections[0].title).toBe('Saved');
    expect(restored.getState().notice).toBeNull();
    const broken = createDashboardStore({ today: TODAY, storage: memory({ [STORAGE_KEY]: JSON.stringify({ version: 99 }) }) });
    expect(broken.getState().page.sections.length).toBe(3);
    expect(broken.getState().notice).toBe('outdated');
    const throwing: KeyValueStorage = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => {} };
    const safe = createDashboardStore({ today: TODAY, storage: throwing });
    expect(() => safe.getState().resetLayout()).not.toThrow();
  });
  test('undo restores previous versions; collapsing is not recorded', () => {
    const { s } = setup();
    s().updatePage({ title: 'Новое' });
    s().removeSection('a');
    s().updateSection('b', { collapsed: true });
    expect(s().past).toHaveLength(2);
    s().undo();
    expect(s().page.sections.map(x => x.id)).toEqual(['a', 'b']);
    s().undo();
    expect(s().page.title).toBe('t');
    s().resetLayout();
    expect(s().page.sections).toHaveLength(3);
    s().undo();
    expect(s().page.title).toBe('t');
  });
  test('default page is valid and has the 1-10 / 11-21 scenario', () => {
    const p = defaultPage(TODAY);
    expect(parsePage(JSON.parse(JSON.stringify(p)))).not.toBeNull();
    expect(p.sections.slice(1).map(x => x.context.range)).toEqual([
      { kind: 'fixed', from: '2026-11-01', to: '2026-11-10' },
      { kind: 'fixed', from: '2026-11-11', to: '2026-11-21' },
    ]);
    expect(defaultPage('2026-12-05').sections[1].context.range).toEqual({ kind: 'fixed', from: '2026-11-01', to: '2026-11-10' });
  });
});

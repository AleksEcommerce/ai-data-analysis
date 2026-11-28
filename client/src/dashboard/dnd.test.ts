import { expect, test } from 'vitest';
import { dropTarget, insertionIndex, sectionDropId, sectionRows, sharesRow } from './dnd';
import { createDashboardStore } from './store';
import type { Page, Widget } from './types';

const w = (id: string): Widget => ({ id, type: 'kpi', view: 'tile', metrics: ['orders'], size: 'S', context: {} });
const page = (): Page => ({
  version: 1, title: 't',
  context: { range: { kind: 'relative', preset: 'last_30_days' }, compare: { kind: 'none' }, granularity: 'auto', filters: {} },
  sections: [
    { id: 'a', title: 'A', collapsed: false, context: {}, widgets: [w('a1'), w('a2'), w('a3')] },
    { id: 'b', title: 'B', collapsed: false, context: { range: { kind: 'relative', preset: 'yesterday' } }, widgets: [w('b1')] },
    { id: 'c', title: 'C', collapsed: false, context: {}, widgets: [] },
  ],
});
const ids = (p: Page) => p.sections.map(s => s.widgets.map(x => x.id).join(','));

test('drop targets', () => {
  const p = page();
  expect(dropTarget(p, 'a1', 'a3')).toEqual({ sectionId: 'a', index: 2 });
  expect(dropTarget(p, 'a3', 'a1')).toEqual({ sectionId: 'a', index: 0 });
  expect(dropTarget(p, 'a2', 'b1')).toEqual({ sectionId: 'b', index: 0 });
  expect(dropTarget(p, 'a2', sectionDropId('c'))).toEqual({ sectionId: 'c', index: 0 });
  expect(dropTarget(p, 'a1', sectionDropId('a'))).toEqual({ sectionId: 'a', index: 2 });
  expect(dropTarget(p, 'a3', sectionDropId('a'))).toBeNull();
  expect(dropTarget(p, 'a1', 'a1')).toBeNull();
  expect(dropTarget(p, 'a1', null)).toBeNull();
  expect(dropTarget(p, 'zz', 'a1')).toBeNull();
});

test('applying drops with the store keeps array-move semantics and is undoable', () => {
  const store = createDashboardStore({ today: '2026-11-28', storage: null });
  store.setState({ page: page(), past: [] });
  const drop = (active: string, over: string) => {
    const t = dropTarget(store.getState().page, active, over);
    if (t) store.getState().moveWidget(active, t.sectionId, t.index);
  };
  drop('a1', 'a3');
  expect(ids(store.getState().page)).toEqual(['a2,a3,a1', 'b1', '']);
  drop('a1', 'a2');
  expect(ids(store.getState().page)).toEqual(['a1,a2,a3', 'b1', '']);
  drop('a2', 'b1');
  expect(ids(store.getState().page)).toEqual(['a1,a3', 'a2,b1', '']);
  drop('b1', sectionDropId('c'));
  expect(ids(store.getState().page)).toEqual(['a1,a3', 'a2', 'b1']);
  store.getState().undo();
  expect(ids(store.getState().page)).toEqual(['a1,a3', 'a2,b1', '']);
});

test('free-area drop position follows reading order', () => {
  // Row 1: three KPIs (short), row 2: a wide chart and the dragged KPI.
  const cells = [
    { id: 'k1', left: 0, top: 0, width: 300, height: 120 },
    { id: 'k2', left: 320, top: 0, width: 300, height: 120 },
    { id: 'k3', left: 640, top: 0, width: 300, height: 150 },
    { id: 'chart', left: 0, top: 170, width: 900, height: 300 },
    { id: 'kpi', left: 920, top: 170, width: 300, height: 120 },
  ];
  expect(insertionIndex(cells, { x: 1100, y: 60 }, 'kpi')).toBe(3);   // empty space right of row 1
  expect(insertionIndex(cells, { x: 10, y: 60 }, 'kpi')).toBe(0);     // before the first widget
  expect(insertionIndex(cells, { x: 1100, y: 140 }, 'kpi')).toBe(3);  // under a short KPI, still row 1
  expect(insertionIndex(cells, { x: 1100, y: 600 }, 'kpi')).toBe(4);  // below everything
  expect(insertionIndex(cells, { x: 1100, y: 300 }, 'k1')).toBe(4);   // right of the chart row
});

test('section rows follow the 12-column packing', () => {
  expect(sectionRows(['XL', 'H', 'H', 'M', 'L', 'H', undefined])).toEqual([0, 1, 1, 2, 2, 3, 4]);
  expect(sharesRow(['XL', 'H', 'H'], 0)).toBe(false);
  expect(sharesRow(['XL', 'H', 'H'], 2)).toBe(true);
  expect(sharesRow(['H', 'XL'], 0)).toBe(false); // half section alone in its row
});

test('moving a section keeps array-move semantics and is undoable', () => {
  const store = createDashboardStore({ today: '2026-11-28', storage: null });
  store.setState({ page: page(), past: [] });
  store.getState().moveSection('c', 0);
  expect(store.getState().page.sections.map(s => s.id)).toEqual(['c', 'a', 'b']);
  store.getState().moveSection('c', 2);
  expect(store.getState().page.sections.map(s => s.id)).toEqual(['a', 'b', 'c']);
  store.getState().undo();
  expect(store.getState().page.sections.map(s => s.id)).toEqual(['c', 'a', 'b']);
});

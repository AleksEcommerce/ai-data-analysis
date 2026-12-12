// Synthetic rows only: real shop data must not be committed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMonthlyFacts, monthPeriods, previousMonth, pctChange, FactsError } from '../agent/facts.js';
import { eachDay } from '../metrics/dates.js';

const row = (day, cat, seg, orders, net) => ({
  report_day: day, entry_category_code: cat, entry_category_name: cat.toUpperCase(),
  entry_group_kind: 'PRODUCT_CATEGORY', customer_segment: seg,
  orders, net_items_sold: orders * 2, aov_order_count: orders,
  total_sales: String(net * 1.2), net_sales: String(net), aov_weighted_basis: String(net),
});
const N = 'New customer', R = 'Returning customer';
// October: 1 new + 1 returning order a day in "home"; November: 2 + 1, plus a returning burst on 11-20.
const rows = [
  ...eachDay('2026-10-01', '2026-10-31').flatMap(d => [row(d, 'home', N, 1, 50), row(d, 'home', R, 1, 60)]),
  ...eachDay('2026-11-01', '2026-11-30').flatMap(d => [row(d, 'home', N, 2, 90), row(d, 'sets', R, 1, 60)]),
  row('2026-11-20', 'service', R, 40, 2400),
];

test('month periods: full month vs full month, partial month vs the same days', () => {
  assert.deepEqual(monthPeriods('2026-11', '2026-12-12').previous, { month: '2026-10', from: '2026-10-01', to: '2026-10-31', days: 31, complete: true });
  const partial = monthPeriods('2026-11', '2026-11-28');
  assert.equal(partial.current.to, '2026-11-27');
  assert.equal(partial.current.complete, false);
  assert.equal(partial.previous.to, '2026-10-27');
  assert.equal(monthPeriods('2026-03', '2026-04-01').previous.to, '2026-02-28'); // 31 days vs February
  assert.throws(() => monthPeriods('2026-12', '2026-12-01'), FactsError);
  assert.throws(() => monthPeriods('11.2026', '2026-12-01'), FactsError);
  assert.equal(previousMonth('2026-12-12'), '2026-11');
  assert.equal(previousMonth('2027-01-03'), '2026-12');
});

test('change helpers', () => {
  assert.equal(pctChange(100, 150), 50);
  assert.equal(pctChange('0.00', '10.00'), null);
  assert.equal(pctChange(null, 5), null);
});

test('monthly facts: totals, segments, categories and returning bursts', () => {
  const f = buildMonthlyFacts(rows, { month: '2026-11', today: '2026-12-12' });
  const kpi = id => f.kpis.find(k => k.id === id);
  assert.equal(kpi('orders').current, 30 * 3 + 40);
  assert.equal(kpi('orders').previous, 31 * 2);
  assert.equal(kpi('net_sales').current, '6900.00'); // 30 * 150 + 2400
  assert.equal(kpi('net_sales').previous, '3410.00');
  assert.equal(kpi('net_sales').pct, 102.3);
  assert.ok('pp' in kpi('new_customer_order_share'));
  assert.equal(f.segments.find(s => s.key === N).orders.current, 60);
  assert.equal(f.categories.top_movers[0].key, 'service'); // +2400 vs sets +1800 and home -710: largest absolute change first
  const shares = f.categories.top_movers.reduce((s, c) => s + c.share_of_change_pct, 0);
  assert.ok(Math.abs(shares - 100) < 0.2); // each share is rounded to 0.1
  const burst = f.spikes.days.find(d => d.day === '2026-11-20');
  assert.equal(burst.kind, 'returning_burst');
  assert.equal(burst.returning_orders, 41);
  assert.equal(f.without_returning_bursts.current.orders, 130 - 43); // the whole burst day is excluded
});

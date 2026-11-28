// Synthetic rows only: real shop data must not be committed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import express from 'express';
import { toUnits, formatUnits, divideUnits, ratio } from '../metrics/decimal.js';
import { weekStart, monthEnd, eachDay } from '../metrics/dates.js';
import { parseQuery, runQuery } from '../metrics/query.js';
import { createDayCache } from '../metrics/day-cache.js';
import { registerMetricsApi } from '../metrics/api.js';
import { reportPeriod } from '../bigquery-report.js';

const row = (day, cat, seg, orders, net, extra = {}) => ({
  report_day: day, entry_category_code: cat, entry_category_name: cat.toUpperCase(),
  entry_group_kind: cat === 'home' ? 'GENERAL_LANDING' : 'PRODUCT_CATEGORY', customer_segment: seg,
  orders, net_items_sold: orders * 2, aov_order_count: orders,
  total_sales: String(Number(net) * 1.2), net_sales: net, aov_weighted_basis: net, ...extra,
});
const N = 'New customer', R = 'Returning customer';
const rows = [
  row('2026-11-02', 'home', N, 2, '100.10'),
  row('2026-11-02', 'home', R, 1, '50.05'),
  row('2026-11-02', 'serums', N, 1, 0.1),           // number instead of string
  row('2026-11-04', 'serums', R, 3, '300.00'),
  row('2026-11-05', 'home', N, 0, '-20.00', { aov_weighted_basis: '0', net_items_sold: -1 }), // return row
  row('2026-11-09', 'serums', N, 1, '10.333', { aov_weighted_basis: '12.5' }),
];
const q = body => parseQuery({ ranges: [{ from: '2026-11-02', to: '2026-11-08' }], ...body });

test('decimal arithmetic is exact and rounds half away from zero', () => {
  assert.equal(formatUnits(toUnits('0.1') + toUnits(0.2)), '0.30');
  assert.equal(formatUnits(toUnits('2.005')), '2.01');
  assert.equal(formatUnits(toUnits('-2.005')), '-2.01');
  assert.equal(formatUnits(toUnits('-0.001')), '0.00');
  assert.equal(formatUnits(divideUnits(toUnits('100'), toUnits('3'))), '33.33');
  assert.equal(ratio(toUnits(1), toUnits(4)), 0.25);
  assert.equal(ratio(toUnits(1), 0n), null);
  assert.throws(() => toUnits('12,5'));
});

test('calendar helpers', () => {
  assert.equal(weekStart('2026-11-08'), '2026-11-02'); // Sunday -> Monday
  assert.equal(weekStart('2026-11-02'), '2026-11-02');
  assert.equal(monthEnd('2028-02-10'), '2028-02-29');
  assert.equal(eachDay('2026-03-28', '2026-03-30').length, 3); // across DST
  assert.deepEqual(reportPeriod({}, new Date('2026-11-26T23:30:00Z'), 'Europe/Berlin'), { from: '2026-10-28', to: '2026-11-26' });
});

test('totals, zero-filled days and return rows', () => {
  const result = runQuery(q({ metrics: ['orders', 'net_sales', 'net_items_sold', 'aov'], breakdown: 'day' }), rows, { today: '2026-11-27' });
  const series = result.ranges[0].series[0];
  assert.deepEqual(series.totals, { orders: 7, net_sales: '430.25', net_items_sold: 13, aov: '64.32' }); // return row has basis 0
  assert.equal(series.points.length, 7);
  assert.deepEqual(series.points.find(p => p.key === '2026-11-03').values, { orders: 0, net_sales: '0.00', net_items_sold: 0, aov: null });
  assert.deepEqual(result.warnings.find(w => w.code === 'returns_present').params, { count: 1 });
  assert.ok(!result.warnings.some(w => w.code === 'recent_days'));
  assert.equal(result.metrics.find(m => m.id === 'aov').status, 'provisional');
});

test('aov uses the weighted basis, not net sales', () => {
  const result = runQuery(parseQuery({ metrics: ['aov', 'net_sales'], ranges: [{ from: '2026-11-09', to: '2026-11-09' }] }), rows);
  assert.deepEqual(result.ranges[0].series[0].totals, { aov: '12.50', net_sales: '10.33' });
});

test('segment filter, split and shares', () => {
  const filtered = runQuery(q({ metrics: ['orders', 'new_customer_order_share'], filters: { customer_segment: [R] } }), rows);
  assert.equal(filtered.ranges[0].series[0].totals.orders, 4);
  assert.equal(filtered.ranges[0].series[0].totals.new_customer_order_share, 0.428571); // filter ignored: 3 / 7
  assert.ok(filtered.warnings.some(w => w.code === 'filter_ignored'));
  const split = runQuery(q({ metrics: ['orders'], breakdown: 'week', split: 'customer_segment' }), rows);
  assert.deepEqual(split.ranges[0].series.map(s => [s.label, s.totals.orders]), [['Новые', 3], ['Повторные', 4]]);
  assert.equal(split.ranges[0].series[0].points.length, 1);
  const share = runQuery(q({ metrics: ['new_customer_sales_share'], breakdown: 'entry_category' }), rows);
  const home = share.ranges[0].series[0].points.find(p => p.key === 'home');
  assert.equal(home.values.new_customer_sales_share, 0.615443); // (100.10 - 20) / (150.15 - 20)
  assert.throws(() => q({ metrics: ['new_customer_order_share'], breakdown: 'customer_segment' }), /нельзя делить/);
});

test('dimension breakdown sorts by first metric and flags partial periods', () => {
  const result = runQuery(q({ metrics: ['net_sales'], breakdown: 'entry_category', filters: { entry_group_kind: ['PRODUCT_CATEGORY'] } }), rows);
  assert.deepEqual(result.ranges[0].series[0].points.map(p => p.key), ['serums']);
  const months = runQuery(parseQuery({ metrics: ['orders'], breakdown: 'month', ranges: [{ from: '2026-10-30', to: '2026-11-09' }, { from: '2026-11-01', to: '2026-11-30' }] }), rows, { today: '2026-11-27' });
  assert.deepEqual(months.ranges[0].series[0].points.map(p => [p.key, !!p.partial]), [['2026-10-01', true], ['2026-11-01', true]]);
  assert.deepEqual(months.ranges[1].series[0].points.map(p => [p.key, !!p.partial]), [['2026-11-01', false]]);
  assert.ok(months.warnings.some(w => w.code === 'today_incomplete'));
});

test('query validation', () => {
  assert.throws(() => parseQuery({ metrics: ['revenue'], ranges: [{ from: '2026-11-01', to: '2026-11-02' }] }), /Неизвестный показатель/);
  assert.throws(() => parseQuery({ metrics: ['orders'], ranges: [{ from: '2026-11-02', to: '2026-11-01' }] }), /Период/);
  assert.throws(() => parseQuery({ metrics: ['orders'], ranges: [{ from: '2025-01-01', to: '2026-01-02' }] }), /Период/);
  assert.throws(() => parseQuery({ metrics: ['orders'], filters: { country: ['DE'] }, ranges: [{ from: '2026-11-01', to: '2026-11-02' }] }), /Неизвестный фильтр/);
  assert.throws(() => parseQuery({ metrics: ['orders'], breakdown: 'customer_segment', split: 'customer_segment', ranges: [{ from: '2026-11-01', to: '2026-11-02' }] }), /отличаться/);
});

test('day cache loads only missing days, persists, refreshes and expires at shop midnight', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'metrics-cache-'));
  try {
    const calls = [];
    let fail = false, clock = new Date('2026-11-27T22:30:00Z'); // 23:30 Berlin
    const loader = async range => { calls.push(`${range.from}..${range.to}`); if (fail) throw new Error('down'); return rows.filter(r => r.report_day >= range.from && r.report_day <= range.to); };
    const options = { directory, sourceId: 't', timeZone: () => 'Europe/Berlin', now: () => clock };
    let cache = createDayCache(loader, options);
    assert.equal((await cache.getRange({ from: '2026-11-01', to: '2026-11-10' })).cache.days_loaded, 10);
    const overlap = await cache.getRange({ from: '2026-11-05', to: '2026-11-21' });
    assert.deepEqual(calls, ['2026-11-01..2026-11-10', '2026-11-11..2026-11-21']);
    assert.equal(overlap.cache.days_from_cache, 6);
    cache = createDayCache(loader, options); // restart
    assert.equal((await cache.getRange({ from: '2026-11-02', to: '2026-11-04' })).rows.length, 4);
    assert.equal(calls.length, 2);
    fail = true;
    await assert.rejects(cache.getRange({ from: '2026-11-02', to: '2026-11-04' }, { refresh: true }));
    assert.equal((await cache.getRange({ from: '2026-11-02', to: '2026-11-04' })).rows.length, 4); // kept after failed refresh
    fail = false; clock = new Date('2026-11-27T23:01:00Z'); // 00:01 Berlin next day
    await cache.getRange({ from: '2026-11-02', to: '2026-11-04' });
    assert.equal(calls.at(-1), '2026-11-02..2026-11-04');
    const [a, b] = await Promise.all([cache.getRange({ from: '2026-12-01', to: '2026-12-03' }), cache.getRange({ from: '2026-12-01', to: '2026-12-03' })]);
    assert.equal(calls.filter(c => c === '2026-12-01..2026-12-03').length, 1);
    assert.equal(b.cache.days_from_cache, 3);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('HTTP API: catalog, query and errors', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'metrics-api-'));
  const app = express();
  let fail = false;
  registerMetricsApi(app, { env: { SHOP_TIMEZONE: 'Europe/Berlin' }, directory, now: () => new Date('2026-11-27T10:00:00Z'), loader: async () => { if (fail) throw new Error('x'); return rows; } });
  const server = createServer(app).listen(0, 'localhost');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://localhost:${server.address().port}`;
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const catalog = await (await fetch(`${base}/api/catalog`)).json();
    assert.equal(catalog.time_zone, 'Europe/Berlin');
    assert.equal(catalog.today, '2026-11-27');
    assert.ok(catalog.metrics.some(m => m.id === 'aov' && m.status === 'provisional'));
    const ok = await post('/api/query', { metrics: ['orders'], ranges: [{ from: '2026-11-02', to: '2026-11-08' }] });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.ranges[0].series[0].totals.orders, 7);
    assert.equal(body.meta.cache.days_loaded, 7);
    const bad = await post('/api/query', { metrics: ['nope'], ranges: [] });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).code, 'invalid_query');
    fail = true;
    const down = await post('/api/query', { metrics: ['orders'], ranges: [{ from: '2026-12-01', to: '2026-12-02' }] });
    assert.equal(down.status, 502);
    assert.equal((await down.json()).code, 'source_unavailable');
    assert.equal((await post('/api/query/refresh', { from: '2026-12-02', to: '2026-12-01' })).status, 400);
  } finally { server.close(); await rm(directory, { recursive: true, force: true }); }
});

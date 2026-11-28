// HTTP API for dashboard widgets. The browser sends metric ids, never SQL.
import express from 'express';
import { fileURLToPath } from 'node:url';
import { SOURCE, publicCatalog, LIMITS } from './catalog.js';
import { parseQuery, runQuery, QueryError } from './query.js';
import { createDayCache } from './day-cache.js';
import { loadFromBigQuery, fixtureLoader } from './source.js';
import { appSettings } from '../config/app.js';
import { reportCacheSettings } from '../config/report-cache.js';
import { calendarDay, isValidDate, dayCount } from './dates.js';

const SOURCE_ERROR = 'Не удалось получить данные BigQuery. Проверьте локальную авторизацию Google и права BigQuery Data Viewer и Job User. Для локального входа: gcloud auth application-default login';

export function registerMetricsApi(app, {
  env = process.env,
  loader,
  directory = fileURLToPath(new URL('../.cache/metrics', import.meta.url)),
  now = () => new Date(),
} = {}) {
  const timeZone = () => appSettings(env).shopTimeZone;
  const fixtureFile = env.METRICS_FIXTURE_FILE;
  const load = loader ?? (fixtureFile ? fixtureLoader(fixtureFile) : loadFromBigQuery);
  const cache = createDayCache(load, {
    directory, sourceId: SOURCE.id, timeZone, now,
    enabled: () => reportCacheSettings(env).enabled,
    namespace: () => fixtureFile ? `fixture:${fixtureFile}` : (env.BIGQUERY_PROJECT_ID || 'puremetics-metrics'),
  });
  const today = () => calendarDay(now(), timeZone());
  const headers = res => {
    res.set('Cache-Control', 'no-store');
    res.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  };
  const sourceInfo = async () => ({
    table: SOURCE.table,
    mode: fixtureFile ? 'fixture' : 'bigquery',
    ...(fixtureFile && load.coverage ? { fixture_coverage: await load.coverage().catch(() => null) } : {}),
  });

  app.get('/api/catalog', async (req, res) => {
    headers(res);
    res.json({ ...publicCatalog(), time_zone: timeZone(), today: today(), source_mode: await sourceInfo() });
  });

  app.post('/api/query', express.json({ limit: '16kb' }), async (req, res) => {
    headers(res);
    let query;
    try { query = parseQuery(req.body); }
    catch (error) { return res.status(error instanceof QueryError ? 400 : 500).json({ error: error.message, code: error instanceof QueryError ? 'invalid_query' : 'server' }); }
    const from = query.ranges.map(r => r.from).sort()[0];
    const to = query.ranges.map(r => r.to).sort().at(-1);
    // Ranges may be far apart: load each range separately instead of the whole span.
    try {
      const loaded = [];
      for (const range of query.ranges) loaded.push(await cache.getRange(range));
      const rows = [...new Map(loaded.flatMap(l => l.rows).map(r => [`${r.report_day}|${r.entry_category_code}|${r.customer_segment}`, r])).values()];
      const result = runQuery(query, rows, { today: today() });
      if (fixtureFile) result.warnings.unshift({ code: 'fixture_mode', message: 'Режим разработки: данные из сохранённого файла, а не из BigQuery. Дни вне файла показаны как 0.' });
      const stamps = loaded.flatMap(l => [l.fetched_at.oldest, l.fetched_at.newest]).filter(Boolean).sort();
      res.json({
        ...result,
        meta: {
          source: await sourceInfo(), time_zone: timeZone(), span: { from, to },
          fetched_at: { oldest: stamps[0] ?? null, newest: stamps.at(-1) ?? null },
          cache: loaded.reduce((sum, l) => ({ days_from_cache: sum.days_from_cache + l.cache.days_from_cache, days_loaded: sum.days_loaded + l.cache.days_loaded }), { days_from_cache: 0, days_loaded: 0 }),
          note: 'fetched_at: время получения из источника, а не время обновления источника.',
        },
      });
    } catch (cause) {
      console.error('Metrics query failed:', cause.code || cause.name);
      res.status(502).json({ error: SOURCE_ERROR, code: 'source_unavailable' });
    }
  });

  // Explicit reload of a period from the source (the dashboard "Обновить" button).
  app.post('/api/query/refresh', express.json({ limit: '4kb' }), async (req, res) => {
    headers(res);
    const { from, to } = req.body ?? {};
    if (!isValidDate(from) || !isValidDate(to) || from > to || dayCount(from, to) > LIMITS.maxDays) {
      return res.status(400).json({ error: `Период: существующие даты YYYY-MM-DD, от 1 до ${LIMITS.maxDays} дней.`, code: 'invalid_query' });
    }
    try {
      const loaded = await cache.getRange({ from, to }, { refresh: true });
      res.json({ from, to, rows: loaded.rows.length, fetched_at: loaded.fetched_at.newest });
    } catch (cause) {
      console.error('Metrics refresh failed:', cause.code || cause.name);
      res.status(502).json({ error: SOURCE_ERROR, code: 'source_unavailable' });
    }
  });
}

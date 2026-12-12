// Shared access to metric rows for the HTTP API and the Slack agent:
// one source loader, one per-day cache, the shop calendar day.
import { fileURLToPath } from 'node:url';
import { SOURCE } from './catalog.js';
import { createDayCache } from './day-cache.js';
import { loadFromBigQuery, fixtureLoader } from './source.js';
import { appSettings } from '../config/app.js';
import { reportCacheSettings } from '../config/report-cache.js';
import { calendarDay } from './dates.js';

export function createMetricsRuntime({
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

  /** Rows for several ranges, loaded range by range, without duplicates. */
  async function rowsFor(ranges) {
    const loaded = [];
    for (const range of ranges) loaded.push(await cache.getRange(range));
    const rows = [...new Map(loaded.flatMap(l => l.rows).map(r => [`${r.report_day}|${r.entry_category_code}|${r.customer_segment}`, r])).values()];
    return { rows, loaded };
  }

  return { cache, load, timeZone, today, fixtureFile, rowsFor };
}

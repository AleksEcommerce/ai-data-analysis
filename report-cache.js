import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reportCacheSettings } from './config/report-cache.js';

function calendarDay(date, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function createReportCache(loader, {
  directory = fileURLToPath(new URL('./.cache/bigquery', import.meta.url)),
  settings = reportCacheSettings,
  now = () => new Date(),
  namespace = () => process.env.BIGQUERY_PROJECT_ID || 'puremetics-metrics',
} = {}) {
  const pending = new Map();
  return async function getReport(period, { refresh = false } = {}) {
    const config = settings();
    const day = calendarDay(now(), config.timeZone);
    const key = createHash('sha256').update(JSON.stringify({ version: 1, namespace: namespace(), period, timeZone: config.timeZone })).digest('hex');
    const file = join(directory, `${key}.json`);
    const stamp = `${key}:${day}`;
    const decorate = (report, hit) => ({ ...report, cache: { enabled: config.enabled, hit, day, time_zone: config.timeZone } });
    // A concurrent refresh wins over an older disk entry.
    if (pending.has(stamp)) return decorate(await pending.get(stamp), false);
    if (config.enabled && !refresh) {
      try {
        const saved = JSON.parse(await readFile(file, 'utf8'));
        if (saved.day === day && saved.report?.source && saved.report?.fetched_at &&
            saved.report.period?.from === period.from && saved.report.period?.to === period.to &&
            Array.isArray(saved.report.rows) && saved.report.row_count === saved.report.rows.length) {
          if (pending.has(stamp)) return decorate(await pending.get(stamp), false);
          return decorate(saved.report, true);
        }
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn('BigQuery cache entry unavailable; loading source.');
      }
    }
    if (pending.has(stamp)) return decorate(await pending.get(stamp), false);
    const task = (async () => {
      const report = await loader(period);
      if (config.enabled) {
        let temporary;
        try {
          await mkdir(directory, { recursive: true, mode: 0o700 });
          temporary = join(directory, `${key}.${randomUUID()}.tmp`);
          await writeFile(temporary, JSON.stringify({ day, report }), { mode: 0o600 });
          await rename(temporary, file);
        } catch {
          console.warn('BigQuery result received but could not persist cache.');
        } finally { if (temporary) await unlink(temporary).catch(() => {}); }
      }
      return report;
    })();
    pending.set(stamp, task);
    try { return decorate(await task, false); }
    finally { if (pending.get(stamp) === task) pending.delete(stamp); }
  };
}

import { BigQuery } from '@google-cloud/bigquery';
import { createReportCache } from './report-cache.js';
import { appSettings } from './config/app.js';
import { calendarDay, addDays } from './metrics/dates.js';

export const source = 'puremetics-metrics.reporting_looker_studio.puremetics_entry_customer_mix_daily';


// Default: the previous 30 calendar days of the shop time zone, excluding today.
export function reportPeriod(query, now = new Date(), timeZone = appSettings().shopTimeZone) {
  const today = calendarDay(now, timeZone);
  const to = query.to ?? addDays(today, -1);
  const from = query.from ?? addDays(today, -30);
  for (const value of [from, to]) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
      throw new Error('Укажите существующие даты в формате YYYY-MM-DD.');
    }
  }
  if (from > to || (Date.parse(to) - Date.parse(from)) / 86400000 > 365) throw new Error('Период должен быть от 1 до 366 дней.');
  return { from, to };
}

export async function loadReport(period) {
  const client = new BigQuery({ projectId: process.env.BIGQUERY_PROJECT_ID || 'puremetics-metrics' });
  // SQL serializes each row: preserve NUMERIC precision and INT64 values as strings.
  const [rows] = await client.query({
    query: `SELECT TO_JSON_STRING(t) AS row_json FROM \`${source}\` AS t
      WHERE report_day BETWEEN @from AND @to
      ORDER BY report_day, entry_category_code, customer_segment`,
    params: { from: BigQuery.date(period.from), to: BigQuery.date(period.to) },
    types: { from: 'DATE', to: 'DATE' },
    location: 'europe-west3',
    maximumBytesBilled: '1000000000',
    jobTimeoutMs: 30000,
    useQueryCache: false,
  });
  return { source, period, fetched_at: new Date().toISOString(), row_count: rows.length, rows: rows.map(row => JSON.parse(row.row_json)) };
}

export function registerBigQueryReport(app, loader = loadReport) {
  const cachedLoader = createReportCache(loader);
  const handle = refresh => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    let period;
    try { period = reportPeriod(req.query); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    let report, error;
    try { report = await cachedLoader(period, { refresh }); }
    catch (cause) {
      console.error('BigQuery request failed:', cause.code || cause.name);
      error = 'Не удалось получить данные BigQuery. Проверьте локальную авторизацию Google и права BigQuery Data Viewer и Job User. Для локального входа: gcloud auth application-default login';
    }
    return res.status(error ? 502 : 200).json(error ? { error } : report);
  };
  app.get('/api/bigquery-report', handle(false));
  app.post('/api/bigquery-report/refresh', handle(true));
}

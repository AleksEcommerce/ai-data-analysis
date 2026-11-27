import { BigQuery } from '@google-cloud/bigquery';

export const source = 'puremetics-metrics.reporting_looker_studio.puremetics_entry_customer_mix_daily';
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function reportPeriod(query, now = new Date()) {
  const to = query.to ?? new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
  const from = query.from ?? new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10);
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
  });
  return { source, period, fetched_at: new Date().toISOString(), row_count: rows.length, rows: rows.map(row => JSON.parse(row.row_json)) };
}

export function registerBigQueryReport(app, loader = loadReport) {
  app.get(['/bigquery-report', '/api/bigquery-report'], async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    let period;
    try { period = reportPeriod(req.query); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    let report, error;
    try { report = await loader(period); }
    catch (cause) {
      console.error('BigQuery request failed:', cause.code || cause.name);
      error = 'Не удалось получить данные BigQuery. Проверьте локальную авторизацию Google и права BigQuery Data Viewer и Job User. Для локального входа: gcloud auth application-default login';
    }
    if (req.path === '/api/bigquery-report') return res.status(error ? 502 : 200).json(error ? { error } : report);
    res.status(error ? 502 : 200).type('html').send(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BigQuery JSON</title>
      <style>
*{box-sizing:border-box}body{margin:0;font:15px system-ui,sans-serif;background:#f5f6f8;color:#1d2c35}header{display:flex;flex-wrap:wrap;gap:24px;align-items:center;padding:20px 32px;background:white;border-bottom:1px solid #e1e5e9}.brand{font-weight:700}nav{display:flex;flex-wrap:wrap;gap:8px}a{color:#285e43;text-decoration:none;padding:9px 14px;border-radius:7px}a:hover{background:#edf4ef}a[aria-current]{background:#e7f2eb;font-weight:600}a:focus-visible{outline:2px solid #285e43;outline-offset:3px}main{max-width:1400px;margin:36px auto;padding:0 24px;min-width:0}h1{margin:0 0 10px;font-size:clamp(24px,4vw,34px)}p{color:#52616c;line-height:1.6;overflow-wrap:anywhere}form{display:flex;gap:12px;align-items:end;flex-wrap:wrap;margin:28px 0}label{display:grid;gap:6px;font-size:12px;color:#52616c}input,button{font:inherit;border:1px solid #d5dce1;border-radius:7px;padding:10px;background:white;color:#243740}button{cursor:pointer;background:#285e43;color:white;border-color:#285e43}details{background:white;border:1px solid #e1e5e9;border-radius:10px;overflow:hidden}summary{cursor:pointer;padding:16px 20px;font-weight:600}summary:hover{background:#edf4ef}summary:focus-visible{outline:2px solid #285e43;outline-offset:-3px}details[open] summary{border-bottom:1px solid #e1e5e9}details pre{border:0;border-radius:0}pre{margin:0;padding:24px;border:1px solid #e1e5e9;border-radius:10px;background:white;overflow-x:auto;font:13px/1.65 ui-monospace,SFMono-Regular,Consolas,monospace}@media(max-width:600px){header{padding:16px;gap:12px}main{padding:0 16px;margin-top:24px}pre{padding:16px}}
</style></head><body>
      <header><span class="brand">Shopify Analytics</span><nav aria-label="Разделы"><a href="/sales">Продажи</a><a href="/orders">Заказы</a><a href="/report-overview">Обзор отчёта</a><a href="/monthly-report">JSON отчёта</a><a href="/bigquery-report" aria-current="page">BigQuery JSON</a></nav></header><main><h1>BigQuery — JSON отчёта</h1><p>${escape(source)}</p>
      <form><label>С <input type="date" name="from" value="${period.from}" required></label><label>По <input type="date" name="to" value="${period.to}" required></label><button>Получить данные</button></form>
      <p><a href="/api/bigquery-report?from=${period.from}&amp;to=${period.to}">Открыть API JSON</a><a href="/report-overview">Обзор отчёта</a></p>
      <p>Данные запрашиваются при открытии страницы. fetched_at — время получения, а не обновления источника.</p>
      <details open><summary>${error ? 'Ошибка получения данных' : `JSON отчёта · ${report.row_count} строк`}</summary><pre>${escape(error || JSON.stringify(report, null, 2))}</pre></details></main></body></html>`);
  });
}

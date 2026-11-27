import { readFile } from 'node:fs/promises';
import { renderOverview } from './report-overview.js';

const reportFile = new URL('./data/monthly-report.json', import.meta.url);
const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

export function registerMonthlyReport(app) {
  app.get('/report-overview', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
    let report;
    try {
      report = JSON.parse(await readFile(reportFile, 'utf8'));
    } catch {
      return res.status(500).type('text').send('Не удалось загрузить данные отчёта.');
    }
    try {
      res.type('html').send(renderOverview(report, req.query));
    } catch (error) {
      res.status(400).type('text').send(error.message);
    }
  });
  app.get(['/monthly-report', '/api/monthly-report'], async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    try {
      const report = JSON.parse(await readFile(reportFile, 'utf8'));
      if (req.path === '/api/monthly-report') return res.json(report);

      res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
      res.type('html').send(`<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>JSON отчёта — Shopify Analytics</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; background: #f5f6f8; color: #1d2c35; font: 15px system-ui, sans-serif; }
    header { display: flex; flex-wrap: wrap; gap: 24px; align-items: center; padding: 20px 32px; background: white; border-bottom: 1px solid #e1e5e9; }
    .brand { font-weight: 700; }
    nav { display: flex; flex-wrap: wrap; gap: 8px; }
    a { color: #285e43; text-decoration: none; padding: 9px 14px; border-radius: 7px; }
    a:hover { background: #edf4ef; }
    a[aria-current] { background: #e7f2eb; font-weight: 600; }
    a:focus-visible { outline: 2px solid #285e43; outline-offset: 3px; }
    main { max-width: 1400px; margin: 36px auto; padding: 0 24px; }
    h1 { margin: 0 0 10px; font-size: clamp(24px, 4vw, 34px); }
    p { color: #52616c; line-height: 1.6; margin: 0 0 20px; }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-bottom: 16px; }
    .toolbar a { background: white; border: 1px solid #d5dce1; }
    .note { font-size: 13px; color: #52616c; }
    pre { margin: 0; padding: 24px; border: 1px solid #e1e5e9; border-radius: 10px; background: white; overflow-x: auto; tab-size: 2; }
    code { font: 13px/1.65 ui-monospace, SFMono-Regular, Consolas, monospace; }
    @media (max-width: 600px) { header { padding: 16px; gap: 12px; } main { padding: 0 16px; margin-top: 24px; } pre { padding: 16px; } }
  </style>
</head>
<body>
  <header><span class="brand">Shopify Analytics</span><nav aria-label="Разделы"><a href="/sales">Продажи</a><a href="/orders">Заказы</a><a href="/report-overview">Обзор отчёта</a><a href="/monthly-report" aria-current="page">JSON отчёта</a><a href="/bigquery-report">BigQuery JSON</a></nav></header>
  <main>
    <h1>JSON отчёта</h1>
    <p>${escapeHtml(report.metadata.title)} · Данные из PDF, 14 страниц.</p>
    <div class="toolbar"><a href="/api/monthly-report">Открыть исходный JSON</a><a href="/api/monthly-report" download="monthly-report.json">Скачать JSON</a></div>
    <p class="note">Полный объект. Пропуски сохранены как null; замечания к данным — в разделе dataIssues.</p>
    <pre aria-label="Объект отчёта"><code>${escapeHtml(JSON.stringify(report, null, 2))}</code></pre>
  </main>
</body>
</html>`);
    } catch {
      res.status(500).type('text').send('Не удалось загрузить JSON отчёта. Проверьте файл data/monthly-report.json.');
    }
  });
}

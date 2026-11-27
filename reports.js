const titles = { day: 'Дата', orders: 'Заказы', total_sales: 'Общие продажи', net_sales: 'Чистые продажи', average_order_value: 'Средний чек', product_title: 'Товар', sales_channel: 'Канал продаж' };
const tabs = { days: 'По дням', products: 'По товарам', channels: 'По каналам' };

export function reportOptions(path, query) {
  const section = path === '/sales' ? 'sales' : 'orders';
  const tab = query.tab || 'days';
  const period = query.period || '30';
  if (typeof tab !== 'string' || !Object.hasOwn(tabs, tab) || (section === 'orders' && tab !== 'days')) throw new Error('Неизвестный отчёт.');
  if (!['7', '30', 'month', 'custom'].includes(period)) throw new Error('Неизвестный период.');
  const start = query.start || '';
  const end = query.end || '';
  const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  if (period === 'custom' && (!validDate(start) || !validDate(end) || start > end)) throw new Error('Укажите корректные даты: начало периода не позже окончания.');
  return { section, tab, period, start: typeof start === 'string' ? start : '', end: typeof end === 'string' ? end : '' };
}

export function buildQuery(options) {
  const metrics = options.section === 'orders' ? 'orders' : 'orders, total_sales, net_sales, average_order_value';
  const dimension = options.tab === 'days' ? 'TIMESERIES day' : `GROUP BY ${options.tab === 'products' ? 'product_title' : 'sales_channel'}`;
  const period = options.period === 'custom' ? `SINCE ${options.start} UNTIL ${options.end}` : options.period === 'month' ? 'SINCE startOfMonth(0m) UNTIL today' : `SINCE -${options.period}d UNTIL today`;
  return `FROM sales\nSHOW ${metrics}\n${dimension}\n${period}\nORDER BY ${options.tab === 'days' ? 'day ASC' : 'total_sales DESC'}`;
}

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function link(section, tab, options) {
  const params = new URLSearchParams({ tab, period: options.period });
  if (options.period === 'custom') { params.set('start', options.start); params.set('end', options.end); }
  return `/${section}?${params}`;
}

export function renderReport(data, options, error = '') {
  const heading = options.section === 'sales' ? 'Продажи' : 'Заказы';
  const nav = [['sales', 'Продажи'], ['orders', 'Заказы']].map(([key, title]) => `<a ${options.section === key ? 'aria-current="page"' : ''} href="${escape(link(key, key === 'orders' ? 'days' : options.tab, options))}">${title}</a>`).join('') + '<a href="/report-overview">Обзор отчёта</a><a href="/monthly-report">JSON отчёта</a><a href="/bigquery-report">BigQuery JSON</a>';
  const tabLinks = Object.entries(tabs).filter(([key]) => options.section === 'sales' || key === 'days').map(([key, title]) => `<a ${options.tab === key ? 'aria-current="page"' : ''} href="${escape(link(options.section, key, options))}">${title}</a>`).join('');
  const columns = data.columns || [];
  const rows = data.rows || [];
  const table = `<div class="scroll"><table><thead><tr>${columns.map(c => `<th scope="col">${escape(titles[c.name] || c.displayName || c.name)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${columns.map((c, i) => `<td>${escape(Array.isArray(row) ? row[i] : row[c.name])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading} — Shopify Analytics</title><style>
*{box-sizing:border-box}body{margin:0;font:15px system-ui,sans-serif;background:#f5f6f8;color:#1d2c35}header{background:#fff;border-bottom:1px solid #e1e5e9;padding:20px 32px;display:flex;gap:36px;align-items:center;flex-wrap:wrap}.brand{font-weight:700}nav{display:flex;gap:8px}a{color:#48605a;text-decoration:none;padding:9px 14px;border-radius:7px}a[aria-current]{background:#e7f2eb;color:#21593c;font-weight:600}main{max-width:1200px;margin:40px auto;padding:0 24px}h1{font-size:34px;margin:0 0 8px}.muted{color:#72808a}form{display:flex;gap:12px;align-items:end;flex-wrap:wrap;margin:28px 0}label{display:grid;gap:6px;font-size:12px;color:#52616c}select,input,button{font:inherit;border:1px solid #d5dce1;border-radius:7px;padding:10px;background:white;color:#243740}button{cursor:pointer;background:#285e43;color:white;border-color:#285e43}.tabs{display:flex;gap:6px;margin-bottom:18px}.card{background:white;border:1px solid #e1e5e9;border-radius:10px;overflow:hidden}.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse}th,td{text-align:right;padding:15px 20px;border-bottom:1px solid #edf0f2;font-variant-numeric:tabular-nums}th:first-child,td:first-child{text-align:left}th{background:#fafbfc;color:#5a6b76;font-size:12px}tbody tr:last-child td{border:0}tbody tr:hover{background:#f6faf7}.message{padding:24px;line-height:1.6}.error{color:#a32c2c}footer{font-size:12px;color:#72808a;margin-top:18px;line-height:1.7}
</style></head><body><header><span class="brand">Shopify Analytics</span><nav aria-label="Разделы">${nav}</nav></header><main><h1>${heading}</h1><div class="muted">${escape(data.store)}</div>
<form method="get" action="/${options.section}"><input type="hidden" name="tab" value="${options.tab}"><label>Период<select name="period">${[['7', 'Последние 7 дней'], ['30', 'Последние 30 дней'], ['month', 'Этот месяц'], ['custom', 'Свой период']].map(([value, title]) => `<option value="${value}" ${value === options.period ? 'selected' : ''}>${title}</option>`).join('')}</select></label><label>С<input type="date" name="start" value="${escape(options.start)}"></label><label>По<input type="date" name="end" value="${escape(options.end)}"></label><button>Показать</button></form>
<nav class="tabs" aria-label="Виды отчёта">${tabLinks}</nav><div class="card">${error ? `<div class="message error">${escape(error)}<br>Подробности ответа Shopify — в терминале. <a href="/auth">Повторить авторизацию</a></div>` : rows.length ? table : '<div class="message">Shopify не вернул данные за выбранный период.</div>'}</div><footer>Источник: ShopifyQL · Показатели отображаются как возвращены Shopify, без ручных расчётов.<br>Для своих дат выберите «Свой период». Период сохраняется при переходе между страницами и табами.</footer></main></body></html>`;
}

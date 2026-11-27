const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sections = { store: 'Магазин', products: 'Товары и воронка', promo: 'Промокоды', cross: 'Cross-sell / Upsell', jars: 'Банки в заказе', subscriptions: 'Подписки' };
const groups = { all: 'Все показатели', sales: 'Продажи', orders: 'Заказы', traffic: 'Трафик и конверсия', ads: 'Эффективность рекламы' };
const customers = { all: 'Все покупатели', new: 'Новые', returning: 'Возвращающиеся' };
const labels = {
  new_customer_sales: 'Продажи новым покупателям', returning_customer_sales: 'Продажи возвращающимся покупателям',
  new_customer_paid_orders: 'Оплаченные заказы · новые', returning_customer_paid_orders: 'Оплаченные заказы · возвращающиеся',
  sessions: 'Сессии', new_customer_draft_orders: 'Черновики заказов · новые', new_customer_canceled_orders: 'Отменённые заказы · новые',
  returning_customer_draft_orders: 'Черновики заказов · возвращающиеся', returning_customer_canceled_orders: 'Отменённые заказы · возвращающиеся',
  new_customer_aov: 'Средний чек · новые', returning_customer_aov: 'Средний чек · возвращающиеся', all_paid_orders_aov: 'Средний чек · все оплаченные заказы',
  conversion_rate: 'Конверсия магазина', bounce_rate: 'Показатель отказов', revenue_per_session: 'Выручка на сессию',
  n_mer: 'N-MER · окупаемость привлечения', n_cac: 'N-CAC · стоимость привлечения',
  added_to_cart_rate: 'Добавление в корзину', checkout_atc_rate: 'Переход из корзины к оформлению', checkout_conversion_rate: 'Завершение оформления',
  atc_rate: 'Добавление в корзину', atc_to_rc_rate: 'Корзина → оформление', rc_to_cc_rate: 'Оформление → покупка',
};
const monthlyChoices = [['2026-09', 'Сентябрь 2026'], ['2026-08', 'Август 2026']];
const weeklyChoices = [['2026-10-12/2026-10-18', '12–18 октября 2026'], ['2026-10-05/2026-10-11', '5–11 октября 2026']];
const weekKey = p => `${p.start}/${p.end}`;
const dateLabel = value => new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'));
function periodLabel(key) {
  if (key.length === 7) return monthlyChoices.find(([id]) => id === key)?.[1] || (key === '2026-10' ? 'Октябрь 2026 · неполный' : key);
  if (key.includes('/')) return weeklyChoices.find(([id]) => id === key)?.[1] || key.split('/').map(dateLabel).join(' — ') + (key.startsWith('2026-10-19') ? ' · неполная неделя' : '');
  return dateLabel(key);
}
function previousKey(key) {
  if (key.length === 7) {
    const d = new Date(key + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7);
  }
  const shift = (date, days) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10); };
  return key.includes('/') ? key.split('/').map(d => shift(d, 7)).join('/') : shift(key, 1);
}
function format(value, unit) {
  if (value == null || !Number.isFinite(value)) return 'Нет данных';
  if (unit === 'EUR' || unit === 'USD') return new Intl.NumberFormat('ru-RU', { style: 'currency', currency: unit }).format(value);
  const text = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2, minimumFractionDigits: unit === 'count' ? 0 : 2 }).format(value);
  return text + (unit === 'percent' ? '%' : '');
}
function change(row) {
  if (row.current == null || row.previous == null) return 'Нет данных';
  const delta = row.unit === 'percent' ? row.current - row.previous : row.previous === 0 ? null : (row.current - row.previous) / Math.abs(row.previous) * 100;
  if (delta == null) return row.current === 0 ? '0,00%' : 'Нет базы сравнения';
  const rounded = Math.round((delta + Number.EPSILON) * 100) / 100;
  return `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${format(Math.abs(rounded), 'ratio')}${row.unit === 'percent' ? ' п.п.' : '%'}`;
}
function select(name, title, choices, value) {
  return `<label>${esc(title)}<select name="${name}" aria-label="${esc(title)}">${choices.map(([id, text]) => `<option value="${esc(id)}"${id === value ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
}
const customerOf = id => id.startsWith('new_customer') || ['n_mer', 'n_cac'].includes(id) ? 'new' : id.startsWith('returning_customer') ? 'returning' : 'shared';
const groupOf = id => ['n_mer', 'n_cac'].includes(id) ? 'ads' : /sales|aov|revenue/.test(id) ? 'sales' : /orders/.test(id) ? 'orders' : 'traffic';

export function overviewModel(report, query = {}) {
  const choice = (key, allowed, fallback) => {
    const value = query[key] ?? fallback;
    if (typeof value !== 'string' || !allowed.includes(value)) throw new Error(`Некорректный фильтр: ${key}`);
    return value;
  };
  const section = choice('section', Object.keys(sections), 'store');
  const compare = choice('compare', ['yes', 'no'], 'yes') === 'yes';
  const group = choice('group', Object.keys(groups), 'all');
  const customer = choice('customer', Object.keys(customers), 'all');
  const productIds = report.products.slice(0, 3).map(p => p.id);
  const entityIds = section === 'subscriptions' ? [...productIds, 'other_urls', 'all_store'] : productIds;
  const product = choice('product', ['all', ...entityIds], 'all');
  const productName = id => ({ other_urls: 'Другие страницы', all_store: 'Магазин целиком' })[id] || report.products.find(p => p.id === id)?.labelsAsReported.at(-1) || id;
  let periodChoices = section === 'store' ? monthlyChoices : weeklyChoices;
  if (section === 'cross' || section === 'jars') {
    const source = section === 'cross' ? report.crossSellAndUpsell : report.jarTakeRate;
    periodChoices = source.visibleRows.map(r => [r.period, periodLabel(r.period)]);
  }
  const selectedPeriod = choice('period', periodChoices.map(([id]) => id), section === 'store' ? '2026-09' : weeklyChoices[0][0]);
  const isPrevious = selectedPeriod === (section === 'store' ? '2026-08' : weeklyChoices[1][0]);
  const rows = [];
  const notes = [];
  const add = (id, label, unit, current, previous, extra = {}) => rows.push({ id, label, unit, current, previous, ...extra });
  let priorPeriod = null;
  let pages = [];

  if (section === 'store') {
    pages = [2, 3]; priorPeriod = !isPrevious ? '2026-08' : null;
    const metrics = report.coreStoreMetrics.metrics.map(m => ({ ...m, page: 2 }));
    const cr = metrics.find(m => m.id === 'conversion_rate');
    for (const kpi of report.performanceKpis.metrics) {
      if (kpi.id === 'store_cr') Object.assign(cr, { target: kpi.target, statusSource: kpi.reportedStatus, note: 'В PDF статус не соответствует цели; здесь статус рассчитан по указанному порогу.' });
      else metrics.push({ ...kpi, page: 3, statusSource: kpi.reportedStatus });
    }
    for (const m of metrics) {
      if (group !== 'all' && groupOf(m.id) !== group) continue;
      if (customer !== 'all' && customerOf(m.id) !== customer) continue;
      let note = m.note || '';
      if (/aov|sales|revenue_per_session/.test(m.id)) note ||= 'Продажи, AOV и заказы не сходятся напрямую: определения и выборки требуют уточнения.';
      if (m.id === 'checkout_atc_rate') note = 'В PDF значения дублируют добавление в корзину. Требуется проверка.';
      if (m.id === 'new_customer_draft_orders') note = 'Значение за август отсутствует; прочерк не заменён нулём.';
      if (m.statusSource && m.id !== 'checkout_atc_rate') note ||= 'Статус рассчитан по цели; исходная отметка PDF сохранена в JSON.';
      add(m.id, labels[m.id] || m.label, m.unit, isPrevious ? m.previous : m.current, isPrevious ? null : m.previous, { target: m.target, page: m.page, note });
    }
    notes.push('Показатели магазина: сентябрь и август 2026. Данные о повторном удержании клиентов (retention) в исходный отчёт не включены.');
    if (customer !== 'all') notes.push('Показаны только показатели с явным разделением по выбранному типу покупателя. Общая конверсия и сессии по типам покупателей не разбиты.');
  } else if (section === 'products') {
    pages = [6, 7, 8, 9, 10, 11]; priorPeriod = !isPrevious ? weeklyChoices[1][0] : null;
    for (const m of report.landingPagePerformance.metrics) for (const s of m.summary) {
      if (product !== 'all' && s.productId !== product) continue;
      add(`${m.id}_${s.productId}`, labels[m.id] || m.label, m.unit, isPrevious ? s.previous : s.current, isPrevious ? null : s.previous,
        { entity: productName(s.productId), target: m.target == null ? null : { value: m.target, operator: m.direction === 'lower' ? '<=' : '>=' }, page: m.sourcePage,
          note: s.productId === 'gut_health' ? 'В отчёте также встречается название Gut Health Strawberry; соответствие требует подтверждения.' : '' });
    }
    notes.push('Недельные показатели посадочных страниц. У каждой метрики свои цели; они отличаются от целей магазина. Сводная товарная таблица на странице 4 не включена: её период не указан.');
  } else if (section === 'promo') {
    pages = [5]; priorPeriod = !isPrevious ? weeklyChoices[1][0] : null;
    for (const p of report.promoCodes.visibleRows) {
      add(`${p.code}_orders`, 'Заказы с промокодом', 'count', isPrevious ? p.previousWeekOrders : p.orders, isPrevious ? null : p.previousWeekOrders, { entity: p.code, page: 5 });
      add(`${p.code}_discount`, 'Применённые скидки', 'USD', isPrevious ? null : p.appliedDiscounts, null, { entity: p.code, page: 5, note: 'В PDF валюта обозначена как $; USD требует подтверждения. Скидки за предыдущую неделю отсутствуют.' });
    }
    notes.push('Доступны 10 видимых строк из 95. Графики промокодов используют другой период и здесь не смешиваются с недельной таблицей.');
  } else if (section === 'cross' || section === 'jars') {
    const source = section === 'cross' ? report.crossSellAndUpsell : report.jarTakeRate;
    pages = [source.sourcePage];
    const current = source.visibleRows.find(r => r.period === selectedPeriod);
    const prior = source.visibleRows.find(r => r.period === previousKey(selectedPeriod) && r.grain === current.grain);
    priorPeriod = prior?.period || null;
    if (section === 'cross') {
      for (const [id, label, unit] of [
        ['newCustomerWebOrders', 'Веб-заказы новых покупателей', 'count'], ['crossSellOrders', 'Заказы с cross-sell', 'count'],
        ['crossSellJars', 'Банки cross-sell', 'count'], ['crossSellRatePercent', 'Доля cross-sell', 'percent'],
        ['upsellOrders', 'Заказы с upsell', 'count'], ['upsellJars', 'Банки upsell', 'count'], ['upsellRatePercent', 'Доля upsell', 'percent'],
      ]) add(id, label, unit, current[id], prior?.[id] ?? null, { page: 12 });
    } else {
      current.buckets.forEach((bucket, i) => {
        for (const [field, label, unit] of [['orders', 'Заказы', 'count'], ['ratePercent', 'Доля заказов', 'percent']])
          add(`${bucket.jars}_${field}`, label, unit, bucket[field], prior?.buckets[i]?.[field] ?? null,
            { entity: `${bucket.jars} ${bucket.jars === '1' ? 'банка' : bucket.jars === '5+' ? 'банок' : 'банки'}`, page: 13,
              note: bucket.jars === '5+' ? 'Столбцы обрезаны в PDF.' : (current.reviewNote || prior?.reviewNote) ? 'Строка сентября частично перекрыта полосой прокрутки; значения требуют проверки.' : '' });
      });
    }
    notes.push('Каждый период отображается отдельно: дневные, недельные и месячные строки не суммируются между собой. В PDF доступна только часть исходной таблицы.');
    if (selectedPeriod === '2026-10' || selectedPeriod.startsWith('2026-10-19/')) notes.push('Выбранный период неполный: в источнике видны данные только до 19 октября. Сравнение с полным предыдущим периодом неравнозначно.');
    if (prior?.period === '2026-10-19') notes.push('Предыдущий день содержит данные только по доступной части источника.');
  } else {
    pages = [14]; priorPeriod = !isPrevious ? weeklyChoices[1][0] : null;
    const currentPeriod = isPrevious ? report.subscriptions.periods.previous : report.subscriptions.periods.current;
    const currentRows = report.subscriptions.rows.filter(r => weekKey(r.period) === weekKey(currentPeriod));
    for (const row of currentRows) {
      if (product !== 'all' && row.entityId !== product) continue;
      const prior = !isPrevious && report.subscriptions.rows.find(r => r.entityId === row.entityId && weekKey(r.period) === priorPeriod);
      for (const [field, label] of [['ncSubRatePercent', 'Доля подписок · новые покупатели'], ['webSubRatePercent', 'Доля подписок · все веб-заказы']])
        add(`${row.entityId}_${field}`, label, 'percent', row[field], prior?.[field] ?? null, { entity: productName(row.entityId), page: 14 });
    }
    notes.push('Доли подписок по посадочным страницам. URL в исходнике относятся к tryceltara.com, а на обложке указан Puremetics; принадлежность данных требует подтверждения.');
  }
  if (compare && !priorPeriod) notes.push('В источнике нет предыдущего периода для этого выбора. Сравнение недоступно.');
  return { section, compare, group, customer, product, entityIds, productName, periodChoices, selectedPeriod, priorPeriod, rows, notes, pages };
}

export function renderOverview(report, query) {
  const m = overviewModel(report, query);
  const hasEntities = m.rows.some(r => r.entity);
  const withCompare = m.compare && Boolean(m.priorPeriod);
  const withTargets = ['store', 'products'].includes(m.section);
  const controls = [
    select('period', 'Период', m.periodChoices, m.selectedPeriod),
    select('compare', 'Сравнение', [['yes', 'С предыдущим периодом'], ['no', 'Без сравнения']], m.compare ? 'yes' : 'no'),
    ...(m.section === 'store' ? [select('group', 'Группа показателей', Object.entries(groups), m.group), select('customer', 'Тип покупателя', Object.entries(customers), m.customer)] : []),
    ...(['products', 'subscriptions'].includes(m.section) ? [select('product', m.section === 'subscriptions' ? 'Страница / магазин' : 'Товар', [['all', 'Все'], ...m.entityIds.map(id => [id, m.productName(id)])], m.product)] : []),
  ];
  const tableRows = m.rows.map(row => {
    let status = '—', statusClass = '';
    if (row.target && row.current != null) {
      const met = row.target.operator === '<=' ? row.current <= row.target.value : row.current >= row.target.value;
      status = met ? 'Цель достигнута' : 'Ниже цели';
      if (!met && row.target.operator === '<=') status = 'Выше лимита';
      statusClass = met ? 'met' : 'missed';
    }
    return `<tr>${hasEntities ? `<th scope="row">${esc(row.entity || '—')}</th><td class="metric">` : '<th scope="row" class="metric">'}${esc(row.label)}${row.note ? `<details class="row-note"><summary>Уточнение</summary><p>${esc(row.note)}</p></details>` : ''}${hasEntities ? '</td>' : '</th>'}
      <td>${esc(format(row.current, row.unit))}</td>
      ${withCompare ? `<td>${esc(format(row.previous, row.unit))}</td><td>${esc(change(row))}</td>` : ''}
      ${withTargets ? `<td>${row.target ? `${esc(row.target.operator === '>=' ? '≥' : '≤')} ${esc(format(row.target.value, row.unit))}` : '—'}</td><td><span class="${statusClass}">${status}</span></td>` : ''}
      <td class="source">стр. ${row.page}</td></tr>`;
  }).join('');
  const columnCount = 3 + Number(hasEntities) + (withCompare ? 2 : 0) + (withTargets ? 2 : 0);
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Обзор отчёта — Shopify Analytics</title><style>
*{box-sizing:border-box}body{margin:0;background:#f5f6f8;color:#1d2c35;font:14px/1.5 system-ui,sans-serif}header{display:flex;align-items:center;flex-wrap:wrap;gap:28px;padding:20px 32px;background:#fff;border-bottom:1px solid #e1e5e9}.brand{font-weight:700}nav{display:flex;flex-wrap:wrap;gap:6px}a{color:#285e43;text-decoration:none;padding:9px 13px;border-radius:7px}a:hover{background:#edf4ef}a[aria-current]{background:#e7f2eb;font-weight:600}main{max-width:1440px;margin:32px auto;padding:0 24px}h1{font-size:32px;margin:0 0 6px}h2{margin:0;font-size:20px}.subtitle{margin:0 0 24px;color:#62717a}.tabs{margin-bottom:20px;gap:4px}.tabs a{border:1px solid transparent}.tabs a[aria-current]{border-color:#cddfd3}form{display:flex;flex-wrap:wrap;gap:14px;align-items:end;padding:20px;background:white;border:1px solid #e1e5e9;border-radius:10px}label{display:grid;gap:7px;color:#52616c;font-size:12px}select,button{font:inherit;font-size:14px;padding:10px 12px;min-height:42px;border:1px solid #d5dce1;border-radius:7px;background:white;color:#1d2c35;max-width:100%}button{cursor:pointer;background:#285e43;color:white;border-color:#285e43}a:focus-visible,select:focus-visible,button:focus-visible,summary:focus-visible,.scroll:focus-visible{outline:2px solid #285e43;outline-offset:3px}.notices{margin:18px 0 24px;color:#52616c;max-width:1050px}.notices p{margin:7px 0}.table-header{display:flex;align-items:baseline;justify-content:space-between;gap:16px;margin:0 0 14px}.muted{color:#72808a;font-size:12px}.card{border:1px solid #e1e5e9;background:white;border-radius:10px;overflow:hidden}.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{text-align:right;padding:15px 18px;border-bottom:1px solid #edf0f2;vertical-align:top;white-space:nowrap}thead th{font-size:12px;color:#52616c;background:#fafbfc}thead th span{display:block;font-weight:400;margin-top:4px}tbody th,.metric{text-align:left;font-weight:500;white-space:normal;min-width:220px}tbody th{max-width:320px}tbody tr:last-child>*{border-bottom:0}tbody tr:hover{background:#fafcfb}.source{font-size:12px;color:#72808a}.met,.missed{display:inline-block;font-size:12px;border-radius:5px;padding:3px 8px}.met{background:#e7f2eb;color:#21593c}.missed{background:#fff1e2;color:#84501c}.row-note{font-size:12px;max-width:320px;margin-top:6px;font-weight:400}.row-note summary{cursor:pointer;color:#846024}.row-note p{white-space:normal;color:#52616c;margin:6px 0}.empty{text-align:center;padding:32px;color:#72808a}footer{color:#72808a;font-size:12px;margin:18px 0 30px}footer p{margin:6px 0}@media(max-width:640px){header{padding:16px;gap:12px}main{padding:0 16px;margin-top:24px}h1{font-size:27px}form{padding:16px}label{width:100%}select{width:100%}.tabs{flex-wrap:nowrap;overflow-x:auto;padding-bottom:8px}.tabs a{white-space:nowrap}th,td{padding:12px}.table-header{align-items:start}}
</style></head><body><header><span class="brand">Shopify Analytics</span><nav aria-label="Разделы"><a href="/sales">Продажи</a><a href="/orders">Заказы</a><a href="/report-overview" aria-current="page">Обзор отчёта</a><a href="/monthly-report">JSON отчёта</a><a href="/bigquery-report">BigQuery JSON</a></nav></header>
<main><h1>Обзор отчёта</h1><p class="subtitle">${esc(report.metadata.brandAsReported)} / Shopify · Данные загруженного отчёта</p>
<nav class="tabs" aria-label="Разделы отчёта">${Object.entries(sections).map(([key,title]) => `<a href="/report-overview?section=${key}&amp;compare=${m.compare ? 'yes' : 'no'}"${key === m.section ? ' aria-current="page"' : ''}>${title}</a>`).join('')}</nav>
<form method="get" action="/report-overview" aria-label="Фильтры отчёта"><input type="hidden" name="section" value="${m.section}">${controls.join('')}<button>Применить</button><a href="/report-overview?section=${m.section}">Сбросить</a></form>
<div class="notices">${m.notes.map(note => `<p>${esc(note)}</p>`).join('')}</div>
<div class="table-header"><h2>${sections[m.section]}</h2><span class="muted">Строк: ${m.rows.length}</span></div>
<div class="card"><div class="scroll" tabindex="0" role="region" aria-label="Таблица показателей"><table><caption class="muted" style="text-align:left;padding:12px 18px">${esc(periodLabel(m.selectedPeriod))}${withCompare ? ` · сравнение: ${esc(periodLabel(m.priorPeriod))}` : ''}</caption><thead><tr>${hasEntities ? '<th scope="col" style="text-align:left">Товар / страница / промокод</th>' : ''}<th scope="col" style="text-align:left">Показатель</th><th scope="col">Значение<span>${esc(periodLabel(m.selectedPeriod))}</span></th>${withCompare ? `<th scope="col">Предыдущий период<span>${esc(periodLabel(m.priorPeriod))}</span></th><th scope="col">Изменение</th>` : ''}${withTargets ? '<th scope="col">Цель</th><th scope="col">Статус</th>' : ''}<th scope="col">Источник PDF</th></tr></thead><tbody>${tableRows || `<tr><td class="empty" colspan="${columnCount}">Нет показателей для выбранных фильтров. Измените фильтры или нажмите «Сбросить».</td></tr>`}</tbody></table></div></div>
<footer><p>Для ставок изменение указано в процентных пунктах (п.п.), для остальных показателей — в процентах. Расчёт по отображаемым значениям; округление может отличаться от PDF.</p><p>Статусы рассчитаны по указанным целям. Пропуски не заменяются нулём. Данные не обновляются автоматически.</p><p><a href="/monthly-report">Посмотреть полный JSON и замечания к исходным данным</a></p></footer></main></body></html>`;
}

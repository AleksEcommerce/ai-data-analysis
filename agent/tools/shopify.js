// Store data straight from Shopify (read-only): sales by product and other dimensions, sessions and
// conversion, discount codes, stock, order statuses. Customer personal data is never requested.
import { isValidDate, dayCount } from '../../metrics/dates.js';

const MAX_DAYS = 366;
const period = { from: { type: 'string', description: 'Начало, ГГГГ-ММ-ДД' }, to: { type: 'string', description: 'Конец включительно, ГГГГ-ММ-ДД' } };

export class ToolInputError extends Error {}

function checkPeriod({ from, to }) {
  if (!isValidDate(from) || !isValidDate(to) || from > to) throw new ToolInputError('Период: даты ГГГГ-ММ-ДД, from не позже to.');
  if (dayCount(from, to) > MAX_DAYS) throw new ToolInputError(`Период не длиннее ${MAX_DAYS} дней.`);
}
const clampLimit = (value, fallback, max) => Math.max(1, Math.min(Number.isInteger(value) ? value : fallback, max));
const oneOf = (value, allowed, fallback) => allowed.includes(value) ? value : fallback;

/** Table of a ShopifyQL report with rates as percents and numbers as numbers. */
export function tidyTable({ columns, rows }) {
  const kinds = Object.fromEntries(columns.map(c => [c.name, c.dataType]));
  return {
    columns: columns.map(c => ({ name: c.name, type: c.dataType === 'PERCENT' ? 'percent' : c.dataType.toLowerCase() })),
    rows: rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => {
      const kind = kinds[key];
      if (value === null || value === undefined) return [key, null];
      if (kind === 'PERCENT') return [key, Math.round(Number(value) * 10000) / 100];
      if (['MONEY', 'INTEGER', 'FLOAT', 'NUMBER', 'DECIMAL'].includes(kind)) return [key, Number(value)];
      return [key, value];
    }))),
  };
}

const SALES_GROUPS = ['product_title', 'product_type', 'discount_code', 'sales_channel', 'day', 'week', 'month'];
const SESSION_GROUPS = ['none', 'day', 'week', 'referrer_source', 'referrer_name', 'landing_page_path'];
const TIME = new Set(['day', 'week', 'month']);

export function salesQuery({ from, to, group_by, limit, sort_by }) {
  const group = oneOf(group_by, SALES_GROUPS, 'product_title');
  const metrics = 'net_sales, gross_sales, discounts, orders, net_items_sold';
  const sort = oneOf(sort_by, ['net_sales', 'orders', 'net_items_sold', 'discounts'], 'net_sales');
  if (TIME.has(group)) return `FROM sales SHOW ${metrics} TIMESERIES ${group} SINCE ${from} UNTIL ${to}`;
  return `FROM sales SHOW ${metrics} GROUP BY ${group} SINCE ${from} UNTIL ${to} ORDER BY ${sort} ${sort === 'discounts' ? 'ASC' : 'DESC'} LIMIT ${clampLimit(limit, 20, 50)}`;
}

export function sessionsQuery({ from, to, group_by, limit }) {
  const group = oneOf(group_by, SESSION_GROUPS, 'none');
  const metrics = 'sessions, added_to_cart_rate, reached_checkout_rate, conversion_rate';
  if (group === 'none') return `FROM sessions SHOW ${metrics} SINCE ${from} UNTIL ${to}`;
  if (TIME.has(group)) return `FROM sessions SHOW ${metrics} TIMESERIES ${group} SINCE ${from} UNTIL ${to}`;
  return `FROM sessions SHOW ${metrics} GROUP BY ${group} SINCE ${from} UNTIL ${to} ORDER BY sessions DESC LIMIT ${clampLimit(limit, 15, 50)}`;
}

/** Free ShopifyQL, only sales and sessions datasets, one statement. */
export function checkShopifyql(query) {
  const text = String(query ?? '').trim();
  if (!/^FROM\s+(sales|sessions)\b/i.test(text)) throw new ToolInputError('Запрос должен начинаться с FROM sales или FROM sessions.');
  if (text.length > 1000 || /;/.test(text)) throw new ToolInputError('Один запрос, не длиннее 1000 символов.');
  return text;
}

export function shopifyTools(client, { storeName = 'магазин' } = {}) {
  return [
    {
      name: 'shopify_sales',
      description: `Продажи ${storeName} напрямую из Shopify за период: чистые и валовые продажи, скидки (отрицательные), заказы, проданные единицы. Разрез: product_title (товар), product_type (тип товара), discount_code (промокод; null = без промокода), sales_channel (канал), или по времени day/week/month. Используй, чтобы узнать, какие товары или промокоды дали рост или падение.`,
      input_schema: { type: 'object', properties: { ...period, group_by: { type: 'string', enum: SALES_GROUPS }, sort_by: { type: 'string', enum: ['net_sales', 'orders', 'net_items_sold', 'discounts'] }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, required: ['from', 'to'] },
      run: async input => { checkPeriod(input); const query = salesQuery(input); return { query, ...tidyTable(await client.shopifyql(query)) }; },
    },
    {
      name: 'shopify_sessions',
      description: `Трафик ${storeName} из Shopify за период: сессии, доля добавлений в корзину, доля дошедших до оформления, конверсия (в процентах). Разрез: none, day, week, referrer_source (direct, social, search, email и т. п.), referrer_name (google, facebook...), landing_page_path (страница входа). Используй для вопросов о трафике и конверсии и чтобы понять, откуда пришли покупатели в дни всплесков.`,
      input_schema: { type: 'object', properties: { ...period, group_by: { type: 'string', enum: SESSION_GROUPS }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, required: ['from', 'to'] },
      run: async input => { checkPeriod(input); const query = sessionsQuery(input); return { query, ...tidyTable(await client.shopifyql(query)) }; },
    },
    {
      name: 'shopify_inventory',
      description: `Остатки активных товаров ${storeName} с учётом остатков: варианты с остатком не больше порога (по возрастанию) и отдельно варианты с отрицательным остатком (продано больше, чем учтено на складе). Используй для вопросов «что заканчивается».`,
      input_schema: { type: 'object', properties: { threshold: { type: 'integer', minimum: 0, maximum: 1000, description: 'Порог остатка, по умолчанию 10' }, limit: { type: 'integer', minimum: 1, maximum: 50 } } },
      run: async ({ threshold, limit }) => {
        const max = Number.isInteger(threshold) ? Math.max(0, Math.min(threshold, 1000)) : 10;
        const first = clampLimit(limit, 25, 50);
        const fields = 'nodes { title sku inventoryQuantity product { title productType tracksInventory } }';
        const data = await client.graphql(`query Stock($low: String!, $negative: String!, $first: Int!) {
          low: productVariants(first: $first, sortKey: INVENTORY_QUANTITY, query: $low) { ${fields} }
          negative: productVariants(first: $first, sortKey: INVENTORY_QUANTITY, query: $negative) { ${fields} }
        }`, { first, low: `product_status:active AND inventory_quantity:>=0 AND inventory_quantity:<=${max}`, negative: 'product_status:active AND inventory_quantity:<0' });
        const shape = nodes => nodes.filter(n => n.product?.tracksInventory).map(n => ({ product: n.product.title, variant: n.title === 'Default Title' ? null : n.title, sku: n.sku || null, type: n.product.productType || null, quantity: n.inventoryQuantity }));
        return { threshold: max, low_stock: shape(data.low.nodes), negative_stock: shape(data.negative.nodes), note: 'Отрицательный остаток: заказано больше, чем учтено на складе (предзаказ, ручной учёт или ошибка учёта).' };
      },
    },
    {
      name: 'shopify_order_statuses',
      description: `Сколько заказов ${storeName} создано за период и сколько из них отменено, возвращено полностью или частично, ждут оплаты, с отменённой авторизацией оплаты. Используй для вопросов о проблемных заказах и возвратах.`,
      input_schema: { type: 'object', properties: period, required: ['from', 'to'] },
      run: async input => {
        checkPeriod(input);
        const base = `created_at:>=${input.from} created_at:<=${input.to}`;
        const parts = { all: '', cancelled: 'status:cancelled', refunded: 'financial_status:refunded', partially_refunded: 'financial_status:partially_refunded', pending_payment: 'financial_status:pending', voided: 'financial_status:voided' };
        const fields = Object.entries(parts).map(([key, filter]) => `${key}: ordersCount(query: "${base}${filter ? ` ${filter}` : ''}", limit: null) { count }`).join('\n');
        const data = await client.graphql(`query Statuses { ${fields} }`);
        return { from: input.from, to: input.to, counts: Object.fromEntries(Object.keys(parts).map(key => [key, data[key]?.count ?? null])), time_zone_note: 'Даты по часовому поясу магазина.' };
      },
    },
    {
      name: 'shopify_shopifyql',
      description: 'Произвольный отчёт ShopifyQL по наборам sales или sessions, если готовых инструментов не хватает. Синтаксис: FROM sales SHOW net_sales, orders GROUP BY product_title SINCE 2026-11-01 UNTIL 2026-11-30 ORDER BY net_sales DESC LIMIT 10 (или TIMESERIES day вместо GROUP BY). Ошибки синтаксиса вернутся текстом: исправь запрос.',
      input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      run: async ({ query }) => { const text = checkShopifyql(query); return { query: text, ...tidyTable(await client.shopifyql(text)) }; },
    },
  ];
}

// Shopify client and agent tools with fake responses (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createShopifyClient, isReadOnlyGraphQL, shopifyConfigFromEnv, ShopifyError } from '../shopify/client.js';
import { shopifyTools, salesQuery, sessionsQuery, checkShopifyql, tidyTable, ToolInputError } from '../agent/tools/shopify.js';
import { createToolRegistry } from '../agent/tools/registry.js';

const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('only queries pass the read-only guard', () => {
  assert.ok(isReadOnlyGraphQL('{ shop { name } }'));
  assert.ok(isReadOnlyGraphQL('query Q($a: String!) { shop { name } }'));
  assert.ok(isReadOnlyGraphQL('# comment\nquery { products(query: "title:mutation") { nodes { id } } }'));
  assert.ok(!isReadOnlyGraphQL('mutation { productDelete(input: {id: "1"}) { deletedProductId } }'));
  assert.ok(!isReadOnlyGraphQL('query { a } mutation M { b }'));
  assert.ok(!isReadOnlyGraphQL('subscription { x }'));
  assert.ok(!isReadOnlyGraphQL(''));
});

test('config from env by prefix', () => {
  assert.equal(shopifyConfigFromEnv('P', {}), null);
  assert.equal(shopifyConfigFromEnv('P', { P_SHOP: 'a.myshopify.com' }), null);
  assert.deepEqual(shopifyConfigFromEnv('P', { P_SHOP: 'a.myshopify.com', P_CLIENT_ID: 'id', P_CLIENT_SECRET: '"s"' }), { shop: 'a.myshopify.com', clientId: 'id', clientSecret: 's', accessToken: undefined, apiVersion: '2026-10' });
});

test('client: token by client credentials, cached until close to expiry, mutations refused', async () => {
  let clock = 0;
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(url.includes('oauth') ? 'token' : 'graphql');
    if (url.includes('oauth')) return json(200, { access_token: `t${calls.length}`, expires_in: 3600 });
    assert.match(init.headers['X-Shopify-Access-Token'], /^t\d+$/);
    return json(200, { data: { shop: { name: 'x' } } });
  };
  const client = createShopifyClient({ shop: 'demo.myshopify.com', clientId: 'id', clientSecret: 's', fetchImpl, now: () => clock, wait: async () => {} });
  await client.graphql('{ shop { name } }');
  await client.graphql('{ shop { name } }');
  assert.deepEqual(calls, ['token', 'graphql', 'graphql']);
  clock = 3600 * 1000 - 60 * 1000; // within 5 minutes of expiry
  await client.graphql('{ shop { name } }');
  assert.deepEqual(calls, ['token', 'graphql', 'graphql', 'token', 'graphql']);
  await assert.rejects(client.graphql('mutation { x }'), e => e instanceof ShopifyError && e.code === 'read_only');
  assert.equal(calls.length, 5);
  assert.throws(() => createShopifyClient({ shop: 'https://evil.com', accessToken: 'x' }), ShopifyError);
});

test('client: retries throttling, reports token and ShopifyQL errors', async () => {
  let n = 0;
  const throttled = createShopifyClient({ shop: 'demo.myshopify.com', accessToken: 'fixed', wait: async () => {}, fetchImpl: async () => ++n < 3 ? json(200, { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] }) : json(200, { data: { ok: 1 } }) });
  assert.deepEqual(await throttled.graphql('{ ok }'), { ok: 1 });
  const noToken = createShopifyClient({ shop: 'demo.myshopify.com', clientId: 'id', clientSecret: 's', fetchImpl: async () => json(400, { error: 'app_not_installed' }) });
  await assert.rejects(noToken.graphql('{ shop { name } }'), e => e.code === 'token');
  const parse = createShopifyClient({ shop: 'demo.myshopify.com', accessToken: 'x', fetchImpl: async () => json(200, { data: { shopifyqlQuery: { tableData: null, parseErrors: ["Column Not Found: Column 'x' not found"] } } }) });
  await assert.rejects(parse.shopifyql('FROM sales SHOW x'), /Column Not Found/);
});

test('report builders and checks', () => {
  assert.equal(salesQuery({ from: '2026-11-01', to: '2026-11-30' }), 'FROM sales SHOW net_sales, gross_sales, discounts, orders, net_items_sold GROUP BY product_title SINCE 2026-11-01 UNTIL 2026-11-30 ORDER BY net_sales DESC LIMIT 20');
  assert.match(salesQuery({ from: '2026-11-01', to: '2026-11-30', group_by: 'day' }), /TIMESERIES day SINCE/);
  assert.match(salesQuery({ from: 'a', to: 'b', group_by: 'customer_email; DROP', limit: 999 }), /GROUP BY product_title .* LIMIT 50$/);
  assert.match(sessionsQuery({ from: '2026-11-22', to: '2026-11-22', group_by: 'landing_page_path' }), /GROUP BY landing_page_path .* ORDER BY sessions DESC LIMIT 15$/);
  assert.equal(checkShopifyql(' FROM sessions SHOW sessions SINCE -7d '), 'FROM sessions SHOW sessions SINCE -7d');
  assert.throws(() => checkShopifyql('FROM customers SHOW email'), ToolInputError);
  assert.throws(() => checkShopifyql('FROM sales SHOW orders; FROM sales SHOW x'), ToolInputError);
  const table = tidyTable({ columns: [{ name: 'day', dataType: 'DAY_TIMESTAMP' }, { name: 'sessions', dataType: 'INTEGER' }, { name: 'conversion_rate', dataType: 'PERCENT' }], rows: [{ day: '2026-11-22', sessions: '5000', conversion_rate: '0.05119063' }] });
  assert.deepEqual(table.rows, [{ day: '2026-11-22', sessions: 5000, conversion_rate: 5.12 }]);
});

test('tools: periods are validated, stock is shaped, statuses are counted, registry refuses duplicates', async () => {
  const seen = [];
  const client = {
    shopifyql: async q => { seen.push(q); return { columns: [{ name: 'orders', dataType: 'INTEGER' }], rows: [{ orders: '3' }] }; },
    graphql: async (q, vars) => {
      seen.push(q);
      if (q.includes('Stock')) return {
        low: { nodes: [{ title: 'Default Title', sku: 'A', inventoryQuantity: 2, product: { title: 'Soap', productType: 'Seife', tracksInventory: true } }, { title: 'X', sku: '', inventoryQuantity: 1, product: { title: 'Untracked', productType: '', tracksInventory: false } }] },
        negative: { nodes: [{ title: 'Big', sku: 'B', inventoryQuantity: -5, product: { title: 'Box', productType: '', tracksInventory: true } }] },
      };
      return { all: { count: 10 }, cancelled: { count: 1 }, refunded: { count: 0 }, partially_refunded: { count: 2 }, pending_payment: { count: 0 }, voided: { count: 0 } };
    },
  };
  const registry = createToolRegistry(shopifyTools(client));
  assert.deepEqual(registry.names, ['shopify_sales', 'shopify_sessions', 'shopify_inventory', 'shopify_order_statuses', 'shopify_shopifyql']);
  await assert.rejects(registry.execute('shopify_sales', { from: '2026-11-30', to: '2026-11-01' }), ToolInputError);
  await assert.rejects(registry.execute('shopify_sales', { from: '2025-01-01', to: '2026-12-01' }), ToolInputError);
  assert.equal((await registry.execute('shopify_sales', { from: '2026-11-01', to: '2026-11-30', group_by: 'discount_code' })).rows[0].orders, 3);
  const stock = await registry.execute('shopify_inventory', { threshold: 5 });
  assert.deepEqual(stock.low_stock, [{ product: 'Soap', variant: null, sku: 'A', type: 'Seife', quantity: 2 }]);
  assert.equal(stock.negative_stock[0].quantity, -5);
  const statuses = await registry.execute('shopify_order_statuses', { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(statuses.counts, { all: 10, cancelled: 1, refunded: 0, partially_refunded: 2, pending_payment: 0, voided: 0 });
  assert.ok(seen.at(-1).includes('created_at:>=2026-11-01 created_at:<=2026-11-30 status:cancelled'));
  assert.throws(() => createToolRegistry([{ name: 'a', run() {} }, { name: 'a', run() {} }]), /Duplicate/);
  await assert.rejects(registry.execute('nope', {}), /Неизвестный инструмент/);
});

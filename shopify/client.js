// Read-only Shopify Admin API client for one store.
// Token: client credentials grant (app and store in one Shopify organization), refreshed before it expires;
// or a fixed Admin API token for older custom apps. Only GraphQL queries are sent: mutations are refused here,
// whatever scopes the app has.

export class ShopifyError extends Error {
  constructor(message, { code = 'shopify_error', details } = {}) { super(message); this.code = code; this.details = details; }
}

const TOKEN_MARGIN_MS = 5 * 60 * 1000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** True only for a query operation (no mutation or subscription), ignoring string literals and comments. */
export function isReadOnlyGraphQL(document) {
  const text = String(document)
    .replace(/"""[\s\S]*?"""/g, '""')
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/#[^\n]*/g, '')
    .trim();
  if (!text) return false;
  if (/\b(mutation|subscription)\b/.test(text)) return false;
  return /^(query\b|\{)/.test(text);
}

/** Credentials from .env by prefix, e.g. PUREMETICS_SHOPIFY_SHOP / _CLIENT_ID / _CLIENT_SECRET (or _ACCESS_TOKEN). */
export function shopifyConfigFromEnv(prefix, env = process.env) {
  const get = name => env[`${prefix}_${name}`]?.trim().replace(/^"|"$/g, '') || undefined;
  const shop = get('SHOP');
  if (!shop) return null;
  const config = { shop, clientId: get('CLIENT_ID'), clientSecret: get('CLIENT_SECRET'), accessToken: get('ACCESS_TOKEN'), apiVersion: get('API_VERSION') ?? '2026-10' };
  if (!config.accessToken && !(config.clientId && config.clientSecret)) return null;
  return config;
}

export function createShopifyClient({ shop, clientId, clientSecret, accessToken, apiVersion = '2026-10', fetchImpl = globalThis.fetch, now = () => Date.now(), wait = sleep }) {
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(String(shop))) throw new ShopifyError('Адрес магазина должен быть вида name.myshopify.com.', { code: 'config' });
  let cached = accessToken ? { token: accessToken, expiresAt: Infinity } : null;

  async function token() {
    if (cached && cached.expiresAt - TOKEN_MARGIN_MS > now()) return cached.token;
    if (accessToken) return accessToken;
    const response = await fetchImpl(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.access_token) {
      throw new ShopifyError('Shopify не выдал токен: проверьте ключи приложения и что оно установлено на магазин.', { code: 'token', details: { status: response.status } });
    }
    cached = { token: body.access_token, expiresAt: now() + (Number(body.expires_in) || 3600) * 1000 };
    return cached.token;
  }

  async function graphql(query, variables = {}) {
    if (!isReadOnlyGraphQL(query)) throw new ShopifyError('Разрешены только запросы на чтение.', { code: 'read_only' });
    for (let attempt = 0; attempt < 4; attempt++) {
      const response = await fetchImpl(`https://${shop}/admin/api/${apiVersion}/graphql.json`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', 'X-Shopify-Access-Token': await token() },
        body: JSON.stringify({ query, variables }),
      });
      if (response.status === 401 && !accessToken && attempt === 0) { cached = null; continue; } // token revoked or expired early
      if (response.status === 429 || response.status >= 500) { await wait(1000 * (attempt + 1)); continue; }
      const body = await response.json().catch(() => null);
      if (!response.ok || !body) throw new ShopifyError(`Shopify ответил ошибкой ${response.status}.`, { details: { status: response.status } });
      const throttled = body.errors?.some(e => e.extensions?.code === 'THROTTLED');
      if (throttled) { await wait(1000 * (attempt + 1)); continue; }
      if (body.errors?.length) throw new ShopifyError(`Shopify: ${body.errors.map(e => e.message).join('; ')}`, { details: body.errors });
      return body.data;
    }
    throw new ShopifyError('Shopify перегружен, попробуйте позже.', { code: 'throttled' });
  }

  /** Runs a ShopifyQL report; returns { columns: [{ name, dataType }], rows: [{ column: value }] }. */
  async function shopifyql(query) {
    const data = await graphql('query Report($query: String!) { shopifyqlQuery(query: $query) { tableData { columns { name dataType displayName } rows } parseErrors } }', { query });
    const result = data.shopifyqlQuery;
    if (result?.parseErrors?.length) throw new ShopifyError(`ShopifyQL: ${result.parseErrors.join('; ')}`, { code: 'shopifyql' });
    if (!result?.tableData) throw new ShopifyError('ShopifyQL не вернул данных.', { code: 'shopifyql' });
    return result.tableData;
  }

  return { shop, graphql, shopifyql };
}

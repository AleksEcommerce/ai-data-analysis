import { reportOptions, buildQuery, renderReport } from './reports.js';
import { registerMonthlyReport } from './monthly-report.js';
import { registerBigQueryReport } from './bigquery-report.js';
import dotenv from 'dotenv';
import express from 'express';
import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile, chmod } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: fileURLToPath(new URL('.env', import.meta.url)), quiet: true });

let token;
let analytics;
// Read-only scopes: reports (ShopifyQL) for the dashboard; orders, products and inventory for the Slack agent.
const SHOPIFY_SCOPES = ['read_reports', 'read_orders', 'read_products', 'read_inventory'];
const clientId = process.env.SHOPIFY_CLIENT_ID?.trim();
const clientSecret = process.env.SHOPIFY_CLIENT_SECRET?.trim();

// Redact even unexpected Shopify responses that might echo a credential.
function safe(value) {
  if (typeof value === 'string') {
    return [token, clientId, clientSecret].filter(Boolean)
      .reduce((text, credential) => text.split(credential).join('[REDACTED]'), value);
  }
  if (Array.isArray(value)) return value.map(safe);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [safe(key), safe(item)]));
  }
  return value;
}

function fail(category, message, details) {
  const error = new Error(message);
  error.category = category;
  error.details = details;
  throw error;
}

async function graphql(endpoint, query, variables = {}) {
  let response;
  let body;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': token,
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(30_000),
    });
    body = await response.text();
  } catch (error) {
    fail('Network error', 'Could not complete the Shopify request.', {
      message: error.message,
      cause: error.cause?.message,
    });
  }

  const diagnostics = {
    status: response.status,
    requestId: response.headers.get('x-request-id'),
    apiVersion: response.headers.get('x-shopify-api-version'),
    body,
  };
  if (response.status === 401) {
    fail('Authentication error', 'Access token is invalid, expired, revoked, or belongs to another store.', diagnostics);
  }
  if (response.status === 403) {
    fail('Permission error', 'Shopify denied access. Verify app permissions and ShopifyQL access requirements.', diagnostics);
  }
  if (!response.ok) fail('HTTP error', `Shopify returned HTTP ${response.status}.`, diagnostics);

  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    fail('Response error', 'Shopify returned a non-JSON response.', diagnostics);
  }
  if (!payload || typeof payload !== 'object') {
    fail('Response error', 'Shopify returned an unexpected response.', diagnostics);
  }
  if (payload.errors?.length) {
    const messages = payload.errors.map(error => error.message || '').join(' ');
    if (/access denied|permission|scope|not authorized|forbidden/i.test(messages) ||
        payload.errors.some(error => error.extensions?.code === 'ACCESS_DENIED')) {
      fail('Permission error', 'Verify read_reports and Level 2 protected customer data access for ShopifyQL.', payload);
    }
    if (/invalid.*token|expired.*token|unauthenticated/i.test(messages)) {
      fail('Authentication error', 'Shopify rejected the access token.', payload);
    }
    fail('GraphQL error', 'Shopify returned GraphQL errors.', payload);
  }
  if (!payload.data) fail('Response error', 'Shopify response is missing data.', payload);
  return payload.data;
}

async function obtainToken(shop, code) {
  let response;
  let body;
  try {
    response = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        client_id: clientId,
        client_secret: clientSecret,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    body = await response.text();
  } catch (error) {
    fail('Network error', 'Could not complete the Shopify token request.', { message: error.message });
  }
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    fail('Token response error', 'Shopify returned a non-JSON token response.', { status: response.status, body });
  }
  // Register any returned token for redaction before handling diagnostics.
  if (typeof payload?.access_token === 'string') token = payload.access_token;
  if (!response.ok) {
    fail(response.status >= 500 ? 'HTTP error' : 'Authentication error',
      'OAuth token exchange failed. Verify app credentials, authorization code, and redirect URL configuration.',
      { status: response.status, requestId: response.headers.get('x-request-id'), body: payload });
  }
  if (!token || token === 'replace_me') {
    fail('Token response error', 'Shopify token response is missing access_token.', { status: response.status, body: payload });
  }
  return payload;
}

function startServer() {
  const required = ['SHOPIFY_SHOP', 'SHOPIFY_CLIENT_ID', 'SHOPIFY_CLIENT_SECRET', 'SHOPIFY_API_VERSION'];
  const missing = required.filter(name => !process.env[name]?.trim() || process.env[name].trim() === 'replace_me');
  if (missing.length) fail('Configuration error', `Missing environment variables: ${missing.join(', ')}`);

  const shop = process.env.SHOPIFY_SHOP.trim();
  const version = process.env.SHOPIFY_API_VERSION.trim();
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(shop)) {
    fail('Configuration error', 'SHOPIFY_SHOP must be a myshopify.com hostname without https:// or a path.');
  }
  if (!/^\d{4}-(01|04|07|10)$/.test(version)) {
    fail('Configuration error', 'SHOPIFY_API_VERSION must be a quarterly version such as 2026-10.');
  }

  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail('Configuration error', 'PORT must be between 1 and 65535.');
  const callbackUrl = `http://localhost:${port}/auth/callback`;
  const pendingStates = new Map();
  const app = express();
  app.disable('x-powered-by');
  registerMonthlyReport(app);
  registerBigQueryReport(app);

  // Shopify opens the App URL after installation; begin OAuth from there.
  app.get('/', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.redirect(analytics ? '/orders' : '/auth');
  });

  app.get(['/orders', '/sales'], async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
    if (!analytics) return res.redirect('/auth');
    let options;
    try {
      options = reportOptions(req.path, req.query);
    } catch (error) {
      return res.status(400).type('text').send(error.message);
    }
    try {
      const data = await fetchReport(shop, version, buildQuery(options));
      res.type('html').send(renderReport(safe({ store: analytics.store, ...data }), options));
    } catch (error) {
      reportError(error);
      res.status(502).type('html').send(renderReport({ store: safe(analytics.store), columns: [], rows: [] }, options, safe(`${error.category || 'Error'}: ${error.message}`)));
    }
  });

  app.get('/auth', (req, res) => {
    for (const [state, expiry] of pendingStates) if (expiry < Date.now()) pendingStates.delete(state);
    const state = randomBytes(32).toString('hex');
    pendingStates.set(state, Date.now() + 10 * 60_000);
    res.cookie('oauth_state', state, { httpOnly: true, sameSite: 'lax', maxAge: 10 * 60_000, path: '/auth' });
    const url = new URL(`https://${shop}/admin/oauth/authorize`);
    url.search = new URLSearchParams({ client_id: clientId, scope: SHOPIFY_SCOPES.join(','), redirect_uri: callbackUrl, state }).toString();
    res.redirect(url.toString());
  });

  app.get('/auth/callback', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const reject = (status, message) => {
      console.error(message);
      return res.status(status).type('text').send(message);
    };
    const params = new URL(req.originalUrl, 'http://localhost').searchParams;
    if ([...params.keys()].some(key => params.getAll(key).length !== 1)) return reject(400, 'Duplicate OAuth parameters.');
    const state = params.get('state');
    if (params.get('shop') !== shop) return reject(400, 'Invalid OAuth shop.');
    const cookie = (req.headers.cookie || '').split(';').map(item => item.trim()).find(item => item.startsWith('oauth_state='))?.slice('oauth_state='.length);
    if (!state || cookie !== state || !pendingStates.has(state) || pendingStates.get(state) < Date.now()) {
      return reject(401, 'Invalid or expired OAuth state. Open /auth again.');
    }
    const hmac = params.get('hmac') || '';
    const message = [...params.entries()].filter(([key]) => key !== 'hmac')
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, value]) => `${key}=${value}`).join('&');
    const digest = createHmac('sha256', clientSecret).update(message).digest();
    if (!/^[a-f0-9]{64}$/i.test(hmac) || !timingSafeEqual(digest, Buffer.from(hmac, 'hex'))) return reject(401, 'Invalid OAuth HMAC.');
    pendingStates.delete(state);
    res.clearCookie('oauth_state', { path: '/auth' });
    if (params.has('error')) {
      reportError({ category: 'OAuth authorization failure', message: 'Shopify authorization was denied.', details: Object.fromEntries(params) });
      return res.status(400).type('text').send('OAuth authorization failed. See terminal.');
    }
    const code = params.get('code');
    if (!code) return reject(400, 'Missing OAuth authorization code.');
    try {
      const result = await obtainToken(shop, code);
      await saveToken();
      console.log('OAuth successful');
      console.log('Granted scopes:', safe(result.scope || '(none)'));
      const granted = (result.scope || '').split(',').map(scope => scope.trim());
      if (!granted.includes('read_reports')) {
        fail('Permission error', 'Missing read_reports scope. Enable it in the existing app configuration and authorize again.');
      }
      const missing = SHOPIFY_SCOPES.filter(scope => !granted.includes(scope));
      if (missing.length) console.warn(`Not granted (needed by the Slack agent): ${missing.join(', ')}. Add them to the app version in the Dev Dashboard, release it and open /auth again.`);
      analytics = await runAnalytics(shop, version);
      res.redirect('/orders');
    } catch (error) {
      reportError(error);
      res.status(502).type('text').send('OAuth or analytics request failed. See terminal for details.');
    }
  });

  const server = app.listen(port, 'localhost', () => {
    console.log('Shopify Analytics POC');
    console.log('Store:', safe(shop));
    console.log(`\nOpen this URL to authenticate:\nhttp://localhost:${port}/auth`);
  });
  server.on('error', reportError);
}

async function saveToken() {
  const path = fileURLToPath(new URL('.env', import.meta.url));
  const contents = await readFile(path, 'utf8');
  const lines = contents.split(/\r?\n/).filter(line => !/^\s*(?:export\s+)?SHOPIFY_ACCESS_TOKEN\s*=/.test(line));
  await writeFile(path, lines.join('\n').trimEnd() + `\nSHOPIFY_ACCESS_TOKEN=${JSON.stringify(token)}\n`, { mode: 0o600 });
  await chmod(path, 0o600);
}

async function fetchReport(shop, version, query) {
  const data = await graphql(`https://${shop}/admin/api/${version}/graphql.json`, `
    query Report($query: String!) {
      shopifyqlQuery(query: $query) {
        tableData { columns { name dataType displayName } rows }
        parseErrors
      }
    }`, { query });
  const result = data.shopifyqlQuery;
  if (!result) fail('Response error', 'Shopify response is missing shopifyqlQuery.', data);
  if (result.parseErrors?.length) fail('ShopifyQL parse error', 'Shopify could not execute this report.', result.parseErrors);
  if (!result.tableData) fail('Response error', 'ShopifyQL returned no tableData.', result);
  return result.tableData;
}

async function runAnalytics(shop, version) {

  const endpoint = `https://${shop}/admin/api/${version}/graphql.json`;
  const connection = await graphql(endpoint, 'query { shop { name myshopifyDomain } }');
  if (!connection.shop) fail('Response error', 'Shopify response is missing shop.', connection);
  console.log('Connected to Shopify');
  console.log('Store:', safe(connection.shop.name));
  console.log('Domain:', safe(connection.shop.myshopifyDomain));

  const data = await graphql(endpoint, `
    query Analytics($query: String!) {
      shopifyqlQuery(query: $query) {
        tableData {
          columns { name dataType displayName }
          rows
        }
        parseErrors
      }
    }
  `, {
    query: `FROM sales
SHOW total_sales, orders
TIMESERIES day
SINCE -30d
ORDER BY day ASC`,
  });

  console.log('\n=== SHOPIFY ANALYTICS ===');
  console.log('Store:', safe(connection.shop.name));
  console.log('Period: Last 30 days');
  console.log('\nRaw ShopifyQL result:');
  console.dir(safe(data), { depth: null });

  const result = data.shopifyqlQuery;
  if (!result) fail('Response error', 'Shopify response is missing shopifyqlQuery.', data);
  if (result.parseErrors?.length) {
    fail('ShopifyQL parse error', 'Shopify could not execute the analytics query.', result.parseErrors);
  }
  if (!result.tableData) fail('Response error', 'ShopifyQL returned no tableData.', result);
  console.log('\nColumns:');
  console.dir(safe(result.tableData.columns), { depth: null });
  console.log('\nRows:');
  console.dir(safe(result.tableData.rows), { depth: null });
  return { store: connection.shop.name, ...result.tableData };
}

function reportError(error) {
  console.error(`\n${safe(error.category || 'Unexpected error')}: ${safe(error.message)}`);
  if (error.details !== undefined) console.dir(safe(error.details), { depth: null });
}

try {
  startServer();
} catch (error) {
  reportError(error);
  process.exitCode = 1;
}

import express from 'express';
import dotenv from 'dotenv';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { registerBigQueryReport } from './bigquery-report.js';
import { registerMetricsApi } from './metrics/api.js';
import { SOURCE } from './metrics/catalog.js';
import { authSettings, createFirebaseVerifier } from './accounts/auth.js';
import { adminEmails } from './accounts/access.js';
import { createFirestoreRepository } from './accounts/repository.js';
import { registerAccountsApi, createRequireUser, createRequireStore, requireAdmin } from './accounts/api.js';

dotenv.config({ path: fileURLToPath(new URL('.env', import.meta.url)), quiet: true });
const production = process.argv.includes('--production');
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const app = express();
const server = createServer(app);
app.disable('x-powered-by');
// Accounts: with FIREBASE_PROJECT_ID set, every data request needs a signed-in user.
const auth = authSettings();
let metricsGuard = [];
if (auth.enabled) {
  const repo = await createFirestoreRepository({ projectId: auth.projectId });
  const requireUser = createRequireUser({ verify: createFirebaseVerifier({ projectId: auth.projectId }), repo, admins: adminEmails() });
  const requireStore = createRequireStore({ repo });
  // Only stores backed by the current source have metrics; other sources come later.
  const requireSource = (req, res, next) => req.store.source === SOURCE.id ? next()
    : res.status(409).json({ error: 'Для этого магазина ещё не подключены данные.', code: 'no_data_source' });
  metricsGuard = [requireUser, requireStore, requireSource];
  app.use(['/api/bigquery-report', '/api/bigquery-report/refresh'], requireUser, requireAdmin); // raw data: admin only
  registerAccountsApi(app, { settings: auth, repo, requireUser });
} else {
  registerAccountsApi(app, { settings: auth });
  console.warn('Вход выключен (нет FIREBASE_PROJECT_ID или AUTH_DISABLED=true): данные доступны без входа.');
}
registerBigQueryReport(app);
registerMetricsApi(app, { guard: metricsGuard });
app.get('/api/{*path}', (req, res) => res.status(404).json({ error: 'API route not found' }));
let vite;
if (production) {
  app.use('/assets', express.static(fileURLToPath(new URL('./dist/assets', import.meta.url)), { immutable: true, maxAge: '1y' }));
} else {
  const { createServer: createViteServer } = await import('vite');
  vite = await createViteServer({ server: { middlewareMode: true, hmr: { server }, fs: { allow: [fileURLToPath(new URL('./client', import.meta.url)), fileURLToPath(new URL('./node_modules', import.meta.url))] } }, appType: 'custom' });
  app.use(vite.middlewares);
}
app.get(['/', '/dashboard', '/bigquery-report', '/analytics-preview'], async (req, res, next) => {
  try {
    const path = production ? './dist/index.html' : './client/index.html';
    let html = await readFile(new URL(path, import.meta.url), 'utf8');
    if (vite) html = await vite.transformIndexHtml(req.originalUrl, html);
    res.set('Cache-Control', 'no-store').type('html').send(html);
  } catch (error) { next(error); }
});
app.use((error, req, res, next) => {
  console.error('Request failed:', error.code || error.name);
  res.status(500).type('text').send('Не удалось загрузить приложение. Для production сначала выполните npm run build.');
});
server.on('error', async error => {
  console.error(error.code === 'EADDRINUSE' ? `Порт ${port} занят. Остановите предыдущий сервер через Ctrl+C.` : error.message);
  await vite?.close(); process.exitCode = 1;
});
// Locally only this computer can connect; Cloud Run sets HOST=0.0.0.0 (see Dockerfile).
const host = process.env.HOST || 'localhost';
server.listen(port, host, () => console.log(`Puremetics dashboard: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/dashboard`));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
  await vite?.close(); server.close(() => process.exit(0));
});

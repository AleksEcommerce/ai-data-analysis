// Accounts API with an in-memory repository and a fake token verifier (no Firebase calls).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import express from 'express';
import { createMemoryRepository } from '../accounts/repository.js';
import { registerAccountsApi, createRequireUser, createRequireStore } from '../accounts/api.js';
import { resolveUser, canAccessClient, adminEmails, isValidId } from '../accounts/access.js';

const settings = { enabled: true, projectId: 'demo', web: { apiKey: 'k', authDomain: 'demo.firebaseapp.com', projectId: 'demo', appId: 'a' } };
const verify = async token => { if (!token.startsWith('t:')) throw new Error('bad'); return { uid: token, email: token.slice(2) }; };

async function start() {
  const repo = createMemoryRepository({
    clients: { puremetics: { name: 'Puremetics' }, ilera: { name: 'iLera' } },
    stores: { 'puremetics/main': { name: 'Puremetics', source: 'entry_customer_mix' }, 'ilera/main': { name: 'iLera', source: null } },
    members: { 'owner@pure.test': { client_ids: ['puremetics'] }, 'nobody@test': { client_ids: [] } },
  });
  const app = express();
  const requireUser = createRequireUser({ verify, repo, admins: adminEmails({ ADMIN_EMAILS: 'Admin@Test ' }) });
  registerAccountsApi(app, { settings, repo, requireUser });
  app.get('/api/probe', requireUser, createRequireStore({ repo }), (req, res) => res.json({ store: req.store.clientId + '/' + req.store.id }));
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { as, method = 'GET', body, headers = {} } = {}) => {
    const response = await fetch(base + path, { method, headers: { ...(as ? { authorization: `Bearer t:${as}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  return { call, close: () => new Promise(resolve => server.close(resolve)) };
}

test('access helpers', () => {
  const admins = adminEmails({ ADMIN_EMAILS: 'a@x, B@Y' });
  assert.ok(admins.has('b@y'));
  const user = resolveUser({ uid: '1', email: 'Owner@Pure.test' }, { client_ids: ['puremetics', 'puremetics'] }, admins);
  assert.deepEqual(user, { uid: '1', email: 'owner@pure.test', isAdmin: false, clientIds: ['puremetics'] });
  assert.ok(canAccessClient(user, 'puremetics'));
  assert.ok(!canAccessClient(user, 'ilera'));
  assert.ok(canAccessClient(resolveUser({ uid: '2', email: 'A@X' }, null, admins), 'ilera'));
  assert.ok(isValidId('main') && !isValidId('../x') && !isValidId('A'));
});

test('sign-in is required and access is limited to own clients', async () => {
  const { call, close } = await start();
  try {
    assert.deepEqual((await call('/api/auth/config')).body.firebase.projectId, 'demo');
    assert.equal((await call('/api/me')).status, 401);
    assert.equal((await call('/api/me', { headers: { authorization: 'Bearer forged' } })).status, 401);
    assert.equal((await call('/api/me', { as: 'nobody@test' })).body.code, 'no_access');
    assert.equal((await call('/api/me', { as: 'stranger@test' })).status, 403);

    const owner = await call('/api/me', { as: 'owner@pure.test' });
    assert.equal(owner.body.role, 'client');
    assert.deepEqual(owner.body.clients.map(c => c.id), ['puremetics']);
    assert.deepEqual(owner.body.clients[0].stores.map(s => s.id), ['main']);
    const admin = await call('/api/me', { as: 'admin@test' });
    assert.equal(admin.body.role, 'admin');
    assert.deepEqual(admin.body.clients.map(c => c.id), ['ilera', 'puremetics']);

    assert.equal((await call('/api/clients/ilera/stores/main/board', { as: 'owner@pure.test' })).status, 403);
    assert.equal((await call('/api/clients/puremetics/stores/nope/board', { as: 'owner@pure.test' })).status, 404);
    assert.equal((await call('/api/probe', { as: 'owner@pure.test', headers: { 'x-store': 'ilera/main' } })).status, 403);
    assert.equal((await call('/api/probe', { as: 'owner@pure.test' })).body.code, 'store_required');
    assert.equal((await call('/api/probe', { as: 'owner@pure.test', headers: { 'x-store': 'puremetics/main' } })).body.store, 'puremetics/main');
  } finally { await close(); }
});

test('board: shared by client and admin, versioned, conflicts refused, history for admin', async () => {
  const { call, close } = await start();
  const path = '/api/clients/puremetics/stores/main/board';
  const page = n => ({ version: 3, title: `Доска ${n}`, context: {}, sections: [] });
  try {
    assert.deepEqual((await call(path, { as: 'owner@pure.test' })).body, { page: null, version: 0 });
    const first = await call(path, { as: 'owner@pure.test', method: 'PUT', body: { page: page(1), version: 0 } });
    assert.equal(first.status, 200);
    assert.equal(first.body.version, 1);
    assert.equal(first.body.updated_by.email, 'owner@pure.test');

    const seenByAdmin = await call(path, { as: 'admin@test' });
    assert.equal(seenByAdmin.body.page.title, 'Доска 1');

    const stale = await call(path, { as: 'admin@test', method: 'PUT', body: { page: page(2), version: 0 } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.current.version, 1);
    const support = await call(path, { as: 'admin@test', method: 'PUT', body: { page: page(2), version: 1 } });
    assert.equal(support.body.updated_by.role, 'admin');
    assert.equal((await call(path, { as: 'owner@pure.test' })).body.page.title, 'Доска 2');

    assert.equal((await call(path, { as: 'owner@pure.test', method: 'PUT', body: { page: { sections: 'x' }, version: 2 } })).status, 400);
    assert.equal((await call(`${path}/history`, { as: 'owner@pure.test' })).status, 403);
    const history = await call(`${path}/history`, { as: 'admin@test' });
    assert.deepEqual(history.body.history.map(h => [h.version, h.saved_by.email]), [[2, 'admin@test'], [1, 'owner@pure.test']]);
  } finally { await close(); }
});

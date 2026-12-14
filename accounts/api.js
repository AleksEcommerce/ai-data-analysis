// Accounts API: who am I, which clients and stores I see, and the board of a store.
// Every request carries a Firebase ID token; access is decided here, never in the browser.
import express from 'express';
import { resolveUser, canAccessClient, isValidId } from './access.js';
import { ConflictError, StorageUnavailableError } from './repository.js';

const MAX_BOARD_BYTES = 256 * 1024;

const deny = (res, status, code, error) => res.status(status).json({ error, code });

/** Express middleware: verifies the token and puts the user on req.user. */
export function createRequireUser({ verify, repo, admins }) {
  return async (req, res, next) => {
    const header = req.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return deny(res, 401, 'unauthenticated', 'Войдите в кабинет.');
    let identity;
    try { identity = await verify(token); }
    catch { return deny(res, 401, 'unauthenticated', 'Сессия истекла или недействительна. Войдите снова.'); }
    try {
      const member = await repo.getMember(identity.email);
      req.user = resolveUser(identity, member, admins);
      if (!req.user.isAdmin && !req.user.clientIds.length) return deny(res, 403, 'no_access', 'У этого пользователя пока нет доступа ни к одному клиенту. Обратитесь к администратору.');
      next();
    } catch (error) { storageError(res, error) || next(error); }
  };
}

/** Firestore not reachable (credentials, permissions): a clear 503 instead of a generic 500. */
export function storageError(res, error) {
  if (!(error instanceof StorageUnavailableError)) return false;
  console.error('Accounts storage unavailable:', error.cause?.code ?? error.cause?.message ?? '');
  res.status(503).json({ error: error.message, code: error.code });
  return true;
}

export const requireAdmin = (req, res, next) => req.user?.isAdmin ? next() : deny(res, 403, 'forbidden', 'Доступно только администратору.');

/**
 * Checks that the user may work with the store named in the x-store header ("clientId/storeId")
 * and puts it on req.store. Used by the metrics API.
 */
export function createRequireStore({ repo }) {
  return async (req, res, next) => {
    const [clientId, storeId, extra] = String(req.get('x-store') ?? '').split('/');
    if (extra !== undefined || !isValidId(clientId) || !isValidId(storeId)) return deny(res, 400, 'store_required', 'Не выбран магазин.');
    if (!canAccessClient(req.user, clientId)) return deny(res, 403, 'forbidden', 'Нет доступа к этому клиенту.');
    try {
      const store = await repo.getStore(clientId, storeId);
      if (!store) return deny(res, 404, 'not_found', 'Магазин не найден.');
      req.store = { clientId, ...store };
      next();
    } catch (error) { storageError(res, error) || next(error); }
  };
}

export function registerAccountsApi(app, { settings, repo, requireUser }) {
  const noStore = (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); };

  // Public: the browser needs these values to show the sign-in form (they are not secrets).
  app.get('/api/auth/config', noStore, (req, res) => res.json({ enabled: settings.enabled, firebase: settings.enabled ? settings.web : null }));
  if (!settings.enabled) return;

  app.get('/api/me', noStore, requireUser, async (req, res, next) => {
    try {
      const ids = req.user.isAdmin ? null : req.user.clientIds;
      const clients = ids === null ? await repo.listClients() : (await Promise.all(ids.map(id => repo.getClient(id)))).filter(Boolean);
      const withStores = await Promise.all(clients.map(async c => ({
        id: c.id, name: c.name,
        stores: (await repo.listStores(c.id)).map(s => ({ id: s.id, name: s.name, shop_domain: s.shop_domain ?? null })),
      })));
      res.json({ email: req.user.email, role: req.user.isAdmin ? 'admin' : 'client', clients: withStores });
    } catch (error) { storageError(res, error) || next(error); }
  });

  const boardPath = '/api/clients/:clientId/stores/:storeId/board';
  const checkStore = async (req, res) => {
    const { clientId, storeId } = req.params;
    if (!isValidId(clientId) || !isValidId(storeId)) { deny(res, 400, 'invalid_id', 'Неверный идентификатор.'); return null; }
    if (!canAccessClient(req.user, clientId)) { deny(res, 403, 'forbidden', 'Нет доступа к этому клиенту.'); return null; }
    if (!(await repo.getStore(clientId, storeId))) { deny(res, 404, 'not_found', 'Магазин не найден.'); return null; }
    return { clientId, storeId };
  };

  app.get(boardPath, noStore, requireUser, async (req, res, next) => {
    try {
      const ids = await checkStore(req, res);
      if (!ids) return;
      const board = await repo.getBoard(ids.clientId, ids.storeId);
      res.json(board ? { page: board.page, version: board.version, updated_at: board.updated_at, updated_by: board.updated_by } : { page: null, version: 0 });
    } catch (error) { storageError(res, error) || next(error); }
  });

  app.put(boardPath, noStore, requireUser, express.json({ limit: MAX_BOARD_BYTES }), async (req, res, next) => {
    try {
      const ids = await checkStore(req, res);
      if (!ids) return;
      const { page, version } = req.body ?? {};
      // The browser validates the page against its schema; the server keeps it a bounded JSON object.
      if (!page || typeof page !== 'object' || Array.isArray(page) || !Array.isArray(page.sections)) return deny(res, 400, 'invalid_board', 'Неверный формат доски.');
      if (!Number.isInteger(version) || version < 0) return deny(res, 400, 'invalid_board', 'Не указана версия доски.');
      const saved = await repo.saveBoard(ids.clientId, ids.storeId, page, { expectedVersion: version, actor: { email: req.user.email, role: req.user.isAdmin ? 'admin' : 'client' } });
      res.json({ version: saved.version, updated_at: saved.updated_at, updated_by: saved.updated_by });
    } catch (error) {
      if (error instanceof ConflictError) {
        return res.status(409).json({ error: error.message, code: error.code, current: error.current ? { page: error.current.page, version: error.current.version, updated_at: error.current.updated_at, updated_by: error.current.updated_by } : null });
      }
      storageError(res, error) || next(error);
    }
  });

  // Who changed the board and when (support).
  app.get(`${boardPath}/history`, noStore, requireUser, requireAdmin, async (req, res, next) => {
    try {
      const ids = await checkStore(req, res);
      if (!ids) return;
      res.json({ history: await repo.listBoardHistory(ids.clientId, ids.storeId) });
    } catch (error) { storageError(res, error) || next(error); }
  });
}

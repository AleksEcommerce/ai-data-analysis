// Storage of clients, stores, members and boards.
// Firestore in normal mode; an in-memory implementation for tests and for local work without Firestore.
//
// Firestore layout:
//   members/{email}                                  { email, client_ids[], created_at }
//   clients/{clientId}                               { name, created_at }
//   clients/{clientId}/stores/{storeId}              { name, shop_domain, source, created_at }
//   clients/{clientId}/stores/{storeId}/boards/main  { page, version, updated_at, updated_by }
//   clients/{clientId}/stores/{storeId}/board_history/{version}  { page, version, saved_at, saved_by }
import { normalizeEmail } from './access.js';

export class ConflictError extends Error {
  constructor(current) { super('Доска изменилась на сервере. Загрузите актуальную версию.'); this.code = 'board_conflict'; this.current = current; }
}

const now = () => new Date().toISOString();
const byName = (a, b) => String(a.name).localeCompare(String(b.name));

export function createMemoryRepository(seed = {}) {
  const members = new Map(Object.entries(seed.members ?? {}).map(([email, m]) => [normalizeEmail(email), { email: normalizeEmail(email), client_ids: [], ...m }]));
  const clients = new Map(Object.entries(seed.clients ?? {}));
  const stores = new Map(Object.entries(seed.stores ?? {})); // key `${clientId}/${storeId}`
  const boards = new Map();
  const history = new Map();
  const key = (c, s) => `${c}/${s}`;
  return {
    async getMember(email) { return members.get(normalizeEmail(email)) ?? null; },
    async upsertMember(email, data) { const e = normalizeEmail(email); members.set(e, { ...(members.get(e) ?? { created_at: now() }), ...data, email: e }); return members.get(e); },
    async listMembers() { return [...members.values()]; },
    async listClients() { return [...clients.entries()].map(([id, c]) => ({ id, ...c })).sort(byName); },
    async getClient(id) { return clients.has(id) ? { id, ...clients.get(id) } : null; },
    async upsertClient(id, data) { clients.set(id, { ...(clients.get(id) ?? { created_at: now() }), ...data }); return { id, ...clients.get(id) }; },
    async listStores(clientId) {
      return [...stores.entries()].filter(([k]) => k.startsWith(`${clientId}/`)).map(([k, s]) => ({ id: k.slice(clientId.length + 1), ...s })).sort(byName);
    },
    async getStore(clientId, storeId) { const s = stores.get(key(clientId, storeId)); return s ? { id: storeId, ...s } : null; },
    async upsertStore(clientId, storeId, data) { const k = key(clientId, storeId); stores.set(k, { ...(stores.get(k) ?? { created_at: now() }), ...data }); return { id: storeId, ...stores.get(k) }; },
    async getBoard(clientId, storeId) { return structuredClone(boards.get(key(clientId, storeId)) ?? null); },
    async saveBoard(clientId, storeId, page, { expectedVersion, actor }) {
      const k = key(clientId, storeId);
      const current = boards.get(k) ?? null;
      if ((current?.version ?? 0) !== expectedVersion) throw new ConflictError(structuredClone(current));
      const saved = { page: structuredClone(page), version: expectedVersion + 1, updated_at: now(), updated_by: actor };
      boards.set(k, saved);
      history.set(`${k}/${saved.version}`, { page: structuredClone(page), version: saved.version, saved_at: saved.updated_at, saved_by: actor });
      return structuredClone(saved);
    },
    async listBoardHistory(clientId, storeId, limit = 20) {
      return [...history.entries()].filter(([k]) => k.startsWith(`${key(clientId, storeId)}/`)).map(([, v]) => ({ version: v.version, saved_at: v.saved_at, saved_by: v.saved_by }))
        .sort((a, b) => b.version - a.version).slice(0, limit);
    },
  };
}

export class StorageUnavailableError extends Error {
  constructor(cause) {
    const denied = cause?.code === 7 || /PERMISSION_DENIED|insufficient permissions/i.test(String(cause?.message));
    super(denied
      ? 'Нет прав на Firestore: Google-аккаунту, под которым работает сервер (gcloud ADC), нужна роль Cloud Datastore User в проекте продукта.'
      : 'Нет доступа к Firestore. Локально выполните gcloud auth application-default login под аккаунтом с доступом к проекту продукта.');
    this.code = 'storage_unavailable'; this.cause = cause;
  }
}

export async function createFirestoreRepository({ projectId }) {
  const { Firestore, FieldValue } = await import('@google-cloud/firestore');
  // Google credentials: gcloud ADC locally, the service account on Cloud Run. The client connects
  // on its first request, so the server starts even before credentials are set up.
  let instance = null;
  const connect = async () => instance ??= new Firestore({ projectId, ignoreUndefinedProperties: true });
  const guarded = fn => async (...args) => {
    const db = await connect();
    try { return await fn(db, ...args); }
    catch (error) {
      if (error instanceof ConflictError) throw error;
      if ([7, 16].includes(error?.code) || /Could not load the default credentials|PERMISSION_DENIED|UNAUTHENTICATED/i.test(String(error?.message))) throw new StorageUnavailableError(error);
      throw error;
    }
  };
  const storeRef = (db, c, s) => db.collection('clients').doc(c).collection('stores').doc(s);
  const boardRef = (db, c, s) => storeRef(db, c, s).collection('boards').doc('main');
  const data = snap => snap.exists ? snap.data() : null;
  const repo = {
    getMember: guarded(async (db, email) => data(await db.collection('members').doc(normalizeEmail(email)).get())),
    upsertMember: guarded(async (db, email, value) => {
      const ref = db.collection('members').doc(normalizeEmail(email));
      await ref.set({ ...value, email: normalizeEmail(email), updated_at: now() }, { merge: true });
      return data(await ref.get());
    }),
    listMembers: guarded(async db => (await db.collection('members').get()).docs.map(d => d.data())),
    listClients: guarded(async db => (await db.collection('clients').get()).docs.map(d => ({ id: d.id, ...d.data() })).sort(byName)),
    getClient: guarded(async (db, id) => { const d = data(await db.collection('clients').doc(id).get()); return d ? { id, ...d } : null; }),
    upsertClient: guarded(async (db, id, value) => { await db.collection('clients').doc(id).set({ ...value, updated_at: now() }, { merge: true }); return repo.getClient(id); }),
    listStores: guarded(async (db, clientId) => (await db.collection('clients').doc(clientId).collection('stores').get()).docs.map(d => ({ id: d.id, ...d.data() })).sort(byName)),
    getStore: guarded(async (db, clientId, storeId) => { const d = data(await storeRef(db, clientId, storeId).get()); return d ? { id: storeId, ...d } : null; }),
    upsertStore: guarded(async (db, clientId, storeId, value) => { await storeRef(db, clientId, storeId).set({ ...value, updated_at: now() }, { merge: true }); return repo.getStore(clientId, storeId); }),
    getBoard: guarded(async (db, clientId, storeId) => data(await boardRef(db, clientId, storeId).get())),
    saveBoard: guarded(async (db, clientId, storeId, page, { expectedVersion, actor }) => {
      // A transaction makes the version check and the write atomic: two editors cannot overwrite each other silently.
      return db.runTransaction(async tx => {
        const ref = boardRef(db, clientId, storeId);
        const current = data(await tx.get(ref));
        if ((current?.version ?? 0) !== expectedVersion) throw new ConflictError(current);
        const saved = { page, version: expectedVersion + 1, updated_at: now(), updated_by: actor };
        tx.set(ref, saved);
        tx.set(storeRef(db, clientId, storeId).collection('board_history').doc(String(saved.version)), { page, version: saved.version, saved_at: saved.updated_at, saved_by: actor, server_time: FieldValue.serverTimestamp() });
        return saved;
      });
    }),
    listBoardHistory: guarded(async (db, clientId, storeId, limit = 20) => {
      const snap = await storeRef(db, clientId, storeId).collection('board_history').orderBy('version', 'desc').limit(limit).get();
      return snap.docs.map(d => { const v = d.data(); return { version: v.version, saved_at: v.saved_at, saved_by: v.saved_by }; });
    }),
  };
  return repo;
}

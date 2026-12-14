// The board of the selected store on the server: load, and save with a version so that
// two editors (client and support) never overwrite each other silently.
import { authHeaders, type Selection } from '../account/session';
import type { Page } from './types';

export type BoardAuthor = { email: string; role: 'admin' | 'client' };
export type RemoteBoard = { page: unknown | null; version: number; updated_at?: string; updated_by?: BoardAuthor };
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'conflict';

const boardUrl = (s: Selection) => `/api/clients/${encodeURIComponent(s.clientId)}/stores/${encodeURIComponent(s.storeId)}/board`;

export async function fetchBoard(selection: Selection, signal?: AbortSignal): Promise<RemoteBoard> {
  const response = await fetch(boardUrl(selection), { headers: await authHeaders(), signal });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error ?? `HTTP ${response.status}`), { status: response.status, code: body.code });
  return body as RemoteBoard;
}

type Put = (page: Page, version: number) => Promise<{ ok: true; version: number } | { ok: false; conflict: boolean }>;

export function httpPut(selection: Selection): Put {
  return async (page, version) => {
    try {
      const response = await fetch(boardUrl(selection), { method: 'PUT', headers: { 'content-type': 'application/json', ...(await authHeaders()) }, body: JSON.stringify({ page, version }) });
      if (response.status === 409) return { ok: false, conflict: true };
      if (!response.ok) return { ok: false, conflict: false };
      return { ok: true, version: (await response.json()).version };
    } catch { return { ok: false, conflict: false }; }
  };
}

/**
 * Saves the latest page after a short pause; one request at a time, the newest page wins.
 * After a conflict it stops: the user reloads the current version.
 */
export function createBoardSaver({ put, version, onStatus, delay = 700 }: { put: Put; version: number; onStatus(status: SaveStatus): void; delay?: number }) {
  let current = version;
  let pending: Page | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let stopped = false;

  async function run() {
    if (running || stopped || !pending) return;
    running = true;
    const page = pending; pending = null;
    onStatus('saving');
    const result = await put(page, current);
    running = false;
    if (result.ok) { current = result.version; onStatus(pending ? 'saving' : 'saved'); void run(); }
    else if (result.conflict) { stopped = true; onStatus('conflict'); }
    else { pending = pending ?? page; onStatus('error'); }
  }

  return {
    save(page: Page) {
      if (stopped) return;
      pending = page;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; void run(); }, delay);
    },
    retry() { if (!stopped) void run(); },
    /** Sends a waiting change now (e.g. before leaving the page). */
    flush() { if (timer) { clearTimeout(timer); timer = null; } void run(); },
    get version() { return current; },
  };
}

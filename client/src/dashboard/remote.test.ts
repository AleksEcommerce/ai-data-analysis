import { describe, expect, it, vi } from 'vitest';
import { createBoardSaver, type SaveStatus } from './remote';
import { createDashboardStore, readLocalPage, STORAGE_KEY, type KeyValueStorage } from './store';
import { defaultPage } from './defaults';
import type { Page } from './types';

const TODAY = '2026-12-14';
const page = (title: string): Page => ({ ...defaultPage(TODAY), title });
const memory = (): KeyValueStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: k => void data.delete(k) };
};

describe('board saver', () => {
  it('waits, sends only the newest page and advances the version', async () => {
    vi.useFakeTimers();
    const sent: [string, number][] = [];
    const statuses: SaveStatus[] = [];
    const saver = createBoardSaver({ put: async (p, v) => { sent.push([p.title, v]); return { ok: true, version: v + 1 }; }, version: 3, onStatus: s => statuses.push(s), delay: 500 });
    saver.save(page('a')); saver.save(page('b'));
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(500);
    expect(sent).toEqual([['b', 3]]);
    saver.save(page('c'));
    await vi.advanceTimersByTimeAsync(500);
    expect(sent).toEqual([['b', 3], ['c', 4]]);
    expect(saver.version).toBe(5);
    expect(statuses.at(-1)).toBe('saved');
    vi.useRealTimers();
  });

  it('stops after a conflict and retries after an error', async () => {
    vi.useFakeTimers();
    const statuses: SaveStatus[] = [];
    let fail = true;
    const put = vi.fn(async (_p: Page, v: number) => fail ? { ok: false as const, conflict: false } : { ok: true as const, version: v + 1 });
    const saver = createBoardSaver({ put, version: 0, onStatus: s => statuses.push(s), delay: 10 });
    saver.save(page('a'));
    await vi.advanceTimersByTimeAsync(10);
    expect(statuses.at(-1)).toBe('error');
    fail = false;
    saver.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toBe('saved');
    expect(put).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'a' }), 0);

    const conflicted = createBoardSaver({ put: async () => ({ ok: false, conflict: true }), version: 1, onStatus: s => statuses.push(s), delay: 10 });
    conflicted.save(page('x'));
    await vi.advanceTimersByTimeAsync(10);
    expect(statuses.at(-1)).toBe('conflict');
    conflicted.save(page('y'));
    await vi.advanceTimersByTimeAsync(10);
    expect(statuses.at(-1)).toBe('conflict');
    vi.useRealTimers();
  });
});

describe('dashboard store with a server board', () => {
  it('starts from the server page, reports changes and ignores browser storage', () => {
    const storage = memory();
    storage.setItem(STORAGE_KEY, JSON.stringify(page('browser')));
    const changes: Page[] = [];
    const store = createDashboardStore({ today: TODAY, storage, remote: { page: page('server'), onChange: p => changes.push(p) } });
    expect(store.getState().page.title).toBe('server');
    store.getState().updatePage({ title: 'edited' });
    expect(changes.map(p => p.title)).toEqual(['edited']);
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).title).toBe('browser');
  });

  it('shows the default page for an empty server board and can take over the browser page', () => {
    const storage = memory();
    storage.setItem(STORAGE_KEY, JSON.stringify(page('browser')));
    const changes: Page[] = [];
    const store = createDashboardStore({ today: TODAY, storage, remote: { page: null, onChange: p => changes.push(p) } });
    expect(store.getState().page.title).toBe(defaultPage(TODAY).title);
    const local = readLocalPage(storage)!;
    store.getState().replacePage(local);
    expect(changes.at(-1)?.title).toBe('browser');
    store.getState().undo();
    expect(store.getState().page.title).toBe(defaultPage(TODAY).title);
  });

  it('marks an unreadable server page as outdated', () => {
    const store = createDashboardStore({ today: TODAY, storage: null, remote: { page: { version: 0 }, onChange: () => {} } });
    expect(store.getState().notice).toBe('outdated');
  });
});

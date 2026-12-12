// Remembers report threads: the facts and report behind a Slack thread and the questions asked in it.
// Stored in the ignored .cache/agent/ folder (private shop data); the latest threads are kept.
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const MAX_THREADS = 200;

export function createThreadStore(directory) {
  const file = join(directory, 'threads.json');
  let threads = null;
  let queue = Promise.resolve();
  const key = (channel, ts) => `${channel}:${ts}`;

  async function load() {
    if (threads) return threads;
    try { threads = JSON.parse(await readFile(file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') console.warn('Agent thread store unreadable; starting empty.'); threads = {}; }
    return threads;
  }
  async function save() {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = join(directory, `threads.${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify(threads), { mode: 0o600 });
    await rename(temporary, file);
  }

  return {
    async get(channel, ts) { return (await load())[key(channel, ts)] ?? null; },
    async has(channel, ts) { return Boolean((await load())[key(channel, ts)]); },
    set(channel, ts, value) {
      const task = queue.then(async () => {
        const all = await load();
        all[key(channel, ts)] = { ...value, updated_at: new Date().toISOString() };
        const keys = Object.keys(all).sort((a, b) => all[a].updated_at.localeCompare(all[b].updated_at));
        for (const old of keys.slice(0, Math.max(0, keys.length - MAX_THREADS))) delete all[old];
        await save();
      });
      queue = task.catch(() => {});
      return task;
    },
  };
}

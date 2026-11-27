// Per-day cache of source rows. A request loads only days that are not cached yet,
// so overlapping periods of different sections share data. Like the report cache,
// every cached day expires at midnight of the shop time zone (no stale fallback).
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { calendarDay, eachDay, addDays } from './dates.js';

function contiguousRuns(days) {
  const runs = [];
  for (const day of days) {
    const last = runs.at(-1);
    if (last && addDays(last.to, 1) === day) last.to = day;
    else runs.push({ from: day, to: day });
  }
  return runs;
}

export function createDayCache(loadRange, {
  directory, sourceId, timeZone, now = () => new Date(), enabled = () => true, namespace = () => '',
}) {
  let state = null; // { day, namespace, days: Map(date -> { fetched_at, rows }) }
  let queue = Promise.resolve();
  const file = () => join(directory, `${sourceId}.days.json`);

  async function current() {
    const day = calendarDay(now(), timeZone());
    const ns = namespace();
    if (state && state.day === day && state.namespace === ns) return state;
    state = { day, namespace: ns, days: new Map() };
    if (enabled()) {
      try {
        const saved = JSON.parse(await readFile(file(), 'utf8'));
        if (saved.version === 1 && saved.day === day && saved.namespace === ns) {
          for (const [date, entry] of Object.entries(saved.days)) {
            if (Array.isArray(entry.rows) && entry.fetched_at) state.days.set(date, entry);
          }
        }
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn('Metrics day cache unavailable; loading source.');
      }
    }
    return state;
  }

  async function persist(snapshot) {
    if (!enabled()) return;
    let temporary;
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      temporary = join(directory, `${sourceId}.${randomUUID()}.tmp`);
      await writeFile(temporary, JSON.stringify({ version: 1, day: snapshot.day, namespace: snapshot.namespace, days: Object.fromEntries(snapshot.days) }), { mode: 0o600 });
      await rename(temporary, file());
    } catch {
      console.warn('Metrics rows received but day cache could not be saved.');
    } finally { if (temporary) await unlink(temporary).catch(() => {}); }
  }

  /** Returns rows for [from, to] and cache statistics. refresh reloads every day of the range. */
  async function getRange({ from, to }, { refresh = false } = {}) {
    const wanted = eachDay(from, to);
    const run = async () => {
      const snapshot = await current();
      const missing = refresh || !enabled() ? wanted : wanted.filter(day => !snapshot.days.has(day));
      for (const part of contiguousRuns(missing)) {
        const rows = await loadRange(part); // a failure leaves previously cached days untouched
        const fetched_at = new Date().toISOString();
        const byDay = new Map(eachDay(part.from, part.to).map(day => [day, []]));
        for (const row of rows) byDay.get(String(row.report_day))?.push(row);
        for (const [day, dayRows] of byDay) snapshot.days.set(day, { fetched_at, rows: dayRows });
      }
      if (missing.length) await persist(snapshot);
      const entries = wanted.map(day => snapshot.days.get(day));
      const stamps = entries.map(e => e.fetched_at).sort();
      return {
        rows: entries.flatMap(e => e.rows),
        fetched_at: { oldest: stamps[0], newest: stamps.at(-1) },
        cache: { day: snapshot.day, time_zone: timeZone(), days_from_cache: wanted.length - missing.length, days_loaded: missing.length },
      };
    };
    // Loads are serialized: a second request for the same days waits and then reads the cache.
    const task = queue.then(run, run);
    queue = task.catch(() => {});
    return task;
  }

  return { getRange };
}

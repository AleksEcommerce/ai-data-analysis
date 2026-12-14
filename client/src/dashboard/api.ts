// Server data for widgets via TanStack Query. Configuration lives in Zustand.
import { QueryClient, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { QueryBody } from './model';
import { m, useT, type Messages } from '../i18n';
import type { Unit, Value } from './format';
import type { DimensionId, Period } from './types';
import { authHeaders, useSession } from '../account/session';

export type Status = 'observed' | 'provisional' | 'confirmed';
export type CatalogMetric = { id: string; label: string; unit: Unit; status: Status; note: string; additive: boolean; ignores_filters: string[]; disallowed_dimensions: string[] };
export type CatalogDimension = { id: DimensionId; label: string; status: Status; note: string; values: { key: string; label: string }[] };
export type Catalog = {
  source: { id: string; table: string; note: string };
  metrics: CatalogMetric[];
  dimensions: CatalogDimension[];
  time_zone: string;
  today: string;
  source_mode: { mode: 'bigquery' | 'fixture'; fixture_coverage?: Period | null };
};

export type Point = { key: string; label: string; partial?: boolean; values: Record<string, Value> };
export type Series = { key: string; label: string; totals: Record<string, Value>; points: Point[] };
export type QueryResult = {
  metrics: { id: string; label: string; unit: Unit; status: Status; note: string }[];
  breakdown: string;
  split: string | null;
  ranges: (Period & { days: number; series: Series[] })[];
  warnings: { code: string; message: string; metrics?: string[]; params?: { count?: number; values?: string[] } }[];
  meta: { source: { mode: string }; time_zone: string; fetched_at: { oldest: string | null; newest: string | null }; cache: { days_from_cache: number; days_loaded: number } };
};

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

/** User-facing message in the current language; server detail is kept for invalid queries. */
export function errorMessage(error: unknown): string {
  const t = m();
  if (error instanceof ApiError) {
    if (error.code === 'source_unavailable') return t.errors.source_unavailable;
    if (error.code === 'unauthenticated') return t.account.sessionExpired;
    if (error.code === 'invalid_query') return `${t.errors.invalid_query}: ${error.message}`;
    if (!error.code) return error.message;
  }
  return error instanceof Error && error.message ? error.message : t.errors.refresh;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { 'content-type': 'application/json', ...(await authHeaders()), ...init?.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(body.error || m().errors.server(response.status), response.status, body.code);
  return body as T;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      refetchOnWindowFocus: false,
      // Validation errors (400) will not succeed on retry.
      retry: (count, error) => !(error instanceof ApiError && [400, 401, 403, 404, 409].includes(error.status)) && count < 1,
    },
  },
});

// The server describes metrics and dimensions in Russian; labels, notes and warnings
// are translated here, once, so components always receive the current language.
const dimensionValue = (t: Messages, dimension: string, key: string, fallback: string) =>
  (t.dimensions as Record<string, { values: Record<string, string> }>)[dimension]?.values[key] ?? fallback;

export function localizeCatalog(catalog: Catalog, t: Messages): Catalog {
  return {
    ...catalog,
    metrics: catalog.metrics.map(metric => ({ ...metric, ...(t.metrics[metric.id] ?? {}) })),
    dimensions: catalog.dimensions.map(d => {
      const own = (t.dimensions as Record<string, { label: string; note: string }>)[d.id];
      return { ...d, ...(own ? { label: own.label, note: own.note } : {}), values: d.values.map(v => ({ ...v, label: dimensionValue(t, d.id, v.key, v.label) })) };
    }),
  };
}

export function localizeResult(result: QueryResult, t: Messages): QueryResult {
  const label = (dimension: string | null, key: string, fallback: string) => dimension ? dimensionValue(t, dimension, key, fallback) : fallback;
  return {
    ...result,
    metrics: result.metrics.map(metric => ({ ...metric, ...(t.metrics[metric.id] ?? {}) })),
    ranges: result.ranges.map(range => ({
      ...range,
      series: range.series.map(series => ({
        ...series,
        label: label(result.split, series.key, series.label),
        points: series.points.map(point => ({ ...point, label: label(result.breakdown, point.key, point.label) })),
      })),
    })),
    warnings: result.warnings.map(w => ({ ...w, message: t.warnings[w.code]?.(w.params ?? {}) ?? w.message })),
  };
}

/** Data of different stores never share a cache entry. */
const useStoreKey = () => useSession(s => s.selection ? `${s.selection.clientId}/${s.selection.storeId}` : 'local');

export function useCatalog() {
  const t = useT();
  const store = useStoreKey();
  const query = useQuery({ queryKey: ['catalog', store], queryFn: ({ signal }) => request<Catalog>('/api/catalog', { signal }), staleTime: 60 * 1000 });
  const data = useMemo(() => query.data && localizeCatalog(query.data, t), [query.data, t]);
  return { ...query, data } as typeof query;
}

export function useMetrics(body: QueryBody | null) {
  const t = useT();
  const store = useStoreKey();
  const query = useQuery({
    queryKey: ['metrics', store, body],
    queryFn: ({ signal }) => request<QueryResult>('/api/query', { method: 'POST', body: JSON.stringify(body), signal }),
    enabled: body !== null,
    placeholderData: previous => previous, // keep the old chart while a new period loads
  });
  const data = useMemo(() => query.data && localizeResult(query.data, t), [query.data, t]);
  return { ...query, data } as typeof query;
}

/** Reloads the given periods from BigQuery, then refetches every widget. */
export async function refreshPeriods(periods: Period[]) {
  for (const period of periods) await request('/api/query/refresh', { method: 'POST', body: JSON.stringify(period) });
  await queryClient.invalidateQueries({ queryKey: ['metrics'] });
}

/** Merges overlapping periods so a refresh reloads each day once (max 366 days per request). */
export function mergePeriods(periods: Period[]): Period[] {
  const sorted = [...periods].sort((a, b) => a.from.localeCompare(b.from));
  const merged: Period[] = [];
  const next = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const span = (p: Period) => Math.round((Date.parse(p.to) - Date.parse(p.from)) / 86400000) + 1;
  for (const p of sorted) {
    const last = merged.at(-1);
    if (last && p.from <= next(last.to) && span({ from: last.from, to: p.to > last.to ? p.to : last.to }) <= 366) {
      if (p.to > last.to) last.to = p.to;
    } else merged.push({ ...p });
  }
  return merged;
}
